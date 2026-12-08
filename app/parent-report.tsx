/**
 * parent-report.tsx
 *
 * Read-only 7 day eye health report for one linked child. Pulls the child's
 * blink sessions, eye exercise completions, current screen time and care
 * points from Firestore so a guardian can review progress without the child's
 * device.
 */

import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  Timestamp,
  where,
} from 'firebase/firestore';
import { db } from '../firebase/firebaseConfig';
import { useTheme } from '../hooks/useTheme';
import { AmbientBackdrop, GlassSurface } from '../components/glass';
import { getGlassTokens } from '../constants/glass';
import { localDateKey } from '../utils/eyeHealthMetrics';

interface Summary {
  screenTimeSeconds: number;
  limitHours: number;
  limitEnabled: boolean;
  carePoints: number;
  careStreak: number;
  blinkSessions: number;
  avgBlinkRate: number;
  lastBlink: Date | null;
  exercises: number;
  exerciseDays: number;
  lastExercise: string | null;
  healthDays: number;
  avgHealthScore: number;
  healthAvgBlinkRate: number;
  healthAvgDistanceCm: number;
  drowsyEvents: number;
  breaks: number;
  lowBlinkDays: number;
}

const EMPTY: Summary = {
  screenTimeSeconds: 0,
  limitHours: 8,
  limitEnabled: false,
  carePoints: 0,
  careStreak: 0,
  blinkSessions: 0,
  avgBlinkRate: 0,
  lastBlink: null,
  exercises: 0,
  exerciseDays: 0,
  lastExercise: null,
  healthDays: 0,
  avgHealthScore: 0,
  healthAvgBlinkRate: 0,
  healthAvgDistanceCm: 0,
  drowsyEvents: 0,
  breaks: 0,
  lowBlinkDays: 0,
};

