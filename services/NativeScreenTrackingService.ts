import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules } from 'react-native';

const { ScreenTimeTracker, UsageStatsModule } = NativeModules as {
  ScreenTimeTracker?: {
    startTracking: () => Promise<boolean>;
    stopTracking: () => Promise<boolean>;
    getTodayScreenTime: () => Promise<number>; // seconds
    setTodayScreenTime: (seconds: number) => Promise<boolean>; // Set from Firestore
    clearTodayScreenTime: () => Promise<boolean>;
    isServiceRunning: () => Promise<boolean>;
    isIgnoringBatteryOptimizations?: () => Promise<boolean>;
    requestIgnoreBatteryOptimizations?: () => Promise<boolean>;
    setEnforcedBreakArmed?: (enabled: boolean) => Promise<boolean>;
    getContinuousUseSeconds?: () => Promise<number>;
    setEnforcedBreakDemoMode?: (enabled: boolean) => Promise<boolean>;
    getEnforcedBreakDemoMode?: () => Promise<boolean>;
    setParentalLimit?: (enabled: boolean, hours: number) => Promise<boolean>;
    setParentalLock?: (locked: boolean, allowToday: boolean) => Promise<boolean>;
    getParentalStatus?: () => Promise<ParentalStatus>;
    triggerEnforcedRest?: (durationSeconds: number) => Promise<boolean>;
    setNetworkPaused?: (paused: boolean) => Promise<boolean>;
    setSyncCredentials?: (
      uid: string | null,
      apiKey: string | null,
      refreshToken: string | null,
      idToken: string | null,
    ) => Promise<boolean>;
  };
  UsageStatsModule?: {
    hasUsagePermission: () => Promise<boolean>;
    requestUsagePermission: () => Promise<boolean>;
  };
};

const JS_CACHE_PREFIX = 'screenTime_';
let jsTracking = false;
let jsSeconds = 0;
let jsTimer: ReturnType<typeof setInterval> | null = null;

function todayStorageKey(): string {
  const d = new Date();
  return `${JS_CACHE_PREFIX}${d.toDateString()}`;
}

async function loadJsSeconds(): Promise<number> {
  try {
    const v = await AsyncStorage.getItem(todayStorageKey());
    return v ? Number(v) || 0 : 0;
  } catch {
    return 0;
  }
}

async function saveJsSeconds(value: number): Promise<void> {
  try {
    await AsyncStorage.setItem(todayStorageKey(), String(value));
  } catch {
    // ignore
  }
}

function ensureJsTimer() {
  if (jsTimer) return;
  jsTimer = setInterval(async () => {
    if (!jsTracking) return;
    jsSeconds += 1; // increment per second for UI responsiveness
    await saveJsSeconds(jsSeconds);
  }, 1000);
}

function clearJsTimer() {
  if (jsTimer) {
    clearInterval(jsTimer);
    jsTimer = null;
  }
}

export interface ScreenTrackingStatus {
  isTracking: boolean;
  totalSeconds: number;
  hasUsageAccess: boolean;
  isIgnoringBatteryOpt: boolean;
}

export interface ParentalStatus {
  limitEnabled: boolean;
  limitHours: number;
  locked: boolean;
  lockSource: '' | 'guardian' | 'limit';
}

export interface UploadTickPayload {
  totalSeconds: number;
  date: string; // e.g. 2025-01-17
}

// Simple internal event emitter using RN side timers rather than native events
const uploadListeners = new Set<(data: UploadTickPayload) => void>();
let uploadInterval: ReturnType<typeof setInterval> | null = null;

function ensureUploadInterval() {
  if (uploadInterval) return;
  uploadInterval = setInterval(async () => {
    try {
      const status = await NativeScreenTrackingService.getStatus();
      const today = new Date();
      const dateKey = today.toISOString().slice(0, 10); // YYYY-MM-DD
      const payload: UploadTickPayload = {
        totalSeconds: status.totalSeconds,
        date: dateKey,
      };
      uploadListeners.forEach((listener) => listener(payload));
    } catch (e) {
      // Swallow errors to avoid breaking the interval
      console.warn('NativeScreenTrackingService onUploadTick error', e);
    }
  }, 1 * 60 * 1000); // 1 minute
}

function clearUploadIntervalIfNeeded() {
  if (uploadListeners.size === 0 && uploadInterval) {
    clearInterval(uploadInterval);
    uploadInterval = null;
  }
}

