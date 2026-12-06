/**
 * Unit tests for daily eye-health aggregation and the explainable score.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeHealthScore,
  emptyDailyMetrics,
  isDistanceReadingUsable,
  isFaceReadingUsable,
  localDateKey,
  parseDateKey,
  summarizeDay,
} from '../utils/eyeHealthMetrics.ts';

function day(overrides = {}) {
  return { ...emptyDailyMetrics('2026-12-04'), ...overrides };
}

test('localDateKey uses the local calendar, not UTC', () => {
  const lateEvening = new Date(2026, 0, 5, 23, 30, 0);
  assert.equal(localDateKey(lateEvening), '2026-01-05');
});

test('parseDateKey round-trips a local date', () => {
  const parsed = parseDateKey('2026-12-04');
  assert.equal(parsed.getFullYear(), 2026);
  assert.equal(parsed.getMonth(), 11);
  assert.equal(parsed.getDate(), 4);
});

test('a day with no measurements scores 100', () => {
  assert.equal(computeHealthScore(emptyDailyMetrics('2026-12-04')), 100);
});

test('screen exposure applies tiered penalties', () => {
  assert.equal(computeHealthScore(day({ screenTimeSec: 9 * 3600, breaks: 1 })), 70);
  assert.equal(computeHealthScore(day({ screenTimeSec: 7 * 3600, breaks: 1 })), 80);
  assert.equal(computeHealthScore(day({ screenTimeSec: 5 * 3600, breaks: 1 })), 90);
  assert.equal(computeHealthScore(day({ screenTimeSec: 4 * 3600, breaks: 1 })), 100);
});

test('low blink rates reduce the score', () => {
  const veryLow = day({ blinkRateSum: 8 * 2, blinkRateCount: 2, breaks: 1 });
  assert.equal(computeHealthScore(veryLow), 80);

  const low = day({ blinkRateSum: 12 * 2, blinkRateCount: 2, breaks: 1 });
  assert.equal(computeHealthScore(low), 90);

  const normal = day({ blinkRateSum: 16 * 2, blinkRateCount: 2, breaks: 1 });
  assert.equal(computeHealthScore(normal), 100);
});

test('close viewing distance reduces the score', () => {
  assert.equal(
    computeHealthScore(day({ distanceSum: 28, distanceCount: 1, breaks: 1 })),
    85,
  );
  assert.equal(
    computeHealthScore(day({ distanceSum: 33, distanceCount: 1, breaks: 1 })),
    93,
  );
  assert.equal(
    computeHealthScore(day({ distanceSum: 50, distanceCount: 1, breaks: 1 })),
    100,
  );
});

test('proximity and drowsiness events are capped penalties', () => {
  assert.equal(computeHealthScore(day({ distanceViolations: 3, breaks: 1 })), 94);
  assert.equal(computeHealthScore(day({ distanceViolations: 50, breaks: 1 })), 85);
  assert.equal(computeHealthScore(day({ drowsyEvents: 2, breaks: 1 })), 94);
  assert.equal(computeHealthScore(day({ drowsyEvents: 50, breaks: 1 })), 85);
});

test('a long day with no break and every risk factor floors at zero', () => {
  const worst = day({
    screenTimeSec: 9 * 3600,
    blinkRateSum: 8,
    blinkRateCount: 1,
    distanceSum: 20,
    distanceCount: 1,
    distanceViolations: 10,
    drowsyEvents: 5,
    breaks: 0,
  });
  assert.equal(computeHealthScore(worst), 0);
});

test('summarizeDay averages each metric over its own sample count', () => {
  const summary = summarizeDay(
    day({
      screenTimeSec: 3600,
      blinkRateSum: 30,
      blinkRateCount: 2,
      distanceSum: 80,
      distanceCount: 2,
      fatigueSum: 20,
      fatigueCount: 2,
      rednessSum: 0.1,
      rednessCount: 2,
      breaks: 1,
    }),
  );

  assert.equal(summary.avgBlinkRate, 15);
  assert.equal(summary.avgDistanceCm, 40);
  assert.equal(summary.avgFatigue, 10);
  assert.equal(summary.avgRedness, 0.05);
  assert.equal(summary.samples, 2);
  assert.equal(summary.healthScore, 100);
  assert.equal(summary.hasData, true);
});

test('an untouched day is reported as having no data', () => {
  const summary = summarizeDay(emptyDailyMetrics('2026-12-04'));
  assert.equal(summary.hasData, false);
  assert.equal(summary.samples, 0);
  assert.equal(summary.avgBlinkRate, 0);
});

test('a covered or face-down camera is not treated as a real reading', () => {
  assert.equal(isFaceReadingUsable({ facePresent: false, confidence: 0.9 }), false);
  assert.equal(isFaceReadingUsable({ facePresent: true, confidence: 0.2 }), false);
  assert.equal(isFaceReadingUsable({ facePresent: true, confidence: 0.4 }), true);
  assert.equal(isFaceReadingUsable({}), true);
});

test('distance needs both a usable face and a confident depth estimate', () => {
  assert.equal(isDistanceReadingUsable({ facePresent: true, confidence: 0.8, distanceConfidence: 0.2 }), false);
  assert.equal(isDistanceReadingUsable({ facePresent: true, confidence: 0.8, distanceConfidence: 0.5 }), true);
  assert.equal(isDistanceReadingUsable({ facePresent: false, confidence: 0.8, distanceConfidence: 0.9 }), false);
});
