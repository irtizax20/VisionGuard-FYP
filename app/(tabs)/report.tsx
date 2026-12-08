import { Ionicons } from '@expo/vector-icons';
import { router, useNavigation } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import LogoutButton from '../../components/ui/LogoutButton';
import { AmbientBackdrop, GlassSurface } from '../../components/glass';
import { getGlassTokens } from '../../constants/glass';
import { useMonitoring } from '../../contexts/MonitoringContext';
import { useScreenTime } from '../../contexts/ScreenTimeContext';
import { useTheme } from '../../hooks/useTheme';
import EyeHealthHistoryService, {
  DaySummary,
  localDateKey,
  parseDateKey,
} from '../../services/EyeHealthHistoryService';
import ScreenTimeSyncService from '../../services/ScreenTimeSyncService';

type Range = 'day' | 'week' | 'month';
type Metric = 'score' | 'screen' | 'blink';

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function formatDuration(seconds: number): string {
  if (seconds <= 0) return '0m';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function formatDateLabel(date: Date, range: Range): string {
  if (range === 'day') {
    return date.toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
    });
  }
  if (range === 'week') {
    const start = addDays(date, -6);
    const startLabel = start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const endLabel = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return `${startLabel} – ${endLabel}`;
  }
  return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function recommendationFor(day: DaySummary): string[] {
  if (!day.hasData) {
    return [
      'No monitoring data was recorded for this day. Start live monitoring on the Home tab to capture distance, blink and fatigue readings.',
    ];
  }

  const tips: string[] = [];
  if (day.screenTimeSec > 6 * 3600) {
    tips.push('Screen time is high today. Schedule a longer break away from every screen.');
  } else if (day.screenTimeSec > 4 * 3600) {
    tips.push('Take a 5-minute break every hour to keep strain from building up.');
  }
  if (day.avgBlinkRate > 0 && day.avgBlinkRate < 15) {
    tips.push('Your blink rate is low. Blink fully and slowly a few times each minute.');
  }
  if (day.avgDistanceCm > 0 && day.avgDistanceCm < 35) {
    tips.push('The phone was often closer than 35 cm. Hold it at arm’s length.');
  }
  if (day.drowsyEvents > 0) {
    tips.push('Drowsiness was detected. Rest or step outside instead of pushing through.');
  }
  if (day.breaks === 0 && day.screenTimeSec > 2 * 3600) {
    tips.push('No completed rest was recorded. Use the guided break to reset your focus.');
  }
  if (tips.length === 0) {
    tips.push('Good balance today. Keep following the 20-20-20 rule and stay hydrated.');
  }
  return tips;
}

function scoreLabel(score: number): string {
  if (score >= 85) return 'Excellent';
  if (score >= 70) return 'Good';
  if (score >= 55) return 'Fair';
  return 'Needs rest';
}

