/**
 * EyeHealthHistoryService.ts
 *
 * Local-first daily history for the live monitoring data. Every few seconds the
 * MonitoringContext feeds a snapshot in; this service aggregates it into one
 * record per calendar day. The records power:
 *
 *  - the live "today" card on Home
 *  - the weekly / monthly / specific-date report screens
 *  - the parent dashboard summary (via a best-effort Firestore mirror)
 *
 * The store lives in AsyncStorage so reports work offline and immediately after
 * install. Firestore writes are best-effort and never block the UI.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase/firebaseConfig';
import {
  computeHealthScore,
  emptyDailyMetrics,
  isDistanceReadingUsable,
  isFaceReadingUsable,
  localDateKey,
  parseDateKey,
  summarizeDay,
} from '../utils/eyeHealthMetrics';
import type { DailyMetrics, DaySummary } from '../utils/eyeHealthMetrics';

// Re-exported so existing report/parent screens keep their import path.
export type { DailyMetrics, DaySummary } from '../utils/eyeHealthMetrics';
export { computeHealthScore, localDateKey, parseDateKey } from '../utils/eyeHealthMetrics';

const STORAGE_PREFIX = '@visionguard:eye_history:v1';
const PERSIST_DELAY_MS = 8_000;
const FIRESTORE_SYNC_INTERVAL_MS = 60_000;

export interface HistorySnapshotSample {
  distanceCm: number;
  blinkRate: number;
  fatigueScore: number;
  rednessIndex: number;
  drowsyEvents: number;
  /** True when the native service currently sees a usable face. */
  facePresent?: boolean;
  /** Overall face-detection confidence (0-1). */
  confidence?: number;
  /** Confidence of the last distance estimate (0-1). */
  distanceConfidence?: number;
  /** Time-weighted PERCLOS over the last minute (0-1). */
  perclos?: number;
  /** Fraction of complete blinks in the rolling window (0-1). */
  blinkQuality?: number;
}

type Listener = () => void;

interface StoredHistory {
  days: Record<string, DailyMetrics>;
}

class EyeHealthHistoryServiceImpl {
  private uid: string | null = null;
  private store: StoredHistory = { days: {} };
  private loaded = false;
  private listeners = new Set<Listener>();
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private lastFirestoreSync = 0;
  private wasTooClose = false;

  /** Switch the active user. Loads their history from disk. */
  async setUser(uid: string | null): Promise<void> {
    if (this.uid === uid && this.loaded) return;
    await this.flush();
    this.uid = uid;
    this.loaded = false;
    this.store = { days: {} };
    this.wasTooClose = false;

    if (!uid) {
      this.loaded = true;
      this.notify();
      return;
    }

    try {
      const raw = await AsyncStorage.getItem(`${STORAGE_PREFIX}:${uid}`);
      if (raw) {
        const parsed = JSON.parse(raw) as StoredHistory;
        if (parsed && parsed.days && typeof parsed.days === 'object') {
          this.store = { days: parsed.days };
        }
      }
    } catch (error) {
      console.warn('[EyeHealthHistory] Failed to load history:', error);
    } finally {
      this.loaded = true;
      this.notify();
    }
  }

  get activeUserId(): string | null {
    return this.uid;
  }

  /**
   * Feed a live monitoring snapshot into today's aggregate.
   * Invalid readings (-1 / 0) are ignored so a covered camera cannot skew data.
   */
  recordSample(sample: HistorySnapshotSample, screenTimeSec: number): void {
    if (!this.uid) return;

    const key = localDateKey();
    const day = this.store.days[key] ?? emptyDailyMetrics(key);

    // Screen time is a running total for the day.
    if (Number.isFinite(screenTimeSec) && screenTimeSec > 0) {
      day.screenTimeSec = Math.max(day.screenTimeSec, Math.round(screenTimeSec));
    }

    // A covered camera, a face turned away, or a phone lying face-down must not
    // be recorded as "the user had a 12 cm viewing distance". Only accept
    // physiological readings when the native detector is confident.
    const faceUsable = isFaceReadingUsable(sample);
    const distanceUsable = isDistanceReadingUsable(sample);

    if (faceUsable && sample.blinkRate > 0) {
      day.blinkRateSum += sample.blinkRate;
      day.blinkRateCount += 1;
    }

    if (distanceUsable && sample.distanceCm > 0) {
      day.distanceSum += sample.distanceCm;
      day.distanceCount += 1;

      const tooClose = sample.distanceCm < 35;
      if (tooClose && !this.wasTooClose) {
        day.distanceViolations += 1;
      }
      this.wasTooClose = tooClose;
    } else {
      this.wasTooClose = false;
    }

    // The fatigue model blends screen exposure with measured signals, so its
    // score is still valid when the face is briefly out of frame.
    if (sample.fatigueScore >= 0) {
      day.fatigueSum += sample.fatigueScore;
      day.fatigueCount += 1;
    }

    if (faceUsable && Number.isFinite(sample.rednessIndex)) {
      day.rednessSum += sample.rednessIndex;
      day.rednessCount += 1;
    }

    if (sample.drowsyEvents >= 0) {
      // The native counter is cumulative for the service session.
      day.drowsyEvents = Math.max(day.drowsyEvents, sample.drowsyEvents);
    }

    day.updatedAt = Date.now();
    this.store.days[key] = day;
    this.schedulePersist();
    this.maybeSyncToFirestore(key);
    this.notify();
  }

