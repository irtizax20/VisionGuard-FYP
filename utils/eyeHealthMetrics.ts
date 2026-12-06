/**
 * eyeHealthMetrics.ts
 *
 * Pure aggregation and scoring rules for daily eye-health history. The
 * storage/Firestore layer lives in `EyeHealthHistoryService`; everything here
 * is deterministic so the report maths can be tested without a device.
 */

export interface DailyMetrics {
  date: string; // local YYYY-MM-DD
  screenTimeSec: number;
  blinkRateSum: number;
  blinkRateCount: number;
  distanceSum: number;
  distanceCount: number;
  distanceViolations: number;
  fatigueSum: number;
  fatigueCount: number;
  rednessSum: number;
  rednessCount: number;
  drowsyEvents: number;
  breaks: number;
  exercises: number;
  updatedAt: number;
}

/** Confidence gates shared by the history store and the report maths. */
export interface ReadingQuality {
  facePresent?: boolean;
  confidence?: number;
  distanceConfidence?: number;
}

/**
 * A face reading is only trusted when the detector actually saw a face and its
 * confidence is above the noise floor. This is what stops a covered camera or
 * a phone lying face-down from being recorded as a real eye measurement.
 */
export function isFaceReadingUsable(quality: ReadingQuality): boolean {
  return quality.facePresent !== false && (quality.confidence ?? 1) >= 0.3;
}

export function isDistanceReadingUsable(quality: ReadingQuality): boolean {
  return isFaceReadingUsable(quality) && (quality.distanceConfidence ?? 1) >= 0.35;
}

export interface DaySummary {
  date: string;
  screenTimeSec: number;
  avgBlinkRate: number;
  avgDistanceCm: number;
  avgFatigue: number;
  avgRedness: number;
  distanceViolations: number;
  drowsyEvents: number;
  breaks: number;
  exercises: number;
  samples: number;
  healthScore: number;
  hasData: boolean;
}

/** Local calendar key, never UTC (avoids reports being off by one day). */
export function localDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = `${date.getMonth() + 1}`.padStart(2, '0');
  const d = `${date.getDate()}`.padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function emptyDailyMetrics(date: string): DailyMetrics {
  return {
    date,
    screenTimeSec: 0,
    blinkRateSum: 0,
    blinkRateCount: 0,
    distanceSum: 0,
    distanceCount: 0,
    distanceViolations: 0,
    fatigueSum: 0,
    fatigueCount: 0,
    rednessSum: 0,
    rednessCount: 0,
    drowsyEvents: 0,
    breaks: 0,
    exercises: 0,
    updatedAt: Date.now(),
  };
}

/**
 * Explainable 0-100 eye-health score for a single day. Every penalty is tied
 * to a metric the app actually measures.
 */
export function computeHealthScore(day: DailyMetrics): number {
  let score = 100;

  // Screen exposure (continuous focus is the main CVS driver).
  const hours = day.screenTimeSec / 3600;
  if (hours > 8) score -= 30;
  else if (hours > 6) score -= 20;
  else if (hours > 4) score -= 10;

  // Blink rate: normal screen blink rate is 15-20/min; below 10 is dry-eye risk.
  if (day.blinkRateCount > 0) {
    const blink = day.blinkRateSum / day.blinkRateCount;
    if (blink > 0 && blink < 10) score -= 20;
    else if (blink > 0 && blink < 15) score -= 10;
  }

  // Viewing distance. The comfortable target is 35 cm; readings below that
  // are split into a mild and a strong penalty.
  if (day.distanceCount > 0) {
    const distance = day.distanceSum / day.distanceCount;
    if (distance > 0 && distance < 30) score -= 15;
    else if (distance > 0 && distance < 35) score -= 7;
  }

  // Repeated proximity alerts mean the habit, not a single reading, is poor.
  score -= Math.min(15, day.distanceViolations * 2);

  // Drowsiness events are a strong strain signal.
  score -= Math.min(15, day.drowsyEvents * 3);

  // A day with no rest at all.
  if (day.breaks === 0 && day.screenTimeSec > 2 * 3600) score -= 8;

  return Math.max(0, Math.min(100, Math.round(score)));
}

export function summarizeDay(day: DailyMetrics): DaySummary {
  const samples = Math.max(
    day.blinkRateCount,
    day.distanceCount,
    day.fatigueCount,
    day.rednessCount,
  );
  return {
    date: day.date,
    screenTimeSec: day.screenTimeSec,
    avgBlinkRate: day.blinkRateCount > 0 ? day.blinkRateSum / day.blinkRateCount : 0,
    avgDistanceCm: day.distanceCount > 0 ? day.distanceSum / day.distanceCount : 0,
    avgFatigue: day.fatigueCount > 0 ? day.fatigueSum / day.fatigueCount : 0,
    avgRedness: day.rednessCount > 0 ? day.rednessSum / day.rednessCount : 0,
    distanceViolations: day.distanceViolations,
    drowsyEvents: day.drowsyEvents,
    breaks: day.breaks,
    exercises: day.exercises,
    samples,
    healthScore: computeHealthScore(day),
    hasData: samples > 0 || day.screenTimeSec > 0 || day.breaks > 0 || day.exercises > 0,
  };
}
