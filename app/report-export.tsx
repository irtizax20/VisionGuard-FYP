// app/report.tsx — VisionGuard In-App Report Generator
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Asset } from 'expo-asset';
import * as FileSystem from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import {
  collection,
  getDocs,
  orderBy,
  query,
  Timestamp,
  where,
} from 'firebase/firestore';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { auth, db } from '../firebase/firebaseConfig';
import { useTheme } from '../hooks/useTheme';
import { AmbientBackdrop } from '../components/glass';
import { getGlassTokens } from '../constants/glass';
import EyeHealthHistoryService, { DaySummary } from '../services/EyeHealthHistoryService';

const { width } = Dimensions.get('window');

// ─── Types ─────────────────────────────────────────────────────────────────────

type DateRange = '7days' | '30days';

interface DayStat {
  date: string; // 'YYYY-MM-DD'
  blinkCount: number;
  screenTimeSec: number;
  exerciseDone: boolean;
  distanceViolations: number;
  healthScore: number;
}

interface ReportData {
  userName: string;
  totalBlinkSessions: number;
  avgBlinkRate: number; // per minute
  totalExercises: number;
  avgScreenTimeSec: number;
  distanceViolations: number;
  days: DayStat[];
}

// ─── Helpers ───────────────────────────────────────────────────────────────────

function formatTime(sec: number): string {
  if (sec <= 0) return '0h 0m';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `${h}h ${m}m`;
}

function dateStr(d: Date): string {
  return d.toISOString().split('T')[0];
}

function daysAgo(n: number): Date {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(0, 0, 0, 0);
  return d;
}

function computeHealthScore(blink: number, screenSec: number, exercise: boolean): number {
  let score = 100;
  if (blink > 0 && blink < 12) score -= 20;
  if (screenSec > 6 * 3600) score -= 25;
  else if (screenSec > 4 * 3600) score -= 10;
  if (!exercise) score -= 10;
  return Math.max(0, score);
}

// ─── Mini Bar Chart ────────────────────────────────────────────────────────────

function BarChart({
  data,
  maxValue,
  barColor,
  labelColor,
  valueFormatter,
}: {
  data: { label: string; value: number }[];
  maxValue: number;
  barColor: string;
  labelColor: string;
  valueFormatter?: (v: number) => string;
}) {
  const BAR_WIDTH = Math.max(24, (width - 80) / Math.max(data.length, 1) - 6);
  const MAX_HEIGHT = 80;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4, marginTop: 8 }}>
      {data.map((item, i) => {
        const h = maxValue > 0 ? (item.value / maxValue) * MAX_HEIGHT : 0;
        return (
          <View key={i} style={{ alignItems: 'center', flex: 1 }}>
            <Text style={{ color: labelColor, fontSize: 9, marginBottom: 2 }}>
              {valueFormatter ? valueFormatter(item.value) : item.value}
            </Text>
            <View
              style={{
                width: BAR_WIDTH,
                height: Math.max(h, 2),
                backgroundColor: barColor,
                borderRadius: 4,
              }}
            />
            <Text style={{ color: labelColor, fontSize: 9, marginTop: 3 }} numberOfLines={1}>
              {item.label}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

// ─── Exercise Calendar ─────────────────────────────────────────────────────────

function ExerciseCalendar({
  days,
  textColor,
  successColor,
  borderColor,
}: {
  days: DayStat[];
  textColor: string;
  successColor: string;
  borderColor: string;
}) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
      {days.map((d, i) => {
        const label = new Date(d.date + 'T12:00:00').toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
        });
        return (
          <View
            key={i}
            style={{
              alignItems: 'center',
              width: 40,
              padding: 4,
              borderRadius: 8,
              borderWidth: 1,
              borderColor,
            }}
          >
            <Text style={{ color: textColor, fontSize: 9 }}>{label}</Text>
            <View
              style={{
                width: 10,
                height: 10,
                borderRadius: 5,
                backgroundColor: d.exerciseDone ? successColor : 'transparent',
                borderWidth: d.exerciseDone ? 0 : 1,
                borderColor,
                marginTop: 3,
              }}
            />
          </View>
        );
      })}
    </View>
  );
}

// ─── Recommendations ───────────────────────────────────────────────────────────

