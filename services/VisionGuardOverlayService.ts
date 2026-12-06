import { NativeModules } from 'react-native';

const { VisionGuardOverlay } = NativeModules;

/** Latest readings written by the native background monitoring service. */
export interface MonitoringSnapshot {
  /** False until the service has produced its first reading. */
  available: boolean;
  /** True while the foreground camera service is running. */
  serviceActive: boolean;
  /** Distance from the screen in cm, or -1 when no reliable face reading exists. */
  distanceCm: number;
  /** Blinks per minute over the last window, or -1 before the first window. */
  blinkRate: number;
  /** 0-100 blended exposure + PERCLOS + blink + redness fatigue score. */
  fatigueScore: number;
  /** Camera redness heuristic, roughly -1 to 1. Higher means redder. */
  rednessIndex: number;
  /** Number of drowsiness alerts raised this session. */
  drowsyEvents: number;
  /** True when a face is currently detected and the pose is usable. */
  facePresent: boolean;
  /** Overall face-detection confidence (0-1). */
  confidence: number;
  /** Confidence of the last distance estimate (0-1). */
  distanceConfidence: number;
  /** Time-weighted PERCLOS over the last minute (0-1). */
  perclos: number;
  /** Fraction of complete blinks in the rolling window (0-1). */
  blinkQuality: number;
  /** Absolute head yaw in degrees. Large values mean the face is turned away. */
  headYaw: number;
  /** Absolute head roll in degrees. */
  headRoll: number;
  /** Epoch milliseconds of the last reading. */
  updatedAt: number;
}

/** Camera-verified progress for the exercise currently being performed. */
export interface ExerciseVerificationProgress {
  /** True while the native service is verifying an exercise. */
  active: boolean;
  exerciseId: number;
  totalSeconds: number;
  verifiedSeconds: number;
  /** 0-1 fraction of the routine that has been verified. */
  progress: number;
  /** "good" when the performed action matches the exercise. */
  state: 'good' | 'bad';
  /** Short metric such as "8 / 10 blinks" or "Eyes closed". */
  metric: string;
  /** Human-readable coaching message. */
  message: string;
  updatedAt: number;
}

class VisionGuardOverlayService {
  /** True when "Display over other apps" has been granted. */
  async hasOverlayPermission(): Promise<boolean> {
    try {
      if (!VisionGuardOverlay?.hasOverlayPermission) return false;
      return Boolean(await VisionGuardOverlay.hasOverlayPermission());
    } catch {
      return false;
    }
  }

  /** Opens the system overlay-permission screen. */
  async openOverlaySettings(): Promise<boolean> {
    try {
      if (!VisionGuardOverlay?.openOverlaySettings) return false;
      return Boolean(await VisionGuardOverlay.openOverlaySettings());
    } catch {
      return false;
    }
  }

  /** True when the camera runtime permission is granted. */
  async hasCameraPermission(): Promise<boolean> {
    try {
      if (!VisionGuardOverlay?.hasCameraPermission) return true;
      return Boolean(await VisionGuardOverlay.hasCameraPermission());
    } catch {
      return true;
    }
  }

  /** True while the native foreground monitoring service is running. */
  async isServiceActive(): Promise<boolean> {
    try {
      if (!VisionGuardOverlay?.isServiceActive) return false;
      return Boolean(await VisionGuardOverlay.isServiceActive());
    } catch {
      return false;
    }
  }

  async startOverlayService(): Promise<boolean> {
    try {
      if (!VisionGuardOverlay) {
        console.warn('VisionGuardOverlay NativeModule not found');
        return false;
      }
      return await VisionGuardOverlay.startOverlayService();
    } catch (error) {
      console.error('Failed to start VisionGuardOverlay:', error);
      throw error;
    }
  }

  async stopOverlayService(): Promise<boolean> {
    try {
      if (!VisionGuardOverlay) {
        return false;
      }
      return await VisionGuardOverlay.stopOverlayService();
    } catch (error) {
      console.error('Failed to stop VisionGuardOverlay:', error);
      throw error;
    }
  }

  async setDemoMode(isDemo: boolean): Promise<boolean> {
    try {
      if (!VisionGuardOverlay || !VisionGuardOverlay.setDemoMode) {
        return false;
      }
      return await VisionGuardOverlay.setDemoMode(isDemo);
    } catch (error) {
      console.warn('Failed to set demo mode on VisionGuardOverlay:', error);
      return false;
    }
  }

  /** Returns the latest background readings, or null when unavailable. */
  async getMonitoringSnapshot(): Promise<MonitoringSnapshot | null> {
    try {
      if (!VisionGuardOverlay || !VisionGuardOverlay.getMonitoringSnapshot) {
        return null;
      }
      const snapshot = (await VisionGuardOverlay.getMonitoringSnapshot()) as MonitoringSnapshot;
      return snapshot?.available ? snapshot : null;
    } catch (error) {
      console.warn('Failed to read VisionGuard monitoring snapshot:', error);
      return null;
    }
  }

  // ── Exercise verification ────────────────────────────────────────────────

  /** Ask the camera service to verify an exercise from real face frames. */
  async startExerciseVerification(
    exerciseId: number,
    durationSeconds: number,
  ): Promise<boolean> {
    try {
      if (!VisionGuardOverlay?.startExerciseVerification) return false;
      return Boolean(
        await VisionGuardOverlay.startExerciseVerification(exerciseId, durationSeconds),
      );
    } catch (error) {
      console.warn('Failed to start exercise verification:', error);
      return false;
    }
  }

  async stopExerciseVerification(): Promise<boolean> {
    try {
      if (!VisionGuardOverlay?.stopExerciseVerification) return false;
      return Boolean(await VisionGuardOverlay.stopExerciseVerification());
    } catch {
      return false;
    }
  }

  async getExerciseProgress(): Promise<ExerciseVerificationProgress | null> {
    try {
      if (!VisionGuardOverlay?.getExerciseProgress) return null;
      return (await VisionGuardOverlay.getExerciseProgress()) as ExerciseVerificationProgress;
    } catch {
      return null;
    }
  }

  /** Calibrate distance using a known real-world distance in centimetres. */
  async calibrateDistance(knownDistanceCm: number): Promise<boolean> {
    try {
      if (!VisionGuardOverlay?.calibrateDistance) return false;
      return Boolean(await VisionGuardOverlay.calibrateDistance(knownDistanceCm));
    } catch {
      return false;
    }
  }
}

export default new VisionGuardOverlayService();
