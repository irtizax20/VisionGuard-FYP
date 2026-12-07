/**
 * EnforcedBreakService.ts
 *
 * Tracks *active* screen-usage time and enforces a full-screen eye-rest break
 * when the configured continuous-usage threshold is reached.
 *
 * Design rules (these fix the "instant lock after login" bug):
 *  - Time is only counted while a signed-in user is actively using the app.
 *  - Each app launch starts a fresh usage window. Only an unfinished enforced
 *    rest (its wall-clock deadline) survives a restart, so opening the app or
 *    signing in can never inherit a near-limit clock from a previous session.
 *  - A 5+ minute background break also resets the continuous-use clock.
 *  - The app must explicitly tell the service when the user signs in / out via
 *    `startForUser()` / `stopForUser()`. Nothing runs before authentication.
 *  - `pause()` / `resume()` are driven by AppState so backgrounded time does
 *    not count as screen usage.
 *  - Killing or backgrounding the app cannot skip an active rest: the deadline
 *    is persisted and the overlay is shown again with the remaining time.
 *
 * Defaults: 2 hours of continuous use -> 5 minute enforced rest.
 * Demo mode: 2 minutes of use -> 30 second rest (for presentations).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import NativeScreenTrackingService from './NativeScreenTrackingService';
import {
  getReminderSchedule,
  reminderBucket,
} from '../constants/screenTimeSchedule';
import {
  computeBreakProgress,
  isBlackoutPending,
  remainingFromDeadline,
  shouldResetAfterPause,
} from '../utils/breakMath';

// ─── constants ─────────────────────────────────────────────────────────────
const STORAGE_PREFIX = '@enforced_break:v2';
const KEY_ACCUMULATED = `${STORAGE_PREFIX}:accumulated_ms`;
const KEY_DEADLINE = `${STORAGE_PREFIX}:blackout_deadline`;
const KEY_WARNINGS = `${STORAGE_PREFIX}:warnings_sent`;
const KEY_DEMO_MODE = `${STORAGE_PREFIX}:demo_mode`;
const KEY_SESSION_UID = `${STORAGE_PREFIX}:session_uid`;

const CHANNEL_ID = 'visionguard-enforced-break';
const TICK_MS = 5 * 1000;

// ─── types ──────────────────────────────────────────────────────────────────
type VoidCallback = () => void;

export interface BreakProgress {
  elapsedMs: number;
  limitMs: number;
  progress: number; // 0..1
  remainingMs: number;
  demoMode: boolean;
}

// ─── service ────────────────────────────────────────────────────────────────
class EnforcedBreakServiceImpl {
  private tickId: ReturnType<typeof setInterval> | null = null;
  private blackoutTimerId: ReturnType<typeof setTimeout> | null = null;

  /** Banked active milliseconds before the current foreground segment. */
  private accumulatedMs = 0;
  /** Timestamp of the current foreground segment, or null when paused. */
  private activeSince: number | null = null;
  /** When the app last moved to the background, used to reset long breaks. */
  private pausedAt: number | null = null;

  private warningsSent = 0;
  /** Last distance/break interval bucket that produced a reminder. */
  private distanceReminderBucket = 0;
  private breakReminderBucket = 0;
  private isBlackoutActive = false;
  private isRunning = false;
  private isDemoMode = false;
  private sessionUid: string | null = null;

  private blackoutRequiredCallbacks: VoidCallback[] = [];
  private blackoutEndCallbacks: VoidCallback[] = [];

  // ── lifecycle ──────────────────────────────────────────────────────────

  /**
   * Begin tracking for an authenticated user. Call from the auth listener.
   * Resets stored state when a different user signs in on the same device.
   */
  async startForUser(uid: string): Promise<void> {
    if (this.isRunning && this.sessionUid === uid) {
      void NativeScreenTrackingService.setEnforcedBreakArmed(true);
      this.resume();
      return;
    }

    this.stopInternal();

    this.sessionUid = uid;
    this.isRunning = true;

    // Arm the native device-wide 2-hour lock only for a signed-in user.
    void NativeScreenTrackingService.setEnforcedBreakArmed(true);

    await this.setupNotificationChannel();
    await this.restoreState(uid);
    // restoreState clears a persisted demo flag; mirror that to the native
    // service so a forgotten demo cannot shorten the next session.
    void NativeScreenTrackingService.setEnforcedBreakDemoMode(false);

    // Restore a rest that was already in progress before the app was killed.
    if (this.isBlackoutActive) {
      const remaining = this.getBlackoutRemainingMs();
      if (remaining > 0) {
        this.activeSince = null;
        void this.presentBlackoutOverlay(Math.ceil(remaining / 1000));
        this.scheduleBlackoutEnd(remaining);
      } else {
        await this.finishBlackout();
      }
    } else {
      this.pausedAt = null;
      this.activeSince = Date.now();
    }

    this.tickId = setInterval(() => {
      void this.tick();
    }, TICK_MS);

    console.log('[EnforcedBreakService] Tracking started for user. Demo:', this.isDemoMode);
  }

  /** Stop tracking and hide any blackout. Call on sign-out. */
  stopForUser(): void {
    const wasBlackout = this.isBlackoutActive;
    this.stopInternal();
    this.sessionUid = null;
    this.isDemoMode = false;
    this.accumulatedMs = 0;
    this.warningsSent = 0;
    this.distanceReminderBucket = 0;
    this.breakReminderBucket = 0;
    this.isBlackoutActive = false;
    this.pausedAt = null;

    // Disarm the native 2-hour lock so the login screen cannot be covered.
    void NativeScreenTrackingService.setEnforcedBreakArmed(false);
    void NativeScreenTrackingService.setEnforcedBreakDemoMode(false);

    if (wasBlackout) {
      this.notifyBlackoutEnd();
    }
    void AsyncStorage.multiRemove([
      KEY_ACCUMULATED,
      KEY_DEADLINE,
      KEY_WARNINGS,
      KEY_DEMO_MODE,
      KEY_SESSION_UID,
    ]).catch(() => undefined);
    console.log('[EnforcedBreakService] Tracking stopped.');
  }

  /** Bank the current foreground segment (app moved to background). */
  pause(): void {
    if (!this.isRunning || this.activeSince === null) return;
    this.bankElapsed();
    this.pausedAt = Date.now();
    void this.persist().catch(() => undefined);
    console.log('[EnforcedBreakService] Paused at', Math.round(this.accumulatedMs / 1000), 's');
  }

  /** Resume counting after returning to the foreground. */
  resume(): void {
    if (!this.isRunning || this.isBlackoutActive) return;

    // A real break resets continuous use. A quick app switch does not, so the
    // timer cannot be farmed by flipping apps.
    if (
      shouldResetAfterPause(
        this.pausedAt,
        Date.now(),
        getReminderSchedule(this.isDemoMode).longBreakResetMs,
      )
    ) {
      this.accumulatedMs = 0;
      this.warningsSent = 0;
      this.distanceReminderBucket = 0;
      this.breakReminderBucket = 0;
      void this.persist().catch(() => undefined);
      console.log('[EnforcedBreakService] Long break detected - usage clock reset.');
    }

    this.pausedAt = null;
    if (this.activeSince === null) {
      this.activeSince = Date.now();
    }
  }

  /**
   * Re-check a pending blackout after the app returns to the foreground.
   * Re-shows the overlay or finishes an expired rest.
   */
  async syncOnResume(): Promise<void> {
    if (!this.isRunning) return;
    if (this.isBlackoutActive) {
      if (this.getBlackoutRemainingMs() > 0) {
        const remainingSec = Math.ceil(this.getBlackoutRemainingMs() / 1000);
        void this.presentBlackoutOverlay(remainingSec);
        this.scheduleBlackoutEnd(this.getBlackoutRemainingMs());
      } else {
        await this.finishBlackout();
      }
      return;
    }
    this.resume();
  }

  private stopInternal(): void {
    if (this.tickId !== null) {
      clearInterval(this.tickId);
      this.tickId = null;
    }
    if (this.blackoutTimerId !== null) {
      clearTimeout(this.blackoutTimerId);
      this.blackoutTimerId = null;
    }
    this.bankElapsed();
    this.activeSince = null;
    this.pausedAt = null;
    this.isRunning = false;
  }

  // ── public API ─────────────────────────────────────────────────────────

  /** Call whenever the user intentionally takes a break or completes a rest. */
  async recordBreak(): Promise<void> {
    this.warningsSent = 0;
    this.distanceReminderBucket = 0;
    this.breakReminderBucket = 0;
    this.accumulatedMs = 0;
    if (this.isRunning && !this.isBlackoutActive) {
      this.activeSince = Date.now();
    }
    await this.persist().catch(() => undefined);
    console.log('[EnforcedBreakService] Break recorded - usage clock reset.');
  }

  /** Register a callback invoked when a blackout should be shown. */
  onBlackoutRequired(callback: VoidCallback): VoidCallback {
    this.blackoutRequiredCallbacks.push(callback);
    return () => {
      this.blackoutRequiredCallbacks = this.blackoutRequiredCallbacks.filter(cb => cb !== callback);
    };
  }

  /** Register a callback invoked when the blackout ends. */
  onBlackoutEnd(callback: VoidCallback): VoidCallback {
    this.blackoutEndCallbacks.push(callback);
    return () => {
      this.blackoutEndCallbacks = this.blackoutEndCallbacks.filter(cb => cb !== callback);
    };
  }

  /** Programmatically start an enforced rest (e.g. from the demo button). */
  triggerBlackout(): void {
    if (!this.isRunning || this.isBlackoutActive) return;
    this.startBlackout();
  }

  /** End the current rest early or because the deadline passed. */
  async endBlackoutNow(): Promise<void> {
    if (!this.isBlackoutActive) return;
    await this.finishBlackout();
  }

  async setDemoMode(enabled: boolean): Promise<void> {
    this.isDemoMode = enabled;
    await AsyncStorage.setItem(KEY_DEMO_MODE, enabled ? 'true' : 'false').catch(() => undefined);
    // Keep the native device-wide lock on the same timings as the in-app one.
    void NativeScreenTrackingService.setEnforcedBreakDemoMode(enabled);
    // A threshold change should never instantly lock the user. Start a fresh
    // usage window instead of keeping the old elapsed time.
    await this.recordBreak();
    console.log('[EnforcedBreakService] Demo mode updated:', enabled);
  }

  getDemoMode(): boolean {
    return this.isDemoMode;
  }

  getUsageLimitMs(): number {
    return getReminderSchedule(this.isDemoMode).continuousLockMs;
  }

  getBlackoutDurationSeconds(): number {
    return Math.round(getReminderSchedule(this.isDemoMode).restMs / 1000);
  }

  /** Total active usage including the current foreground segment. */
  getElapsedMs(): number {
    const live = this.activeSince === null ? 0 : Date.now() - this.activeSince;
    return this.accumulatedMs + Math.max(0, live);
  }

  getProgress(): BreakProgress {
    return computeBreakProgress(
      this.accumulatedMs,
      this.activeSince,
      Date.now(),
      this.getUsageLimitMs(),
      this.isDemoMode,
    );
  }

  getBlackoutRemainingMs(): number {
    return remainingFromDeadline(this.currentDeadline, Date.now());
  }

  isBlackout(): boolean {
    return this.isBlackoutActive;
  }

  isTracking(): boolean {
    return this.isRunning;
  }

  // ── internals ──────────────────────────────────────────────────────────

  private currentDeadline = 0;

  private bankElapsed(): void {
    if (this.activeSince === null) return;
    this.accumulatedMs += Math.max(0, Date.now() - this.activeSince);
    this.activeSince = null;
  }

  private async tick(): Promise<void> {
    if (!this.isRunning) return;

    if (this.isBlackoutActive) {
      if (this.getBlackoutRemainingMs() <= 0) {
        await this.finishBlackout();
      }
      return;
    }

    const schedule = getReminderSchedule(this.isDemoMode);
    const elapsed = this.getElapsedMs();

    // The enforced rest takes priority; do not send a fresh reminder at the
    // exact moment the screen is about to lock.
    if (elapsed >= schedule.continuousLockMs) {
      this.startBlackout();
      return;
    }

    // Distance reminder: every 30 minutes (30 seconds in demo mode).
    const distanceBucket = reminderBucket(elapsed, schedule.distanceReminderMs);
    if (distanceBucket > this.distanceReminderBucket) {
      this.distanceReminderBucket = distanceBucket;
      await this.sendReminder('distance');
    }

    // Break reminder: every 60 minutes (60 seconds in demo mode).
    const breakBucket = reminderBucket(elapsed, schedule.breakReminderMs);
    if (breakBucket > this.breakReminderBucket) {
      this.breakReminderBucket = breakBucket;
      await this.sendReminder('break');
    }
  }

  private startBlackout(): void {
    if (this.isBlackoutActive) return;
    this.bankElapsed();
    this.isBlackoutActive = true;

    const duration = getReminderSchedule(this.isDemoMode).restMs;
    this.currentDeadline = Date.now() + duration;

    void this.persist().catch(() => undefined);
    console.log('[EnforcedBreakService] Blackout started for', duration / 1000, 's');
    void this.presentBlackoutOverlay(Math.round(duration / 1000));
    this.scheduleBlackoutEnd(duration);
  }

  /**
   * Prefer the native non-dismissible ScreenLockView overlay on Android so
   * Demo Mode and Normal Mode use the exact same unswipeable red overlay in
   * both foreground and background. Fall back to the React Native modal when
   * overlay permission has not been granted (or on iOS/web).
   */
  private async presentBlackoutOverlay(durationSeconds: number): Promise<void> {
    if (Platform.OS === 'android') {
      const handledNatively = await NativeScreenTrackingService.triggerEnforcedRest(
        Math.max(1, Math.round(durationSeconds)),
      );
      if (handledNatively) {
        return;
      }
    }
    this.notifyBlackoutRequired();
  }

  private scheduleBlackoutEnd(delayMs: number): void {
    if (this.blackoutTimerId !== null) {
      clearTimeout(this.blackoutTimerId);
    }
    this.blackoutTimerId = setTimeout(() => {
      void this.finishBlackout();
    }, Math.max(500, delayMs));
  }

  private async finishBlackout(): Promise<void> {
    if (!this.isBlackoutActive) return;
    if (this.blackoutTimerId !== null) {
      clearTimeout(this.blackoutTimerId);
      this.blackoutTimerId = null;
    }

    this.isBlackoutActive = false;
    this.currentDeadline = 0;
    this.warningsSent = 0;
    this.distanceReminderBucket = 0;
    this.breakReminderBucket = 0;
    this.accumulatedMs = 0;
    this.pausedAt = null;
    this.activeSince = this.isRunning ? Date.now() : null;

    await this.persist().catch(() => undefined);
    console.log('[EnforcedBreakService] Blackout finished - usage clock reset.');
    this.notifyBlackoutEnd();
  }

  private notifyBlackoutRequired(): void {
    this.blackoutRequiredCallbacks.forEach(cb => {
      try {
        cb();
      } catch (error) {
        console.warn('[EnforcedBreakService] blackoutRequired callback failed:', error);
      }
    });
  }

  private notifyBlackoutEnd(): void {
    this.blackoutEndCallbacks.forEach(cb => {
      try {
        cb();
      } catch (error) {
        console.warn('[EnforcedBreakService] blackoutEnd callback failed:', error);
      }
    });
  }

  private async persist(): Promise<void> {
    await AsyncStorage.multiSet([
      [KEY_ACCUMULATED, String(Math.round(this.accumulatedMs))],
      [KEY_DEADLINE, String(this.currentDeadline)],
      [KEY_WARNINGS, String(this.warningsSent)],
      [KEY_DEMO_MODE, this.isDemoMode ? 'true' : 'false'],
      [KEY_SESSION_UID, this.sessionUid ?? ''],
    ]);
  }

  private async restoreState(uid: string): Promise<void> {
    try {
      const entries = await AsyncStorage.multiGet([
        KEY_SESSION_UID,
        KEY_DEADLINE,
      ]);
      const map = Object.fromEntries(entries);
      const storedUid = map[KEY_SESSION_UID] ?? '';

      // A new app process always starts a fresh continuous-use window. Only an
      // unfinished enforced rest survives a restart, so signing in can never
      // inherit yesterday's usage clock or a forgotten demo mode.
      this.accumulatedMs = 0;
      this.warningsSent = 0;
      this.distanceReminderBucket = 0;
      this.breakReminderBucket = 0;
      this.isDemoMode = false;
      this.pausedAt = null;

      if (storedUid && storedUid !== uid) {
        // A different account used this device: never inherit their rest.
        this.currentDeadline = 0;
        this.isBlackoutActive = false;
        await this.persist().catch(() => undefined);
        return;
      }

      const deadline = Number(map[KEY_DEADLINE] ?? 0) || 0;
      if (isBlackoutPending(deadline, Date.now())) {
        // The user was mid-rest when the app was killed. Keep enforcing it.
        this.currentDeadline = deadline;
        this.isBlackoutActive = true;
      } else {
        this.currentDeadline = 0;
        this.isBlackoutActive = false;
      }

      // Do not let a persisted demo flag silently shorten the next session.
      await AsyncStorage.removeItem(KEY_DEMO_MODE).catch(() => undefined);
      await this.persist().catch(() => undefined);
    } catch (error) {
      console.warn('[EnforcedBreakService] Failed to restore state:', error);
      this.accumulatedMs = 0;
      this.warningsSent = 0;
      this.distanceReminderBucket = 0;
      this.breakReminderBucket = 0;
      this.currentDeadline = 0;
      this.isBlackoutActive = false;
      this.isDemoMode = false;
      this.pausedAt = null;
    }
  }

  private async sendReminder(kind: 'distance' | 'break'): Promise<boolean> {
    const schedule = getReminderSchedule(this.isDemoMode);
    const intervalMs =
      kind === 'distance' ? schedule.distanceReminderMs : schedule.breakReminderMs;
    const scaleLabel = this.isDemoMode
      ? `${Math.round(intervalMs / 1000)} seconds`
      : `${Math.round(intervalMs / 60_000)} minutes`;

    const title = kind === 'distance' ? 'Distance check' : 'Time for an eye break';
    const body =
      kind === 'distance'
        ? this.isDemoMode
          ? `Demo mode: ${scaleLabel} of use. Hold the phone at least 35 cm away and blink.`
          : `You have been using the screen for ${scaleLabel}. Hold the phone at least 35 cm away and blink.`
        : this.isDemoMode
          ? `Demo mode: ${scaleLabel} of use. Look 20 feet away for 20 seconds. The screen locks after 2 minutes.`
          : `You have been using the screen for ${scaleLabel}. Look 20 feet away for 20 seconds or start a guided break.`;

    try {
      await Notifications.scheduleNotificationAsync({
        content: {
          title,
          body,
          data: { type: 'eye_reminder', kind },
          sound: true,
        },
        trigger: null,
      });
      return true;
    } catch (error) {
      console.warn('[EnforcedBreakService] Failed to schedule reminder:', error);
      return false;
    }
  }

  private async setupNotificationChannel(): Promise<void> {
    if (Platform.OS !== 'android') return;
    try {
      await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
        name: 'VisionGuard Enforced Break',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 300, 300, 300],
        lightColor: '#DC2626',
      });
    } catch (error) {
      console.warn('[EnforcedBreakService] Could not set notification channel:', error);
    }
  }
}

const EnforcedBreakService = new EnforcedBreakServiceImpl();
export default EnforcedBreakService;