function buildRecommendations(data: ReportData): { text: string; color: string }[] {
  const recs: { text: string; color: string }[] = [];

  if (data.avgBlinkRate > 0 && data.avgBlinkRate < 12) {
    recs.push({
      text: 'Consider taking more conscious blink breaks. Your average blink rate is below the healthy 12/min threshold.',
      color: '#FF9800',
    });
  }

  if (data.avgScreenTimeSec > 6 * 3600) {
    recs.push({
      text: 'Your screen time is above recommended levels (6h/day). Try setting app timers or scheduling screen-free hours.',
      color: '#F44336',
    });
  }

  const exerciseDaysPerWeek =
    data.days.filter((d) => d.exerciseDone).length / Math.max(data.days.length / 7, 1);
  if (exerciseDaysPerWeek < 3) {
    recs.push({
      text: 'Try to complete eye exercises at least 5 days a week to maintain good eye health.',
      color: '#FF9800',
    });
  }

  if (data.distanceViolations > 5) {
    recs.push({
      text: `You had ${data.distanceViolations} distance violations. Hold your phone at least 35 cm from your face.`,
      color: '#F44336',
    });
  }

  if (recs.length === 0) {
    recs.push({
      text: 'Great job. Your eye health metrics are within healthy ranges. Keep up the good habits.',
      color: '#4CAF50',
    });
  }

  return recs;
}

// ─── PDF/HTML Generation ───────────────────────────────────────────────────────

async function loadLogoDataUri(): Promise<string | undefined> {
  try {
    const asset = Asset.fromModule(require('../assets/logo.png'));
    await asset.downloadAsync();
    const uri = asset.localUri ?? asset.uri;
    if (!uri) return undefined;
    const base64 = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    return `data:image/png;base64,${base64}`;
  } catch {
    // A missing logo should never block the report itself.
    return undefined;
  }
}

