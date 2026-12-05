/**
 * MonitoringContext.tsx
 *
 * Connects the React Native UI to the native background monitoring service.
 *
 *  - Polls `getMonitoringSnapshot()` every 1.5 s while the app is foregrounded,
 *    so distance / blink / fatigue / redness update in real time.
 *  - Feeds a throttled sample into EyeHealthHistoryService (aggregated per day).
 *  - Automatically starts the foreground camera service after login once the
 *    user has granted "Display over other apps" and camera access.
 *  - Pauses polling while the app is backgrounded to save battery.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, AppStateStatus, Platform } from 'react-native';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../firebase/firebaseConfig';
import { useScreenTime } from './ScreenTimeContext';
import EyeHealthHistoryService from '../services/EyeHealthHistoryService';
import VisionGuardOverlayService, {
  MonitoringSnapshot,
} from '../services/VisionGuardOverlayService';

const POLL_INTERVAL_MS = 1_500;
const HISTORY_SAMPLE_INTERVAL_MS = 5_000;

interface MonitoringContextValue {
  snapshot: MonitoringSnapshot | null;
  /** True when a reading arrived within the last 10 seconds. */
  live: boolean;
  serviceActive: boolean;
  overlayGranted: boolean;
  cameraGranted: boolean;
  isStarting: boolean;
  error: string | null;
  startMonitoring: () => Promise<void>;
  stopMonitoring: () => Promise<void>;
  refresh: () => Promise<void>;
  openOverlaySettings: () => Promise<void>;
}

const MonitoringContext = createContext<MonitoringContextValue | undefined>(undefined);

