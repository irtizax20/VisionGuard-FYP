/**
 * ActivityLogService.ts
 *
 * Writes short child-activity entries that the parent dashboard can read in
 * real time. Only linked child accounts write entries (a child document must
 * carry a parentUid), and the parent's feed queries by that same parentUid.
 *
 * Failures are best-effort: logging must never block an exercise, blink test
 * or rest break.
 */

import { addDoc, collection, doc, getDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../firebase/firebaseConfig';

export type ActivityLogType =
  | 'blink_test'
  | 'eye_exercise'
  | 'screen_time_limit'
  | 'device_locked'
  | 'general';

class ActivityLogService {
  async log(type: ActivityLogType, description: string): Promise<void> {
    const user = auth.currentUser;
    if (!user) return;

    try {
      const profile = await getDoc(doc(db, 'user', user.uid));
      const parentUid = profile.exists()
        ? String(profile.data().parentUid || '')
        : '';

      // Standalone adult accounts have no guardian feed.
      if (!parentUid) return;

      await addDoc(collection(db, 'activityLog'), {
        userId: user.uid,
        parentUid,
        type,
        description,
        timestamp: serverTimestamp(),
      });
    } catch (error) {
      console.warn('[ActivityLog] Could not write activity:', error);
    }
  }
}

export default new ActivityLogService();
