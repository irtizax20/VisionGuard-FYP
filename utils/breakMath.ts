/**
 * breakMath.ts
 *
 * Pure timing math for the enforced-break system. Kept free of AsyncStorage,
 * notifications and React Native so the critical "when does the screen lock?"
 * logic can be unit tested directly in Node.
 */

export interface BreakProgressValue {
  /** Active usage counted so far, clamped to the limit. */
  elapsedMs: number;
  limitMs: number;
  /** 0..1 */
  progress: number;
  remainingMs: number;
  demoMode: boolean;
}

/**
 * Combine banked usage with the current foreground segment.
 *
 * `activeSince` is null whenever the app is backgrounded or the timer is
 * paused, which is what stops background time from counting. A fresh session
 * (accumulated 0, activeSince now) therefore reports zero elapsed time instead
 * of inheriting a stale timestamp.
 */
export function computeBreakProgress(
  accumulatedMs: number,
  activeSince: number | null,
  now: number,
  limitMs: number,
  demoMode: boolean,
): BreakProgressValue {
  const banked = Number.isFinite(accumulatedMs) ? Math.max(0, accumulatedMs) : 0;
  const live = activeSince === null ? 0 : Math.max(0, now - activeSince);
  const rawElapsed = banked + live;
  const safeLimit = Number.isFinite(limitMs) && limitMs > 0 ? limitMs : 0;
  const elapsedMs = safeLimit > 0 ? Math.min(rawElapsed, safeLimit) : 0;

  return {
    elapsedMs,
    limitMs: safeLimit,
    progress: safeLimit > 0 ? elapsedMs / safeLimit : 0,
    remainingMs: Math.max(0, safeLimit - rawElapsed),
    demoMode,
  };
}

/** Remaining enforced-rest time from a persisted wall-clock deadline. */
export function remainingFromDeadline(deadline: number, now: number): number {
  if (!Number.isFinite(deadline) || deadline <= 0) return 0;
  return Math.max(0, deadline - now);
}

/**
 * A long break in the background should reset "continuous" usage. This keeps
 * the clock honest without letting a quick app switch clear the timer.
 */
export function shouldResetAfterPause(
  pausedAt: number | null,
  now: number,
  resetAfterMs: number,
): boolean {
  if (pausedAt === null || !Number.isFinite(pausedAt)) return false;
  if (!Number.isFinite(now) || !Number.isFinite(resetAfterMs) || resetAfterMs <= 0) return false;
  return now - pausedAt >= resetAfterMs;
}

/**
 * True when a stored deadline still represents an unfinished rest. A deadline
 * in the past means the rest completed while the app was closed and must not
 * be replayed.
 */
export function isBlackoutPending(deadline: number, now: number): boolean {
  return remainingFromDeadline(deadline, now) > 0;
}
