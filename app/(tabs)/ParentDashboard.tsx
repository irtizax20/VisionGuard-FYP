/**
 * ParentDashboard.tsx
 * Enhanced parental control dashboard for VisionGuard.
 * Features: child cards with real-time stats, eye health scores,
 * screen time controls, activity feed, and emergency lock all.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Clipboard,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import Slider from '@react-native-community/slider';
import { useTheme } from '../../hooks/useTheme';
import { AmbientBackdrop, GlassSurface } from '../../components/glass';
import { auth, db } from '../../firebase/firebaseConfig';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getPendingOTPForParent } from '../../utils/ParentApproval';
import { getGlassTokens } from '../../constants/glass';
import { isParentalLimitReached, limitProgress } from '../../utils/parentalLimit';
import { router } from 'expo-router';

// ─── Types ───────────────────────────────────────────────────────────────────

interface ChildData {
  uid: string;
  name: string;
  email: string;
  isLocked: boolean;
  screenTimeSeconds: number;
  screenTimeLimitEnabled: boolean;
  screenTimeLimitHours: number;
  networkPaused: boolean;
  carePoints: number;
  careStreak: number;
}

interface BlinkSession {
  blinkCount: number;
  timestamp: Timestamp | null;
  durationSeconds: number;
}

interface EyeExercise {
  completedAt: Timestamp | null;
  exerciseName: string;
}

interface ActivityLog {
  id: string;
  userId: string;
  parentUid: string;
  type: 'blink_test' | 'eye_exercise' | 'screen_time_limit' | 'device_locked' | 'general';
  description: string;
  timestamp: Timestamp | null;
}

interface EyeHealth {
  score: number;         // 0-140 raw, capped to 100 for display
  lastBlinkDate: Date | null;
  lastBlinkCount: number;
  avgBlinkRate: number;  // blinks/min
  exerciseDoneToday: boolean;
  screenTimeOk: boolean;
}

interface ChildStats {
  child: ChildData;
  eyeHealth: EyeHealth;
  loading: boolean;
}

interface PendingApproval {
  token: string;
  otp: string;
  childName: string;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatScreenTime(seconds: number): string {
  if (seconds <= 0) return '0m';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

function todayStart(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function computeEyeHealthScore(
  avgBlinkRate: number,
  exerciseDoneToday: boolean,
  screenTimeOk: boolean,
): number {
  // Blink rate: 15-20 bpm is 100%, each bpm away deducts 5 (min 0)
  let blinkScore = 0;
  if (avgBlinkRate > 0) {
    if (avgBlinkRate >= 15 && avgBlinkRate <= 20) {
      blinkScore = 100;
    } else {
      const delta = avgBlinkRate < 15 ? 15 - avgBlinkRate : avgBlinkRate - 20;
      blinkScore = Math.max(0, 100 - delta * 5);
    }
  }
  const exerciseBonus = exerciseDoneToday ? 20 : 0;
  const screenBonus = screenTimeOk ? 20 : 0;
  // Weight: blink 70%, bonuses 30%
  return Math.min(100, Math.round(blinkScore * 0.7 + exerciseBonus + screenBonus));
}

function healthScoreColor(score: number, colors: ReturnType<typeof useTheme>['colors']): string {
  if (score >= 80) return colors.success;
  if (score >= 50) return colors.warning;
  return colors.error;
}

function relativeTime(date: Date): string {
  const diff = Date.now() - date.getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function activityIcon(type: ActivityLog['type']): keyof typeof Ionicons.glyphMap {
  switch (type) {
    case 'blink_test': return 'eye-outline';
    case 'eye_exercise': return 'fitness-outline';
    case 'screen_time_limit': return 'timer-outline';
    case 'device_locked': return 'lock-closed-outline';
    default: return 'notifications-outline';
  }
}

// ─── Component ───────────────────────────────────────────────────────────────

export default function ParentDashboard() {
  const { colors } = useTheme();

  const [children, setChildren] = useState<ChildData[]>([]);
  const [childStats, setChildStats] = useState<Record<string, EyeHealth>>({});
  const [statsLoading, setStatsLoading] = useState<Record<string, boolean>>({});
  const [activityFeed, setActivityFeed] = useState<ActivityLog[]>([]);
  const [feedLoading, setFeedLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pendingApproval, setPendingApproval] = useState<PendingApproval | null>(null);
  const [lockingAll, setLockingAll] = useState(false);
  // Track slider drafts (uid -> hours) so slider feels smooth
  const [sliderDraft, setSliderDraft] = useState<Record<string, number>>({});

  const unsubscribeChildren = useRef<(() => void) | null>(null);
  const unsubscribeFeed = useRef<(() => void) | null>(null);

  // ── Fetch eye health stats for a child ─────────────────────────────────────
  const fetchEyeHealthForChild = useCallback(async (child: ChildData) => {
    setStatsLoading(prev => ({ ...prev, [child.uid]: true }));
    try {
      const today = todayStart();

      // 1. Latest blink session
      const blinkQ = query(
        collection(db, 'blinkSessions'),
        where('userId', '==', child.uid),
        orderBy('timestamp', 'desc'),
        limit(1),
      );
      const blinkSnap = await getDocs(blinkQ);
      let lastBlinkDate: Date | null = null;
      let lastBlinkCount = 0;
      let avgBlinkRate = 0;

      if (!blinkSnap.empty) {
        const b = blinkSnap.docs[0].data() as BlinkSession;
        lastBlinkDate = b.timestamp ? b.timestamp.toDate() : null;
        lastBlinkCount = b.blinkCount ?? 0;
        const durationMins = (b.durationSeconds ?? 0) / 60;
        avgBlinkRate = durationMins > 0 ? lastBlinkCount / durationMins : 0;
      }

      // 2. Eye exercises today
      const exQ = query(
        collection(db, 'eyeExercises'),
        where('userId', '==', child.uid),
        where('completedAt', '>=', Timestamp.fromDate(today)),
        limit(1),
      );
      const exSnap = await getDocs(exQ);
      const exerciseDoneToday = !exSnap.empty;

      // 3. Screen time within limit
      const limitSecs = child.screenTimeLimitEnabled
        ? child.screenTimeLimitHours * 3600
        : Infinity;
      const screenTimeOk = child.screenTimeSeconds <= limitSecs;

      const score = computeEyeHealthScore(avgBlinkRate, exerciseDoneToday, screenTimeOk);

      setChildStats(prev => ({
        ...prev,
        [child.uid]: {
          score,
          lastBlinkDate,
          lastBlinkCount,
          avgBlinkRate,
          exerciseDoneToday,
          screenTimeOk,
        },
      }));
    } catch (err) {
      console.error('fetchEyeHealth error', err);
    } finally {
      setStatsLoading(prev => ({ ...prev, [child.uid]: false }));
    }
  }, []);

  // ── Subscribe to children ──────────────────────────────────────────────────
  const subscribeToChildren = useCallback(() => {
    const user = auth.currentUser;
    if (!user?.email) return;

    const usersRef = collection(db, 'user');
    const q = query(
      usersRef,
      where('parentEmailLower', '==', user.email.toLowerCase()),
      where('category', 'in', ['child', 'under16']),
    );

    unsubscribeChildren.current?.();
    unsubscribeChildren.current = onSnapshot(q, snapshot => {
      const updated: ChildData[] = [];
      snapshot.forEach(d => {
        const data = d.data();
        updated.push({
          uid: d.id,
          name: data.name ?? 'Unknown',
          email: data.email ?? '',
          isLocked: data.isLocked ?? false,
          screenTimeSeconds: data.screenTimeSeconds ?? 0,
          screenTimeLimitEnabled: data.screenTimeLimitEnabled ?? false,
          screenTimeLimitHours: data.screenTimeLimitHours ?? 2,
          networkPaused: data.networkPaused ?? false,
          carePoints: data.carePoints ?? 0,
          careStreak: data.careStreak ?? 0,
        });
      });
      setChildren(updated);
      setLoading(false);
      // Refresh eye health for each child
      updated.forEach(c => fetchEyeHealthForChild(c));
    });
  }, [fetchEyeHealthForChild]);

  // ── Subscribe to activity feed ─────────────────────────────────────────────
  const subscribeToActivityFeed = useCallback(() => {
    const user = auth.currentUser;
    if (!user) return;

    setFeedLoading(true);
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const feedQ = query(
      collection(db, 'activityLog'),
      where('parentUid', '==', user.uid),
      where('timestamp', '>=', Timestamp.fromDate(since24h)),
      orderBy('timestamp', 'desc'),
      limit(20),
    );

    unsubscribeFeed.current?.();
    unsubscribeFeed.current = onSnapshot(feedQ, snap => {
      const logs: ActivityLog[] = snap.docs.map(d => ({
        id: d.id,
        ...(d.data() as Omit<ActivityLog, 'id'>),
      }));
      setActivityFeed(logs);
      setFeedLoading(false);
    }, () => {
      setFeedLoading(false);
    });
  }, []);

  // ── Fetch pending OTP ──────────────────────────────────────────────────────
  const fetchPendingOTP = useCallback(async () => {
    const user = auth.currentUser;
    if (!user?.email) return;
    const pending = await getPendingOTPForParent(user.email);
    setPendingApproval(pending);
  }, []);

  // ── Initial load ───────────────────────────────────────────────────────────
  useEffect(() => {
    fetchPendingOTP();
    subscribeToChildren();
    subscribeToActivityFeed();
    return () => {
      unsubscribeChildren.current?.();
      unsubscribeFeed.current?.();
    };
  }, [fetchPendingOTP, subscribeToChildren, subscribeToActivityFeed]);

  // ── Pull-to-refresh ────────────────────────────────────────────────────────
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchPendingOTP();
    children.forEach(c => fetchEyeHealthForChild(c));
    setRefreshing(false);
  }, [fetchPendingOTP, children, fetchEyeHealthForChild]);

  // ─── Firestore actions ─────────────────────────────────────────────────────

  const toggleDeviceLock = async (childId: string, currentState: boolean) => {
    try {
      await updateDoc(doc(db, 'user', childId), { isLocked: !currentState });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Alert.alert('Error', 'Could not change lock state. ' + msg);
    }
  };

  const emergencyLockAll = async () => {
    if (children.length === 0) return;
    Alert.alert(
      'Lock All Devices',
      `This will immediately lock all ${children.length} child device(s). Continue?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Lock All',
          style: 'destructive',
          onPress: async () => {
            setLockingAll(true);
            try {
              const batch = writeBatch(db);
              children.forEach(c => {
                batch.update(doc(db, 'user', c.uid), { isLocked: true });
              });
              await batch.commit();
              Alert.alert('Done', 'All devices have been locked.');
            } catch (err: unknown) {
              const msg = err instanceof Error ? err.message : 'Unknown error';
              Alert.alert('Error', msg);
            } finally {
              setLockingAll(false);
            }
          },
        },
      ],
    );
  };

  const toggleScreenTimeLimit = async (childId: string, current: boolean) => {
    try {
      await updateDoc(doc(db, 'user', childId), { screenTimeLimitEnabled: !current });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Alert.alert('Error', msg);
    }
  };

  const toggleNetworkPaused = async (childId: string, current: boolean) => {
    if (!current) {
      Alert.alert(
        'Pause connectivity?',
        'The child app will show a full-screen "Internet paused" notice until you turn this off. Android does not allow apps to switch Wi-Fi off directly, so the child can still use the system Wi-Fi toggle.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Pause',
            style: 'destructive',
            onPress: () => {
              void updateDoc(doc(db, 'user', childId), { networkPaused: true }).catch(
                (err: unknown) => {
                  const msg = err instanceof Error ? err.message : 'Unknown error';
                  Alert.alert('Error', msg);
                },
              );
            },
          },
        ],
      );
      return;
    }
    try {
      await updateDoc(doc(db, 'user', childId), { networkPaused: false });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Alert.alert('Error', msg);
    }
  };

  const saveScreenTimeLimit = async (childId: string, hours: number) => {
    try {
      await updateDoc(doc(db, 'user', childId), { screenTimeLimitHours: hours });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      Alert.alert('Error', msg);
    }
  };

  /**
   * Lift a limit-driven native lock by clearing it and pausing the daily limit.
   * The parent can switch the limit back on when they want it enforced again.
   */
  const unlockChildForToday = async (childId: string) => {
    Alert.alert(
      'Unlock for today?',
      'This clears the current lock and switches the daily limit off until you turn it back on.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Unlock',
          onPress: () => {
            void updateDoc(doc(db, 'user', childId), {
              isLocked: false,
              screenTimeLimitEnabled: false,
            }).catch((err: unknown) => {
              const msg = err instanceof Error ? err.message : 'Unknown error';
              Alert.alert('Error', msg);
            });
          },
        },
      ],
    );
  };

  // ─── Sub-renders ───────────────────────────────────────────────────────────

  const renderEyeHealthBadge = (uid: string) => {
    const eh = childStats[uid];
    const isLoading = statsLoading[uid];
    if (isLoading) {
      return (
        <View style={styles.healthBadge}>
          <ActivityIndicator size="small" color={colors.textSecondary} />
        </View>
      );
    }
    if (!eh) return null;
    const col = healthScoreColor(eh.score, colors);
    return (
      <View style={[styles.healthBadge, { borderColor: col }]}>
        <Text style={[styles.healthScore, { color: col }]}>{eh.score}</Text>
        <Text style={[styles.healthLabel, { color: col }]}>Eye health</Text>
      </View>
    );
  };

  const renderEyeHealthDetails = (uid: string) => {
    const eh = childStats[uid];
    if (!eh) return null;
    return (
      <View style={[styles.section, { borderTopColor: colors.border }]}>
        <Text style={[styles.sectionTitle, { color: colors.text }]}>
          <Ionicons name="eye-outline" size={14} color={colors.primary} /> Eye health
        </Text>
        <View style={styles.statRow}>
          <StatPill
            icon="eye"
            label={eh.lastBlinkDate ? `${eh.lastBlinkCount} blinks` : 'No data'}
            sub={eh.lastBlinkDate ? relativeTime(eh.lastBlinkDate) : '—'}
            colors={colors}
          />
          <StatPill
            icon={eh.exerciseDoneToday ? 'checkmark-circle' : 'ellipse-outline'}
            label="Exercise"
            sub={eh.exerciseDoneToday ? 'Done today' : 'Not done'}
            positive={eh.exerciseDoneToday}
            colors={colors}
          />
          <StatPill
            icon={eh.screenTimeOk ? 'checkmark-circle' : 'warning'}
            label="Screen"
            sub={eh.screenTimeOk ? 'Within limit' : 'Exceeded'}
            positive={eh.screenTimeOk}
            colors={colors}
          />
        </View>
        {eh.avgBlinkRate > 0 && (
          <Text style={[styles.blinkRate, { color: colors.textSecondary }]}>
            Avg blink rate: {eh.avgBlinkRate.toFixed(1)} blinks/min
            {eh.avgBlinkRate >= 15 && eh.avgBlinkRate <= 20 ? ' — Normal' : ' — Abnormal'}
          </Text>
        )}
      </View>
    );
  };

  const renderScreenTimeSection = (child: ChildData) => {
    const draft = sliderDraft[child.uid] ?? child.screenTimeLimitHours;
    const usedPct = child.screenTimeLimitEnabled
      ? limitProgress(child.screenTimeSeconds, child.screenTimeLimitHours)
      : 0;
    const limitReached =
      child.screenTimeLimitEnabled &&
      isParentalLimitReached(child.screenTimeSeconds, child.screenTimeLimitHours);
    const barColor = limitReached ? colors.error : usedPct >= 0.75 ? colors.warning : colors.success;

    return (
      <View style={[styles.section, { borderTopColor: colors.border }]}>
        <Text style={[styles.sectionTitle, { color: colors.text }]}>
          <Ionicons name="time-outline" size={14} color={colors.primary} /> Screen time
        </Text>

        {/* Today's usage */}
        <View style={styles.screenTimeRow}>
          <Text style={[styles.screenTimeValue, { color: colors.text }]}>
            {formatScreenTime(child.screenTimeSeconds)}
          </Text>
          <Text style={[styles.screenTimeSub, { color: colors.textSecondary }]}>today</Text>
          {child.screenTimeLimitEnabled && (
            <Text style={[styles.screenTimeLimit, { color: colors.textSecondary }]}>
              / {child.screenTimeLimitHours}h limit
            </Text>
          )}
        </View>

        {/* Progress bar */}
        {child.screenTimeLimitEnabled && (
          <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
            <View
              style={[
                styles.progressFill,
                { width: `${Math.round(usedPct * 100)}%` as `${number}%`, backgroundColor: barColor },
              ]}
            />
          </View>
        )}

        {/* Toggle */}
        <View style={styles.controlRow}>
          <View style={styles.controlInfo}>
            <Ionicons name="timer-outline" size={20} color={colors.primary} />
            <Text style={[styles.controlLabel, { color: colors.text, marginLeft: 10 }]}>
              Daily limit
            </Text>
          </View>
          <TouchableOpacity
            style={[
              styles.togglePill,
              { backgroundColor: child.screenTimeLimitEnabled ? colors.primary : colors.border },
            ]}
            onPress={() => toggleScreenTimeLimit(child.uid, child.screenTimeLimitEnabled)}
          >
            <Text style={[styles.toggleText, {
              color: child.screenTimeLimitEnabled ? colors.card : colors.textSecondary,
            }]}>
              {child.screenTimeLimitEnabled ? 'ON' : 'OFF'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Slider */}
        {child.screenTimeLimitEnabled && (
          <View style={styles.sliderRow}>
            <Text style={[styles.sliderLabel, { color: colors.textSecondary }]}>1h</Text>
            <Slider
              style={styles.slider}
              minimumValue={1}
              maximumValue={8}
              step={0.5}
              value={draft}
              minimumTrackTintColor={colors.primary}
              maximumTrackTintColor={colors.border}
              thumbTintColor={colors.primary}
              onValueChange={val => setSliderDraft(prev => ({ ...prev, [child.uid]: val }))}
              onSlidingComplete={val => saveScreenTimeLimit(child.uid, val)}
            />
            <Text style={[styles.sliderLabel, { color: colors.textSecondary }]}>8h</Text>
            <Text style={[styles.sliderValue, { color: colors.text }]}>{draft.toFixed(1)}h</Text>
          </View>
        )}

        {limitReached && (
          <TouchableOpacity
            onPress={() => unlockChildForToday(child.uid)}
            style={[styles.unlockTodayButton, { borderColor: colors.primary }]}
            activeOpacity={0.85}
          >
            <Ionicons name="lock-open-outline" size={16} color={colors.primary} />
            <Text style={[styles.unlockTodayText, { color: colors.primary }]}>
              Unlock and pause limit
            </Text>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  const renderChildCard = (child: ChildData) => (
    <GlassSurface key={child.uid} variant="card" blur={false} style={styles.cardShell}>
      {/* Header */}
      <View style={styles.cardHeader}>
        <View style={styles.childRow}>
          <Ionicons name="person-circle" size={52} color={colors.primary} />
          <View style={styles.childMeta}>
            <Text style={[styles.childName, { color: colors.text }]}>{child.name}</Text>
            <Text style={[styles.childEmail, { color: colors.textSecondary }]}>{child.email}</Text>
            {child.isLocked && (
              <View style={[styles.lockedBadge, { backgroundColor: colors.error + '20', borderColor: colors.error }]}>
                <Ionicons name="lock-closed" size={11} color={colors.error} />
                <Text style={[styles.lockedBadgeText, { color: colors.error }]}>Locked</Text>
              </View>
            )}
            <View style={styles.childRewardRow}>
              <Ionicons name="sparkles-outline" size={12} color={colors.primary} />
              <Text style={[styles.childRewardText, { color: colors.textSecondary }]}>
                {child.carePoints} care points · {child.careStreak} day streak
              </Text>
            </View>
          </View>
          {renderEyeHealthBadge(child.uid)}
        </View>
      </View>

      {/* Eye health details */}
      {renderEyeHealthDetails(child.uid)}

      {/* Screen time */}
      {renderScreenTimeSection(child)}

      {/* Controls */}
      <View style={[styles.section, { borderTopColor: colors.border }]}>
        <Text style={[styles.sectionTitle, { color: colors.text }]}>
          <Ionicons name="settings-outline" size={14} color={colors.primary} /> Controls
        </Text>

        {/* Lock toggle */}
        <View style={styles.controlRow}>
          <View style={styles.controlInfo}>
            <Ionicons
              name={child.isLocked ? 'lock-closed' : 'lock-open'}
              size={20}
              color={child.isLocked ? colors.error : colors.primary}
            />
            <View style={{ marginLeft: 10, flex: 1 }}>
              <Text style={[styles.controlLabel, { color: colors.text }]}>Lock device</Text>
              <Text style={[styles.controlSub, { color: colors.textSecondary }]}>
                {child.isLocked ? 'Device is locked' : 'Device is active'}
              </Text>
            </View>
          </View>
          <TouchableOpacity
            style={[
              styles.togglePill,
              { backgroundColor: child.isLocked ? colors.error : colors.border },
            ]}
            onPress={() => toggleDeviceLock(child.uid, child.isLocked)}
          >
            <Text style={[styles.toggleText, {
              color: child.isLocked ? '#fff' : colors.textSecondary,
            }]}>
              {child.isLocked ? 'ON' : 'OFF'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Network pause toggle */}
        <View style={styles.controlRow}>
          <View style={styles.controlInfo}>
            <Ionicons
              name={child.networkPaused ? 'wifi-outline' : 'wifi'}
              size={20}
              color={child.networkPaused ? colors.warning : colors.primary}
            />
            <View style={{ marginLeft: 10, flex: 1 }}>
              <Text style={[styles.controlLabel, { color: colors.text }]}>Pause connectivity</Text>
              <Text style={[styles.controlSub, { color: colors.textSecondary }]}>
                {child.networkPaused ? 'Child app blocked by guardian' : 'Child app has internet access'}
              </Text>
            </View>
          </View>
          <TouchableOpacity
            style={[
              styles.togglePill,
              { backgroundColor: child.networkPaused ? colors.warning : colors.border },
            ]}
            onPress={() => toggleNetworkPaused(child.uid, child.networkPaused)}
          >
            <Text style={[styles.toggleText, {
              color: child.networkPaused ? '#fff' : colors.textSecondary,
            }]}>
              {child.networkPaused ? 'ON' : 'OFF'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* View Reports button */}
        <TouchableOpacity
          style={[styles.reportsBtn, { borderColor: colors.primary }]}
          onPress={() =>
            router.push(
              `/parent-report?childId=${child.uid}&name=${encodeURIComponent(child.name)}` as never,
            )
          }
        >
          <Ionicons name="bar-chart-outline" size={16} color={colors.primary} />
          <Text style={[styles.reportsBtnText, { color: colors.primary }]}>View reports</Text>
        </TouchableOpacity>
      </View>
    </GlassSurface>
  );

  const renderActivityFeed = () => (
    <GlassSurface variant="card" blur={false} style={styles.cardShell}>
      <View style={[styles.cardHeader, { paddingBottom: 10 }]}>
        <Text style={[styles.sectionTitle, { color: colors.text, marginBottom: 0 }]}>
          <Ionicons name="list-outline" size={14} color={colors.primary} /> Activity (last 24h)
        </Text>
      </View>
      {feedLoading ? (
        <ActivityIndicator style={{ margin: 20 }} color={colors.primary} />
      ) : activityFeed.length === 0 ? (
        <View style={styles.emptyFeed}>
          <Ionicons name="notifications-off-outline" size={32} color={colors.textSecondary} />
          <Text style={[styles.emptyFeedText, { color: colors.textSecondary }]}>No activity in last 24h</Text>
        </View>
      ) : (
        activityFeed.map(log => (
          <View key={log.id} style={[styles.feedItem, { borderBottomColor: colors.border }]}>
            <Ionicons name={activityIcon(log.type)} size={18} color={colors.primary} style={styles.feedIcon} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.feedDesc, { color: colors.text }]}>{log.description}</Text>
              {log.timestamp && (
                <Text style={[styles.feedTime, { color: colors.textSecondary }]}>
                  {relativeTime(log.timestamp.toDate())}
                </Text>
              )}
            </View>
          </View>
        ))
      )}
    </GlassSurface>
  );

  // ─── Main render ───────────────────────────────────────────────────────────

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top']}>
      <AmbientBackdrop />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
        }
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View style={styles.header}>
          <View>
            <Text style={[styles.title, { color: colors.text }]}>Parent dashboard</Text>
            <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
              {children.length} child{children.length !== 1 ? 'ren' : ''} linked
            </Text>
          </View>
          <TouchableOpacity
            style={[styles.emergencyBtn, { backgroundColor: colors.error }]}
            onPress={emergencyLockAll}
            disabled={lockingAll || children.length === 0}
          >
            {lockingAll ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <>
                <Ionicons name="lock-closed" size={16} color="#fff" />
                <Text style={styles.emergencyText}>Lock all</Text>
              </>
            )}
          </TouchableOpacity>
        </View>

        {/* Pending OTP */}
        {pendingApproval && (
          <View style={[styles.otpCard, { backgroundColor: '#FFF8E1', borderColor: '#FFC107' }]}>
            <Ionicons name="alert-circle" size={22} color="#856404" />
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text style={[styles.otpTitle, { color: '#856404' }]}>
                Approval pending — {pendingApproval.childName}
              </Text>
              <Text style={[styles.otpSub, { color: '#856404' }]}>Share this code with your child:</Text>
              <TouchableOpacity
                onPress={() => {
                  Clipboard.setString(pendingApproval.otp);
                  Alert.alert('Copied', `Code ${pendingApproval.otp} copied to clipboard.`);
                }}
              >
                <Text style={styles.otpCode}>{pendingApproval.otp}</Text>
              </TouchableOpacity>
              <Text style={[styles.otpHint, { color: '#856404' }]}>Tap to copy</Text>
            </View>
          </View>
        )}

        {/* Loading / empty / content */}
        {loading ? (
          <View style={styles.centerContent}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={[styles.loadingText, { color: colors.textSecondary }]}>Loading children…</Text>
          </View>
        ) : children.length === 0 ? (
          <View style={styles.centerContent}>
            <Ionicons name="people-outline" size={64} color={colors.textSecondary} />
            <Text style={[styles.emptyText, { color: colors.text }]}>No children linked yet.</Text>
            <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
              When your child registers using your email, they will appear here.
            </Text>
          </View>
        ) : (
          <>
            {children.map(renderChildCard)}
            {renderActivityFeed()}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

// ─── StatPill sub-component ───────────────────────────────────────────────────

interface StatPillProps {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  sub: string;
  positive?: boolean;
  colors: ReturnType<typeof useTheme>['colors'];
}

function StatPill({ icon, label, sub, positive, colors }: StatPillProps) {
  const { isDark, isHighContrast } = useTheme();
  const glass = getGlassTokens(isDark, colors, isHighContrast);
  const accent =
    positive === undefined
      ? colors.primary
      : positive
      ? colors.success
      : colors.error;
  return (
    <View style={[styles.statPill, { borderColor: glass.border, backgroundColor: glass.fill }]}>
      <Ionicons name={icon} size={18} color={accent} />
      <Text style={[styles.statPillLabel, { color: colors.text }]}>{label}</Text>
      <Text style={[styles.statPillSub, { color: colors.textSecondary }]}>{sub}</Text>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { padding: 16, paddingBottom: 32 },

  // Header
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  title: { fontSize: 26, fontWeight: '700' },
  subtitle: { fontSize: 14, marginTop: 2 },
  emergencyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 20,
    gap: 6,
  },
  emergencyText: { color: '#fff', fontWeight: '700', fontSize: 14 },

  // OTP Card
  otpCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 16,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1.5,
  },
  otpTitle: { fontWeight: '700', fontSize: 14, marginBottom: 4 },
  otpSub: { fontSize: 13, marginBottom: 8 },
  otpCode: {
    fontSize: 34,
    fontWeight: '800',
    letterSpacing: 8,
    color: '#155724',
    backgroundColor: '#D4EDDA',
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 8,
    textAlign: 'center',
    overflow: 'hidden',
  },
  otpHint: { fontSize: 11, marginTop: 4, fontStyle: 'italic' },

  // Loading / empty
  centerContent: { flex: 1, alignItems: 'center', paddingTop: 60, paddingHorizontal: 24 },
  loadingText: { marginTop: 12, fontSize: 15 },
  emptyText: { fontSize: 20, fontWeight: '700', marginTop: 16 },
  emptySub: { fontSize: 14, textAlign: 'center', marginTop: 10, lineHeight: 22 },

  // Card
  cardShell: {
    marginBottom: 20,
  },
  cardHeader: { padding: 16 },

  // Child row in header
  childRow: { flexDirection: 'row', alignItems: 'center' },
  childMeta: { flex: 1, marginLeft: 12 },
  childName: { fontSize: 18, fontWeight: '700' },
  childEmail: { fontSize: 13, marginTop: 2 },
  lockedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
    paddingVertical: 2,
    paddingHorizontal: 8,
    borderRadius: 10,
    borderWidth: 1,
    alignSelf: 'flex-start',
    gap: 4,
  },
  lockedBadgeText: { fontSize: 11, fontWeight: '600' },
  childRewardRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 5 },
  childRewardText: { fontSize: 11, fontWeight: '600' },

  // Eye health badge (circle)
  healthBadge: {
    width: 60,
    height: 60,
    borderRadius: 30,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  healthScore: { fontSize: 18, fontWeight: '800', lineHeight: 20 },
  healthLabel: { fontSize: 8, fontWeight: '600', letterSpacing: 0.2 },

  // Sections
  section: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.1,
    marginBottom: 10,
  },

  // Stat pills row
  statRow: { flexDirection: 'row', gap: 8 },
  statPill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    gap: 2,
  },
  statPillLabel: { fontSize: 11, fontWeight: '600', textAlign: 'center' },
  statPillSub: { fontSize: 10, textAlign: 'center' },

  blinkRate: { marginTop: 8, fontSize: 12 },

  // Screen time
  screenTimeRow: { flexDirection: 'row', alignItems: 'baseline', gap: 4, marginBottom: 8 },
  screenTimeValue: { fontSize: 24, fontWeight: '700' },
  screenTimeSub: { fontSize: 13 },
  screenTimeLimit: { fontSize: 13 },

  progressTrack: {
    height: 6,
    borderRadius: 3,
    marginBottom: 10,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },

  unlockTodayButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderWidth: 1,
    borderRadius: 11,
    paddingVertical: 10,
    marginTop: 10,
  },
  unlockTodayText: { fontSize: 13, fontWeight: '700' },

  // Controls
  controlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  controlInfo: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  controlLabel: { fontSize: 15, fontWeight: '600' },
  controlSub: { fontSize: 12, marginTop: 2 },

  togglePill: {
    paddingVertical: 5,
    paddingHorizontal: 14,
    borderRadius: 14,
  },
  toggleText: { fontWeight: '700', fontSize: 13 },

  // Slider
  sliderRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  slider: { flex: 1, height: 36 },
  sliderLabel: { fontSize: 12, width: 20, textAlign: 'center' },
  sliderValue: { fontSize: 14, fontWeight: '600', width: 36, textAlign: 'right' },

  // Reports button
  reportsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1.5,
    marginTop: 4,
  },
  reportsBtnText: { fontWeight: '600', fontSize: 14 },

  // Activity feed
  emptyFeed: { alignItems: 'center', paddingVertical: 24, gap: 8 },
  emptyFeedText: { fontSize: 14 },
  feedItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  feedIcon: { marginRight: 10, marginTop: 2 },
  feedDesc: { fontSize: 14 },
  feedTime: { fontSize: 12, marginTop: 2 },
});
