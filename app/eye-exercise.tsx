/**
 * eye-exercise.tsx
 *
 * Care activity hub for guided eye exercises. Each routine opens its own
 * dedicated screen (`/exercise/[id]`) with a real timer and animated guide,
 * and completing a routine awards care points through the shared rewards
 * engine.
 */

import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { getGlassTokens } from '../constants/glass';
import { useRewards } from '../contexts/RewardsContext';
import { EXERCISES } from '../components/ExerciseGuide';
import { AmbientBackdrop, GlassSurface } from '../components/glass';
import { useTheme } from '../hooks/useTheme';

export default function EyeExerciseScreen(): React.JSX.Element {
  const router = useRouter();
  const params = useLocalSearchParams<{ forced?: string }>();
  const forced = params.forced === 'true';
  const { colors, fonts, spacing, isDark, isHighContrast } = useTheme();
  const { state } = useRewards();
  const glass = getGlassTokens(isDark, colors, isHighContrast);

  const close = () => {
    if (router.canGoBack()) router.back();
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
      <AmbientBackdrop />
      <View style={styles.header}>
        {!forced ? (
          <TouchableOpacity
            onPress={close}
            style={[styles.iconButton, { backgroundColor: glass.fillStrong, borderColor: glass.border }]}
            accessibilityLabel="Go back"
          >
            <Ionicons name="arrow-back" size={20} color={colors.text} />
          </TouchableOpacity>
        ) : (
          <View style={styles.iconButton} />
        )}
        <Text style={[styles.headerTitle, { color: colors.text, fontSize: fonts.large }]}>
          Eye exercises
        </Text>
        <View style={styles.iconButton} />
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={[styles.introCard, { backgroundColor: glass.fill, borderColor: glass.border }]}>
          <View style={[styles.introIcon, { backgroundColor: glass.fillStrong }]}>
            <Ionicons name="fitness-outline" size={22} color={colors.primary} />
          </View>
          <View style={styles.introText}>
            <Text style={[styles.introTitle, { color: colors.text, fontSize: fonts.large }]}>
              Seven short routines
            </Text>
            <Text style={[styles.introBody, { color: colors.textSecondary }]}>
              Pick one routine, or run the full sequence for a complete eye break.
              Each completed routine earns {15} care points.
            </Text>
          </View>
        </View>

        {forced && (
          <View style={[styles.forcedBanner, { backgroundColor: colors.warningSoft, borderColor: colors.warning }]}>
            <Ionicons name="lock-closed-outline" size={16} color={colors.warning} />
            <Text style={[styles.forcedText, { color: colors.warning }]}>
              Forced mode is on. Complete the routines to continue.
            </Text>
          </View>
        )}

        <View style={styles.pointsRow}>
          <Ionicons name="sparkles-outline" size={14} color={colors.primary} />
          <Text style={[styles.pointsText, { color: colors.textSecondary }]}>
            {state.points} care points · {state.streak} day streak
          </Text>
        </View>

        {EXERCISES.map(exercise => (
          <GlassSurface
            key={exercise.id}
            variant="card"
            blur={false}
            style={styles.cardShell}
            contentStyle={styles.cardContent}
          >
            <View style={styles.cardTop}>
              <View style={[styles.iconChip, { backgroundColor: colors.primarySoft }]}>
                <Ionicons name={exercise.icon} size={21} color={colors.primary} />
              </View>
              <View style={styles.cardInfo}>
                <Text style={[styles.cardTitle, { color: colors.text, fontSize: fonts.large }]}>
                  {exercise.name}
                </Text>
                <Text style={[styles.cardMeta, { color: colors.textSecondary }]}>
                  {exercise.duration}s · {exercise.focus}
                </Text>
              </View>
            </View>

            <Text style={[styles.cardDesc, { color: colors.textSecondary }]}>
              {exercise.shortDescription}
            </Text>

            <TouchableOpacity
              onPress={() =>
                router.push(
                  `/exercise/${exercise.id}?forced=${forced ? 'true' : 'false'}` as never,
                )
              }
              style={[styles.startButton, { borderColor: colors.primary }]}
              activeOpacity={0.8}
            >
              <Ionicons name="play" size={14} color={colors.primary} />
              <Text style={[styles.startButtonText, { color: colors.primary }]}>
                Start {exercise.name.toLowerCase()}
              </Text>
            </TouchableOpacity>
          </GlassSurface>
        ))}

        <TouchableOpacity
          onPress={() => router.push(`/exercise/${EXERCISES[0].id}?routine=1&forced=${forced ? 'true' : 'false'}` as never)}
          style={[styles.routineButton, { backgroundColor: colors.primary }]}
          activeOpacity={0.85}
        >
          <Ionicons name="play-circle-outline" size={18} color={colors.textOnPrimary} />
          <Text style={[styles.routineButtonText, { color: colors.textOnPrimary }]}>
            Start full routine ({Math.round(EXERCISES.reduce((sum, e) => sum + e.duration, 0) / 60)} min)
          </Text>
        </TouchableOpacity>

        <Text style={[styles.disclaimer, { color: colors.textSecondary }]}>
          Stop if you feel pain, dizziness or visual discomfort. These routines support eye
          comfort and do not replace advice from an eye care professional.
        </Text>

        <View style={{ height: spacing.xl }} />
      </ScrollView>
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
  content: { paddingHorizontal: 16, paddingBottom: 40 },
  introCard: {
    flexDirection: 'row',
    gap: 12,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 14,
  },
  introIcon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  introText: { flex: 1 },
  introTitle: { fontWeight: '700', marginBottom: 3 },
  introBody: { fontSize: 13, lineHeight: 19 },
  forcedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  forcedText: { flex: 1, fontSize: 12, fontWeight: '600', lineHeight: 17 },
  pointsRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 12 },
  pointsText: { fontSize: 12, fontWeight: '600' },
  cardShell: { marginBottom: 12 },
  cardContent: { padding: 14 },
  cardTop: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  iconChip: {
    width: 44,
    height: 44,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 11,
  },
  cardInfo: { flex: 1 },
  cardTitle: { fontWeight: '700' },
  cardMeta: { fontSize: 11, fontWeight: '600', marginTop: 2 },
  cardDesc: { fontSize: 13, lineHeight: 19, marginBottom: 12 },
  startButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
  },
  startButtonText: { fontSize: 13, fontWeight: '700' },
  routineButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 15,
    borderRadius: 14,
    marginTop: 4,
  },
  routineButtonText: { fontSize: 15, fontWeight: '700' },
  disclaimer: {
    fontSize: 11,
    lineHeight: 17,
    textAlign: 'center',
    marginTop: 18,
  },
});
