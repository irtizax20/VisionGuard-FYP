/**
 * rest-break.tsx
 *
 * Standalone 20-20-20 reset. Kept deliberately small so it can be launched
 * from the care hub, the daily plan or an assistant suggestion. Completing it
 * awards care points through the shared RewardsContext.
 */

import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import * as Speech from 'expo-speech';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRewards } from '../contexts/RewardsContext';
import { useTheme } from '../hooks/useTheme';
import { AmbientBackdrop } from '../components/glass';
import { getGlassTokens } from '../constants/glass';
import ActivityLogService from '../services/ActivityLogService';
import EnforcedBreakService from '../services/EnforcedBreakService';
import EyeHealthHistoryService from '../services/EyeHealthHistoryService';

const RESET_SECONDS = 20;

type Phase = 'idle' | 'running' | 'done';

export default function RestBreakScreen(): React.JSX.Element {
  const { colors, fonts, spacing, borderRadius, isDark, isHighContrast } = useTheme();
  const { award } = useRewards();
  const glass = getGlassTokens(isDark, colors, isHighContrast);

  const [phase, setPhase] = useState<Phase>('idle');
  const [timeLeft, setTimeLeft] = useState(RESET_SECONDS);
  const [pointsEarned, setPointsEarned] = useState(0);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pulse = useRef(new Animated.Value(0)).current;
  const pulseLoop = useRef<Animated.CompositeAnimation | null>(null);

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (phase !== 'running') return;

    pulseLoop.current = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 2000,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 2000,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    pulseLoop.current.start();

    return () => {
      pulseLoop.current?.stop();
      pulse.setValue(0);
    };
  }, [phase, pulse]);

  const finish = useCallback(async () => {
    stopTimer();
    setPhase('done');
    Speech.stop();
    Speech.speak('Reset complete. Your eyes have had a well deserved break.');
    void EnforcedBreakService.recordBreak();
    EyeHealthHistoryService.recordBreak();
    void ActivityLogService.log('general', 'Completed a 20-20-20 eye reset');
    const result = await award('twenty');
    setPointsEarned(result.points);
  }, [award, stopTimer]);

  const start = useCallback(() => {
    stopTimer();
    setTimeLeft(RESET_SECONDS);
    setPointsEarned(0);
    setPhase('running');
    Speech.stop();
    Speech.speak('Look at something at least twenty feet away for twenty seconds.', {
      rate: 0.92,
    });

    timerRef.current = setInterval(() => {
      setTimeLeft(prev => {
        if (prev <= 1) {
          void finish();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }, [finish, stopTimer]);

  useEffect(() => {
    return () => {
      stopTimer();
      Speech.stop();
    };
  }, [stopTimer]);

  const pulseScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08] });
  const progress = 1 - timeLeft / RESET_SECONDS;

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <AmbientBackdrop />
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={[styles.iconButton, { backgroundColor: glass.fillStrong, borderColor: glass.border }]}
          accessibilityLabel="Go back"
        >
          <Ionicons name="arrow-back" size={20} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.text, fontSize: fonts.large }]}>
          20-20-20 reset
        </Text>
        <View style={styles.iconButton} />
      </View>

      <View style={styles.content}>
        <Animated.View
          style={[
            styles.timerShell,
            {
              backgroundColor: glass.fillStrong,
              borderColor: colors.primary,
              transform: [{ scale: phase === 'running' ? pulseScale : 1 }],
            },
          ]}
        >
          <Text style={[styles.timer, { color: colors.primary }]}>
            {phase === 'done' ? 'Done' : `${timeLeft}`}
          </Text>
          {phase !== 'done' && (
            <Text style={[styles.timerUnit, { color: colors.primary }]}>seconds</Text>
          )}
        </Animated.View>

        <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
          <View
            style={[
              styles.progressFill,
              {
                backgroundColor: colors.primary,
                width: `${Math.round(progress * 100)}%` as `${number}%`,
              },
            ]}
          />
        </View>

        <Text style={[styles.title, { color: colors.text, fontSize: fonts.xxlarge }]}>
          {phase === 'done' ? 'Reset complete' : 'Rest your focus'}
        </Text>
        <Text style={[styles.body, { color: colors.textSecondary, fontSize: fonts.medium }]}>
          {phase === 'done'
            ? pointsEarned > 0
              ? `You earned ${pointsEarned} care points. Your eyes will thank you.`
              : 'You have already completed this reset today. Nice consistency.'
            : 'Look at an object at least 20 feet away. Keep your shoulders relaxed and blink naturally.'}
        </Text>

        <View style={styles.facts}>
          <Fact icon="eye-outline" text="20 seconds" colors={colors} />
          <Fact icon="walk-outline" text="20 feet away" colors={colors} />
          <Fact icon="repeat-outline" text="Every 20 minutes" colors={colors} />
        </View>

        {phase === 'running' ? (
          <TouchableOpacity
            onPress={() => {
              stopTimer();
              setPhase('idle');
              setTimeLeft(RESET_SECONDS);
              Speech.stop();
            }}
            style={[styles.secondaryButton, { borderColor: colors.border }]}
            activeOpacity={0.8}
          >
            <Text style={[styles.secondaryButtonText, { color: colors.textSecondary }]}>
              Stop
            </Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            onPress={phase === 'done' ? () => router.back() : start}
            style={[styles.primaryButton, { backgroundColor: colors.primary }]}
            activeOpacity={0.85}
          >
            <Ionicons
              name={phase === 'done' ? 'checkmark' : 'play'}
              size={18}
              color={colors.textOnPrimary}
            />
            <Text style={[styles.primaryButtonText, { color: colors.textOnPrimary }]}>
              {phase === 'done' ? 'Back to care hub' : 'Start 20-second reset'}
            </Text>
          </TouchableOpacity>
        )}

        <Text style={[styles.hint, { color: colors.textSecondary }]}>
          Tip: pair this with a slow blink and a sip of water.
        </Text>
      </View>
    </SafeAreaView>
  );
}