function formatDuration(seconds: number): string {
  if (seconds <= 0) return '0m';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

function relative(date: Date | null): string {
  if (!date) return 'No data yet';
  const mins = Math.floor((Date.now() - date.getTime()) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} minutes ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hours ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

export default function ParentReportScreen(): React.JSX.Element {
  const params = useLocalSearchParams<{ childId?: string; name?: string }>();
  const childId = Array.isArray(params.childId) ? params.childId[0] : params.childId;
  const name = Array.isArray(params.name) ? params.name[0] : params.name ?? 'Child';

  const { colors, fonts, isDark, isHighContrast } = useTheme();
  const glass = getGlassTokens(isDark, colors, isHighContrast);
  const [summary, setSummary] = useState<Summary>(EMPTY);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!childId) {
      setLoading(false);
      return;
    }

    setLoading(true);
    const next: Summary = { ...EMPTY };

    try {
      const childSnap = await getDoc(doc(db, 'user', childId));
      if (childSnap.exists()) {
        const data = childSnap.data();
        next.screenTimeSeconds = data.screenTimeSeconds ?? 0;
        next.limitHours = data.screenTimeLimitHours ?? 8;
        next.limitEnabled = Boolean(data.screenTimeLimitEnabled);
        next.carePoints = data.carePoints ?? 0;
        next.careStreak = data.careStreak ?? 0;
      }

      const since = new Date();
      since.setDate(since.getDate() - 6);
      since.setHours(0, 0, 0, 0);
      const sinceTs = Timestamp.fromDate(since);

      try {
        const blinkQ = query(
          collection(db, 'blinkSessions'),
          where('userId', '==', childId),
          where('timestamp', '>=', sinceTs),
          orderBy('timestamp', 'desc'),
        );
        const blinkSnap = await getDocs(blinkQ);
        let rateTotal = 0;
        blinkSnap.forEach(docSnap => {
          const data = docSnap.data();
          next.blinkSessions += 1;
          const rate =
            data.blinkRate ??
            data.blinksPerMinute ??
            (data.durationSeconds
              ? (data.blinkCount ?? 0) / (data.durationSeconds / 60)
              : 0);
          rateTotal += Number(rate) || 0;
          if (!next.lastBlink && data.timestamp?.toDate) {
            next.lastBlink = data.timestamp.toDate();
          }
        });
        next.avgBlinkRate = blinkSnap.size > 0 ? rateTotal / blinkSnap.size : 0;
      } catch {
        // Collection may be empty or rules may block it.
      }

      try {
        const exerciseQ = query(
          collection(db, 'eyeExercises'),
          where('userId', '==', childId),
          orderBy('completedAt', 'desc'),
        );
        const exerciseSnap = await getDocs(exerciseQ);
        const days = new Set<string>();
        exerciseSnap.forEach(docSnap => {
          const data = docSnap.data();
          const completed = data.completedAt?.toDate?.() as Date | undefined;
          if (completed && completed >= since) {
            next.exercises += 1;
            days.add(completed.toDateString());
            if (!next.lastExercise) next.lastExercise = data.exerciseName ?? 'Exercise';
          }
        });
        next.exerciseDays = days.size;
      } catch {
        // ignore
      }

      // Daily eye-health summaries mirrored by the child's live monitoring.
      try {
        const sinceKey = localDateKey(since);
        const healthQ = query(
          collection(db, 'eye_health_daily'),
          where('userId', '==', childId),
        );
        const healthSnap = await getDocs(healthQ);
        let scoreTotal = 0;
        let distanceTotal = 0;
        let distanceDays = 0;
        let blinkTotal = 0;
        let blinkDays = 0;

        healthSnap.forEach(docSnap => {
          const data = docSnap.data();
          const date = typeof data.date === 'string' ? data.date : '';
          if (!date || date < sinceKey) return;

          next.healthDays += 1;
          if (typeof data.healthScore === 'number') scoreTotal += data.healthScore;
          if (typeof data.avgDistanceCm === 'number' && data.avgDistanceCm > 0) {
            distanceTotal += data.avgDistanceCm;
            distanceDays += 1;
          }
          if (typeof data.avgBlinkRate === 'number' && data.avgBlinkRate > 0) {
            blinkTotal += data.avgBlinkRate;
            blinkDays += 1;
            if (data.avgBlinkRate < 15) next.lowBlinkDays += 1;
          }
          next.drowsyEvents += Number(data.drowsyEvents) || 0;
          next.breaks += Number(data.breaks) || 0;
        });

        next.avgHealthScore =
          next.healthDays > 0 ? Math.round(scoreTotal / next.healthDays) : 0;
        next.healthAvgBlinkRate = blinkDays > 0 ? blinkTotal / blinkDays : 0;
        next.healthAvgDistanceCm = distanceDays > 0 ? distanceTotal / distanceDays : 0;
      } catch {
        // Collection may be empty or rules may block it.
      }
    } catch (error) {
      console.warn('[ParentReport] Failed to load report:', error);
    } finally {
      setSummary(next);
      setLoading(false);
    }
  }, [childId]);

  useEffect(() => {
    void load();
  }, [load]);

  const usedPct = nextPct(summary);
  const timeColor =
    usedPct >= 1 ? colors.error : usedPct >= 0.75 ? colors.warning : colors.success;
  const healthColor =
    summary.healthDays === 0
      ? colors.textSecondary
      : summary.avgHealthScore >= 80
        ? colors.success
        : summary.avgHealthScore >= 55
          ? colors.warning
          : colors.error;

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
        <View style={styles.headerText}>
          <Text style={[styles.headerTitle, { color: colors.text, fontSize: fonts.large }]}>
            {name}
          </Text>
          <Text style={[styles.headerSubtitle, { color: colors.textSecondary }]}>
            Last 7 days
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => void load()}
          style={[styles.iconButton, { backgroundColor: glass.fillStrong, borderColor: glass.border }]}
          accessibilityLabel="Refresh report"
        >
          <Ionicons name="refresh" size={19} color={colors.primary} />
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
            Building report…
          </Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <View style={[styles.hero, { backgroundColor: colors.primary }, isDark && styles.heroDark]}>
            <Text style={[styles.heroEyebrow, { color: colors.textOnPrimary }]}>Today</Text>
            <Text style={[styles.heroValue, { color: colors.textOnPrimary }]}>
              {formatDuration(summary.screenTimeSeconds)}
            </Text>
            <Text style={[styles.heroLabel, { color: colors.textOnPrimary }]}>
              screen time
              {summary.limitEnabled ? ` of a ${summary.limitHours}h limit` : ''}
            </Text>
            {summary.limitEnabled && (
              <View style={[styles.heroTrack, { backgroundColor: 'rgba(255,255,255,0.25)' }]}>
                <View
                  style={[
                    styles.heroFill,
                    {
                      backgroundColor: colors.textOnPrimary,
                      width: `${Math.round(Math.min(1, usedPct) * 100)}%` as `${number}%`,
                    },
                  ]}
                />
              </View>
            )}
          </View>

          <View style={styles.grid}>
            <Metric
              icon="sparkles-outline"
              label="Care points"
              value={`${summary.carePoints}`}
              sub={`${summary.careStreak} day streak`}
              accent={colors.primary}
              colors={colors}
            />
            <Metric
              icon="eye-outline"
              label="Blink sessions"
              value={`${summary.blinkSessions}`}
              sub={
                summary.avgBlinkRate > 0
                  ? `${summary.avgBlinkRate.toFixed(1)} blinks/min avg`
                  : 'No sessions yet'
              }
              accent={colors.info}
              colors={colors}
            />
            <Metric
              icon="fitness-outline"
              label="Exercises"
              value={`${summary.exercises}`}
              sub={`${summary.exerciseDays} active day${summary.exerciseDays === 1 ? '' : 's'}`}
              accent={colors.success}
              colors={colors}
            />
            <Metric
              icon="time-outline"
              label="Last blink"
              value={relative(summary.lastBlink)}
              sub="Latest camera check"
              accent={colors.warning}
              colors={colors}
            />
          </View>

          <GlassSurface
            variant="card"
            blur={false}
            style={styles.cardShell}
            contentStyle={styles.cardContent}
          >
            <View style={styles.cardTitleRow}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>
                Eye health this week
              </Text>
              <Text style={[styles.cardMeta, { color: colors.textSecondary }]}>
                {summary.healthDays} day{summary.healthDays === 1 ? '' : 's'} of data
              </Text>
            </View>
            {summary.healthDays === 0 ? (
              <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
                No live monitoring has synced yet. Ask your child to open
                VisionGuard with camera monitoring enabled.
              </Text>
            ) : (
              <>
                <StatusRow
                  icon="pulse-outline"
                  label="Average health score"
                  value={`${summary.avgHealthScore} / 100`}
                  tint={healthColor}
                  colors={colors}
                />
                <StatusRow
                  icon="eye-outline"
                  label="Average blink rate"
                  value={
                    summary.healthAvgBlinkRate > 0
                      ? `${summary.healthAvgBlinkRate.toFixed(1)} / min`
                      : 'No readings'
                  }
                  colors={colors}
                />
                <StatusRow
                  icon="phone-portrait-outline"
                  label="Average screen distance"
                  value={
                    summary.healthAvgDistanceCm > 0
                      ? `${Math.round(summary.healthAvgDistanceCm)} cm`
                      : 'No readings'
                  }
                  colors={colors}
                />
                <StatusRow
                  icon="bed-outline"
                  label="Drowsiness alerts"
                  value={`${summary.drowsyEvents}`}
                  colors={colors}
                />
                <StatusRow
                  icon="leaf-outline"
                  label="Completed breaks"
                  value={`${summary.breaks}`}
                  colors={colors}
                />
                {summary.lowBlinkDays > 0 && (
                  <StatusRow
                    icon="warning-outline"
                    label="Low-blink days"
                    value={`${summary.lowBlinkDays} of ${summary.healthDays}`}
                    tint={colors.warning}
                    colors={colors}
                  />
                )}
              </>
            )}
          </GlassSurface>

          <GlassSurface variant="card" blur={false} contentStyle={styles.cardContent}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>Status</Text>
            <StatusRow
              icon={summary.limitEnabled ? 'shield-checkmark-outline' : 'shield-outline'}
              label="Screen time limit"
              value={summary.limitEnabled ? `${summary.limitHours}h per day` : 'Not set'}
              colors={colors}
            />
            <StatusRow
              icon={summary.exercises > 0 ? 'checkmark-circle' : 'ellipse-outline'}
              label="Eye exercises this week"
              value={summary.exercises > 0 ? `${summary.exercises} completed` : 'None yet'}
              colors={colors}
            />
            <StatusRow
              icon="leaf-outline"
              label="Last exercise"
              value={summary.lastExercise ?? 'None yet'}
              colors={colors}
            />
            <StatusRow
              icon={usedPct >= 1 ? 'warning-outline' : 'checkmark-circle-outline'}
              label="Today's usage"
              value={usedPct >= 1 ? 'Over the daily limit' : 'Within the daily limit'}
              tint={timeColor}
              colors={colors}
            />
          </GlassSurface>

          <Text style={[styles.footer, { color: colors.textSecondary }]}>
            Reports combine synced blink sessions, exercises and the daily
            eye-health summaries produced by live monitoring. If a section is
            empty, ask the child to open the app with monitoring enabled.
          </Text>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function nextPct(summary: Summary): number {
  if (!summary.limitEnabled || summary.limitHours <= 0) return 0;
  return summary.screenTimeSeconds / (summary.limitHours * 3600);
}

