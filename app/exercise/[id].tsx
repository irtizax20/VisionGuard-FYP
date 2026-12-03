/**
 * exercise/[id].tsx
 *
 * Dedicated screen for a single guided eye exercise.
 *
 * Progress is camera-verified: the native foreground service watches the front
 * camera and only credits time when the performed action matches the exercise
 * (eyes closed for palming, real blinks for the blink burst, distance changes
 * for near-far focus, a still head with open eyes for tracking, and looking
 * away for 20-20-20). If the action stops, the progress bar turns red and the
 * countdown pauses instead of silently awarding points.
 */

import { Ionicons } from '@expo/vector-icons';
import { useCameraPermissions } from 'expo-camera';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Speech from 'expo-speech';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  BackHandler,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { addDoc, collection, Timestamp } from 'firebase/firestore';
import { ExerciseGuide, EXERCISES, findExercise } from '../../components/ExerciseGuide';
import { AmbientBackdrop, GlassSurface } from '../../components/glass';
import { getGlassTokens } from '../../constants/glass';
import { useMonitoring } from '../../contexts/MonitoringContext';
import { useRewards } from '../../contexts/RewardsContext';
import { auth, db } from '../../firebase/firebaseConfig';
import { useTheme } from '../../hooks/useTheme';
import ActivityLogService from '../../services/ActivityLogService';
import EyeHealthHistoryService from '../../services/EyeHealthHistoryService';
import VisionGuardOverlayService, {
  ExerciseVerificationProgress,
} from '../../services/VisionGuardOverlayService';

type Phase = 'ready' | 'running' | 'paused' | 'done';

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitForServiceActive(timeoutMs = 2500): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await VisionGuardOverlayService.isServiceActive()) return true;
    await delay(200);
  }
  return false;
}

async function logExercise(name: string, duration: number): Promise<void> {
  const userId = auth.currentUser?.uid;
  if (!userId) return;
  try {
    await addDoc(collection(db, 'eyeExercises'), {
      userId,
      exerciseName: name,
      completedAt: Timestamp.now(),
      duration,
      verified: true,
    });
  } catch (error) {
    console.warn('[EyeExercise] Firestore log failed:', error);
  }
}