export function MonitoringProvider({ children }: { children: React.ReactNode }) {
  const { screenTimeSeconds } = useScreenTime();

  const [snapshot, setSnapshot] = useState<MonitoringSnapshot | null>(null);
  const [serviceActive, setServiceActive] = useState(false);
  const [overlayGranted, setOverlayGranted] = useState(false);
  const [cameraGranted, setCameraGranted] = useState(true);
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [appActive, setAppActive] = useState(true);
  const [uid, setUid] = useState<string | null>(auth.currentUser?.uid ?? null);

  const lastHistorySampleRef = useRef(0);
  const screenTimeRef = useRef(screenTimeSeconds);
  const startingRef = useRef(false);

  useEffect(() => {
    screenTimeRef.current = screenTimeSeconds;
  }, [screenTimeSeconds]);

  // ── Auth changes drive the history store ────────────────────────────────
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, user => {
      setUid(user?.uid ?? null);
      void EyeHealthHistoryService.setUser(user?.uid ?? null);
      if (!user) {
        setSnapshot(null);
        setServiceActive(false);
      }
    });
    return unsubscribe;
  }, []);

  // ── Foreground state ────────────────────────────────────────────────────
  useEffect(() => {
    const onChange = (state: AppStateStatus) => {
      setAppActive(state === 'active');
      if (state !== 'active') {
        void EyeHealthHistoryService.flush();
      }
    };
    const sub = AppState.addEventListener('change', onChange);
    return () => sub.remove();
  }, []);

  const refreshPermissions = useCallback(async () => {
    if (Platform.OS !== 'android') {
      setOverlayGranted(false);
      setCameraGranted(true);
      return;
    }
    const [overlay, camera] = await Promise.all([
      VisionGuardOverlayService.hasOverlayPermission(),
      VisionGuardOverlayService.hasCameraPermission(),
    ]);
    setOverlayGranted(overlay);
    setCameraGranted(camera);
  }, []);

  const refresh = useCallback(async () => {
    await refreshPermissions();
    if (Platform.OS !== 'android') return;
    try {
      const latest = await VisionGuardOverlayService.getMonitoringSnapshot();
      if (latest) {
        setSnapshot(latest);
        setServiceActive(Boolean(latest.serviceActive));
      } else {
        setServiceActive(await VisionGuardOverlayService.isServiceActive());
      }
    } catch {
      // Non-critical: the service may not have started yet.
    }
  }, [refreshPermissions]);

  const startMonitoring = useCallback(async () => {
    if (Platform.OS !== 'android' || startingRef.current) return;
    startingRef.current = true;
    setIsStarting(true);
    setError(null);
    try {
      const overlay = await VisionGuardOverlayService.hasOverlayPermission();
      setOverlayGranted(overlay);
      if (!overlay) {
        setError(
          'Allow "Display over other apps" so VisionGuard can keep monitoring while you use other apps.',
        );
        await VisionGuardOverlayService.openOverlaySettings();
        return;
      }

      const camera = await VisionGuardOverlayService.hasCameraPermission();
      setCameraGranted(camera);
      if (!camera) {
        setError('Camera access is required for distance, blink and redness monitoring.');
        return;
      }

      const already = await VisionGuardOverlayService.isServiceActive();
      if (already) {
        setServiceActive(true);
        await refresh();
        return;
      }

      await VisionGuardOverlayService.startOverlayService();
      setServiceActive(true);
      await refresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      setServiceActive(false);
    } finally {
      startingRef.current = false;
      setIsStarting(false);
    }
  }, [refresh]);

  const stopMonitoring = useCallback(async () => {
    try {
      await VisionGuardOverlayService.stopOverlayService();
      setServiceActive(false);
      setSnapshot(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const openOverlaySettings = useCallback(async () => {
    await VisionGuardOverlayService.openOverlaySettings();
  }, []);

  // ── Polling loop ────────────────────────────────────────────────────────
  useEffect(() => {
    if (Platform.OS !== 'android' || !uid || !appActive) return;

    let cancelled = false;

    const poll = async () => {
      if (cancelled) return;
      try {
        const latest = await VisionGuardOverlayService.getMonitoringSnapshot();
        if (cancelled) return;

        if (latest) {
          setSnapshot(latest);
          setServiceActive(Boolean(latest.serviceActive));

          const now = Date.now();
          if (
            latest.serviceActive &&
            now - lastHistorySampleRef.current >= HISTORY_SAMPLE_INTERVAL_MS
          ) {
            lastHistorySampleRef.current = now;
            EyeHealthHistoryService.recordSample(
              {
                distanceCm: latest.distanceCm,
                blinkRate: latest.blinkRate,
                fatigueScore: latest.fatigueScore,
                rednessIndex: latest.rednessIndex,
                drowsyEvents: latest.drowsyEvents,
                facePresent: latest.facePresent,
                confidence: latest.confidence,
                distanceConfidence: latest.distanceConfidence,
                perclos: latest.perclos,
                blinkQuality: latest.blinkQuality,
              },
              screenTimeRef.current,
            );
          }
        } else {
          setServiceActive(await VisionGuardOverlayService.isServiceActive());
        }
      } catch {
        // Keep polling; transient native errors are expected during startup.
      }
    };

    void poll();
    const interval = setInterval(poll, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [uid, appActive]);

  // ── Permission check + auto-start after login ───────────────────────────
  // Re-checked every time the app returns to the foreground so granting
  // "Display over other apps" in system settings starts monitoring without
  // another tap.
  useEffect(() => {
    if (Platform.OS !== 'android' || !uid || !appActive) return;

    let cancelled = false;

    const bootstrap = async () => {
      await refreshPermissions();
      const [overlay, camera, already] = await Promise.all([
        VisionGuardOverlayService.hasOverlayPermission(),
        VisionGuardOverlayService.hasCameraPermission(),
        VisionGuardOverlayService.isServiceActive(),
      ]);
      if (cancelled) return;

      if (overlay && camera && !already) {
        await startMonitoring();
      } else if (already) {
        setServiceActive(true);
        await refresh();
      }
    };

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [uid, appActive, refreshPermissions, refresh, startMonitoring]);

  const live = useMemo(() => {
    if (!snapshot?.serviceActive || snapshot.updatedAt <= 0) return false;
    return Date.now() - snapshot.updatedAt < 10_000;
  }, [snapshot]);

  const value = useMemo<MonitoringContextValue>(
    () => ({
      snapshot,
      live,
      serviceActive,
      overlayGranted,
      cameraGranted,
      isStarting,
      error,
      startMonitoring,
      stopMonitoring,
      refresh,
      openOverlaySettings,
    }),
    [
      snapshot,
      live,
      serviceActive,
      overlayGranted,
      cameraGranted,
      isStarting,
      error,
      startMonitoring,
      stopMonitoring,
      refresh,
      openOverlaySettings,
    ],
  );

  return <MonitoringContext.Provider value={value}>{children}</MonitoringContext.Provider>;
}

export function useMonitoring(): MonitoringContextValue {
  const ctx = useContext(MonitoringContext);
  if (!ctx) {
    throw new Error('useMonitoring must be used inside <MonitoringProvider>');
  }
  return ctx;
}
