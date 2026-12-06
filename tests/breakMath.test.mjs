/**
 * Unit tests for the enforced-break timing maths.
 *
 * The regression these lock in: opening the app must never show an instant
 * lock because a previous session's absolute start timestamp was restored.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBreakProgress,
  isBlackoutPending,
  remainingFromDeadline,
  shouldResetAfterPause,
} from '../utils/breakMath.ts';

const HOUR = 60 * 60 * 1000;
const NOW = 1_800_000_000_000; // fixed clock, no timezone dependence

test('fresh session starts at zero usage and never locks immediately', () => {
  const progress = computeBreakProgress(0, NOW, NOW, HOUR, false);
  assert.equal(progress.elapsedMs, 0);
  assert.equal(progress.remainingMs, HOUR);
  assert.equal(progress.progress, 0);
  assert.equal(progress.demoMode, false);
});

test('foreground time counts towards the limit', () => {
  const progress = computeBreakProgress(0, NOW - 30_000, NOW, HOUR, false);
  assert.equal(progress.elapsedMs, 30_000);
  assert.equal(progress.remainingMs, HOUR - 30_000);
  assert.equal(progress.progress, 30_000 / HOUR);
});

test('paused time does not grow the clock', () => {
  const paused = computeBreakProgress(60_000, null, NOW + 10 * HOUR, HOUR, false);
  assert.equal(paused.elapsedMs, 60_000);
  assert.equal(paused.remainingMs, HOUR - 60_000);
});

test('elapsed and progress clamp at the limit', () => {
  const progress = computeBreakProgress(2 * HOUR, NOW - HOUR, NOW, HOUR, false);
  assert.equal(progress.elapsedMs, HOUR);
  assert.equal(progress.remainingMs, 0);
  assert.equal(progress.progress, 1);
});

test('demo mode uses the two-minute limit and reports it', () => {
  const limit = 2 * 60 * 1000;
  const progress = computeBreakProgress(limit, null, NOW, limit, true);
  assert.equal(progress.progress, 1);
  assert.equal(progress.demoMode, true);
  assert.equal(progress.limitMs, limit);
});

test('invalid inputs fall back safely instead of locking', () => {
  const progress = computeBreakProgress(Number.NaN, NOW, NOW, 0, false);
  assert.equal(progress.elapsedMs, 0);
  assert.equal(progress.progress, 0);
  assert.equal(progress.remainingMs, 0);
});

test('deadline maths persists a rest across a restart', () => {
  assert.equal(remainingFromDeadline(NOW + 90_000, NOW), 90_000);
  assert.equal(remainingFromDeadline(NOW - 1, NOW), 0);
  assert.equal(remainingFromDeadline(0, NOW), 0);
  assert.equal(remainingFromDeadline(Number.NaN, NOW), 0);
});

test('pending blackout is only true while the deadline is in the future', () => {
  assert.equal(isBlackoutPending(NOW + 1, NOW), true);
  assert.equal(isBlackoutPending(NOW, NOW), false);
  assert.equal(isBlackoutPending(NOW - 1, NOW), false);
});

test('a long background break resets continuous usage', () => {
  assert.equal(shouldResetAfterPause(NOW - 10 * 60 * 1000, NOW, 5 * 60 * 1000), true);
  assert.equal(shouldResetAfterPause(NOW - 6 * 60 * 1000, NOW, 5 * 60 * 1000), true);
});

test('a quick app switch does not reset continuous usage', () => {
  assert.equal(shouldResetAfterPause(NOW - 30 * 1000, NOW, 5 * 60 * 1000), false);
  assert.equal(shouldResetAfterPause(null, NOW, 5 * 60 * 1000), false);
  assert.equal(shouldResetAfterPause(Number.NaN, NOW, 5 * 60 * 1000), false);
});
