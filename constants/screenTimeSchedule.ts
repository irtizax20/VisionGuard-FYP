/**
 * screenTimeSchedule.ts
 *
 * The single source of truth for every screen-time reminder and the enforced
 * rest. Both the React Native service and the native Android service read their
 * timings from this shape (the Kotlin side mirrors the same numbers in
 * `ScreenTimeService.kt`), so the schedule can be changed in one place without
 * touching the reminder logic.
 *
 * Normal mode:
 *   - distance reminder  every 30 minutes of continuous screen use
 *   - break reminder     every 60 minutes of continuous screen use
 *   - enforced rest      after 2 hours of continuous use, for 5 minutes
 *   - a 5+ minute break resets the continuous-use clock
 *
 * Demo mode compresses the same schedule 60x so a presentation can preview the
 * full sequence in a couple of minutes:
 *   - distance reminder  every 30 seconds
 *   - break reminder     every 60 seconds
 *   - enforced rest      after 2 minutes, for 30 seconds
 *   - a 30+ second break resets the clock
 */
export interface ReminderSchedule {
  /** Ask the user to check their viewing distance. */
  distanceReminderMs: number;
  /** Ask the user to take an eye break. */
  breakReminderMs: number;
  /** Force a rest once continuous use reaches this limit. */
  continuousLockMs: number;
  /** How long the enforced rest lasts. */
  restMs: number;
  /** Background/screen-off time that counts as a real break and resets the clock. */
  longBreakResetMs: number;
}

export const NORMAL_SCHEDULE: ReminderSchedule = {
  distanceReminderMs: 30 * 60 * 1000,
  breakReminderMs: 60 * 60 * 1000,
  continuousLockMs: 2 * 60 * 60 * 1000,
  restMs: 5 * 60 * 1000,
  longBreakResetMs: 5 * 60 * 1000,
};

export const DEMO_SCHEDULE: ReminderSchedule = {
  distanceReminderMs: 30 * 1000,
  breakReminderMs: 60 * 1000,
  continuousLockMs: 2 * 60 * 1000,
  restMs: 30 * 1000,
  longBreakResetMs: 30 * 1000,
};

export function getReminderSchedule(demoMode: boolean): ReminderSchedule {
  return demoMode ? DEMO_SCHEDULE : NORMAL_SCHEDULE;
}

/**
 * How many whole reminder intervals have elapsed. Reminder logic compares this
 * number with the last bucket it fired, which makes reminders repeat on a fixed
 * cadence instead of firing once and going quiet.
 */
export function reminderBucket(elapsedMs: number, intervalMs: number): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 0;
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) return 0;
  return Math.floor(elapsedMs / intervalMs);
}
