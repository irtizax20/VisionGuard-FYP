/**
 * parentalLimit.ts
 *
 * Pure helpers for the guardian's daily screen-time limit. The Android
 * ScreenTimeService mirrors this rule natively so the lock still works when the
 * React Native process is backgrounded or killed.
 */

export function dailyLimitSeconds(limitHours: number): number {
  if (!Number.isFinite(limitHours) || limitHours <= 0) return 0;
  return Math.round(limitHours * 3600);
}

export function isParentalLimitReached(
  usedSeconds: number,
  limitHours: number,
  options: { todayKey?: string; unlockedDate?: string } = {},
): boolean {
  if (options.todayKey && options.unlockedDate === options.todayKey) {
    return false;
  }
  const limit = dailyLimitSeconds(limitHours);
  if (limit <= 0) return false;
  return Math.max(0, usedSeconds) >= limit;
}

export function limitProgress(usedSeconds: number, limitHours: number): number {
  const limit = dailyLimitSeconds(limitHours);
  if (limit <= 0) return 0;
  return Math.min(1, Math.max(0, usedSeconds) / limit);
}
