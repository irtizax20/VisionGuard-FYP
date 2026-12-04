/**
 * BlackoutOverlay.tsx
 *
 * Full-screen enforced eye-rest barrier.
 *
 *  - Non-dismissible: no close button, BackHandler consumed, all gestures
 *    swallowed, Modal cannot be dismissed with Android back.
 *  - The countdown comes from EnforcedBreakService's persisted deadline, so
 *    backgrounding or killing the app does not skip the rest.
 *  - Guides a short eye-exercise routine (palming, 20-20-20, figure-8,
 *    blinking, breathing) instead of leaving the user staring at a black box.
 *  - The old visible "Emergency Unlock -> OVERRIDE" bypass is gone. A hidden
 *    development-only escape remains in __DEV__ builds for testing.
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  BackHandler,
  Easing,
  Modal,
  PanResponder,
  Platform,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { ExerciseGuide, EXERCISES } from './ExerciseGuide';
import EnforcedBreakService from '../services/EnforcedBreakService';

const OVERRIDE_CODE = 'OVERRIDE';

interface BlackoutOverlayProps {
  visible: boolean;
}

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.max(0, seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** Pick a routine that fits the rest length. */
function routineFor(durationSeconds: number): number[] {
  // Demo rest (30 s): two short steps. Full 5-minute rest: five steps.
  return durationSeconds <= 60 ? [1, 6] : [1, 6, 4, 2, 7];
}

