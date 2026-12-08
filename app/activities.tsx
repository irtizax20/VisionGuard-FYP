/**
 * activities.tsx
 *
 * Care hub: a single, obvious place for every guided activity. Each card has
 * a real Start button and opens its own screen, rather than hiding actions in
 * a carousel or a settings list.
 */

import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React from 'react';
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRewards } from '../contexts/RewardsContext';
import { useTheme } from '../hooks/useTheme';
import { getGlassTokens } from '../constants/glass';
import { AmbientBackdrop, GlassSurface } from '../components/glass';

interface Activity {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle: string;
  meta: string;
  route: string;
  accent: 'primary' | 'secondary' | 'success' | 'warning';
}

const ACTIVITIES: Activity[] = [
  {
    icon: 'eye-outline',
    title: 'Guided eye exercises',
    subtitle: 'Palming, focus shifts, figure-8 tracking and more.',
    meta: '7 routines · 4–6 min',
    route: '/eye-exercise',
    accent: 'primary',
  },
  {
    icon: 'timer-outline',
    title: '20-20-20 reset',
    subtitle: 'Look 20 feet away for 20 seconds to release focus strain.',
    meta: '20 seconds',
    route: '/rest-break',
    accent: 'secondary',
  },
  {
    icon: 'scan-outline',
    title: 'Blink & distance check',
    subtitle: 'Measure blink rate and screen distance with the camera.',
    meta: 'About 30 seconds',
    route: '/blink-test',
    accent: 'success',
  },
  {
    icon: 'camera-outline',
    title: 'Capture an eye image',
    subtitle: 'Save a clear photo for your eye health history.',
    meta: 'Photo check',
    route: '/manual-eye-capture',
    accent: 'warning',
  },
];

export default function ActivitiesScreen(): React.JSX.Element {
  const { colors, fonts, isDark, isHighContrast } = useTheme();
  const { state, level } = useRewards();
  const glass = getGlassTokens(isDark, colors, isHighContrast);
  const glassShadow = {
    shadowColor: glass.shadowColor,
    shadowOpacity: glass.shadowOpacity,
    shadowRadius: glass.shadowRadius,
    shadowOffset: glass.shadowOffset,
    elevation: isDark ? 3 : 5,
  } as const;

  const accentColor = (accent: Activity['accent']) => {
    switch (accent) {
      case 'secondary':
        return colors.secondary;
      case 'success':
        return colors.success;
      case 'warning':
        return colors.warning;
      default:
        return colors.primary;
    }
  };

  const accentSoft = (accent: Activity['accent']) => {
    switch (accent) {
      case 'secondary':
        return colors.secondarySoft;
      case 'success':
        return colors.successSoft;
      case 'warning':
        return colors.warningSoft;
      default:
        return colors.primarySoft;
    }
  };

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
          Care activities
        </Text>
        <TouchableOpacity
          onPress={() => router.push('/assistant' as never)}
          style={[styles.iconButton, { backgroundColor: glass.fillStrong, borderColor: glass.border }]}
          accessibilityLabel="Open assistant"
        >
          <Ionicons name="sparkles-outline" size={20} color={colors.primary} />
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View
          style={[
            styles.pointsCard,
            { backgroundColor: glass.fill, borderColor: glass.border },
            glassShadow,
          ]}
        >
          <View style={styles.pointsRow}>
            <View>
              <Text style={[styles.pointsValue, { color: colors.primary }]}>
                {state.points} points
              </Text>
              <Text style={[styles.pointsLabel, { color: colors.textSecondary }]}>
                {level.title} · level {level.level}
              </Text>
            </View>
            <View style={[styles.streakPill, { backgroundColor: glass.fillStrong }]}>
              <Ionicons name="flame-outline" size={14} color={colors.warning} />
              <Text style={[styles.streakText, { color: colors.text }]}>
                {state.streak} day streak
              </Text>
            </View>
          </View>
          <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
            <View
              style={[
                styles.progressFill,
                {
                  backgroundColor: colors.primary,
                  width: `${Math.round(level.progress * 100)}%` as `${number}%`,
                },
              ]}
            />
          </View>
          <Text style={[styles.pointsHint, { color: colors.textSecondary }]}>
            {level.nextLevelPoints - state.points} points to the next level
          </Text>
        </View>

        <Text style={[styles.sectionTitle, { color: colors.text, fontSize: fonts.large }]}>
          Start a routine
        </Text>
        <Text style={[styles.sectionSubtitle, { color: colors.textSecondary }]}>
          Short, evidence-based breaks that fit between classes or work.
        </Text>

        {ACTIVITIES.map(activity => {
          const accent = accentColor(activity.accent);
          const soft = accentSoft(activity.accent);
          return (
            <GlassSurface
              key={activity.route}
              variant="card"
              blur={false}
              style={styles.cardShell}
              contentStyle={styles.cardContent}
            >
              <View style={styles.cardTop}>
                <View style={[styles.iconChip, { backgroundColor: soft }]}>
                  <Ionicons name={activity.icon} size={22} color={accent} />
                </View>
                <View style={styles.cardText}>
                  <Text style={[styles.cardTitle, { color: colors.text, fontSize: fonts.large }]}>
                    {activity.title}
                  </Text>
                  <Text style={[styles.cardMeta, { color: accent }]}>{activity.meta}</Text>
                </View>
              </View>
              <Text style={[styles.cardSubtitle, { color: colors.textSecondary }]}>
                {activity.subtitle}
              </Text>
              <TouchableOpacity
                onPress={() => router.push(activity.route as never)}
                style={[styles.startButton, { borderColor: accent }]}
                activeOpacity={0.8}
              >
                <Text style={[styles.startButtonText, { color: accent }]}>Start activity</Text>
                <Ionicons name="arrow-forward" size={16} color={accent} />
              </TouchableOpacity>
            </GlassSurface>
          );
        })}

        <Text style={[styles.disclaimer, { color: colors.textSecondary }]}>
          These routines support eye comfort and do not replace advice from an eye care
          professional.
        </Text>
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
  },
  headerTitle: { fontWeight: '700' },
  scrollContent: { padding: 16, paddingBottom: 40 },
  pointsCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    marginBottom: 24,
  },
  pointsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  pointsValue: { fontSize: 28, fontWeight: '800' },
  pointsLabel: { fontSize: 13, marginTop: 2 },
  streakPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  streakText: { fontSize: 12, fontWeight: '600' },
  progressTrack: { height: 6, borderRadius: 3, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 3 },
  pointsHint: { fontSize: 12, marginTop: 8 },
  sectionTitle: { fontWeight: '700', marginBottom: 4 },
  sectionSubtitle: { fontSize: 14, lineHeight: 20, marginBottom: 16 },
  cardShell: { marginBottom: 14 },
  cardContent: { padding: 16 },
  cardTop: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  iconChip: {
    width: 46,
    height: 46,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  cardText: { flex: 1 },
  cardTitle: { fontWeight: '700' },
  cardMeta: { fontSize: 12, fontWeight: '600', marginTop: 2 },
  cardSubtitle: { fontSize: 14, lineHeight: 20, marginBottom: 14 },
  startButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 11,
  },
  startButtonText: { fontSize: 14, fontWeight: '700' },
  disclaimer: {
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
    marginTop: 10,
  },
});
