import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRouter } from 'expo-router';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { getGlassTokens } from '../../constants/glass';
import AriaWelcome from '../../components/AriaWelcome';
import AssistantAvatar from '../../components/AssistantAvatar';
import ContinuousUseCard from '../../components/ContinuousUseCard';
import LiveMonitoringCard from '../../components/LiveMonitoringCard';
import { AmbientBackdrop, GlassIcon, GlassSurface } from '../../components/glass';
import LogoutButton from '../../components/ui/LogoutButton';
import { useMonitoring } from '../../contexts/MonitoringContext';
import { useRewards } from '../../contexts/RewardsContext';
import { useScreenTime } from '../../contexts/ScreenTimeContext';
import { auth, db } from '../../firebase/firebaseConfig';
import { useTheme } from '../../hooks/useTheme';
import FatigueAnalysisService, {
  FatigueAnalysisResult,
} from '../../services/FatigueAnalysisService';
import EyeHealthHistoryService, { DaySummary } from '../../services/EyeHealthHistoryService';
import NativeScreenTrackingService from '../../services/NativeScreenTrackingService';

interface UserProfile {
  name: string;
  screenTimeLimitEnabled: boolean;
  screenTimeLimitHours: number;
  category: string;
}

const TIPS = [
  {
    icon: 'eye-outline' as const,
    title: 'Follow the 20-20-20 rule',
    body: 'Every 20 minutes, look at something 20 feet away for 20 seconds to relax your focusing muscles.',
  },
  {
    icon: 'water-outline' as const,
    title: 'Blink on purpose',
    body: 'Screen focus cuts blink rate by more than half. A few slow, complete blinks rewet the eye surface.',
  },
  {
    icon: 'sunny-outline' as const,
    title: 'Match the room',
    body: 'Keep screen brightness close to the ambient light. A screen that is much brighter than the room causes glare.',
  },
  {
    icon: 'resize-outline' as const,
    title: 'Hold the distance',
    body: 'Keep the screen about an arm’s length away and slightly below eye level to reduce strain.',
  },
  {
    icon: 'moon-outline' as const,
    title: 'Protect sleep',
    body: 'Dim screens and stop focused work well before bed. Late bright light can disturb sleep quality.',
  },
];

function formatDisplayName(fullName: string): string {
  if (!fullName || fullName.trim() === '') return 'there';
  const words = fullName.trim().split(' ').filter(Boolean);
  if (words.length === 0) return 'there';
  if (words.length === 1) return words[0];
  if (words.length === 2) return words[0];
  return words[1];
}

