/**
 * Unit tests for the single source of truth for screen-time reminders.
 *
 * These lock in the product rules:
 *   - distance reminder every 30 minutes of continuous use
 *   - break reminder every 60 minutes
 *   - enforced rest after 2 hours for 5 minutes
 *   - demo mode compresses the same sequence 60x
 *   - reminders repeat on a fixed cadence instead of firing once
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEMO_SCHEDULE,
  NORMAL_SCHEDULE,
  getReminderSchedule,
  reminderBucket,
} from '../constants/screenTimeSchedule.ts';

const MIN = 60 * 1000;

test('normal schedule matches the product rules', () => {
  assert.equal(NORMAL_SCHEDULE.distanceReminderMs, 30 * MIN);
  assert.equal(NORMAL_SCHEDULE.breakReminderMs, 60 * MIN);
  assert.equal(NORMAL_SCHEDULE.continuousLockMs, 120 * MIN);
  assert.equal(NORMAL_SCHEDULE.restMs, 5 * MIN);
  assert.equal(NORMAL_SCHEDULE.longBreakResetMs, 5 * MIN);
});

test('demo schedule compresses the 60-second-plus timings 60x', () => {
  assert.equal(DEMO_SCHEDULE.distanceReminderMs, NORMAL_SCHEDULE.distanceReminderMs / 60);
  assert.equal(DEMO_SCHEDULE.breakReminderMs, NORMAL_SCHEDULE.breakReminderMs / 60);
  assert.equal(DEMO_SCHEDULE.continuousLockMs, NORMAL_SCHEDULE.continuousLockMs / 60);
  // The rest and reset are fixed at 30 seconds in demo mode so a presentation
  // can show the full lock-and-release cycle without a five-minute wait.
  assert.equal(DEMO_SCHEDULE.restMs, 30 * 1000);
  assert.equal(DEMO_SCHEDULE.longBreakResetMs, 30 * 1000);
});

test('reminders always fire before the enforced rest', () => {
  for (const schedule of [NORMAL_SCHEDULE, DEMO_SCHEDULE]) {
    assert.ok(schedule.distanceReminderMs < schedule.breakReminderMs);
    assert.ok(schedule.breakReminderMs < schedule.continuousLockMs);
    assert.ok(schedule.restMs > 0);
  }
});

test('schedule selection follows demo mode', () => {
  assert.equal(getReminderSchedule(true), DEMO_SCHEDULE);
  assert.equal(getReminderSchedule(false), NORMAL_SCHEDULE);
});

test('a fresh session starts in bucket zero', () => {
  assert.equal(reminderBucket(0, NORMAL_SCHEDULE.distanceReminderMs), 0);
  assert.equal(reminderBucket(-1, NORMAL_SCHEDULE.distanceReminderMs), 0);
});

test('the distance reminder repeats every 30 minutes', () => {
  const interval = NORMAL_SCHEDULE.distanceReminderMs;
  assert.equal(reminderBucket(interval - 1, interval), 0);
  assert.equal(reminderBucket(interval, interval), 1);
  assert.equal(reminderBucket(2 * interval - 1, interval), 1);
  assert.equal(reminderBucket(2 * interval, interval), 2);
  assert.equal(reminderBucket(5 * interval, interval), 5);
});

test('the break reminder repeats every 60 minutes', () => {
  const interval = NORMAL_SCHEDULE.breakReminderMs;
  assert.equal(reminderBucket(59 * MIN, interval), 0);
  assert.equal(reminderBucket(60 * MIN, interval), 1);
  assert.equal(reminderBucket(120 * MIN, interval), 2);
});

test('demo buckets advance in seconds instead of minutes', () => {
  assert.equal(reminderBucket(29_000, DEMO_SCHEDULE.distanceReminderMs), 0);
  assert.equal(reminderBucket(30_000, DEMO_SCHEDULE.distanceReminderMs), 1);
  assert.equal(reminderBucket(60_000, DEMO_SCHEDULE.distanceReminderMs), 2);
  assert.equal(reminderBucket(60_000, DEMO_SCHEDULE.breakReminderMs), 1);
  assert.equal(reminderBucket(120_000, DEMO_SCHEDULE.continuousLockMs), 1);
});

test('invalid intervals and elapsed values fail safe', () => {
  assert.equal(reminderBucket(Number.NaN, 30_000), 0);
  assert.equal(reminderBucket(30_000, 0), 0);
  assert.equal(reminderBucket(30_000, Number.NaN), 0);
  assert.equal(reminderBucket(-30_000, 30_000), 0);
});
