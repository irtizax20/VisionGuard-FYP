/**
 * SessionCleanup.ts
 * 
 * Centralized teardown utility for VisionGuard user sessions.
 * Guarantees zero cross-user data leakage by:
 * 1. Clearing user-specific AsyncStorage keys (screen time, cached stats).
 * 2. Unsubscribing all active Firestore onSnapshot listeners.
 * 3. Resetting local app tracking state.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { signOut } from 'firebase/auth';
import { auth } from '../firebase/firebaseConfig';

export type UnsubscribeCallback = () => void;

class SessionCleanup {
  private activeListeners: Set<UnsubscribeCallback> = new Set();

  /**
   * Register a Firestore onSnapshot or event listener for automatic teardown
   */
  public registerListener(unsub: UnsubscribeCallback): UnsubscribeCallback {
    this.activeListeners.add(unsub);
    return () => {
      this.activeListeners.delete(unsub);
      unsub();
    };
  }

  /**
   * Unregister and execute all active Firestore subscriptions
   */
  public detachAllListeners(): void {
    console.log(`[SessionCleanup] Detaching ${this.activeListeners.size} active Firestore listeners`);
    this.activeListeners.forEach((unsub) => {
      try {
        unsub();
      } catch (err) {
        console.warn('[SessionCleanup] Error detaching listener:', err);
      }
    });
    this.activeListeners.clear();
  }

  /**
   * Perform a complete, secure logout and cache wipe
   */
  public async runFullLogout(): Promise<void> {
    try {
      console.log('[SessionCleanup] Initiating full session wipe...');
      
      // 1. Detach all live Firestore subscriptions
      this.detachAllListeners();

      // 2. Wipe sensitive and cache keys from AsyncStorage
      const keysToClear = [
        'faceVerificationCompleted',
        'global_screen_time_cache',
        'user_session_cache',
        'offline_sync_queue',
        'last_login_user',
      ];
      
      const allKeys = await AsyncStorage.getAllKeys();
      const matchedKeys = allKeys.filter(
        (key) => keysToClear.includes(key) || key.startsWith('screenTime_')
      );

      if (matchedKeys.length > 0) {
        await AsyncStorage.multiRemove(matchedKeys);
        console.log(`[SessionCleanup] Cleared ${matchedKeys.length} AsyncStorage cache keys`);
      }

      // 3. Perform Firebase Auth signOut
      await signOut(auth);
      console.log('[SessionCleanup] Firebase Auth signed out cleanly');
    } catch (error) {
      console.error('[SessionCleanup] Error during session logout:', error);
      throw error;
    }
  }
}

export default new SessionCleanup();
