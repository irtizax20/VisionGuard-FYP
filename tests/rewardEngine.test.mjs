/**
 * Unit tests for the rewards state machine: anti-farming, streaks and levels.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTION_POINTS,
  DEFAULT_REWARD_STATE,
  applyAward,
  applyBonus,
  getLevel,
  normalizeRewardState,
} from '../utils/rewardEngine.ts';

const TODAY = '2026-12-04';
const TOMORROW = '2026-12-05';
const LATER = '2026-12-06';
const NOW = new Date(2026, 11, 4, 10, 0, 0);

function fresh() {
  return { ...DEFAULT_REWARD_STATE, todayActions: [] };
}

test('first action of the day awards points and starts the streak', () => {
  const result = applyAward(fresh(), 'eye_exercise', TODAY, NOW);
  assert.equal(result.awarded, true);
  assert.equal(result.points, 15);
  assert.equal(result.state.points, 15);
  assert.equal(result.state.todayPoints, 15);
  assert.equal(result.state.streak, 1);
  assert.deepEqual(result.state.todayActions, ['eye_exercise']);
});

test('the same action twice in one day cannot be farmed', () => {
  const first = applyAward(fresh(), 'break', TODAY, NOW);
  const second = applyAward(first.state, 'break', TODAY, NOW);

  assert.equal(second.awarded, false);
  assert.equal(second.points, 0);
  assert.equal(second.state.points, first.state.points);
  assert.equal(second.state.todayActions.length, 1);
});

test('different actions on the same day all pay out', () => {
  let state = applyAward(fresh(), 'break', TODAY, NOW).state;
  state = applyAward(state, 'eye_exercise', TODAY, NOW).state;
  state = applyAward(state, 'twenty', TODAY, NOW).state;

  assert.equal(state.points, ACTION_POINTS.break + ACTION_POINTS.eye_exercise + ACTION_POINTS.twenty);
  assert.equal(state.streak, 1);
  assert.deepEqual(state.todayActions, ['break', 'eye_exercise', 'twenty']);
});

test('consecutive days extend the streak', () => {
  const first = applyAward(fresh(), 'break', TODAY, NOW).state;
  const nextDay = applyAward(first, 'break', TOMORROW, new Date(2026, 11, 5, 9, 0, 0));

  assert.equal(nextDay.awarded, true);
  assert.equal(nextDay.state.streak, 2);
  assert.equal(nextDay.state.todayPoints, ACTION_POINTS.break);
  assert.equal(nextDay.state.points, ACTION_POINTS.break * 2);
});

test('skipping a day resets the streak to one', () => {
  const first = applyAward(fresh(), 'break', TODAY, NOW).state;
  const afterGap = applyAward(first, 'break', LATER, new Date(2026, 11, 6, 9, 0, 0));

  assert.equal(afterGap.state.streak, 1);
  assert.equal(afterGap.state.points, ACTION_POINTS.break * 2);
});

test('normalizing on a new day clears daily counters but keeps lifetime totals', () => {
  const played = {
    ...fresh(),
    points: 120,
    todayPoints: 35,
    streak: 4,
    lastActiveDate: TODAY,
    todayActions: ['break', 'eye_exercise'],
  };

  const normalized = normalizeRewardState(played, TOMORROW);
  assert.equal(normalized.points, 120);
  assert.equal(normalized.streak, 4);
  assert.equal(normalized.todayPoints, 0);
  assert.deepEqual(normalized.todayActions, []);
  assert.equal(normalizeRewardState(played, TODAY), played);
});

test('bonus points are rounded and never negative', () => {
  const base = { ...fresh(), points: 50 };
  assert.equal(applyBonus(base, 12.4, NOW).points, 62);
  assert.equal(applyBonus(base, -30, NOW).points, 50);
});

test('levels advance every 100 points and cap their title', () => {
  assert.deepEqual(
    { level: getLevel(0).level, title: getLevel(0).title, progress: getLevel(0).progress },
    { level: 1, title: 'Starter', progress: 0 },
  );
  assert.equal(getLevel(99).level, 1);
  assert.equal(getLevel(100).level, 2);
  assert.equal(getLevel(100).title, 'Steady');
  assert.equal(getLevel(450).level, 5);
  assert.equal(getLevel(450).progress, 0.5);
  assert.equal(getLevel(9999).title, 'Vision Pro');
});