export default function ReportScreen(): React.JSX.Element {
  const nav = useNavigation();
  const { colors, fonts, borderRadius, isDark, isHighContrast } = useTheme();
  const glass = getGlassTokens(isDark, colors, isHighContrast);
  const { screenTimeSeconds } = useScreenTime();
  const { snapshot, live } = useMonitoring();

  const [range, setRange] = useState<Range>('week');
  const [metric, setMetric] = useState<Metric>('score');
  const [anchor, setAnchor] = useState<Date>(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  });
  const [summaries, setSummaries] = useState<DaySummary[]>([]);
  const [selectedDate, setSelectedDate] = useState<string>(() => localDateKey());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const screenTimeRef = useRef(screenTimeSeconds);
  useEffect(() => {
    screenTimeRef.current = screenTimeSeconds;
  }, [screenTimeSeconds]);

  React.useLayoutEffect(() => {
    nav.setOptions({ headerRight: () => <LogoutButton /> });
  }, [nav]);

  // ── Load the selected range ──────────────────────────────────────────────
  const load = useCallback(async () => {
    setLoading(true);
    try {
      let data: DaySummary[];
      if (range === 'day') {
        data = [await EyeHealthHistoryService.getDay(anchor)];
      } else if (range === 'week') {
        data = await EyeHealthHistoryService.getRange(anchor, 7);
      } else {
        data = await EyeHealthHistoryService.getMonth(anchor.getFullYear(), anchor.getMonth());
      }

      const todayKey = localDateKey();
      data = data.map(day =>
        day.date === todayKey && screenTimeRef.current > day.screenTimeSec
          ? { ...day, screenTimeSec: screenTimeRef.current }
          : day,
      );

      setSummaries(data);
      setSelectedDate(prev => {
        if (data.some(day => day.date === prev)) return prev;
        return (
          data.find(day => day.date === todayKey)?.date ??
          data[data.length - 1]?.date ??
          todayKey
        );
      });
    } finally {
      setLoading(false);
    }
  }, [range, anchor]);

  useEffect(() => {
    void load();
  }, [load, reloadTick]);

  // Coalesce real-time history writes so the report does not reload constantly.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = EyeHealthHistoryService.subscribe(() => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        setReloadTick(tick => tick + 1);
      }, 15_000);
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await (ScreenTimeSyncService as any).fetchTodayData?.();
      await load();
    } finally {
      setRefreshing(false);
    }
  }, [load]);

  // ── Derived aggregate ────────────────────────────────────────────────────
  const todayKey = localDateKey();
  const selected = useMemo(
    () => summaries.find(day => day.date === selectedDate) ?? summaries[summaries.length - 1],
    [summaries, selectedDate],
  );

  const aggregate = useMemo(() => {
    const withData = summaries.filter(day => day.hasData);
    const avg = (values: number[]) =>
      values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
    return {
      avgScore:
        withData.length > 0
          ? Math.round(withData.reduce((sum, day) => sum + day.healthScore, 0) / withData.length)
          : 0,
      totalScreen: summaries.reduce((sum, day) => sum + day.screenTimeSec, 0),
      avgBlink: avg(summaries.map(day => day.avgBlinkRate).filter(value => value > 0)),
      avgDistance: avg(summaries.map(day => day.avgDistanceCm).filter(value => value > 0)),
      avgFatigue: avg(summaries.map(day => day.avgFatigue).filter(value => value > 0)),
      drowsy: summaries.reduce((sum, day) => sum + day.drowsyEvents, 0),
      breaks: summaries.reduce((sum, day) => sum + day.breaks, 0),
      exercises: summaries.reduce((sum, day) => sum + day.exercises, 0),
      violations: summaries.reduce((sum, day) => sum + day.distanceViolations, 0),
      daysWithData: withData.length,
    };
  }, [summaries]);

  const liveToday =
    live && snapshot && selected?.date === todayKey
      ? {
          distance: snapshot.distanceCm,
          blink: snapshot.blinkRate,
          fatigue: snapshot.fatigueScore,
        }
      : null;

  const displayedScore = selected?.healthScore ?? 0;
  const scoreColor = !selected?.hasData
    ? colors.textSecondary
    : displayedScore >= 80
      ? colors.success
      : displayedScore >= 55
        ? colors.warning
        : colors.error;

  // ── Chart data ───────────────────────────────────────────────────────────
  const chartData = useMemo(
    () =>
      summaries.map(day => {
        const date = parseDateKey(day.date);
        return {
          date: day.date,
          label:
            range === 'month'
              ? String(date.getDate())
              : date.toLocaleDateString('en-US', { weekday: 'short' }),
          value:
            metric === 'score'
              ? day.healthScore
              : metric === 'screen'
                ? day.screenTimeSec / 60
                : day.avgBlinkRate,
        };
      }),
    [summaries, range, metric],
  );
  const maxChartValue = Math.max(1, ...chartData.map(item => item.value));

  const handleShift = useCallback(
    (direction: 1 | -1) => {
      setAnchor(current => {
        if (range === 'day') return addDays(current, direction);
        if (range === 'week') return addDays(current, direction * 7);
        return new Date(current.getFullYear(), current.getMonth() + direction, 1);
      });
    },
    [range],
  );

  const canGoNext = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (range === 'day') return anchor < today;
    if (range === 'week') return addDays(anchor, 7) <= addDays(today, 1);
    return (
      anchor.getFullYear() < today.getFullYear() ||
      (anchor.getFullYear() === today.getFullYear() && anchor.getMonth() < today.getMonth())
    );
  }, [anchor, range]);

  const goToday = useCallback(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    setAnchor(today);
    setSelectedDate(localDateKey());
  }, []);

  const isCurrentPeriod =
    range === 'day'
      ? isSameDay(anchor, new Date())
      : range === 'week'
        ? isSameDay(addDays(anchor, 0), new Date())
        : anchor.getFullYear() === new Date().getFullYear() &&
          anchor.getMonth() === new Date().getMonth();

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={refresh}
          tintColor={colors.primary}
          colors={[colors.primary]}
        />
      }
    >
      <AmbientBackdrop />
      <View style={styles.header}>
        <View style={styles.headerRow}>
          <View style={styles.headerText}>
            <Text style={[styles.title, { color: colors.text, fontSize: fonts.xxlarge }]}>
              Eye health history
            </Text>
            <Text
              style={[styles.subtitle, { color: colors.textSecondary, fontSize: fonts.medium }]}
            >
              Daily, weekly and monthly trends from live monitoring.
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => router.push('/report-export' as never)}
            style={[styles.exportButton, { borderColor: glass.border, backgroundColor: glass.fillStrong }]}
            accessibilityLabel="Export a shareable report"
          >
            <Ionicons name="share-outline" size={19} color={colors.primary} />
          </TouchableOpacity>
        </View>
      </View>

      {/* Range switcher */}
      <View style={[styles.segment, { backgroundColor: glass.fillStrong, borderColor: glass.border }]}>
        {(['day', 'week', 'month'] as Range[]).map(item => {
          const active = range === item;
          const label = item === 'day' ? 'Day' : item === 'week' ? 'Week' : 'Month';
          return (
            <TouchableOpacity
              key={item}
              onPress={() => setRange(item)}
              style={[styles.segmentItem, active && { backgroundColor: colors.primary }]}
            >
              <Text
                style={[
                  styles.segmentText,
                  { color: active ? colors.textOnPrimary : colors.textSecondary },
                ]}
              >
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Period navigator */}
      <View style={styles.periodRow}>
        <TouchableOpacity
          onPress={() => handleShift(-1)}
          style={[styles.arrowButton, { borderColor: glass.border, backgroundColor: glass.fillStrong }]}
          accessibilityLabel="Previous period"
        >
          <Ionicons name="chevron-back" size={18} color={colors.text} />
        </TouchableOpacity>
        <View style={styles.periodTextWrap}>
          <Text style={[styles.periodLabel, { color: colors.text }]}>
            {formatDateLabel(anchor, range)}
          </Text>
          {!isCurrentPeriod && (
            <TouchableOpacity onPress={goToday}>
              <Text style={[styles.todayLink, { color: colors.primary }]}>Back to today</Text>
            </TouchableOpacity>
          )}
        </View>
        <TouchableOpacity
          onPress={() => handleShift(1)}
          disabled={!canGoNext}
          style={[
            styles.arrowButton,
            {
              borderColor: glass.border,
              backgroundColor: glass.fillStrong,
              opacity: canGoNext ? 1 : 0.35,
            },
          ]}
          accessibilityLabel="Next period"
        >
          <Ionicons name="chevron-forward" size={18} color={colors.text} />
        </TouchableOpacity>
      </View>

      {loading && summaries.length === 0 ? (
        <View style={styles.loadingBlock}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
            Loading your history…
          </Text>
        </View>
      ) : (
        <>
          {/* Summary tiles */}
          <View style={styles.summaryGrid}>
            <SummaryTile
              label="Avg eye score"
              value={aggregate.daysWithData > 0 ? `${aggregate.avgScore}` : '—'}
              unit={aggregate.daysWithData > 0 ? '/100' : ''}
              tone={
                aggregate.daysWithData === 0
                  ? colors.textSecondary
                  : aggregate.avgScore >= 80
                    ? colors.success
                    : aggregate.avgScore >= 55
                      ? colors.warning
                      : colors.error
              }
              colors={colors}
            />
            <SummaryTile
              label="Screen time"
              value={formatDuration(aggregate.totalScreen)}
              tone={colors.text}
              colors={colors}
            />
            <SummaryTile
              label="Avg blink"
              value={aggregate.avgBlink > 0 ? `${Math.round(aggregate.avgBlink)}` : '—'}
              unit={aggregate.avgBlink > 0 ? '/min' : ''}
              tone={aggregate.avgBlink > 0 && aggregate.avgBlink < 15 ? colors.warning : colors.success}
              colors={colors}
            />
            <SummaryTile
              label="Avg distance"
              value={aggregate.avgDistance > 0 ? `${Math.round(aggregate.avgDistance)}` : '—'}
              unit={aggregate.avgDistance > 0 ? 'cm' : ''}
              tone={aggregate.avgDistance > 0 && aggregate.avgDistance < 35 ? colors.warning : colors.success}
              colors={colors}
            />
          </View>

          {/* Trend chart */}
          <GlassSurface
            variant="card"
            blur={false}
            style={styles.cardShell}
            contentStyle={styles.cardContent}
          >
            <View style={styles.cardHeader}>
              <Text style={[styles.cardTitle, { color: colors.text, fontSize: fonts.large }]}>
                Trend
              </Text>
              <View style={[styles.metricSwitch, { borderColor: colors.border }]}>
                {(['score', 'screen', 'blink'] as Metric[]).map(item => {
                  const active = metric === item;
                  return (
                    <TouchableOpacity
                      key={item}
                      onPress={() => setMetric(item)}
                      style={[styles.metricItem, active && { backgroundColor: colors.primarySoft }]}
                    >
                      <Text
                        style={[
                          styles.metricText,
                          { color: active ? colors.primary : colors.textSecondary },
                        ]}
                      >
                        {item === 'score' ? 'Score' : item === 'screen' ? 'Screen' : 'Blink'}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chartScroll}
            >
              {chartData.map(item => {
                const height = Math.max(3, (item.value / maxChartValue) * 92);
                const isSelected = item.date === selectedDate;
                const barColor =
                  metric === 'score'
                    ? item.value >= 80
                      ? colors.success
                      : item.value >= 55
                        ? colors.warning
                        : colors.error
                    : colors.primary;
                return (
                  <TouchableOpacity
                    key={item.date}
                    style={styles.chartColumn}
                    onPress={() => setSelectedDate(item.date)}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.chartValue, { color: colors.textSecondary }]}>
                      {metric === 'screen'
                        ? `${Math.round(item.value)}m`
                        : `${Math.round(item.value)}`}
                    </Text>
                    <View
                      style={[
                        styles.bar,
                        {
                          height,
                          backgroundColor: isSelected ? barColor : barColor + '66',
                        },
                      ]}
                    />
                    <Text
                      style={[
                        styles.chartLabel,
                        {
                          color: isSelected ? colors.text : colors.textSecondary,
                          fontWeight: isSelected ? '700' : '500',
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {item.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <Text style={[styles.chartHint, { color: colors.textSecondary }]}>
              Tap a bar to open that day.
            </Text>
          </GlassSurface>

          {/* Day chips (week / month) */}
          {range !== 'day' && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
            >
              {summaries.map(day => {
                const active = day.date === selectedDate;
                const date = parseDateKey(day.date);
                return (
                  <TouchableOpacity
                    key={day.date}
                    onPress={() => setSelectedDate(day.date)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? colors.primary : glass.fill,
                        borderColor: active ? colors.primary : glass.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipDay,
                        { color: active ? colors.textOnPrimary : colors.textSecondary },
                      ]}
                    >
                      {date.toLocaleDateString('en-US', { weekday: 'short' })}
                    </Text>
                    <Text
                      style={[
                        styles.chipDate,
                        { color: active ? colors.textOnPrimary : colors.text },
                      ]}
                    >
                      {date.getDate()}
                    </Text>
                    <View
                      style={[
                        styles.chipDot,
                        {
                          backgroundColor: !day.hasData
                            ? 'transparent'
                            : day.healthScore >= 80
                              ? colors.success
                              : day.healthScore >= 55
                                ? colors.warning
                                : colors.error,
                        },
                      ]}
                    />
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}

          {/* Selected-day detail */}
          {selected && (
            <GlassSurface
              variant="card"
              blur={false}
              style={styles.cardShell}
              contentStyle={styles.cardContent}
            >
              <View style={styles.detailHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.cardTitle, { color: colors.text, fontSize: fonts.large }]}>
                    {parseDateKey(selected.date).toLocaleDateString('en-US', {
                      weekday: 'long',
                      month: 'long',
                      day: 'numeric',
                    })}
                  </Text>
                  <Text style={[styles.detailSub, { color: colors.textSecondary }]}>
                    {selected.hasData
                      ? `${selected.samples} live samples recorded`
                      : 'No monitoring data recorded for this day'}
                  </Text>
                </View>
                <View style={[styles.scoreRing, { borderColor: scoreColor }]}>
                  <Text style={[styles.scoreValue, { color: scoreColor }]}>
                    {selected.hasData ? selected.healthScore : '—'}
                  </Text>
                  <Text style={[styles.scoreCaption, { color: colors.textSecondary }]}>score</Text>
                </View>
              </View>

              {liveToday?.distance && liveToday.distance > 0 && (
                <View style={[styles.liveStrip, { backgroundColor: colors.successSoft }]}>
                  <View style={[styles.liveDot, { backgroundColor: colors.success }]} />
                  <Text style={[styles.liveText, { color: colors.text }]}>
                    Live now: {liveToday.distance} cm
                    {liveToday.blink > 0 ? ` · ${liveToday.blink} blinks/min` : ''}
                    {liveToday.fatigue >= 0 ? ` · ${Math.round(liveToday.fatigue)}% fatigue` : ''}
                  </Text>
                </View>
              )}

              <View style={styles.detailGrid}>
                <DetailRow
                  icon="phone-portrait-outline"
                  label="Screen time"
                  value={formatDuration(selected.screenTimeSec)}
                  colors={colors}
                />
                <DetailRow
                  icon="eye-outline"
                  label="Avg blink rate"
                  value={selected.avgBlinkRate > 0 ? `${Math.round(selected.avgBlinkRate)}/min` : '—'}
                  colors={colors}
                />
                <DetailRow
                  icon="resize-outline"
                  label="Avg distance"
                  value={selected.avgDistanceCm > 0 ? `${Math.round(selected.avgDistanceCm)} cm` : '—'}
                  colors={colors}
                />
                <DetailRow
                  icon="pulse-outline"
                  label="Avg fatigue"
                  value={selected.avgFatigue > 0 ? `${Math.round(selected.avgFatigue)}%` : '—'}
                  colors={colors}
                />
                <DetailRow
                  icon="water-outline"
                  label="Avg redness"
                  value={selected.avgRedness > 0 ? `${Math.round(selected.avgRedness * 100)}%` : '—'}
                  colors={colors}
                />
                <DetailRow
                  icon="alert-circle-outline"
                  label="Proximity alerts"
                  value={`${selected.distanceViolations}`}
                  colors={colors}
                />
                <DetailRow
                  icon="moon-outline"
                  label="Drowsiness alerts"
                  value={`${selected.drowsyEvents}`}
                  colors={colors}
                />
                <DetailRow
                  icon="checkmark-done-outline"
                  label="Rest breaks"
                  value={`${selected.breaks}`}
                  colors={colors}
                />
                <DetailRow
                  icon="fitness-outline"
                  label="Eye exercises"
                  value={`${selected.exercises}`}
                  colors={colors}
                />
              </View>

              <View style={[styles.tipBlock, { backgroundColor: colors.background }]}>
                <View style={styles.tipHeader}>
                  <Ionicons name="bulb-outline" size={15} color={colors.primary} />
                  <Text style={[styles.tipTitle, { color: colors.text }]}>
                    {scoreLabel(selected.healthScore)} · what to do next
                  </Text>
                </View>
                {recommendationFor(selected).map((tip, index) => (
                  <Text
                    key={index}
                    style={[styles.tipLine, { color: colors.textSecondary }]}
                  >
                    • {tip}
                  </Text>
                ))}
              </View>
            </GlassSurface>
          )}

          {/* Period totals */}
          <GlassSurface
            variant="card"
            blur={false}
            style={styles.cardShell}
            contentStyle={styles.cardContent}
          >
            <Text style={[styles.cardTitle, { color: colors.text, fontSize: fonts.large }]}>
              {range === 'day' ? 'Day totals' : range === 'week' ? 'Week totals' : 'Month totals'}
            </Text>
            <View style={styles.totalRow}>
              <TotalStat label="Breaks" value={`${aggregate.breaks}`} colors={colors} />
              <TotalStat label="Exercises" value={`${aggregate.exercises}`} colors={colors} />
              <TotalStat label="Drowsy" value={`${aggregate.drowsy}`} colors={colors} />
              <TotalStat label="Too close" value={`${aggregate.violations}`} colors={colors} />
            </View>
            <Text style={[styles.footnote, { color: colors.textSecondary }]}>
              {aggregate.daysWithData > 0
                ? `Based on ${aggregate.daysWithData} ${aggregate.daysWithData === 1 ? 'day' : 'days'} of monitoring data.`
                : 'No monitoring data yet. Start live monitoring on the Home tab or hold the phone naturally while the service runs.'}
            </Text>
          </GlassSurface>
        </>
      )}

      <Text style={[styles.footer, { color: colors.textSecondary }]}>
        VisionGuard supports eye comfort and is not a medical device. Redness is a
        camera heuristic, not a diagnosis. See an eye care professional for
        persistent symptoms.
      </Text>
      <View style={{ height: 24 }} />
    </ScrollView>
  );
}

function SummaryTile({
  label,
  value,
  unit,
  tone,
  colors,
}: {
  label: string;
  value: string;
  unit?: string;
  tone: string;
  colors: ReturnType<typeof useTheme>['colors'];
}) {
  const { isDark, isHighContrast } = useTheme();
  const glass = getGlassTokens(isDark, colors, isHighContrast);
  return (
    <View style={[styles.summaryTile, { backgroundColor: glass.fill, borderColor: glass.border }]}>
      <Text style={[styles.summaryValue, { color: tone }]}>
        {value}
        {unit ? <Text style={[styles.summaryUnit, { color: colors.textSecondary }]}>{unit}</Text> : null}
      </Text>
      <Text style={[styles.summaryLabel, { color: colors.textSecondary }]}>{label}</Text>
    </View>
  );
}

function DetailRow({
  icon,
  label,
  value,
  colors,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
  colors: ReturnType<typeof useTheme>['colors'];
}) {
  return (
    <View style={styles.detailRow}>
      <Ionicons name={icon} size={15} color={colors.primary} />
      <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>{label}</Text>
      <Text style={[styles.detailValue, { color: colors.text }]}>{value}</Text>
    </View>
  );
}

function TotalStat({
  label,
  value,
  colors,
}: {
  label: string;
  value: string;
  colors: ReturnType<typeof useTheme>['colors'];
}) {
  return (
    <View style={styles.totalStat}>
      <Text style={[styles.totalValue, { color: colors.text }]}>{value}</Text>
      <Text style={[styles.totalLabel, { color: colors.textSecondary }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 24 },
  header: { paddingTop: 8, paddingBottom: 14 },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  headerText: { flex: 1 },
  exportButton: {
    width: 42,
    height: 42,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  title: { fontWeight: '800', letterSpacing: -0.5 },
  subtitle: { marginTop: 4, lineHeight: 20 },
  segment: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: 1,
    padding: 4,
    marginBottom: 12,
  },
  segmentItem: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 9,
  },
  segmentText: { fontSize: 13, fontWeight: '700' },
  periodRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
    gap: 10,
  },
  arrowButton: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  periodTextWrap: { flex: 1, alignItems: 'center' },
  periodLabel: { fontSize: 14, fontWeight: '700', textAlign: 'center' },
  todayLink: { fontSize: 11, fontWeight: '600', marginTop: 2 },
  loadingBlock: { paddingVertical: 48, alignItems: 'center' },
  loadingText: { marginTop: 10, fontSize: 13 },
  summaryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  summaryTile: {
    flexBasis: '47%',
    flexGrow: 1,
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
  },
  summaryValue: { fontSize: 22, fontWeight: '800', fontVariant: ['tabular-nums'] },
  summaryUnit: { fontSize: 12, fontWeight: '600' },
  summaryLabel: { fontSize: 11, marginTop: 2 },
  cardShell: { marginBottom: 14 },
  cardContent: { padding: 14 },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    gap: 8,
  },
  cardTitle: { fontWeight: '700' },
  metricSwitch: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 9,
    overflow: 'hidden',
  },
  metricItem: { paddingHorizontal: 9, paddingVertical: 5 },
  metricText: { fontSize: 10.5, fontWeight: '700' },
  chartScroll: { alignItems: 'flex-end', paddingVertical: 4, gap: 6, minWidth: '100%' },
  chartColumn: {
    width: 30,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  chartValue: { fontSize: 9, marginBottom: 3 },
  bar: { width: 18, borderRadius: 4 },
  chartLabel: { fontSize: 9, marginTop: 4, textAlign: 'center' },
  chartHint: { fontSize: 10.5, marginTop: 8, textAlign: 'center' },
  chipRow: { gap: 8, paddingBottom: 14, paddingRight: 8 },
  chip: {
    width: 54,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 7,
    alignItems: 'center',
    gap: 1,
  },
  chipDay: { fontSize: 9.5, fontWeight: '600', textTransform: 'uppercase' },
  chipDate: { fontSize: 15, fontWeight: '800' },
  chipDot: { width: 5, height: 5, borderRadius: 3, marginTop: 2 },
  detailHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 10 },
  detailSub: { fontSize: 11, marginTop: 2 },
  scoreRing: {
    width: 62,
    height: 62,
    borderRadius: 31,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scoreValue: { fontSize: 20, fontWeight: '800', lineHeight: 23 },
  scoreCaption: { fontSize: 8.5, fontWeight: '600' },
  liveStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 8,
  },
  liveDot: { width: 6, height: 6, borderRadius: 3 },
  liveText: { fontSize: 11, fontWeight: '600', flex: 1 },
  detailGrid: { marginTop: 2 },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
  },
  detailLabel: { flex: 1, fontSize: 12 },
  detailValue: { fontSize: 12.5, fontWeight: '700' },
  tipBlock: { borderRadius: 11, padding: 11, marginTop: 8 },
  tipHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 5 },
  tipTitle: { fontSize: 12, fontWeight: '700', flex: 1 },
  tipLine: { fontSize: 11.5, lineHeight: 17, marginTop: 2 },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 10,
    marginBottom: 8,
  },
  totalStat: { alignItems: 'center', flex: 1 },
  totalValue: { fontSize: 19, fontWeight: '800' },
  totalLabel: { fontSize: 10 },
  footnote: { fontSize: 11, lineHeight: 16, marginTop: 4 },
  footer: { fontSize: 10.5, lineHeight: 15, textAlign: 'center', marginTop: 4 },
});