export default function BlackoutOverlay({
  visible,
}: BlackoutOverlayProps): React.JSX.Element {
  const [timeLeft, setTimeLeft] = useState(EnforcedBreakService.getBlackoutDurationSeconds());
  const [showOverrideInput, setShowOverrideInput] = useState(false);
  const [overrideText, setOverrideText] = useState('');

  const breathAnim = useRef(new Animated.Value(1)).current;
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const breathLoopRef = useRef<Animated.CompositeAnimation | null>(null);

  const totalSeconds = EnforcedBreakService.getBlackoutDurationSeconds();
  const routine = useMemo(() => routineFor(totalSeconds), [totalSeconds]);
  const segmentSeconds = Math.max(1, Math.ceil(totalSeconds / routine.length));
  const elapsed = Math.max(0, totalSeconds - timeLeft);
  const stepIndex = Math.min(routine.length - 1, Math.floor(elapsed / segmentSeconds));
  const currentExercise = useMemo(() => {
    const id = routine[stepIndex];
    return EXERCISES.find(exercise => exercise.id === id) ?? EXERCISES[0];
  }, [routine, stepIndex]);
  const stepTimeLeft = Math.max(1, segmentSeconds - (elapsed % segmentSeconds));
  const progress = totalSeconds > 0 ? Math.min(1, elapsed / totalSeconds) : 0;

  // ── Hardware back button is consumed ─────────────────────────────────────
  useEffect(() => {
    if (!visible) return;
    const backSubscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => backSubscription.remove();
  }, [visible]);

  // ── Swipe / drag gestures are swallowed ──────────────────────────────────
  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponderCapture: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {},
      onPanResponderMove: () => {},
      onPanResponderRelease: () => {},
    }),
  ).current;

  // ── Countdown driven by the persisted deadline ───────────────────────────
  useEffect(() => {
    if (!visible) {
      if (timerRef.current !== null) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setShowOverrideInput(false);
      setOverrideText('');
      setTimeLeft(totalSeconds);
      return;
    }

    const sync = () => {
      const remaining = Math.ceil(EnforcedBreakService.getBlackoutRemainingMs() / 1000);
      setTimeLeft(Math.max(0, remaining));
      if (remaining <= 0) {
        if (timerRef.current !== null) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
        void EnforcedBreakService.endBlackoutNow();
      }
    };

    sync();
    timerRef.current = setInterval(sync, 1000);

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [visible, totalSeconds]);

  // ── Breathing glow ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!visible) {
      breathLoopRef.current?.stop();
      breathAnim.setValue(1);
      return;
    }

    breathLoopRef.current = Animated.loop(
      Animated.sequence([
        Animated.timing(breathAnim, {
          toValue: 1.35,
          duration: 3200,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(breathAnim, {
          toValue: 1,
          duration: 3200,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    breathLoopRef.current.start();

    return () => breathLoopRef.current?.stop();
  }, [visible, breathAnim]);

  const handleOverrideSubmit = useCallback(() => {
    if (overrideText.trim().toUpperCase() === OVERRIDE_CODE) {
      setShowOverrideInput(false);
      setOverrideText('');
      void EnforcedBreakService.endBlackoutNow();
    } else {
      Alert.alert('Incorrect code', 'Type OVERRIDE in capital letters.');
      setOverrideText('');
    }
  }, [overrideText]);

  if (!visible) return <></>;

  return (
    <Modal
      visible={visible}
      transparent={false}
      animationType="none"
      statusBarTranslucent
      hardwareAccelerated
      onRequestClose={() => {
        // Consumed: the modal must not close via Android back.
      }}
    >
      <StatusBar hidden backgroundColor="#000000" barStyle="light-content" />

      <View style={styles.container} {...panResponder.panHandlers}>
        <Animated.View
          style={[styles.breathCircle, { transform: [{ scale: breathAnim }] }]}
        />

        <TouchableOpacity
          activeOpacity={1}
          delayLongPress={2500}
          onLongPress={() => {
            if (__DEV__) setShowOverrideInput(true);
          }}
        >
          <View style={styles.brandBadge}>
            <Ionicons name="shield-checkmark" size={14} color="#94A3B8" />
            <Text style={styles.brandTitle}>VISIONGUARD MANDATORY REST</Text>
          </View>
        </TouchableOpacity>

        <Text style={styles.heading}>Rest your eyes</Text>
        <Text style={styles.subheading}>
          Follow the guided routine below. The screen unlocks automatically when
          the timer reaches zero.
        </Text>

        {/* Guided exercise */}
        <View style={styles.exerciseCard}>
          <ExerciseGuide
            exerciseId={currentExercise.id}
            color="#38BDF8"
            muted="#94A3B8"
            timeLeft={stepTimeLeft}
          />
          <Text style={styles.stepCounter}>
            Step {stepIndex + 1} of {routine.length} · {stepTimeLeft}s
          </Text>
          <Text style={styles.exerciseName}>{currentExercise.name}</Text>
          <Text style={styles.exerciseInstruction}>{currentExercise.instruction}</Text>
        </View>

        {/* Overall countdown + progress */}
        <View style={styles.timerRow}>
          <Text style={styles.countdown}>{formatTime(timeLeft)}</Text>
          <Text style={styles.timerSub}>remaining</Text>
        </View>

        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${Math.round(progress * 100)}%` }]} />
        </View>

        <View style={styles.stepsRow}>
          {routine.map((id, index) => {
            const done = index < stepIndex;
            const active = index === stepIndex;
            return (
              <View
                key={`${id}-${index}`}
                style={[
                  styles.stepDot,
                  done && styles.stepDotDone,
                  active && styles.stepDotActive,
                ]}
              >
                {done ? (
                  <Ionicons name="checkmark" size={12} color="#0B1220" />
                ) : (
                  <Text style={[styles.stepDotText, active && styles.stepDotTextActive]}>
                    {index + 1}
                  </Text>
                )}
              </View>
            );
          })}
        </View>

        <Text style={styles.footnote}>
          This rest cannot be closed early. Looking away from every screen is the
          fastest way to relax your focusing muscles.
        </Text>

        {__DEV__ && showOverrideInput && (
          <View style={styles.overrideContainer}>
            <Text style={styles.overrideLabel}>Development override</Text>
            <TextInput
              style={styles.overrideInput}
              value={overrideText}
              onChangeText={setOverrideText}
              placeholder="OVERRIDE"
              placeholderTextColor="#555"
              autoCapitalize="characters"
              autoCorrect={false}
            />
            <View style={styles.overrideBtnRow}>
              <TouchableOpacity
                style={styles.overrideCancelBtn}
                onPress={() => {
                  setShowOverrideInput(false);
                  setOverrideText('');
                }}
              >
                <Text style={styles.overrideCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.overrideSubmitBtn}
                onPress={handleOverrideSubmit}
              >
                <Text style={styles.overrideSubmitText}>Confirm</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  breathCircle: {
    position: 'absolute',
    width: 260,
    height: 260,
    borderRadius: 130,
    backgroundColor: 'rgba(14, 165, 233, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(14, 165, 233, 0.22)',
  },
  brandBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 20,
    marginBottom: 14,
  },
  brandTitle: {
    color: '#94A3B8',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  heading: {
    fontSize: 26,
    fontWeight: '800',
    color: '#F8FAFC',
    textAlign: 'center',
    letterSpacing: -0.4,
  },
  subheading: {
    fontSize: 13,
    color: '#94A3B8',
    textAlign: 'center',
    lineHeight: 19,
    marginTop: 6,
    marginBottom: 12,
    maxWidth: 320,
  },
  exerciseCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: 'rgba(15, 23, 42, 0.8)',
    borderWidth: 1,
    borderColor: '#1E293B',
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingBottom: 14,
    alignItems: 'center',
  },
  stepCounter: {
    color: '#38BDF8',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginTop: 2,
  },
  exerciseName: {
    color: '#F8FAFC',
    fontSize: 17,
    fontWeight: '700',
    marginTop: 4,
    textAlign: 'center',
  },
  exerciseInstruction: {
    color: '#94A3B8',
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
    marginTop: 4,
    minHeight: 36,
  },
  timerRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginTop: 14,
  },
  countdown: {
    fontSize: 46,
    fontWeight: '800',
    color: '#38BDF8',
    letterSpacing: 2,
    fontVariant: ['tabular-nums'],
  },
  timerSub: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '600',
  },
  progressTrack: {
    width: '100%',
    maxWidth: 360,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#1E293B',
    overflow: 'hidden',
    marginTop: 8,
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
    backgroundColor: '#38BDF8',
  },
  stepsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },
  stepDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: '#334155',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepDotActive: {
    borderColor: '#38BDF8',
    backgroundColor: 'rgba(56, 189, 248, 0.16)',
  },
  stepDotDone: {
    borderColor: '#38BDF8',
    backgroundColor: '#38BDF8',
  },
  stepDotText: {
    color: '#64748B',
    fontSize: 10,
    fontWeight: '700',
  },
  stepDotTextActive: {
    color: '#38BDF8',
  },
  footnote: {
    color: '#475569',
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
    maxWidth: 330,
    marginTop: 14,
  },
  overrideContainer: {
    position: 'absolute',
    bottom: Platform.OS === 'android' ? 20 : 32,
    left: 20,
    right: 20,
    alignItems: 'center',
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 14,
    padding: 16,
  },
  overrideLabel: {
    color: '#94A3B8',
    marginBottom: 8,
    fontSize: 13,
    fontWeight: '600',
  },
  overrideInput: {
    width: '100%',
    backgroundColor: '#020617',
    color: '#F8FAFC',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 16,
    borderWidth: 1,
    borderColor: '#475569',
    marginBottom: 12,
    textAlign: 'center',
    letterSpacing: 3,
    fontWeight: '700',
  },
  overrideBtnRow: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
  },
  overrideCancelBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#334155',
  },
  overrideCancelText: {
    color: '#94A3B8',
    fontWeight: '600',
    fontSize: 13,
  },
  overrideSubmitBtn: {
    flex: 1,
    alignItems: 'center',
    backgroundColor: '#EF4444',
    paddingVertical: 10,
    borderRadius: 8,
  },
  overrideSubmitText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
});