export default function ExerciseScreen(): React.JSX.Element {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string; routine?: string; forced?: string }>();
  const { colors, fonts, isDark, isHighContrast } = useTheme();
  const glass = getGlassTokens(isDark, colors, isHighContrast);
  const { award } = useRewards();
  const { serviceActive, overlayGranted, startMonitoring } = useMonitoring();
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();

  const exerciseId = Number(Array.isArray(params.id) ? params.id[0] : params.id) || 1;
  const routine = params.routine === '1';
  const forced = params.forced === 'true';

  const exercise = useMemo(() => findExercise(exerciseId), [exerciseId]);

  const [phase, setPhase] = useState<Phase>('ready');
  const [verification, setVerification] = useState<ExerciseVerificationProgress | null>(null);
  const [baseVerifiedSeconds, setBaseVerifiedSeconds] = useState(0);
  const [pointsEarned, setPointsEarned] = useState(0);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [startingCamera, setStartingCamera] = useState(false);

  const finishingRef = useRef(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const baseVerifiedRef = useRef(0);
  const verificationRef = useRef<ExerciseVerificationProgress | null>(null);
  const phaseRef = useRef<Phase>('ready');

  useEffect(() => {
    baseVerifiedRef.current = baseVerifiedSeconds;
  }, [baseVerifiedSeconds]);

  useEffect(() => {
    verificationRef.current = verification;
  }, [verification]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const stopVerification = useCallback(() => {
    stopPolling();
    void VisionGuardOverlayService.stopExerciseVerification();
  }, [stopPolling]);

  const totalSeconds = exercise?.duration ?? 30;

  const finish = useCallback(async () => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    stopVerification();
    setPhase('done');
    Speech.stop();
    Speech.speak('Well done. That routine is complete.', { rate: 0.92 });
    if (exercise) {
      await logExercise(exercise.name, exercise.duration);
      EyeHealthHistoryService.recordExercise();
      void ActivityLogService.log('eye_exercise', `Completed verified ${exercise.name}`);
    }
    const result = await award('eye_exercise');
    setPointsEarned(result.points);
  }, [award, exercise, stopVerification]);

  // Reset the session when moving to another routine (e.g. "Next" in a routine).
  useEffect(() => {
    stopVerification();
    finishingRef.current = false;
    setPhase('ready');
    setVerification(null);
    setBaseVerifiedSeconds(0);
    baseVerifiedRef.current = 0;
    setPointsEarned(0);
    setCameraError(null);
  }, [exerciseId, stopVerification]);

  useEffect(() => {
    return () => {
      stopVerification();
      Speech.stop();
    };
  }, [stopVerification]);

  // A forced routine is part of the enforced rest. Back must not skip it.
  useEffect(() => {
    if (!forced) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, [forced]);

  // Poll the camera service while the exercise is running. The service is the
  // only camera owner, so this is the single source of truth for progress.
  useEffect(() => {
    if (phase !== 'running') {
      stopPolling();
      return;
    }

    let cancelled = false;

    const poll = async () => {
      if (cancelled) return;
      const progress = await VisionGuardOverlayService.getExerciseProgress();
      if (cancelled) return;
      if (!progress || progress.exerciseId !== exerciseId) return;
      setVerification(progress);

      const nativeVerified =
        progress.totalSeconds > 0
          ? progress.progress * progress.totalSeconds
          : progress.verifiedSeconds;
      const totalVerified = baseVerifiedRef.current + nativeVerified;
      if (totalVerified >= totalSeconds - 0.35) {
        void finish();
      }
    };

    void poll();
    pollRef.current = setInterval(poll, 500);
    return () => {
      cancelled = true;
      stopPolling();
    };
  }, [phase, exerciseId, totalSeconds, finish, stopPolling]);

  const start = useCallback(async () => {
    if (!exercise) return;
    finishingRef.current = false;
    setCameraError(null);
    setVerification(null);
    setBaseVerifiedSeconds(0);
    baseVerifiedRef.current = 0;
    setPhase('running');
    Speech.stop();
    Speech.speak(exercise.speechCue, { rate: 0.9 });

    setStartingCamera(true);
    try {
      if (!cameraPermission?.granted) {
        const perm = await requestCameraPermission();
        if (!perm.granted) {
          setCameraError('Camera access is required for exercise verification.');
          setPhase('paused');
          return;
        }
      }

      if (!serviceActive && overlayGranted) {
        await startMonitoring();
      }

      // Calling startExerciseVerification starts the camera service directly
      // even if "Display over other apps" has not been granted yet.
      const started = await VisionGuardOverlayService.startExerciseVerification(
        exercise.id,
        exercise.duration,
      );
      if (!started) {
        setCameraError('The camera service could not start verification.');
        setPhase('paused');
        return;
      }

      const active = await waitForServiceActive();
      if (!active) {
        setCameraError(
          'Camera verification did not respond. Confirm camera access is enabled and try again.',
        );
        setPhase('paused');
      }
    } finally {
      setStartingCamera(false);
    }
  }, [exercise, cameraPermission, requestCameraPermission, serviceActive, overlayGranted, startMonitoring]);

  const pause = useCallback(() => {
    const latest = verificationRef.current;
    const nativeVerified =
      latest && latest.totalSeconds > 0
        ? latest.progress * latest.totalSeconds
        : latest?.verifiedSeconds ?? 0;
    const nextBase = Math.min(totalSeconds, baseVerifiedRef.current + nativeVerified);
    baseVerifiedRef.current = nextBase;
    setBaseVerifiedSeconds(nextBase);
    stopVerification();
    setPhase('paused');
    Speech.stop();
  }, [totalSeconds, stopVerification]);

  const resume = useCallback(async () => {
    if (!exercise) return;
    const remaining = Math.max(1, Math.round(totalSeconds - baseVerifiedRef.current));
    setCameraError(null);
    setPhase('running');
    const started = await VisionGuardOverlayService.startExerciseVerification(
      exercise.id,
      remaining,
    );
    if (!started) {
      setCameraError('Could not restart camera verification.');
      setPhase('paused');
    }
  }, [exercise, totalSeconds]);

  // The routine only counts while it is actually being watched: backgrounding
  // the app pauses the timer so points cannot be earned unattended. The current
  // verified segment is banked first, so switching apps never loses progress.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => {
      if (next !== 'active' && phaseRef.current === 'running') {
        pause();
      }
    });
    return () => subscription.remove();
  }, [pause]);

  const nextExercise = useMemo(() => {
    if (!routine || !exercise) return undefined;
    return EXERCISES.find(item => item.id === exercise.id + 1);
  }, [exercise, routine]);

  const goBack = useCallback(() => {
    stopVerification();
    Speech.stop();
    if (router.canGoBack()) router.back();
  }, [router, stopVerification]);

  if (!exercise) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={styles.missing}>
          <Ionicons name="alert-circle-outline" size={40} color={colors.textSecondary} />
          <Text style={[styles.missingText, { color: colors.text }]}>Exercise not found</Text>
          <TouchableOpacity onPress={goBack}>
            <Text style={{ color: colors.primary, fontWeight: '700' }}>Go back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const nativeTotal = verification?.totalSeconds ?? 0;
  const nativeVerified =
    verification && nativeTotal > 0
      ? verification.progress * nativeTotal
      : verification?.verifiedSeconds ?? 0;
  const totalVerified = Math.min(totalSeconds, baseVerifiedSeconds + nativeVerified);
  const remainingSeconds = Math.max(0, Math.ceil(totalSeconds - totalVerified));
  const verifiedProgress = Math.min(1, totalVerified / Math.max(1, totalSeconds));
  const isGood = verification?.state === 'good';
  const done = phase === 'done';
  const progressColor = done
    ? colors.success
    : isGood
      ? colors.success
      : verification
        ? colors.error
        : colors.border;

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <AmbientBackdrop />
      <View style={styles.header}>
        {!forced ? (
          <TouchableOpacity
            onPress={goBack}
            style={[styles.iconButton, { backgroundColor: glass.fillStrong, borderColor: glass.border }]}
            accessibilityLabel="Close exercise"
          >
            <Ionicons name="close" size={20} color={colors.text} />
          </TouchableOpacity>
        ) : (
          <View style={styles.iconButton} />
        )}
        <Text style={[styles.headerTitle, { color: colors.text, fontSize: fonts.medium }]}>
          {routine
            ? `Routine · ${EXERCISES.findIndex(e => e.id === exercise.id) + 1}/${EXERCISES.length}`
            : 'Guided exercise'}
        </Text>
        <View style={styles.iconButton} />
      </View>

      <View style={styles.body}>
        <GlassSurface
          variant="card"
          blur={false}
          style={styles.guideShell}
          contentStyle={styles.guideCard}
        >
          <View style={[styles.iconChip, { backgroundColor: colors.primarySoft }]}>
            <Ionicons name={exercise.icon} size={20} color={colors.primary} />
          </View>
          <Text style={[styles.title, { color: colors.text, fontSize: fonts.xxlarge }]}>
            {exercise.name}
          </Text>
          <Text style={[styles.focus, { color: colors.primary }]}>{exercise.focus}</Text>

          <ExerciseGuide
            exerciseId={exercise.id}
            color={colors.primary}
            muted={colors.textSecondary}
            timeLeft={remainingSeconds}
          />

          <Text style={[styles.instruction, { color: colors.textSecondary }]}>
            {exercise.instruction}
          </Text>
        </GlassSurface>

        {done ? (
          <View style={[styles.doneCard, { backgroundColor: colors.successSoft, borderColor: colors.border }]}>
            <View style={[styles.doneIcon, { backgroundColor: glass.fillStrong }]}>
              <Ionicons name="checkmark" size={26} color={colors.success} />
            </View>
            <Text style={[styles.doneTitle, { color: colors.text, fontSize: fonts.xlarge }]}>
              Routine verified
            </Text>
            <Text style={[styles.doneBody, { color: colors.textSecondary }]}>
              {pointsEarned > 0
                ? `Camera verification passed. You earned ${pointsEarned} care points.`
                : 'Camera verification passed. You have already earned points for this routine today.'}
            </Text>

            <View style={styles.doneActions}>
              {nextExercise ? (
                <TouchableOpacity
                  onPress={() =>
                    router.replace(
                      `/exercise/${nextExercise.id}?routine=1&forced=${forced ? 'true' : 'false'}` as never,
                    )
                  }
                  style={[styles.primaryButton, { backgroundColor: colors.primary }]}
                  activeOpacity={0.85}
                >
                  <Text style={[styles.primaryButtonText, { color: colors.textOnPrimary }]}>
                    Next: {nextExercise.name}
                  </Text>
                  <Ionicons name="arrow-forward" size={16} color={colors.textOnPrimary} />
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  onPress={goBack}
                  style={[styles.primaryButton, { backgroundColor: colors.primary }]}
                  activeOpacity={0.85}
                >
                  <Text style={[styles.primaryButtonText, { color: colors.textOnPrimary }]}>
                    {routine ? 'Finish routine' : 'Back to exercises'}
                  </Text>
                </TouchableOpacity>
              )}
              {routine && (
                <TouchableOpacity onPress={goBack} style={styles.secondaryButton}>
                  <Text style={[styles.secondaryButtonText, { color: colors.textSecondary }]}>
                    End routine
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        ) : (
          <View style={styles.timerSection}>
            <Text style={[styles.timer, { color: colors.primary }]}>{remainingSeconds}</Text>
            <Text style={[styles.timerUnit, { color: colors.textSecondary }]}>
              verified seconds remaining
            </Text>

            <View style={[styles.track, { backgroundColor: colors.border }]}>
              <View
                style={[
                  styles.trackFill,
                  { backgroundColor: progressColor, width: `${Math.round(verifiedProgress * 100)}%` },
                ]}
              />
            </View>

            <View
              style={[
                styles.verifyCard,
                {
                  backgroundColor: isGood ? colors.successSoft : glass.fill,
                  borderColor: isGood ? colors.success : glass.border,
                },
              ]}
            >
              <View style={styles.verifyRow}>
                <Ionicons
                  name={isGood ? 'checkmark-circle' : verification ? 'close-circle' : 'scan-circle-outline'}
                  size={18}
                  color={isGood ? colors.success : verification ? colors.error : colors.textSecondary}
                />
                <Text
                  style={[
                    styles.verifyState,
                    { color: isGood ? colors.success : verification ? colors.error : colors.textSecondary },
                  ]}
                >
                  {isGood
                    ? 'Verified by camera'
                    : verification
                      ? 'Not verified — adjust your action'
                      : 'Waiting for camera'}
                </Text>
              </View>
              <Text style={[styles.verifyMessage, { color: colors.textSecondary }]}>
                {cameraError ?? verification?.message ?? 'Hold the phone so the front camera can see your face.'}
              </Text>
              {verification?.metric ? (
                <Text style={[styles.verifyMetric, { color: colors.text }]}>{verification.metric}</Text>
              ) : null}
            </View>

            <View style={styles.controls}>
              {phase === 'ready' && (
                <TouchableOpacity
                  onPress={start}
                  disabled={startingCamera}
                  style={[
                    styles.primaryButton,
                    styles.fullWidth,
                    { backgroundColor: startingCamera ? colors.border : colors.primary },
                  ]}
                  activeOpacity={0.85}
                >
                  <Ionicons name="videocam" size={17} color={colors.textOnPrimary} />
                  <Text style={[styles.primaryButtonText, { color: colors.textOnPrimary }]}>
                    {startingCamera ? 'Starting camera…' : 'Start verified exercise'}
                  </Text>
                </TouchableOpacity>
              )}

              {phase === 'running' && (
                <TouchableOpacity
                  onPress={pause}
                  style={[
                    styles.secondaryButton,
                    styles.fullWidth,
                    { borderColor: glass.border, backgroundColor: glass.fillStrong },
                  ]}
                  activeOpacity={0.8}
                >
                  <Ionicons name="pause" size={17} color={colors.text} />
                  <Text style={[styles.secondaryButtonText, { color: colors.text }]}>Pause</Text>
                </TouchableOpacity>
              )}

              {phase === 'paused' && (
                <TouchableOpacity
                  onPress={resume}
                  style={[styles.primaryButton, styles.fullWidth, { backgroundColor: colors.primary }]}
                  activeOpacity={0.85}
                >
                  <Ionicons name="play" size={17} color={colors.textOnPrimary} />
                  <Text style={[styles.primaryButtonText, { color: colors.textOnPrimary }]}>
                    Resume
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            <Text style={[styles.hint, { color: colors.textSecondary }]}>
              {phase === 'ready'
                ? `The timer only counts the ${totalSeconds} seconds the camera can verify.`
                : phase === 'paused'
                  ? 'Paused. Resume when the front camera can see you.'
                  : 'Follow the guide. Progress pauses and turns red whenever the action is not detected.'}
            </Text>
          </View>
        )}

        {!done && !forced && (
          <TouchableOpacity onPress={goBack} style={styles.exitLink}>
            <Text style={[styles.exitLinkText, { color: colors.textSecondary }]}>
              Exit exercise
            </Text>
          </TouchableOpacity>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  headerTitle: { fontWeight: '700' },
  body: { flex: 1, paddingHorizontal: 16 },
  guideShell: { marginBottom: 16 },
  guideCard: {
    padding: 18,
  },
  iconChip: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  title: { fontWeight: '800', letterSpacing: -0.3 },
  focus: { fontSize: 12, fontWeight: '700', marginTop: 3, marginBottom: 2 },
  instruction: { fontSize: 14, lineHeight: 21, textAlign: 'center' },
  timerSection: { alignItems: 'center' },
  timer: { fontSize: 56, fontWeight: '800', fontVariant: ['tabular-nums'] },
  timerUnit: { fontSize: 12, fontWeight: '600', marginTop: -4, marginBottom: 14 },
  track: { width: '100%', height: 6, borderRadius: 3, overflow: 'hidden', marginBottom: 14 },
  trackFill: { height: '100%', borderRadius: 3 },
  verifyCard: {
    width: '100%',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    marginBottom: 16,
    gap: 4,
  },
  verifyRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  verifyState: { fontSize: 13, fontWeight: '700' },
  verifyMessage: { fontSize: 12, lineHeight: 17 },
  verifyMetric: { fontSize: 12, fontWeight: '700' },
  controls: { width: '100%', marginBottom: 14 },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 22,
    borderRadius: 13,
  },
  primaryButtonText: { fontSize: 15, fontWeight: '700' },
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    paddingHorizontal: 22,
    borderRadius: 13,
    borderWidth: 1,
  },
  secondaryButtonText: { fontSize: 14, fontWeight: '600' },
  fullWidth: { width: '100%' },
  hint: { fontSize: 12, textAlign: 'center', lineHeight: 18, paddingHorizontal: 12 },
  exitLink: { alignItems: 'center', paddingVertical: 16 },
  exitLinkText: { fontSize: 12, fontWeight: '600' },
  doneCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 20,
    alignItems: 'center',
  },
  doneIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  doneTitle: { fontWeight: '800', marginBottom: 6 },
  doneBody: { fontSize: 13, lineHeight: 19, textAlign: 'center', marginBottom: 18 },
  doneActions: { width: '100%', gap: 8 },
  missing: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  missingText: { fontSize: 16, fontWeight: '700' },
});