function buildHtmlReport(
  data: ReportData,
  rangeLabel: string,
  logoDataUri?: string,
): string {
  const recs = buildRecommendations(data);
  const recsHtml = recs
    .map(
      (r) =>
        `<li style="color:${r.color};margin-bottom:8px;">${r.text}</li>`,
    )
    .join('');

  const blinkBars = data.days
    .slice(-7)
    .map(
      (d) =>
        `<div style="display:inline-block;vertical-align:bottom;width:30px;height:${Math.min(d.blinkCount * 2, 80)}px;background:#2196F3;border-radius:4px 4px 0 0;margin:0 2px;"></div>`,
    )
    .join('');

  const stBars = data.days
    .slice(-7)
    .map(
      (d) =>
        `<div style="display:inline-block;vertical-align:bottom;width:30px;height:${Math.min((d.screenTimeSec / 3600) * 12, 80)}px;background:#FF9800;border-radius:4px 4px 0 0;margin:0 2px;"></div>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
<title>VisionGuard Eye Health Report</title>
<style>
  body { font-family: Arial, sans-serif; padding: 24px; color: #222; }
  h1 { color: #2B383D; } h2 { color: #2B383D; border-bottom: 2px solid #eee; padding-bottom:6px; }
  .brand { display:flex; align-items:center; gap:14px; margin-bottom:8px; }
  .brand img { width:58px; height:58px; border-radius:12px; }
  .brand-text { font-size:12px; color:#667; }
  .stat-grid { display:flex; flex-wrap:wrap; gap:12px; margin:12px 0; }
  .stat-box { flex:1; min-width:120px; background:#f5f5f5; border-radius:10px; padding:12px; text-align:center; }
  .stat-value { font-size:22px; font-weight:bold; color:#2B383D; }
  .stat-label { font-size:12px; color:#666; margin-top:4px; }
  .rec-list { list-style:none; padding:0; }
  .bar-wrap { display:flex; align-items:flex-end; gap:4px; height:90px; }
  footer { margin-top:32px; font-size:12px; color:#999; text-align:center; }
</style>
</head>
<body>
<div class="brand">
  ${logoDataUri ? `<img src="${logoDataUri}" alt="VisionGuard"/>` : ''}
  <div>
    <h1 style="margin:0;">VisionGuard eye health report</h1>
    <div class="brand-text">Measured eye-health summary</div>
  </div>
</div>
<p><strong>User:</strong> ${data.userName} &nbsp;&nbsp; <strong>Period:</strong> ${rangeLabel} &nbsp;&nbsp; <strong>Generated:</strong> ${new Date().toLocaleString()}</p>

<h2>Summary statistics</h2>
<div class="stat-grid">
  <div class="stat-box"><div class="stat-value">${data.totalBlinkSessions}</div><div class="stat-label">Blink sessions</div></div>
  <div class="stat-box"><div class="stat-value">${data.avgBlinkRate.toFixed(1)}/min</div><div class="stat-label">Avg blink rate</div></div>
  <div class="stat-box"><div class="stat-value">${data.totalExercises}</div><div class="stat-label">Eye exercises</div></div>
  <div class="stat-box"><div class="stat-value">${formatTime(data.avgScreenTimeSec)}/day</div><div class="stat-label">Avg screen time</div></div>
  <div class="stat-box"><div class="stat-value">${data.distanceViolations}</div><div class="stat-label">Distance violations</div></div>
</div>

<h2>Blink rate trend (last 7 days)</h2>
<div class="bar-wrap">${blinkBars}</div>

<h2>Screen time (last 7 days)</h2>
<div class="bar-wrap">${stBars}</div>

<h2>Recommendations</h2>
<ul class="rec-list">${recsHtml}</ul>

<footer>Generated by VisionGuard &bull; ${new Date().toLocaleDateString()}</footer>
</body>
</html>`;
}

// ─── Main Component ────────────────────────────────────────────────────────────

export default function ReportGeneratorScreen() {
  const { colors, fonts, spacing, borderRadius, isDark, isHighContrast } = useTheme();
  const glass = getGlassTokens(isDark, colors, isHighContrast);

  const [dateRange, setDateRange] = useState<DateRange>('7days');
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [data, setData] = useState<ReportData | null>(null);

  // ── Load Data ──────────────────────────────────────────────────────────────

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const user = auth.currentUser;
      const userId = user?.uid;
      const days = dateRange === '7days' ? 7 : 30;
      const since = daysAgo(days);
      const sinceTs = Timestamp.fromDate(since);

      // Build day skeletons
      const dayMap: Record<string, DayStat> = {};
      for (let i = 0; i < days; i++) {
        const d = daysAgo(days - 1 - i);
        const key = dateStr(d);
        dayMap[key] = {
          date: key,
          blinkCount: 0,
          screenTimeSec: 0,
          exerciseDone: false,
          distanceViolations: 0,
          healthScore: 100,
        };
      }

      let totalBlinkSessions = 0;
      let totalBlinkRate = 0;
      let totalExercises = 0;
      let distanceViolations = 0;
      let userName = user?.displayName ?? user?.email ?? 'VisionGuard User';

      if (userId) {
        // ── Blink Sessions ────────────────────────────────────────────────────
        try {
          const blinkQ = query(
            collection(db, 'blinkSessions'),
            where('userId', '==', userId),
            where('timestamp', '>=', sinceTs),
            orderBy('timestamp', 'asc'),
          );
          const blinkSnap = await getDocs(blinkQ);
          blinkSnap.forEach((doc) => {
            const d = doc.data();
            totalBlinkSessions++;
            const rate: number = d.blinkRate ?? d.blinksPerMinute ?? 0;
            totalBlinkRate += rate;
            const key = dateStr((d.timestamp as Timestamp).toDate());
            if (dayMap[key]) {
              dayMap[key].blinkCount += rate;
            }
          });
        } catch {
          // collection may not exist yet
        }

        // ── Eye Exercises ─────────────────────────────────────────────────────
        try {
          // Exercises are written with `completedAt`, not `timestamp`, so the
          // range filter is applied in JS instead of excluding every document.
          const exQ = query(
            collection(db, 'eyeExercises'),
            where('userId', '==', userId),
          );
          const exSnap = await getDocs(exQ);
          exSnap.forEach((doc) => {
            const d = doc.data();
            const stamp = (d.completedAt ?? d.timestamp) as Timestamp | undefined;
            if (!stamp) return;
            const when = stamp.toDate();
            if (when < since) return;
            totalExercises++;
            const key = dateStr(when);
            if (dayMap[key]) dayMap[key].exerciseDone = true;
          });
        } catch {
          // ignore
        }

        // ── Activity Log (distance violations) ────────────────────────────────
        try {
          const actQ = query(
            collection(db, 'activityLog'),
            where('userId', '==', userId),
            where('type', '==', 'distanceViolation'),
            where('timestamp', '>=', sinceTs),
          );
          const actSnap = await getDocs(actQ);
          actSnap.forEach((doc) => {
            distanceViolations++;
            const d = doc.data();
            const key = dateStr((d.timestamp as Timestamp).toDate());
            if (dayMap[key]) dayMap[key].distanceViolations++;
          });
        } catch {
          // ignore
        }
      }

      // ── Screen time from AsyncStorage ────────────────────────────────────────
      let totalScreenTime = 0;
      for (const key of Object.keys(dayMap)) {
        const storageKey = `screenTime_${userId}_${new Date(key + 'T12:00:00').toDateString()}`;
        const val = await AsyncStorage.getItem(storageKey);
        const sec = val ? parseInt(val, 10) : 0;
        dayMap[key].screenTimeSec = sec;
        totalScreenTime += sec;
      }

      // ── Health scores ─────────────────────────────────────────────────────────
      const dayList = Object.values(dayMap).sort((a, b) =>
        a.date.localeCompare(b.date),
      );

      // Prefer the camera-measured daily history. The legacy formula below is
      // only used for days that have no measured samples at all.
      let measuredByDate: Record<string, DaySummary> = {};
      try {
        const measured = await EyeHealthHistoryService.getRange(new Date(), days);
        measuredByDate = Object.fromEntries(measured.map(s => [s.date, s]));
      } catch {
        // Measured history is best-effort; fall back to legacy data.
      }

      dayList.forEach((d) => {
        const measured = measuredByDate[d.date];
        if (measured?.hasData) {
          d.healthScore = measured.healthScore;
          if (measured.screenTimeSec > 0) d.screenTimeSec = measured.screenTimeSec;
          d.distanceViolations = Math.max(d.distanceViolations, measured.distanceViolations);
          d.exerciseDone = d.exerciseDone || measured.exercises > 0;
        } else {
          d.healthScore = computeHealthScore(d.blinkCount, d.screenTimeSec, d.exerciseDone);
        }
      });

      // Recompute totals from the merged (measured-first) day values.
      totalScreenTime = dayList.reduce((sum, d) => sum + d.screenTimeSec, 0);
      distanceViolations = dayList.reduce((sum, d) => sum + d.distanceViolations, 0);

      const measuredExerciseDays = dayList.filter(
        d => (measuredByDate[d.date]?.exercises ?? 0) > 0,
      ).length;
      if (totalExercises === 0 && measuredExerciseDays > 0) {
        totalExercises = measuredExerciseDays;
      }

      let avgBlinkRate =
        totalBlinkSessions > 0 ? totalBlinkRate / totalBlinkSessions : 0;
      if (avgBlinkRate === 0) {
        const measuredBlinkDays = dayList
          .map(d => measuredByDate[d.date])
          .filter((s): s is DaySummary => Boolean(s?.hasData));
        if (measuredBlinkDays.length > 0) {
          avgBlinkRate =
            measuredBlinkDays.reduce((sum, s) => sum + s.avgBlinkRate, 0) /
            measuredBlinkDays.length;
        }
      }

      const avgScreenTimeSec = totalScreenTime / Math.max(days, 1);

      setData({
        userName,
        totalBlinkSessions,
        avgBlinkRate,
        totalExercises,
        avgScreenTimeSec,
        distanceViolations,
        days: dayList,
      });
    } catch (err) {
      console.error('[Report] Error loading data:', err);
    } finally {
      setLoading(false);
    }
  }, [dateRange]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // ── Save PDF directly to device folder (Android SAF) or Share/Print ───────

  const handleSavePdf = useCallback(async () => {
    if (!data) return;
    setGenerating(true);
    try {
      const rangeLabel = dateRange === '7days' ? 'Last 7 days' : 'Last 30 days';
      const html = buildHtmlReport(data, rangeLabel, await loadLogoDataUri());
      const stamp = new Date().toISOString().slice(0, 10);
      const fileName = `VisionGuard_Eye_Report_${stamp}.pdf`;

      if (Platform.OS === 'android' && FileSystem.StorageAccessFramework) {
        const result = await Print.printToFileAsync({ html, base64: true });
        const perms = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
        if (perms.granted && result.base64) {
          const pdfUri = await FileSystem.StorageAccessFramework.createFileAsync(
            perms.directoryUri,
            fileName,
            'application/pdf',
          );
          await FileSystem.writeAsStringAsync(pdfUri, result.base64, {
            encoding: FileSystem.EncodingType.Base64,
          });
          Alert.alert(
            'PDF downloaded',
            `Saved "${fileName}" to the folder you selected.`,
          );
          return;
        }
      }

      // iOS / fallback: open system print-to-PDF or share sheet
      await Print.printAsync({ html });
    } catch (err) {
      console.warn('[Report] Direct PDF save failed:', err);
      Alert.alert(
        'Could not save the PDF',
        'Please try again or use Share / Print PDF below.',
      );
    } finally {
      setGenerating(false);
    }
  }, [data, dateRange]);

  const handleGenerate = useCallback(async () => {
    if (!data) return;
    setGenerating(true);
    try {
      const rangeLabel = dateRange === '7days' ? 'Last 7 days' : 'Last 30 days';
      const html = buildHtmlReport(data, rangeLabel, await loadLogoDataUri());

      // Render a real PDF (not an HTML preview). expo-print uses Android's
      // WebView print framework / iOS UIPrintInteractionController under the
      // hood and returns a file URI we can keep and share.
      const { uri } = await Print.printToFileAsync({ html, base64: false });

      const stamp = new Date().toISOString().slice(0, 10);
      const fileName = `VisionGuard_Eye_Report_${stamp}.pdf`;
      const baseDir = FileSystem.documentDirectory ?? FileSystem.cacheDirectory;
      if (!baseDir) throw new Error('No writable directory available');
      const destination = `${baseDir}${fileName}`;
      await FileSystem.copyAsync({ from: uri, to: destination });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(destination, {
          mimeType: 'application/pdf',
          dialogTitle: 'Save or share your eye health report',
          UTI: 'com.adobe.pdf',
        });
      } else {
        Alert.alert(
          'PDF report ready',
          `Your report was saved as:\n${destination}\n\nOpen your Files app to view or share it.`,
        );
      }
    } catch (err) {
      console.warn('[Report] PDF generation failed:', err);
      Alert.alert(
        'Could not create the PDF',
        'Please try again. If the problem continues, check that the app has storage access.',
      );
    } finally {
      setGenerating(false);
    }
  }, [data, dateRange]);

  // ── Derived chart data ─────────────────────────────────────────────────────

  const last7 = useMemo(
    () => (data ? data.days.slice(-7) : []),
    [data],
  );

  const blinkChartData = useMemo(
    () =>
      last7.map((d) => ({
        label: new Date(d.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' }),
        value: Math.round(d.blinkCount),
      })),
    [last7],
  );

  const screenTimeChartData = useMemo(
    () =>
      last7.map((d) => ({
        label: new Date(d.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' }),
        value: d.screenTimeSec,
      })),
    [last7],
  );

  const maxBlink = useMemo(
    () => Math.max(...blinkChartData.map((d) => d.value), 1),
    [blinkChartData],
  );

  const maxST = useMemo(
    () => Math.max(...screenTimeChartData.map((d) => d.value), 1),
    [screenTimeChartData],
  );

  const recommendations = useMemo(
    () => (data ? buildRecommendations(data) : []),
    [data],
  );

  // ── Render ─────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <SafeAreaView style={[styles.center, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={[{ color: colors.textSecondary, marginTop: 12, fontSize: fonts.medium }]}>
          Loading your eye health data…
        </Text>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['bottom']}>
      <AmbientBackdrop />
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        showsVerticalScrollIndicator={false}
      >
        {/* ── Header ── */}
        <View style={[styles.header]}>
          <Ionicons name="document-text-outline" size={32} color={colors.primary} />
          <Text style={[styles.headerTitle, { color: colors.text, fontSize: fonts.xxxlarge }]}>
            Eye health report
          </Text>
          <Text style={[{ color: colors.textSecondary, fontSize: fonts.small, marginTop: 4 }]}>
            {data?.userName}
          </Text>
        </View>

        {/* ── Date Range Selector ── */}
        <View style={[styles.card, { backgroundColor: glass.fill, borderColor: glass.border }]}>
          <Text style={[styles.sectionTitle, { color: colors.text, fontSize: fonts.medium }]}>
            Date range
          </Text>
          <View style={[styles.row, { gap: 10, marginTop: 10 }]}>
            {(['7days', '30days'] as DateRange[]).map((r) => (
              <TouchableOpacity
                key={r}
                onPress={() => setDateRange(r)}
                style={[
                  styles.chipBtn,
                  {
                    backgroundColor: dateRange === r ? colors.primary : colors.background,
                    borderColor: dateRange === r ? colors.primary : colors.border,
                    flex: 1,
                  },
                ]}
              >
                <Text
                  style={{
                    color: dateRange === r ? colors.background : colors.text,
                    fontWeight: '600',
                    fontSize: fonts.small,
                    textAlign: 'center',
                  }}
                >
                  {r === '7days' ? 'Last 7 days' : 'Last 30 days'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* ── Summary Stats ── */}
        <View style={[styles.card, { backgroundColor: glass.fill, borderColor: glass.border }]}>
          <Text style={[styles.sectionTitle, { color: colors.text, fontSize: fonts.medium }]}>
            Summary statistics
          </Text>
          <View style={[styles.statGrid, { marginTop: 12 }]}>
            {[
              { label: 'Blink sessions', value: String(data?.totalBlinkSessions ?? 0) },
              {
                label: 'Avg blink rate',
                value: `${(data?.avgBlinkRate ?? 0).toFixed(1)}/min`,
              },
              { label: 'Eye exercises', value: String(data?.totalExercises ?? 0) },
              {
                label: 'Avg screen time',
                value: formatTime(data?.avgScreenTimeSec ?? 0),
              },
              {
                label: 'Distance violations',
                value: String(data?.distanceViolations ?? 0),
              },
            ].map((s, i) => (
              <View
                key={i}
                style={[
                  styles.statBox,
                  { backgroundColor: colors.background, borderColor: colors.border },
                ]}
              >
                <Text style={[styles.statValue, { color: colors.primary, fontSize: fonts.large }]}>
                  {s.value}
                </Text>
                <Text style={[styles.statLabel, { color: colors.textSecondary, fontSize: fonts.xsmall }]}>
                  {s.label}
                </Text>
              </View>
            ))}
          </View>
        </View>

        {/* ── Blink Rate Trend ── */}
        <View style={[styles.card, { backgroundColor: glass.fill, borderColor: glass.border }]}>
          <Text style={[styles.sectionTitle, { color: colors.text, fontSize: fonts.medium }]}>
            Blink rate trend (last 7 days)
          </Text>
          <BarChart
            data={blinkChartData}
            maxValue={maxBlink}
            barColor={colors.info}
            labelColor={colors.textSecondary}
          />
        </View>

        {/* ── Screen Time Chart ── */}
        <View style={[styles.card, { backgroundColor: glass.fill, borderColor: glass.border }]}>
          <Text style={[styles.sectionTitle, { color: colors.text, fontSize: fonts.medium }]}>
            Screen time (last 7 days)
          </Text>
          <BarChart
            data={screenTimeChartData}
            maxValue={maxST}
            barColor={colors.warning}
            labelColor={colors.textSecondary}
            valueFormatter={(v) => formatTime(v)}
          />
        </View>

        {/* ── Exercise Calendar ── */}
        <View style={[styles.card, { backgroundColor: glass.fill, borderColor: glass.border }]}>
          <Text style={[styles.sectionTitle, { color: colors.text, fontSize: fonts.medium }]}>
            Eye exercise calendar
          </Text>
          <Text style={[{ color: colors.textSecondary, fontSize: fonts.small, marginTop: 4 }]}>
            Green dot = exercise completed that day
          </Text>
          <ExerciseCalendar
            days={data?.days ?? []}
            textColor={colors.textSecondary}
            successColor={colors.success}
            borderColor={colors.border}
          />
        </View>

        {/* ── Health Score Trend ── */}
        <View style={[styles.card, { backgroundColor: glass.fill, borderColor: glass.border }]}>
          <Text style={[styles.sectionTitle, { color: colors.text, fontSize: fonts.medium }]}>
            Eye health score trend
          </Text>
          <BarChart
            data={last7.map((d) => ({
              label: new Date(d.date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' }),
              value: d.healthScore,
            }))}
            maxValue={100}
            barColor={colors.success}
            labelColor={colors.textSecondary}
          />
        </View>

        {/* ── Distance Violations ── */}
        <View style={[styles.card, { backgroundColor: glass.fill, borderColor: glass.border }]}>
          <Text style={[styles.sectionTitle, { color: colors.text, fontSize: fonts.medium }]}>
            Distance violations
          </Text>
          <View style={[styles.row, { marginTop: 12, alignItems: 'center', gap: 12 }]}>
            <Ionicons
              name="warning-outline"
              size={36}
              color={
                (data?.distanceViolations ?? 0) > 5 ? colors.error : colors.warning
              }
            />
            <View>
              <Text style={[{ color: colors.text, fontSize: fonts.xlarge, fontWeight: '700' }]}>
                {data?.distanceViolations ?? 0}
              </Text>
              <Text style={[{ color: colors.textSecondary, fontSize: fonts.small }]}>
                times phone held too close
              </Text>
            </View>
          </View>
        </View>

        {/* ── Recommendations ── */}
        <View style={[styles.card, { backgroundColor: glass.fill, borderColor: glass.border }]}>
          <Text style={[styles.sectionTitle, { color: colors.text, fontSize: fonts.medium }]}>
            Recommendations
          </Text>
          {recommendations.map((r, i) => (
            <View key={i} style={[styles.recItem, { borderLeftColor: r.color }]}>
              <Text style={[{ color: r.color, fontSize: fonts.medium, lineHeight: 22 }]}>
                {r.text}
              </Text>
            </View>
          ))}
        </View>

        {/* ── Download PDF Directly to Device ── */}
        <TouchableOpacity
          style={[
            styles.generateBtn,
            { backgroundColor: colors.primary, opacity: generating ? 0.7 : 1 },
          ]}
          onPress={handleSavePdf}
          disabled={generating}
        >
          {generating ? (
            <ActivityIndicator size="small" color={colors.background} />
          ) : (
            <Ionicons name="download-outline" size={22} color={colors.background} />
          )}
          <Text
            style={[
              styles.generateBtnText,
              { color: colors.background, fontSize: fonts.medium },
            ]}
          >
            {generating ? 'Saving PDF…' : 'Save PDF to phone'}
          </Text>
        </TouchableOpacity>

        {/* ── Share / Print PDF Button ── */}
        <TouchableOpacity
          style={[
            styles.generateBtn,
            {
              backgroundColor: glass.fill,
              borderWidth: 1,
              borderColor: glass.border,
              marginTop: 10,
              opacity: generating ? 0.7 : 1,
            },
          ]}
          onPress={handleGenerate}
          disabled={generating}
        >
          <Ionicons name="share-outline" size={20} color={colors.primary} />
          <Text
            style={[
              styles.generateBtnText,
              { color: colors.primary, fontSize: fonts.medium },
            ]}
          >
            Share PDF
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  header: {
    alignItems: 'center',
    marginBottom: 16,
    marginTop: 8,
  },
  headerTitle: {
    fontWeight: '700',
    marginTop: 8,
  },
  card: {
    borderRadius: 14,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.07,
    shadowRadius: 6,
    elevation: 3,
  },
  sectionTitle: {
    fontWeight: '700',
  },
  statGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  statBox: {
    minWidth: (width - 80) / 2,
    flex: 1,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  statValue: {
    fontWeight: '700',
  },
  statLabel: {
    marginTop: 4,
    textAlign: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  chipBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  recItem: {
    borderLeftWidth: 3,
    paddingLeft: 10,
    marginTop: 10,
  },
  generateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    padding: 18,
    borderRadius: 14,
    marginTop: 4,
  },
  generateBtnText: {
    fontWeight: '700',
  },
});
