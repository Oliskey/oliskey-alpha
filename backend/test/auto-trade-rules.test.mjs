// Offline checks for Auto Trade safety rules. No server or database connection is required.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { earnsInTests, groupStopped, passesStrength, tooLate, withinLimits } from '../src/intel.js';

test('AI order size stays inside balance and exposure limits', () => {
  assert.equal(withinLimits(10000, 100, 0), true);
  assert.equal(withinLimits(10000, 1500, 0), true);
  assert.equal(withinLimits(10000, 1501, 0), false);
  assert.equal(withinLimits(600, 100, 0), false);
  assert.equal(withinLimits(5000, 100, 4900), false);
  assert.equal(withinLimits(50, 100, 0), false);
});

test('paused, blocked and unknown groups cannot trade', () => {
  const groups = {
    crypto: { status: 'test', money_ok: true },
    paused: { status: 'test', paused: 'risk stop', money_ok: true },
    blocked: { status: 'blocked', money_ok: true },
  };
  assert.equal(groupStopped(groups, 'crypto'), false);
  assert.equal(groupStopped(groups, 'paused'), true);
  assert.equal(groupStopped(groups, 'blocked'), true);
  assert.equal(groupStopped(groups, 'missing'), true);
  assert.equal(groupStopped(undefined, 'crypto'), true);
});

test('only strategies that passed the money proof can trade', () => {
  assert.equal(earnsInTests({ crypto: { money_ok: true } }, 'crypto'), true);
  assert.equal(earnsInTests({ crypto: { money_ok: false } }, 'crypto'), false);
  assert.equal(earnsInTests({ crypto: { money_ok: true, paused: 'stop' } }, 'crypto'), false);
  assert.equal(earnsInTests({}, 'unknown'), false);
});

test('late signals and unproven strongest signals are refused', () => {
  const bar = '2026-11-07T10:00:00Z';
  const at = (seconds) => new Date(bar).getTime() + seconds * 1000;
  assert.equal(tooLate(bar, at(120)), false);
  assert.equal(tooLate(bar, at(121)), true);
  assert.equal(passesStrength('strongest', 0.6, 'inzone', 0.61), true);
  assert.equal(passesStrength('strongest', null, 'inzone', 0.99), false);
  assert.equal(passesStrength('strongest', 0.6, 'forex', 0.99), false);
});
