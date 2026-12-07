import { Slot } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { onAuthStateChanged, onIdTokenChanged, type User } from 'firebase/auth';
import React, { useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import BlackoutOverlay from '../components/BlackoutOverlay';
import ErrorBoundary from '../components/ErrorBoundary';
import NetworkPausedOverlay from '../components/NetworkPausedOverlay';
import { FIREBASE_CONFIG } from '../constants/config';
import { MonitoringProvider } from '../contexts/MonitoringContext';
import { RewardsProvider, useRewards } from '../contexts/RewardsContext';
import { ScreenTimeProvider } from '../contexts/ScreenTimeContext';
import { auth, db } from '../firebase/firebaseConfig';
import { applyFirestorePatches } from '../firebase/firestorePatch';
import { ThemeProvider } from '../hooks/ThemeContext';
import { useTheme } from '../hooks/useTheme';
import DeviceAdminService from '../services/DeviceAdminService';
import ActivityLogService from '../services/ActivityLogService';
import EnforcedBreakService from '../services/EnforcedBreakService';
import EyeHealthHistoryService from '../services/EyeHealthHistoryService';
import NativeScreenTrackingService from '../services/NativeScreenTrackingService';
import ServiceInitializer from '../services/ServiceInitializer';
import { initializeAndroidPermissions } from '../utils/AndroidPermissions';
import { doc, onSnapshot } from 'firebase/firestore';
import { router } from 'expo-router';

// Global error handlers to prevent app crashes
if (typeof (global as any).ErrorUtils !== 'undefined') {
  const originalHandler = (global as any).ErrorUtils.getGlobalHandler();
  (global as any).ErrorUtils.setGlobalHandler((error: Error, isFatal?: boolean) => {
    console.error('🚨 Global error caught:', error, 'Fatal:', isFatal);
    if (!isFatal) {
      return;
    }
    if (originalHandler) {
      originalHandler(error, isFatal);
    }
  });
}

// Catch unhandled promise rejections
if (typeof Promise !== 'undefined') {
  global.addEventListener?.('unhandledrejection', (event) => {
    console.error('🚨 Unhandled promise rejection:', event.reason);
    event.preventDefault();
  });
}

// Safely import background tasks (skip on Android 13+ where expo-background-fetch crashes)
try {
  const { Platform } = require('react-native');
  if (Platform.OS !== 'android' || Platform.Version < 33) {
    require('../services/BackgroundTasks');
    console.log('✅ BackgroundTasks imported');
  } else {
    console.log('📱 Android 13+ detected - Skipping BackgroundTasks (deprecated library)');
  }
} catch (error) {
  console.warn('⚠️ BackgroundTasks failed to import (non-critical):', error);
}

function ThemedApp() {
  const { colors, isDark } = useTheme();
  const { award } = useRewards();
  const [blackoutVisible, setBlackoutVisible] = useState(false);
  const [networkPaused, setNetworkPaused] = useState(false);
  const didAdminLockRef = useRef(false);
  const didRestLockRef = useRef(false);
  const parentalLockedRef = useRef(false);
  const networkPausedRef = useRef(false);
  const parentalLimitKeyRef = useRef('');

  // ── Enforced-break callbacks (registered once) ──────────────────────────
  useEffect(() => {
    const offRequired = EnforcedBreakService.onBlackoutRequired(() => {
      setBlackoutVisible(true);

      // If the user granted device-admin access, lock the phone for the rest.
      // This is the closest a normal Android app can get to an unskippable
      // break; a PIN can still unlock the phone, but the overlay will still be
      // waiting with the correct remaining time.
      if (!didRestLockRef.current) {
        didRestLockRef.current = true;
        void (async () => {
          try {
            if (await DeviceAdminService.isAdminActive()) {
              await DeviceAdminService.lockDevice();
            }
          } catch {
            // Non-critical: the in-app overlay still enforces the rest.
          }
        })();
      }
    });

    const offEnd = EnforcedBreakService.onBlackoutEnd(() => {
      setBlackoutVisible(false);
      didRestLockRef.current = false;
      // Completing a full enforced rest earns care points.
      void award('break');
      EyeHealthHistoryService.recordBreak();
      void ActivityLogService.log('general', 'Completed an enforced eye rest');
    });

    return () => {
      offRequired();
      offEnd();
    };
  }, [award]);

  // ── Services + auth + guardian lock ─────────────────────────────────────
  useEffect(() => {
    try {
      initializeAndroidPermissions();
    } catch (error) {
      console.error('❌ Permission initialization failed:', error);
    }

    try {
      applyFirestorePatches();
    } catch (error) {
      console.error('❌ Firestore patches failed:', error);
    }

    const serviceInitializer = ServiceInitializer.getInstance();

    const syncCredentialsForUser = async (user: User | null) => {
      if (!user) {
        await NativeScreenTrackingService.setSyncCredentials(null, null, null, null);
        return;
      }
      const apiKey = String(auth.app.options.apiKey ?? FIREBASE_CONFIG.apiKey ?? '');
      const refreshToken =
        user.refreshToken ||
        (user as unknown as { stsTokenManager?: { refreshToken?: string } }).stsTokenManager?.refreshToken ||
        '';
      let idToken = '';
      try {
        idToken = await user.getIdToken();
      } catch {
        idToken = '';
      }
      await NativeScreenTrackingService.setSyncCredentials(user.uid, apiKey, refreshToken, idToken);
    };

    const unsubscribeToken = onIdTokenChanged(auth, (user) => {
      void syncCredentialsForUser(user);
    });

    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      try {
        if (user) {
          // Drop any listener from a previous account before starting a new one.
          if ((global as any).unsubscribeLockListener) {
            (global as any).unsubscribeLockListener();
            (global as any).unsubscribeLockListener = null;
          }

          // Share credentials with native ScreenTimeService so remote parent
          // locks and connectivity pauses still sync when JS is backgrounded.
          await syncCredentialsForUser(user);

          const userDocRef = doc(db, 'user', user.uid);
          const unsubscribeLock = onSnapshot(userDocRef, (docSnap) => {
            if (docSnap.exists()) {
              const userData = docSnap.data();
              const nextNetworkPaused = Boolean(userData.networkPaused);
              setNetworkPaused(nextNetworkPaused);
              if (nextNetworkPaused !== networkPausedRef.current) {
                networkPausedRef.current = nextNetworkPaused;
                void NativeScreenTrackingService.setNetworkPaused(nextNetworkPaused);
              }

              // Mirror the guardian's daily limit into the native service so it
              // can enforce it even when this React Native process is killed.
              const limitEnabled = Boolean(userData.screenTimeLimitEnabled);
              const limitHours = Number(userData.screenTimeLimitHours) || 8;
              const limitKey = `${limitEnabled}:${limitHours}`;
              if (limitKey !== parentalLimitKeyRef.current) {
                parentalLimitKeyRef.current = limitKey;
                void NativeScreenTrackingService.setParentalLimit(limitEnabled, limitHours);
              }

              const locked = Boolean(userData.isLocked);
              if (locked) {
                console.log('🔒 Device locked by parent. Opening the lock screen.');
                if (!parentalLockedRef.current) {
                  parentalLockedRef.current = true;
                  void NativeScreenTrackingService.setParentalLock(true);
                }
                if (!didAdminLockRef.current) {
                  didAdminLockRef.current = true;
                  void DeviceAdminService.lockDevice();
                }
                router.replace('/lock-screen' as any);
              } else {
                if (parentalLockedRef.current) {
                  // Only clear on a true -> false transition, so a limit-driven
                  // native lock is not removed just because isLocked is false.
                  parentalLockedRef.current = false;
                  void NativeScreenTrackingService.setParentalLock(false, true);
                }
                didAdminLockRef.current = false;
              }
            }
          });

          (global as any).unsubscribeLockListener = unsubscribeLock;

          // Break tracking is auth-scoped. This is what prevents a stale timer
          // from locking the app immediately after login.
          await EnforcedBreakService.startForUser(user.uid);
          await EyeHealthHistoryService.setUser(user.uid);

          try {
            await serviceInitializer.initializeServices();
          } catch (error) {
            console.warn('Service initialization failed (non-critical):', error);
          }
        } else {
          setNetworkPaused(false);
          setBlackoutVisible(false);
          parentalLockedRef.current = false;
          networkPausedRef.current = false;
          parentalLimitKeyRef.current = '';
          await syncCredentialsForUser(null);
          try {
            if ((global as any).unsubscribeLockListener) {
              (global as any).unsubscribeLockListener();
              (global as any).unsubscribeLockListener = null;
            }
            serviceInitializer.reset();
            EnforcedBreakService.stopForUser();
            await EyeHealthHistoryService.flush();
            await EyeHealthHistoryService.setUser(null);
          } catch (error) {
            console.error('❌ Error resetting services:', error);
          }
        }
      } catch (error) {
        console.error('❌ Critical auth state change error:', error);
      }
    });

    // Pause/resume the continuous-usage clock with the app lifecycle.
    const appStateSub = AppState.addEventListener('change', async (state) => {
      if (state === 'active') {
        EnforcedBreakService.resume();
        await EnforcedBreakService.syncOnResume();

        if (auth.currentUser && !serviceInitializer.areServicesInitialized()) {
          try {
            await serviceInitializer.initializeServices();
          } catch {
            // Non-critical.
          }
        }
      } else {
        EnforcedBreakService.pause();
        await EyeHealthHistoryService.flush();
      }
    });

    return () => {
      unsubscribeToken();
      unsubscribeAuth();
      appStateSub.remove();
    };
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <StatusBar
        style={isDark ? 'light' : 'dark'}
        backgroundColor={colors.background}
        translucent={false}
      />
      <Slot />
      <BlackoutOverlay visible={blackoutVisible} />
      <NetworkPausedOverlay visible={networkPaused} />
    </View>
  );
}

export default function RootLayout() {
  return (
    <ErrorBoundary>
      <SafeAreaProvider>
        <ThemeProvider>
          <ErrorBoundary>
            <ScreenTimeProvider>
              <MonitoringProvider>
                <RewardsProvider>
                  <ThemedApp />
                </RewardsProvider>
              </MonitoringProvider>
            </ScreenTimeProvider>
          </ErrorBoundary>
        </ThemeProvider>
      </SafeAreaProvider>
    </ErrorBoundary>
  );
}
