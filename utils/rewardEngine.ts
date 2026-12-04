/**
 * rewardEngine.ts
 *
 * Pure points/streak state machine behind RewardService. Extracted so the
 * anti-farming and streak rules can be unit tested without AsyncStorage.
 */

export type RewardAction =
  | 'eye_exercise'
  | 'blink_test'
  | 'break'
  | 'twenty'
  | 'daily_checkin';

export interface RewardState {
  points: number;
  todayPoints: number;
  streak: number;
  /** ISO date (YYYY-MM-DD) of the last day an action was completed. */
  lastActiveDate: string | null;
  todayActions: RewardAction[];
  updatedAt: string;
}

export interface AwardResult {
  state: RewardState;
  awarded: boolean;
  points: number;
}

/** Points granted the first time each action is completed in a day. */
export const ACTION_POINTS: Record<RewardAction, number> = {
  eye_exercise: 15,
  blink_test: 10,
  break: 20,
  twenty: 5,
  daily_checkin: 5,
};

export const ACTION_LABELS: Record<RewardAction, string> = {
  eye_exercise: 'Guided eye exercise',
  blink_test: 'Blink & distance check',
  break: 'Enforced eye rest',
  twenty: '20-20-20 reset',
  daily_checkin: 'Daily check-in',
};

export const DEFAULT_REWARD_STATE: RewardState = {
  points: 0,
  todayPoints: 0,
  streak: 0,
  lastActiveDate: null,
  todayActions: [],
  updatedAt: new Date(0).toISOString(),
};

export function dateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = `${date.getMonth() + 1}`.padStart(2, '0');
  const d = `${date.getDate()}`.padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isYesterday(isoDate: string | null, today = new Date()): boolean {
  if (!isoDate) return false;
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  return isoDate === dateKey(yesterday);
}

export function getLevel(points: number): {
  level: number;
  title: string;
  currentLevelPoints: number;
  nextLevelPoints: number;
  progress: number;
} {
  const level = Math.floor(points / 100) + 1;
  const titles = ['Starter', 'Steady', 'Focused', 'Guardian', 'Vision Pro'];
  const title = titles[Math.min(level - 1, titles.length - 1)];
  const currentLevelPoints = (level - 1) * 100;
  const nextLevelPoints = level * 100;
  const progress = Math.min(1, (points - currentLevelPoints) / 100);
  return { level, title, currentLevelPoints, nextLevelPoints, progress };
}

/** New day: keep lifetime points + streak, reset daily counters. */
export function normalizeRewardState(
  state: RewardState,
  today = dateKey(),
): RewardState {
  if (state.lastActiveDate !== today) {
    return {
      ...state,
      todayPoints: 0,
      todayActions: [],
    };
  }
  return state;
}

/**
 * Award points for one action. Completing the same action twice in the same
 * calendar day returns `awarded: false` and leaves the state untouched.
 */
export function applyAward(
  current: RewardState,
  action: RewardAction,
  today = dateKey(),
  now = new Date(),
): AwardResult {
  const sameDay = current.lastActiveDate === today;

  if (sameDay && current.todayActions.includes(action)) {
    return { state: current, awarded: false, points: 0 };
  }

  let streak = current.streak;
  if (!sameDay) {
    streak = isYesterday(current.lastActiveDate, now) ? current.streak + 1 : 1;
  }

  // Daily counters restart on a new calendar day even if the caller forgot to
  // normalize first.
  const baseTodayPoints = sameDay ? current.todayPoints : 0;
  const baseActions = sameDay ? current.todayActions : [];
  const points = ACTION_POINTS[action];
  const next: RewardState = {
    ...current,
    points: current.points + points,
    todayPoints: baseTodayPoints + points,
    streak,
    lastActiveDate: today,
    todayActions: [...baseActions, action],
    updatedAt: now.toISOString(),
  };

  return { state: next, awarded: true, points };
}

/** Add an arbitrary bonus (e.g. parent-configured reward). */
export function applyBonus(
  current: RewardState,
  points: number,
  now = new Date(),
): RewardState {
  return {
    ...current,
    points: current.points + Math.max(0, Math.round(points)),
    updatedAt: now.toISOString(),
  };
}