function Fact({
  icon,
  text,
  colors,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  text: string;
  colors: ReturnType<typeof useTheme>['colors'];
}) {
  const { isDark, isHighContrast } = useTheme();
  const glass = getGlassTokens(isDark, colors, isHighContrast);
  return (
    <View style={[styles.fact, { backgroundColor: glass.fill, borderColor: glass.border }]}>
      <Ionicons name={icon} size={16} color={colors.primary} />
      <Text style={[styles.factText, { color: colors.textSecondary }]}>{text}</Text>
    </View>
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
  },
  headerTitle: { fontWeight: '700' },
  content: { flex: 1, alignItems: 'center', paddingHorizontal: 24, paddingTop: 24 },
  timerShell: {
    width: 190,
    height: 190,
    borderRadius: 95,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
  },
  timer: { fontSize: 54, fontWeight: '800', fontVariant: ['tabular-nums'] },
  timerUnit: { fontSize: 13, fontWeight: '600', marginTop: -4 },
  progressTrack: {
    width: '100%',
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
    marginBottom: 28,
  },
  progressFill: { height: '100%', borderRadius: 3 },
  title: { fontWeight: '800', textAlign: 'center', marginBottom: 10 },
  body: { textAlign: 'center', lineHeight: 22, marginBottom: 22 },
  facts: { flexDirection: 'row', gap: 8, marginBottom: 30, flexWrap: 'wrap', justifyContent: 'center' },
  fact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  factText: { fontSize: 12, fontWeight: '600' },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 15,
    paddingHorizontal: 28,
    borderRadius: 14,
    width: '100%',
  },
  primaryButtonText: { fontSize: 15, fontWeight: '700' },
  secondaryButton: {
    paddingVertical: 14,
    paddingHorizontal: 28,
    borderRadius: 14,
    borderWidth: 1,
    width: '100%',
    alignItems: 'center',
  },
  secondaryButtonText: { fontSize: 15, fontWeight: '600' },
  hint: { fontSize: 12, textAlign: 'center', marginTop: 18, lineHeight: 18 },
});
