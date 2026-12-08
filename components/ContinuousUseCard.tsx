/**
 * ContinuousUseCard.tsx
 *
 * Shows the live continuous-use clock that drives the enforced break. Seeing
 * the actual accumulated time makes it obvious that the timer starts from zero
 * after login rather than inheriting a stale session.
 */

import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../hooks/useTheme';
import EnforcedBreakService, { BreakProgress } from '../services/EnforcedBreakService';
import { GlassIcon, GlassSurface } from './glass';

function formatDuration(ms: number): string {
  const totalMinutes = Math.max(0, Math.floor(ms / 60_000));
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (totalMinutes > 0) return `${m}m`;
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${seconds}s`;
}

function formatRestDuration(seconds: number): string {
  if (seconds >= 60) {
    const minutes = Math.round(seconds / 60);
    return `${minutes}-minute`;
  }
  return `${Math.max(1, Math.round(seconds))}-second`;
}

export default function ContinuousUseCard(): React.JSX.Element {
  const { colors, fonts } = useTheme();
  const [progress, setProgress] = useState<BreakProgress>(() =>
    EnforcedBreakService.getProgress(),
  );

  useEffect(() => {
    const update = () => setProgress(EnforcedBreakService.getProgress());
    update();
    const interval = setInterval(update, 5000);
    return () => clearInterval(interval);
  }, []);

  const percent = Math.round(progress.progress * 100);
  const urgentThreshold = Math.min(5 * 60 * 1000, progress.limitMs * 0.2);
  const urgent = progress.remainingMs <= urgentThreshold;
  const tone = urgent ? colors.warning : colors.primary;
  const restLabel = formatRestDuration(EnforcedBreakService.getBlackoutDurationSeconds());

  return (
    <GlassSurface
      variant="card"
      blur={false}
      style={styles.cardShell}
      contentStyle={styles.cardContent}
    >
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <GlassIcon name="hourglass-outline" size={15} color={tone} />
          <Text style={[styles.title, { color: colors.text, fontSize: fonts.large }]}>
            Continuous screen use
          </Text>
        </View>
        <Text style={[styles.remaining, { color: tone }]}>
          {formatDuration(progress.remainingMs)} left
        </Text>
      </View>

      <View style={[styles.track, { backgroundColor: colors.border }]}>
        <LinearGradient
          colors={urgent ? [colors.warning, '#F59E0B'] : [colors.primary, colors.secondary]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={[
            styles.fill,
            { width: `${Math.min(100, percent)}%` as `${number}%` },
          ]}
        />
      </View>

      <Text style={[styles.caption, { color: colors.textSecondary }]}>
        {formatDuration(progress.elapsedMs)} of {formatDuration(progress.limitMs)} continuous use
        {progress.demoMode ? ' · demo mode' : ''}. A{' '}
        {restLabel} guided rest is enforced when the bar fills.
      </Text>
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  cardShell: { marginBottom: 16 },
  cardContent: { padding: 14 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1 },
  title: { fontWeight: '700' },
  remaining: { fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3 },
  caption: { fontSize: 11, lineHeight: 16, marginTop: 8 },
});