function greetingForHour(hour: number): string {
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function fatigueLabel(level: FatigueAnalysisResult['fatigueLevel']): string {
  if (level === 'fatigued') return 'High strain';
  if (level === 'mild_strain') return 'Mild strain';
  return 'Low strain';
}

export default function HomeScreen() {
  const nav = useNavigation();
  const router = useRouter();
  const { colors, fonts, spacing, borderRadius, isDark, isHighContrast } = useTheme();
  const { screenTimeSeconds, isTracking, formattedTime, refreshScreenTime } = useScreenTime();
  const { state: rewardState, level } = useRewards();
  const { snapshot: monitorSnapshot, live: monitorLive } = useMonitoring();

  const [profile, setProfile] = useState<UserProfile>({
    name: '',
    screenTimeLimitEnabled: false,
    screenTimeLimitHours: 8,
    category: 'adult',
  });
  const [loading, setLoading] = useState(true);
  const [todaySummary, setTodaySummary] = useState<DaySummary | null>(null);

  const scrollRef = useRef<ScrollView>(null);

  // The eye score is derived from the same measured samples that power the
  // report: blink rate, distance, proximity alerts, drowsiness and screen time.
  // It is not a cosmetic formula based only on a timer.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const summary = await EyeHealthHistoryService.getToday();
        if (!cancelled) setTodaySummary(summary);
      } catch {
        // Reports fall back to the "not measured" state below.
      }
    };
    void load();
    const unsubscribe = EyeHealthHistoryService.subscribe(() => {
      void load();
    });
    const interval = setInterval(load, 15_000);
    return () => {
      cancelled = true;
      unsubscribe();
      clearInterval(interval);
    };
  }, []);

  React.useLayoutEffect(() => {
    nav.setOptions({ headerRight: () => <LogoutButton /> });
  }, [nav]);

  // ── Usage-access permission flow ─────────────────────────────────────────
  // Missing usage access never blocks sign-in. The app stays fully usable and
  // the prompt can be dismissed; screen-time tracking simply starts later once
  // the permission is granted.
  useEffect(() => {
    if (Platform.OS !== 'android') return;

    let cancelled = false;
    let prompted = false;

    const checkUsagePermission = async () => {
      try {
        const status = await NativeScreenTrackingService.getStatus();
        if (!status || cancelled) return;

        if (!status.hasUsageAccess) {
          if (prompted) return;
          prompted = true;
          Alert.alert(
            'Screen time permission',
            'Allow usage access so VisionGuard can measure screen time and time your eye breaks. You can keep using the app without it.',
            [
              { text: 'Not now', style: 'cancel' },
              {
                text: 'Open settings',
                onPress: () => {
                  void NativeScreenTrackingService.openUsageAccessSettings();
                },
              },
            ],
          );
          return;
        }

        if (!status.isTracking) {
          await NativeScreenTrackingService.startTracking();
        }
      } catch (error) {
        console.warn('Usage-access check failed (non-critical):', error);
      }
    };

    void checkUsagePermission();

    const subscription = AppState.addEventListener('change', nextState => {
      if (nextState === 'active') {
        void checkUsagePermission();
      }
    });

    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, []);

  // ── Profile + limits ──────────────────────────────────────────────────────
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async user => {
      try {
        if (user) {
          let name = user.displayName ?? '';
          let screenTimeLimitEnabled = false;
          let screenTimeLimitHours = 8;
          let category = 'adult';

          try {
            const userDoc = await getDoc(doc(db, 'user', user.uid));
            if (userDoc.exists()) {
              const data = userDoc.data();
              name = data.name || data.displayName || name;
              screenTimeLimitEnabled = Boolean(data.screenTimeLimitEnabled);
              screenTimeLimitHours = Number(data.screenTimeLimitHours) || 8;
              category = data.category || 'adult';
            }
          } catch (error) {
            console.warn('Could not load profile:', error);
          }

          if (!name) name = user.email?.split('@')[0] ?? '';
          setProfile({
            name: formatDisplayName(name),
            screenTimeLimitEnabled,
            screenTimeLimitHours,
            category,
          });
        }
      } finally {
        setLoading(false);
      }
    });

    return unsubscribe;
  }, []);

  // ── Live fatigue estimate ─────────────────────────────────────────────────
  const [fatigueData, setFatigueData] = useState<FatigueAnalysisResult>(() =>
    FatigueAnalysisService.getAnalysis(Math.floor(screenTimeSeconds / 60)),
  );

  useEffect(() => {
    const updateFatigue = () => {
      const minutes = Math.floor(screenTimeSeconds / 60);
      setFatigueData(FatigueAnalysisService.getAnalysis(minutes));
    };
    updateFatigue();
    const interval = setInterval(updateFatigue, 10000);
    return () => clearInterval(interval);
  }, [screenTimeSeconds]);

  // ── Derived daily score ───────────────────────────────────────────────────
  const liveBlinkRate =
    monitorLive && (monitorSnapshot?.blinkRate ?? -1) > 0 ? monitorSnapshot!.blinkRate : null;
  const liveFatigue =
    monitorLive && monitorSnapshot ? monitorSnapshot.fatigueScore : null;
  const liveDistance =
    monitorLive && (monitorSnapshot?.distanceCm ?? -1) > 0 ? monitorSnapshot!.distanceCm : null;
  const effectiveFatigue = liveFatigue ?? fatigueData.fatigueScore;

  const usageLimitSeconds = profile.screenTimeLimitHours * 3600;
  const measuredScore = todaySummary?.hasData ? todaySummary.healthScore : null;
  const eyeScore = measuredScore ?? 0;
  const scoreTone =
    measuredScore === null
      ? colors.textSecondary
      : eyeScore >= 80
        ? colors.success
        : eyeScore >= 55
          ? colors.warning
          : colors.error;
  const scoreLabel =
    measuredScore === null
      ? 'Not measured yet'
      : eyeScore >= 80
        ? 'Good'
        : eyeScore >= 55
          ? 'Fair'
          : 'Needs rest';

  const careItems = useMemo(
    () => [
      {
        key: 'break',
        icon: 'timer-outline' as const,
        title: 'Take a 20-20-20 break',
        subtitle: 'Look 20 feet away for 20 seconds',
        route: '/rest-break',
        done: rewardState.todayActions.includes('break'),
        points: 20,
      },
      {
        key: 'eye_exercise',
        icon: 'fitness-outline' as const,
        title: 'Complete an eye exercise',
        subtitle: 'Guided routine for focus and moisture',
        route: '/eye-exercise',
        done: rewardState.todayActions.includes('eye_exercise'),
        points: 15,
      },
      {
        key: 'blink_test',
        icon: 'scan-outline' as const,
        title: 'Run a blink & distance check',
        subtitle: 'Measure blink rate and screen distance',
        route: '/blink-test',
        done: rewardState.todayActions.includes('blink_test'),
        points: 10,
      },
      {
        key: 'screen_limit',
        icon: 'phone-portrait-outline' as const,
        title: 'Stay inside your screen-time goal',
        subtitle: `${profile.screenTimeLimitHours}h daily goal`,
        route: null,
        done: screenTimeSeconds <= usageLimitSeconds,
        points: 0,
      },
    ],
    [profile.screenTimeLimitHours, rewardState.todayActions, screenTimeSeconds, usageLimitSeconds],
  );

  const quickActions = useMemo(
    () => [
      {
        icon: 'compass-outline' as const,
        title: 'Care activities',
        subtitle: 'Exercises, resets and eye checks',
        route: '/activities',
      },
      {
        icon: 'medkit-outline' as const,
        title: 'Nearby eye doctors',
        subtitle: 'Clinics, timings and directions',
        route: '/eye-doctors',
      },
      {
        icon: 'document-text-outline' as const,
        title: 'Eye health report',
        subtitle: 'Daily and weekly trends',
        route: '/report',
      },
      {
        icon: 'camera-outline' as const,
        title: 'Capture an eye image',
        subtitle: 'Save a photo for your history',
        route: '/manual-eye-capture',
      },
    ],
    [],
  );

  const dayTip = useMemo(() => {
    const dayIndex = Math.floor(Date.now() / 86_400_000) % TIPS.length;
    return TIPS[dayIndex];
  }, []);

  const handleRefresh = useCallback(() => {
    void refreshScreenTime();
  }, [refreshScreenTime]);

  const dateLabel = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });

  const glass = getGlassTokens(isDark, colors, isHighContrast);
  const glassShadow = {
    shadowColor: glass.shadowColor,
    shadowOpacity: glass.shadowOpacity,
    shadowRadius: glass.shadowRadius,
    shadowOffset: glass.shadowOffset,
    elevation: isDark ? 3 : 5,
  } as const;

  return (
    <ScrollView
      ref={scrollRef}
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      <AmbientBackdrop />

      {/* Greeting + assistant entry */}
      <View style={styles.topRow}>
        <View style={styles.topText}>
          <Text style={[styles.greeting, { color: colors.text, fontSize: fonts.xxlarge }]}>
            {greetingForHour(new Date().getHours())},{' '}
            {loading ? '…' : profile.name || 'there'}
          </Text>
          <Text style={[styles.date, { color: colors.textSecondary }]}>{dateLabel}</Text>
        </View>
        <TouchableOpacity
          onPress={() => router.push('/assistant' as never)}
          style={[
            styles.assistantButton,
            { backgroundColor: glass.fillStrong, borderColor: glass.border },
            glassShadow,
          ]}
          accessibilityLabel="Open Aria, your eye care assistant"
        >
          <View style={[styles.assistantDot, { backgroundColor: colors.primary }]}>
            <Ionicons name="sparkles" size={18} color={colors.textOnPrimary} />
          </View>
        </TouchableOpacity>
      </View>

      {/* Daily eye health hero */}
      <GlassSurface
        variant="hero"
        gradientColors={glass.heroGradient}
        blur={false}
        style={styles.heroShell}
        contentStyle={styles.hero}
      >
        <View style={styles.heroTopRow}>
          <Text style={[styles.heroEyebrow, { color: colors.textOnPrimary }]}>
            Daily eye health
          </Text>
          <View style={styles.heroStatus}>
            <View
              style={[
                styles.heroStatusDot,
                { backgroundColor: isTracking ? colors.textOnPrimary : colors.warning },
              ]}
            />
            <Text style={[styles.heroStatusText, { color: colors.textOnPrimary }]}>
              {isTracking ? 'Monitoring' : 'Paused'}
            </Text>
          </View>
        </View>

        <View style={styles.heroScoreRow}>
          <Text style={[styles.heroScore, { color: colors.textOnPrimary }]}>
            {measuredScore === null ? '--' : eyeScore}
            <Text style={[styles.heroScoreMax, { color: colors.textOnPrimary }]}>/100</Text>
          </Text>
          <View style={styles.heroScoreMeta}>
            <Text style={[styles.heroLabel, { color: colors.textOnPrimary }]}>{scoreLabel}</Text>
            <Text style={[styles.heroLevel, { color: colors.textOnPrimary }]}>
              {fatigueLabel(fatigueData.fatigueLevel)}
            </Text>
          </View>
        </View>

        <View style={[styles.heroTrack, { backgroundColor: 'rgba(255,255,255,0.24)' }]}>
          <View
            style={[
              styles.heroTrackFill,
              {
                backgroundColor: colors.textOnPrimary,
                width: `${measuredScore ?? 0}%` as `${number}%`,
              },
            ]}
          />
        </View>

        <Text style={[styles.heroRecommendation, { color: colors.textOnPrimary }]}>
          {fatigueData.recommendation}
        </Text>

        <View style={styles.heroActions}>
          <TouchableOpacity
            onPress={() => router.push('/blink-test' as never)}
            style={[styles.heroPrimary, { backgroundColor: colors.surface }]}
            activeOpacity={0.85}
          >
            <Text style={[styles.heroPrimaryText, { color: colors.primary }]}>Start eye check</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => router.push('/report' as never)}
            style={[styles.heroSecondary, { borderColor: 'rgba(255,255,255,0.45)' }]}
            activeOpacity={0.8}
          >
            <Text style={[styles.heroSecondaryText, { color: colors.textOnPrimary }]}>
              View report
            </Text>
          </TouchableOpacity>
        </View>
      </GlassSurface>

      {/* Real-time background monitoring */}
      <LiveMonitoringCard />

      {/* Continuous-use clock that drives the enforced rest */}
      <ContinuousUseCard />

      {/* Quick stats */}
      <View style={styles.statsGrid}>
        <GlassSurface
          variant="card"
          blur={false}
          style={styles.statCard}
          contentStyle={styles.statCardContent}
        >
          <View style={styles.statHeader}>
            <GlassIcon name="phone-portrait-outline" size={15} color={colors.primary} />
            <TouchableOpacity
              onPress={handleRefresh}
              accessibilityLabel="Refresh screen time"
              hitSlop={10}
            >
              <Ionicons name="refresh" size={15} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>
          <Text style={[styles.statValue, { color: colors.text }]}>{formattedTime}</Text>
          <Text style={[styles.statLabel, { color: colors.textSecondary }]}>Screen time today</Text>
        </GlassSurface>

        <GlassSurface
          variant="card"
          blur={false}
          style={styles.statCard}
          contentStyle={styles.statCardContent}
        >
          <GlassIcon name="speedometer-outline" size={15} color={colors.secondary} />
          <Text style={[styles.statValue, { color: colors.text }]}>
            {liveBlinkRate ?? fatigueData.estimatedBlinkRate}
            <Text style={[styles.statUnit, { color: colors.textSecondary }]}> /min</Text>
          </Text>
          <Text style={[styles.statLabel, { color: colors.textSecondary }]}>
            {liveBlinkRate ? 'Blink rate · live' : 'Blink rate · estimate'}
          </Text>
        </GlassSurface>

        <GlassSurface
          variant="card"
          blur={false}
          style={styles.statCard}
          contentStyle={styles.statCardContent}
        >
          <GlassIcon name="eye-outline" size={15} color={scoreTone} />
          <Text style={[styles.statValue, { color: scoreTone }]}>
            {Math.round(effectiveFatigue)}%
          </Text>
          <Text style={[styles.statLabel, { color: colors.textSecondary }]}>
            {liveFatigue !== null ? 'Eye strain · live' : 'Eye strain · estimate'}
          </Text>
        </GlassSurface>

        <GlassSurface
          variant="card"
          blur={false}
          style={styles.statCard}
          contentStyle={styles.statCardContent}
        >
          <GlassIcon name="flame-outline" size={15} color={colors.warning} />
          <Text style={[styles.statValue, { color: colors.text }]}>{rewardState.streak}</Text>
          <Text style={[styles.statLabel, { color: colors.textSecondary }]}>Day streak</Text>
        </GlassSurface>
      </View>

      {/* Daily plan */}
      <GlassSurface
        variant="card"
        blur={false}
        style={styles.cardShell}
        contentStyle={styles.cardContent}
      >
        <View style={styles.cardHeader}>
          <View>
            <Text style={[styles.cardTitle, { color: colors.text, fontSize: fonts.large }]}>
              Today’s care plan
            </Text>
            <Text style={[styles.cardSubtitle, { color: colors.textSecondary }]}>
              Complete each action to earn care points.
            </Text>
          </View>
          <View style={[styles.pointsPill, { backgroundColor: colors.primarySoft }]}>
            <Text style={[styles.pointsPillText, { color: colors.primary }]}>
              {rewardState.todayPoints} points
            </Text>
          </View>
        </View>

        {careItems.map((item, index) => (
          <TouchableOpacity
            key={item.key}
            disabled={!item.route}
            onPress={() => item.route && router.push(item.route as never)}
            style={[
              styles.planRow,
              index < careItems.length - 1 && {
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: colors.border,
              },
            ]}
            activeOpacity={item.route ? 0.7 : 1}
          >
            <View
              style={[
                styles.planIcon,
                { backgroundColor: item.done ? colors.successSoft : colors.primarySoft },
              ]}
            >
              <Ionicons
                name={item.done ? 'checkmark' : item.icon}
                size={17}
                color={item.done ? colors.success : colors.primary}
              />
            </View>
            <View style={styles.planText}>
              <Text
                style={[
                  styles.planTitle,
                  { color: colors.text },
                  item.done && { textDecorationLine: 'none' },
                ]}
              >
                {item.title}
              </Text>
              <Text style={[styles.planSubtitle, { color: colors.textSecondary }]}>
                {item.done ? 'Completed today' : item.subtitle}
              </Text>
            </View>
            {item.points > 0 && !item.done && (
              <Text style={[styles.planPoints, { color: colors.primary }]}>+{item.points}</Text>
            )}
            {item.route && (
              <Ionicons name="chevron-forward" size={17} color={colors.textSecondary} />
            )}
          </TouchableOpacity>
        ))}
      </GlassSurface>

      {/* Assistant card */}
      <TouchableOpacity
        onPress={() => router.push('/assistant' as never)}
        style={[
          styles.assistantCard,
          { backgroundColor: glass.fill, borderColor: glass.border },
          glassShadow,
        ]}
        activeOpacity={0.85}
      >
        <View style={[styles.assistantAvatar, { backgroundColor: colors.primarySoft }]}>
          <AssistantAvatar speaking={false} size={38} colors={colors} />
        </View>
        <View style={styles.assistantText}>
          <Text style={[styles.assistantTitle, { color: colors.text, fontSize: fonts.large }]}>
            Ask Aria
          </Text>
          <Text style={[styles.assistantSubtitle, { color: colors.textSecondary }]}>
            Your eye care assistant can guide a break or explain what you are feeling.
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
      </TouchableOpacity>

      {/* Rewards */}
      <GlassSurface
        variant="card"
        blur={false}
        style={styles.cardShell}
        contentStyle={styles.cardContent}
      >
        <View style={styles.rewardHeader}>
          <View>
            <Text style={[styles.cardTitle, { color: colors.text, fontSize: fonts.large }]}>
              Care points
            </Text>
            <Text style={[styles.cardSubtitle, { color: colors.textSecondary }]}>
              {level.title} · level {level.level}
            </Text>
          </View>
          <Text style={[styles.rewardTotal, { color: colors.primary }]}>
            {rewardState.points}
          </Text>
        </View>
        <View style={[styles.rewardTrack, { backgroundColor: colors.border }]}>
          <View
            style={[
              styles.rewardFill,
              {
                backgroundColor: colors.primary,
                width: `${Math.round(level.progress * 100)}%` as `${number}%`,
              },
            ]}
          />
        </View>
        <Text style={[styles.rewardHint, { color: colors.textSecondary }]}>
          {level.nextLevelPoints - rewardState.points} points to {level.title === 'Vision Pro' ? 'the next tier' : 'level up'}
        </Text>
      </GlassSurface>

      {/* Quick actions */}
      <Text style={[styles.sectionTitle, { color: colors.text, fontSize: fonts.large }]}>
        Explore
      </Text>
      <GlassSurface
        variant="card"
        blur={false}
        style={styles.cardShell}
        contentStyle={styles.listContent}
      >
        {quickActions.map((action, index) => (
          <TouchableOpacity
            key={action.title}
            onPress={() => router.push(action.route as never)}
            style={[
              styles.actionRow,
              index < quickActions.length - 1 && {
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: colors.border,
              },
            ]}
            activeOpacity={0.7}
          >
            <View style={[styles.actionIcon, { backgroundColor: colors.primarySoft }]}>
              <Ionicons name={action.icon} size={19} color={colors.primary} />
            </View>
            <View style={styles.actionText}>
              <Text style={[styles.actionTitle, { color: colors.text }]}>{action.title}</Text>
              <Text style={[styles.actionSubtitle, { color: colors.textSecondary }]}>
                {action.subtitle}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
          </TouchableOpacity>
        ))}
      </GlassSurface>

      {/* Tip of the day */}
      <View
        style={[
          styles.tipCard,
          { backgroundColor: glass.fill, borderColor: glass.border },
        ]}
      >
        <View style={[styles.tipIcon, { backgroundColor: colors.surface }]}>
          <Ionicons name={dayTip.icon} size={18} color={colors.primary} />
        </View>
        <View style={styles.tipText}>
          <Text style={[styles.tipTitle, { color: colors.text }]}>{dayTip.title}</Text>
          <Text style={[styles.tipBody, { color: colors.textSecondary }]}>{dayTip.body}</Text>
        </View>
      </View>

      <Text style={[styles.footer, { color: colors.textSecondary }]}>
        VisionGuard supports eye comfort and is not a medical device. See an eye care
        professional for persistent symptoms.
      </Text>

      <View style={{ height: spacing.xl }} />

      <AriaWelcome name={profile.name} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24 },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  topText: { flex: 1 },
  greeting: { fontWeight: '800', letterSpacing: -0.4 },
  date: { fontSize: 13, marginTop: 2 },
  assistantButton: {
    width: 46,
    height: 46,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  assistantDot: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroShell: { marginBottom: 16 },
  hero: {
    padding: 20,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  heroEyebrow: { fontSize: 11.5, fontWeight: '700', letterSpacing: 0.4, opacity: 0.9 },
  heroStatus: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  heroStatusDot: { width: 6, height: 6, borderRadius: 3 },
  heroStatusText: { fontSize: 11, fontWeight: '600', opacity: 0.85 },
  heroScoreRow: { flexDirection: 'row', alignItems: 'flex-end', marginBottom: 12 },
  heroScore: {
    fontSize: 52,
    fontWeight: '800',
    letterSpacing: -1.5,
    fontVariant: ['tabular-nums'],
  },
  heroScoreMax: { fontSize: 18, fontWeight: '600', opacity: 0.7 },
  heroScoreMeta: { marginLeft: 12, marginBottom: 8 },
  heroLabel: { fontSize: 14, fontWeight: '700' },
  heroLevel: { fontSize: 12, opacity: 0.75, marginTop: 2 },
  heroTrack: { height: 6, borderRadius: 3, overflow: 'hidden', marginBottom: 12 },
  heroTrackFill: { height: '100%', borderRadius: 3 },
  heroRecommendation: { fontSize: 13, lineHeight: 19, opacity: 0.9, marginBottom: 16 },
  heroActions: { flexDirection: 'row', gap: 10 },
  heroPrimary: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 12,
  },
  heroPrimaryText: { fontSize: 14, fontWeight: '700' },
  heroSecondary: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  heroSecondaryText: { fontSize: 14, fontWeight: '600' },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 16,
  },
  statCard: {
    flexBasis: '47%',
    flexGrow: 1,
  },
  statCardContent: { padding: 14 },
  statHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  statValue: {
    fontSize: 22,
    fontWeight: '800',
    marginTop: 8,
    fontVariant: ['tabular-nums'],
  },
  statUnit: { fontSize: 13, fontWeight: '600' },
  statLabel: { fontSize: 12, marginTop: 3 },
  cardShell: { marginBottom: 16 },
  cardContent: { padding: 16 },
  listContent: { paddingVertical: 4 },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  cardTitle: { fontWeight: '700' },
  cardSubtitle: { fontSize: 12, marginTop: 3, lineHeight: 17 },
  pointsPill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  pointsPillText: { fontSize: 12, fontWeight: '700' },
  planRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    gap: 11,
  },
  planIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  planText: { flex: 1 },
  planTitle: { fontSize: 14, fontWeight: '600' },
  planSubtitle: { fontSize: 12, marginTop: 2 },
  planPoints: { fontSize: 12, fontWeight: '700' },
  assistantCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    gap: 12,
    marginBottom: 16,
  },
  assistantAvatar: {
    width: 46,
    height: 46,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  assistantText: { flex: 1 },
  assistantTitle: { fontWeight: '700' },
  assistantSubtitle: { fontSize: 12, lineHeight: 17, marginTop: 2 },
  rewardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  rewardTotal: { fontSize: 26, fontWeight: '800' },
  rewardTrack: { height: 6, borderRadius: 3, overflow: 'hidden' },
  rewardFill: { height: '100%', borderRadius: 3 },
  rewardHint: { fontSize: 12, marginTop: 8 },
  sectionTitle: { fontWeight: '700', marginBottom: 10, marginTop: 2 },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    gap: 12,
  },
  actionIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionText: { flex: 1 },
  actionTitle: { fontSize: 14, fontWeight: '600' },
  actionSubtitle: { fontSize: 12, marginTop: 2 },
  tipCard: {
    flexDirection: 'row',
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 12,
    marginBottom: 18,
  },
  tipIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tipText: { flex: 1 },
  tipTitle: { fontSize: 14, fontWeight: '700' },
  tipBody: { fontSize: 12, lineHeight: 18, marginTop: 3 },
  footer: { fontSize: 11, lineHeight: 16, textAlign: 'center' },
});
