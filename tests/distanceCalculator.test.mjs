/**
 * Unit tests for the IPD-based distance estimator used by the live monitoring
 * UI. These are the same calculations the native foreground service mirrors.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { DistanceCalculator } from '../services/DistanceCalculator.ts';

function eyes(pixelDistance) {
  return { leftEye: { x: 0, y: 0 }, rightEye: { x: pixelDistance, y: 0 } };
}

test('adult IPD produces the expected pinhole distance', () => {
  const calculator = new DistanceCalculator();
  const result = calculator.measure(eyes(63), 700);

  assert.equal(result.distanceCm, 70);
  assert.equal(result.rawDistanceCm, 70);
  assert.equal(result.isTooClose, false);
  assert.equal(result.confidence, 0.5); // fewer than 3 samples
});

test('pediatric calibration uses a smaller IPD reference', () => {
  const calculator = new DistanceCalculator();
  calculator.setUserAge(10);
  const result = calculator.measure(eyes(55), 700);
  assert.equal(result.rawDistanceCm, 70);
});

test('the rolling median rejects a single jittery frame', () => {
  const calculator = new DistanceCalculator();

  // Raw distances 30, 50, 70, 40, 60 cm.
  calculator.measure(eyes(147), 700);
  calculator.measure(eyes(88.2), 700);
  calculator.measure(eyes(63), 700);
  calculator.measure(eyes(110.25), 700);
  const result = calculator.measure(eyes(73.5), 700);

  // Sorted window: 30, 40, 50, 60, 70 -> median 50, not the latest 60.
  assert.equal(result.distanceCm, 50);
});

test('stable readings produce full confidence', () => {
  const calculator = new DistanceCalculator();
  for (let i = 0; i < 5; i += 1) {
    calculator.measure(eyes(88.2), 700); // 50 cm every frame
  }
  const result = calculator.measure(eyes(88.2), 700);
  assert.equal(result.confidence, 1);
  assert.equal(result.distanceCm, 50);
});

test('distance below 35 cm is flagged as too close', () => {
  const calculator = new DistanceCalculator();
  const result = calculator.measure(eyes(220.5), 700); // ~20 cm
  assert.equal(result.isTooClose, true);
  assert.equal(Math.round(result.distanceCm), 20);
});

test('the 35 cm alert threshold matches the native service', () => {
  const calculator = new DistanceCalculator();

  // 700 * 6.3 / 132.3 = 33.3 cm, which is inside the 35 cm target.
  const close = calculator.measure(eyes(132.3), 700);
  assert.equal(Math.round(close.distanceCm), 33);
  assert.equal(close.isTooClose, true);

  // Exactly 35 cm is the target, so it is no longer flagged.
  const atTarget = new DistanceCalculator().measure(eyes(126), 700);
  assert.equal(Math.round(atTarget.distanceCm), 35);
  assert.equal(atTarget.isTooClose, false);

  const safe = new DistanceCalculator().measure(eyes(98), 700); // 45 cm
  assert.equal(Math.round(safe.distanceCm), 45);
  assert.equal(safe.isTooClose, false);
});

test('invalid landmarks do not crash and return zero confidence', () => {
  const calculator = new DistanceCalculator();
  const result = calculator.measure(eyes(0), 700);
  assert.equal(result.confidence, 0);
  assert.equal(result.rawDistanceCm, 0);
  assert.equal(result.isTooClose, false);
});

test('reset clears the rolling history', () => {
  const calculator = new DistanceCalculator();
  calculator.measure(eyes(88.2), 700);
  calculator.measure(eyes(88.2), 700);
  calculator.measure(eyes(88.2), 700);
  calculator.reset();

  const result = calculator.measure(eyes(63), 700);
  assert.equal(result.distanceCm, 70);
  assert.equal(result.confidence, 0.5);
});