function Metric({
  icon,
  label,
  value,
  sub,
  accent,
  colors,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
  sub: string;
  accent: string;
  colors: ReturnType<typeof useTheme>['colors'];
}) {
  const { isDark, isHighContrast } = useTheme();
  const glass = getGlassTokens(isDark, colors, isHighContrast);
  return (
    <View style={[styles.metric, { backgroundColor: glass.fill, borderColor: glass.border }]}>
      <Ionicons name={icon} size={17} color={accent} />
      <Text style={[styles.metricValue, { color: colors.text }]} numberOfLines={1}>
        {value}
      </Text>
      <Text style={[styles.metricLabel, { color: colors.textSecondary }]}>{label}</Text>
      <Text style={[styles.metricSub, { color: colors.textSecondary }]} numberOfLines={1}>
        {sub}
      </Text>
    </View>
  );
}

function StatusRow({
  icon,
  label,
  value,
  tint,
  colors,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
  tint?: string;
  colors: ReturnType<typeof useTheme>['colors'];
}) {
  return (
    <View style={[styles.statusRow, { borderTopColor: colors.border }]}>
      <Ionicons name={icon} size={17} color={tint ?? colors.primary} />
      <Text style={[styles.statusLabel, { color: colors.text }]}>{label}</Text>
      <Text style={[styles.statusValue, { color: colors.textSecondary }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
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
  headerText: { flex: 1 },
  headerTitle: { fontWeight: '700' },
  headerSubtitle: { fontSize: 12, marginTop: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  loadingText: { fontSize: 13 },
  content: { padding: 16, paddingBottom: 40 },
  hero: { borderRadius: 20, padding: 20, marginBottom: 16 },
  heroDark: { opacity: 0.95 },
  heroEyebrow: { fontSize: 11, fontWeight: '800', letterSpacing: 0.2, opacity: 0.85 },
  heroValue: { fontSize: 40, fontWeight: '800', marginTop: 6 },
  heroLabel: { fontSize: 13, opacity: 0.9, marginTop: 2 },
  heroTrack: { height: 6, borderRadius: 3, overflow: 'hidden', marginTop: 12 },
  heroFill: { height: '100%', borderRadius: 3 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 16 },
  metric: {
    flexBasis: '47%',
    flexGrow: 1,
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
  },
  metricValue: { fontSize: 19, fontWeight: '800', marginTop: 8 },
  metricLabel: { fontSize: 12, fontWeight: '600', marginTop: 2 },
  metricSub: { fontSize: 11, marginTop: 3 },
  cardShell: { marginBottom: 16 },
  cardContent: { padding: 16 },
  cardTitle: { fontSize: 16, fontWeight: '700', marginBottom: 4 },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardMeta: { fontSize: 11, fontWeight: '600' },
  emptyText: { fontSize: 12.5, lineHeight: 19, marginTop: 10 },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    marginTop: 2,
  },
  statusLabel: { flex: 1, fontSize: 13, fontWeight: '600' },
  statusValue: { fontSize: 12, maxWidth: '48%', textAlign: 'right' },
  footer: { fontSize: 11, lineHeight: 17, marginTop: 16, textAlign: 'center' },
});