export const NativeScreenTrackingService = {
  async startTracking(): Promise<boolean> {
    // Native path
    if (ScreenTimeTracker) {
      try {
        const started = await ScreenTimeTracker.startTracking();
        return !!started;
      } catch (e) {
        console.error('Failed to start native screen tracking', e);
        // fallthrough to JS fallback
      }
    }
    // JS fallback
    try {
      jsSeconds = await loadJsSeconds();
      jsTracking = true;
      ensureJsTimer();
      return true;
    } catch {
      return false;
    }
  },

  async stopTracking(): Promise<boolean> {
    // Native path if available
    if (ScreenTimeTracker) {
      try {
        const stopped = await ScreenTimeTracker.stopTracking();
        return !!stopped;
      } catch (e) {
        console.error('Failed to stop native screen tracking', e);
        // fallthrough to JS fallback
      }
    }
    // JS fallback
    jsTracking = false;
    clearJsTimer();
    return true;
  },

  async clearTodayScreenTime(): Promise<boolean> {
    if (!ScreenTimeTracker) {
      // JS fallback: reset local seconds and storage
      jsSeconds = 0;
      await saveJsSeconds(0);
      return true;
    }
    try {
      const cleared = await ScreenTimeTracker.clearTodayScreenTime();
      return !!cleared;
    } catch (e) {
      console.error('Failed to clear screen time', e);
      return false;
    }
  },

  /**
   * Arm the native 2-hour continuous-use lock after sign-in, and disarm it on
   * sign-out. This prevents the boot-started service from locking the login
   * screen or carrying a previous user's usage into a new session.
   */
  async setEnforcedBreakArmed(enabled: boolean): Promise<boolean> {
    if (!ScreenTimeTracker?.setEnforcedBreakArmed) return false;
    try {
      const result = await ScreenTimeTracker.setEnforcedBreakArmed(enabled);
      return !!result;
    } catch (e) {
      console.error('Failed to set enforced break state', e);
      return false;
    }
  },

  async getContinuousUseSeconds(): Promise<number> {
    if (!ScreenTimeTracker?.getContinuousUseSeconds) return 0;
    try {
      const seconds = await ScreenTimeTracker.getContinuousUseSeconds();
      return typeof seconds === 'number' ? seconds : 0;
    } catch {
      return 0;
    }
  },

  /** Keep the native 2h/5min lock in sync with the demo toggle. */
  async setEnforcedBreakDemoMode(enabled: boolean): Promise<boolean> {
    if (!ScreenTimeTracker?.setEnforcedBreakDemoMode) return false;
    try {
      return Boolean(await ScreenTimeTracker.setEnforcedBreakDemoMode(enabled));
    } catch (e) {
      console.error('Failed to set native demo mode', e);
      return false;
    }
  },

  async getEnforcedBreakDemoMode(): Promise<boolean> {
    if (!ScreenTimeTracker?.getEnforcedBreakDemoMode) return false;
    try {
      return Boolean(await ScreenTimeTracker.getEnforcedBreakDemoMode());
    } catch {
      return false;
    }
  },

  /** Mirror the guardian's daily limit into the native service. */
  async setParentalLimit(enabled: boolean, hours: number): Promise<boolean> {
    if (!ScreenTimeTracker?.setParentalLimit) return false;
    try {
      return Boolean(await ScreenTimeTracker.setParentalLimit(enabled, hours));
    } catch (e) {
      console.error('Failed to set parental limit', e);
      return false;
    }
  },

  /** Apply or clear the guardian's device lock. */
  async setParentalLock(locked: boolean, allowToday = true): Promise<boolean> {
    if (!ScreenTimeTracker?.setParentalLock) return false;
    try {
      return Boolean(await ScreenTimeTracker.setParentalLock(locked, allowToday));
    } catch (e) {
      console.error('Failed to set parental lock', e);
      return false;
    }
  },

  async getParentalStatus(): Promise<ParentalStatus> {
    if (!ScreenTimeTracker?.getParentalStatus) {
      return { limitEnabled: false, limitHours: 8, locked: false, lockSource: '' };
    }
    try {
      return await ScreenTimeTracker.getParentalStatus();
    } catch {
      return { limitEnabled: false, limitHours: 8, locked: false, lockSource: '' };
    }
  },

  /**
   * Show the unswipeable native overlay (ScreenLockView) for enforced rests
   * so foreground and background breaks share the exact same non-dismissible UI.
   */
  async triggerEnforcedRest(durationSeconds: number): Promise<boolean> {
    if (!ScreenTimeTracker?.triggerEnforcedRest) return false;
    try {
      return Boolean(await ScreenTimeTracker.triggerEnforcedRest(durationSeconds));
    } catch {
      return false;
    }
  },

  async setNetworkPaused(paused: boolean): Promise<boolean> {
    if (!ScreenTimeTracker?.setNetworkPaused) return false;
    try {
      return Boolean(await ScreenTimeTracker.setNetworkPaused(paused));
    } catch {
      return false;
    }
  },

  async setSyncCredentials(
    uid: string | null,
    apiKey: string | null,
    refreshToken: string | null,
    idToken: string | null = null,
  ): Promise<boolean> {
    if (!ScreenTimeTracker?.setSyncCredentials) return false;
    try {
      return Boolean(await ScreenTimeTracker.setSyncCredentials(uid, apiKey, refreshToken, idToken));
    } catch {
      return false;
    }
  },

  async getStatus(): Promise<ScreenTrackingStatus> {
    try {
      if (!ScreenTimeTracker) {
        // JS fallback status
        if (!jsTracking && jsSeconds === 0) {
          // lazy load stored seconds for today
          try {
            jsSeconds = await loadJsSeconds();
          } catch (error) {
            console.error('❌ Error loading JS seconds:', error);
            jsSeconds = 0;
          }
        }
        const hasUsageAccess = await (UsageStatsModule?.hasUsagePermission?.().catch(() => false) ?? Promise.resolve(false));
        return {
          isTracking: jsTracking,
          totalSeconds: jsSeconds,
          hasUsageAccess: !!hasUsageAccess,
          // Battery optimization is irrelevant in JS fallback; report true to avoid prompting
          isIgnoringBatteryOpt: true,
        };
      }

      const [isTracking, totalSecondsRaw, hasUsageAccess, isIgnoringBatteryOpt] = await Promise.all([
        ScreenTimeTracker.isServiceRunning().catch(() => false),
        ScreenTimeTracker.getTodayScreenTime().catch(() => 0),
        UsageStatsModule?.hasUsagePermission?.().catch(() => false) ?? Promise.resolve(false),
        ScreenTimeTracker.isIgnoringBatteryOptimizations?.().catch(() => false) ?? Promise.resolve(true),
      ]);

      const totalSeconds = typeof totalSecondsRaw === 'number' ? totalSecondsRaw : 0;

      return {
        isTracking,
        totalSeconds,
        hasUsageAccess: !!hasUsageAccess,
        isIgnoringBatteryOpt: !!isIgnoringBatteryOpt,
      };
    } catch (error) {
      console.error('❌ Critical error in getStatus():', error);
      // Return safe defaults to prevent app crash
      return {
        isTracking: false,
        totalSeconds: 0,
        hasUsageAccess: false,
        isIgnoringBatteryOpt: true,
      };
    }
  },

  async openUsageAccessSettings(): Promise<boolean> {
    try {
      if (!UsageStatsModule?.requestUsagePermission) {
        console.warn('⚠️ UsageStatsModule.requestUsagePermission not available');
        return false;
      }
      return await UsageStatsModule.requestUsagePermission();
    } catch (e) {
      console.error('❌ Error opening usage access settings:', e);
      return false;
    }
  },

  async requestIgnoreBatteryOptimizations(): Promise<boolean> {
    try {
      if (!ScreenTimeTracker?.requestIgnoreBatteryOptimizations) return false;
      return await ScreenTimeTracker.requestIgnoreBatteryOptimizations();
    } catch (e) {
      console.error('Failed to request ignore battery optimizations', e);
      return false;
    }
  },

  onUploadTick(callback: (data: UploadTickPayload) => void): () => void {
    uploadListeners.add(callback);
    ensureUploadInterval();

    // Fire immediately once with current status so UI has data
    this.getStatus()
      .then((status) => {
        const today = new Date();
        const dateKey = today.toISOString().slice(0, 10);
        callback({ totalSeconds: status.totalSeconds, date: dateKey });
      })
      .catch(() => { });

    return () => {
      uploadListeners.delete(callback);
      clearUploadIntervalIfNeeded();
    };
  },

  formatTime(totalSeconds: number): string {
    if (!totalSeconds || totalSeconds <= 0) {
      return '0m';
    }
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    if (hours === 0) {
      return `${minutes}m`;
    }
    return `${hours}h ${minutes}m`;
  },
};

export default NativeScreenTrackingService;
