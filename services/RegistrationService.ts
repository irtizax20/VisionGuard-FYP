/**
 * RegistrationService.ts
 *
 * Creates a Firebase Auth account and the matching Firestore profile without
 * any camera or face-verification step.
 *
 * Previously account creation lived inside `face-capture.tsx`, which meant a
 * failed or slow face capture blocked signup entirely (and front cameras often
 * fail in low light). The registration now happens directly from the signup
 * screen; the face screen is kept only as an optional profile feature.
 */

import { createUserWithEmailAndPassword, sendEmailVerification } from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db } from '../firebase/firebaseConfig';

export interface RegistrationInput {
  name: string;
  email: string;
  password: string;
  dateOfBirth: string;
  category: string;
  parentEmail?: string;
  token?: string;
}

export interface RegistrationResult {
  uid: string;
  email: string;
}

class RegistrationService {
  /**
   * Validate a parent-approval token for child accounts. Throws a user-facing
   * error when the token is missing, expired, unapproved or mismatched.
   */
  private async validateParentToken(input: RegistrationInput, emailLower: string): Promise<void> {
    if (input.category !== 'child') return;
    if (!input.token) {
      // The signup screen already requires verification for child accounts.
      throw new Error('Parent approval is required for child accounts. Please verify your parent first.');
    }

    const verificationDoc = await getDoc(doc(db, 'parent_verifications', input.token));
    if (!verificationDoc.exists()) {
      throw new Error('Parent approval not found. Please restart signup.');
    }

    const data = verificationDoc.data();

    if (!['verified', 'approved'].includes(data.status)) {
      throw new Error(`Parent approval is ${data.status}. Please wait for parent approval.`);
    }

    if (data.child?.email && String(data.child.email).toLowerCase() !== emailLower) {
      throw new Error('Parent approval token does not match this child email.');
    }

    const expiresAt = data.expiresAt?.toDate?.();
    if (expiresAt && new Date() > expiresAt) {
      throw new Error('Parent approval has expired. Please request a new verification.');
    }
  }

  async registerAccount(input: RegistrationInput): Promise<RegistrationResult> {
    const emailStr = input.email.trim();
    const emailLower = emailStr.toLowerCase();
    const parentEmailStr = input.category === 'child' ? (input.parentEmail ?? '').trim() : '';
    const parentEmailLower = parentEmailStr.toLowerCase();

    await this.validateParentToken(input, emailLower);

    const userCredential = await createUserWithEmailAndPassword(
      auth,
      emailStr,
      input.password,
    );
    const user = userCredential.user;

    try {
      await sendEmailVerification(user);

      let parentUid: string | null = null;
      if (input.category === 'child' && parentEmailStr) {
        const { UserManagementService } = await import('./UserManagementService');
        parentUid = await UserManagementService.getParentUid(parentEmailStr);
      }

      await setDoc(doc(db, 'user', user.uid), {
        uid: user.uid,
        name: input.name.trim(),
        email: emailStr,
        emailLower,
        dateOfBirth: input.dateOfBirth,
        category: input.category,
        parentEmail: parentEmailStr,
        parentEmailLower,
        parentUid: parentUid || '',
        createdAt: new Date(),
        emailVerified: false,
      });

      if (input.category === 'child' && parentUid) {
        await setDoc(doc(db, 'parent_child_links', `${parentUid}_${user.uid}`), {
          parentId: parentUid,
          childId: user.uid,
          linkedAt: new Date(),
        });

        const { UserManagementService } = await import('./UserManagementService');
        await UserManagementService.updateParentChildCount(parentEmailStr, user.uid);

        if (input.token) {
          await updateDoc(doc(db, 'parent_verifications', input.token), {
            status: 'completed',
            completedAt: new Date(),
            childUid: user.uid,
          });
        }
      }

      return { uid: user.uid, email: emailStr };
    } catch (error) {
      // Do not leave a half-created account behind if a Firestore write fails.
      try {
        await user.delete();
      } catch {
        // Best effort only.
      }
      throw error;
    } finally {
      try {
        await auth.signOut();
      } catch {
        // Ignore: the caller will route to Login anyway.
      }
    }
  }
}

const registrationService = new RegistrationService();
export default registrationService;
