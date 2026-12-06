/**
 * Unit tests for the guardian's daily screen-time limit.
 *
 * The Android ScreenTimeService mirrors these rules in Kotlin, so this locks in
 * the behaviour that the parent dashboard and the native lock both use.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dailyLimitSeconds,
  isParentalLimitReached,
  limitProgress,
} from '../utils/parentalLimit.ts';

test('hours are converted to seconds', () => {
  assert.equal(dailyLimitSeconds(2), 7200);
  assert.equal(dailyLimitSeconds(1.5), 5400);
});

test('an invalid or disabled limit never locks', () => {
  assert.equal(dailyLimitSeconds(0), 0);
  assert.equal(dailyLimitSeconds(-3), 0);
  assert.equal(isParentalLimitReached(99999, 0), false);
  assert.equal(isParentalLimitReached(99999, Number.NaN), false);
});

test('the limit is reached exactly at the configured time', () => {
  assert.equal(isParentalLimitReached(7199, 2), false);
  assert.equal(isParentalLimitReached(7200, 2), true);
  assert.equal(isParentalLimitReached(9000, 2), true);
});

test('a guardian unlock for today bypasses the limit until tomorrow', () => {
  assert.equal(
    isParentalLimitReached(9000, 2, { todayKey: '2026-12-05', unlockedDate: '2026-12-05' }),
    false,
  );
  assert.equal(
    isParentalLimitReached(9000, 2, { todayKey: '2026-12-05', unlockedDate: '2026-12-04' }),
    true,
  );
});

test('progress is clamped between zero and one', () => {
  assert.equal(limitProgress(0, 2), 0);
  assert.equal(limitProgress(3600, 2), 0.5);
  assert.equal(limitProgress(99999, 2), 1);
  assert.equal(limitProgress(100, 0), 0);
});