  /** Increment today's completed-rest counter. */
  recordBreak(): void {
    if (!this.uid) return;
    const key = localDateKey();
    const day = this.store.days[key] ?? emptyDailyMetrics(key);
    day.breaks += 1;
    day.updatedAt = Date.now();
    this.store.days[key] = day;
    void this.persistNow();
    this.notify();
  }

  /** Increment today's completed-exercise counter. */
  recordExercise(): void {
    if (!this.uid) return;
    const key = localDateKey();
    const day = this.store.days[key] ?? emptyDailyMetrics(key);
    day.exercises += 1;
    day.updatedAt = Date.now();
    this.store.days[key] = day;
    void this.persistNow();
    this.notify();
  }

  /** Summary for one specific date. */
  async getDay(date: Date | string): Promise<DaySummary> {
    const key = typeof date === 'string' ? date : localDateKey(date);
    const day = this.store.days[key] ? { ...this.store.days[key] } : emptyDailyMetrics(key);
    await this.mergeLegacyScreenTime(day);
    return summarizeDay(day);
  }

  /** Summaries for `count` consecutive days ending on `endDate` (inclusive). */
  async getRange(endDate: Date, count: number): Promise<DaySummary[]> {
    const summaries: DaySummary[] = [];
    const end = new Date(endDate);
    end.setHours(0, 0, 0, 0);

    for (let i = count - 1; i >= 0; i -= 1) {
      const date = new Date(end);
      date.setDate(end.getDate() - i);
      summaries.push(await this.getDay(date));
    }
    return summaries;
  }

  /** All days in a calendar month (1st -> last day). */
  async getMonth(year: number, monthIndex: number): Promise<DaySummary[]> {
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const summaries: DaySummary[] = [];
    const now = new Date();
    for (let d = 1; d <= daysInMonth; d += 1) {
      const date = new Date(year, monthIndex, d);
      if (date > now) break;
      summaries.push(await this.getDay(date));
    }
    return summaries;
  }

  /** Today's live summary (recorded samples + legacy screen time). */
  async getToday(): Promise<DaySummary> {
    return this.getDay(new Date());
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async flush(): Promise<void> {
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    await this.persistNow();
  }

  private notify(): void {
    this.listeners.forEach(listener => {
      try {
        listener();
      } catch (error) {
        console.warn('[EyeHealthHistory] listener failed:', error);
      }
    });
  }

  private schedulePersist(): void {
    if (this.persistTimer !== null) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.persistNow();
    }, PERSIST_DELAY_MS);
  }

  private async persistNow(): Promise<void> {
    if (!this.uid || !this.loaded) return;
    try {
      await AsyncStorage.setItem(
        `${STORAGE_PREFIX}:${this.uid}`,
        JSON.stringify({ days: this.store.days }),
      );
    } catch (error) {
      console.warn('[EyeHealthHistory] Failed to persist history:', error);
    }
  }

  /**
   * Older versions wrote screen time to `screenTime_<uid>_<toDateString()>`.
   * Merge it so historical reports are not empty after upgrading.
   */
  private async mergeLegacyScreenTime(day: DailyMetrics): Promise<void> {
    if (!this.uid || day.screenTimeSec > 0) return;
    try {
      const key = `screenTime_${this.uid}_${parseDateKey(day.date).toDateString()}`;
      const raw = await AsyncStorage.getItem(key);
      if (raw) {
        const seconds = Number.parseInt(raw, 10);
        if (Number.isFinite(seconds) && seconds > 0) {
          day.screenTimeSec = seconds;
        }
      }
    } catch {
      // Non-critical.
    }
  }

  private maybeSyncToFirestore(dateKey: string): void {
    const now = Date.now();
    if (now - this.lastFirestoreSync < FIRESTORE_SYNC_INTERVAL_MS) return;
    this.lastFirestoreSync = now;

    const uid = this.uid;
    const day = this.store.days[dateKey];
    if (!uid || !day || auth.currentUser?.uid !== uid) return;

    const summary = summarizeDay(day);
    void setDoc(
      doc(db, 'eye_health_daily', `${uid}_${dateKey}`),
      {
        userId: uid,
        date: dateKey,
        screenTimeSec: summary.screenTimeSec,
        avgBlinkRate: Number(summary.avgBlinkRate.toFixed(1)),
        avgDistanceCm: Number(summary.avgDistanceCm.toFixed(1)),
        avgFatigue: Math.round(summary.avgFatigue),
        avgRedness: Number(summary.avgRedness.toFixed(3)),
        distanceViolations: summary.distanceViolations,
        drowsyEvents: summary.drowsyEvents,
        breaks: summary.breaks,
        exercises: summary.exercises,
        healthScore: summary.healthScore,
        updatedAt: new Date(),
      },
      { merge: true },
    ).catch(() => undefined);
  }
}

const EyeHealthHistoryService = new EyeHealthHistoryServiceImpl();
export default EyeHealthHistoryService;
