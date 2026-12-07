import { test } from 'node:test';
import assert from 'node:assert/strict';
import { step, isQuiet, type RuleState } from '../apps/core/src/alertEngine.ts';
import { validateRules, metricValue, STARTER_RULES, type AlertRule } from '../apps/shared/alerts.ts';

const rule = (over: Partial<AlertRule> = {}): AlertRule => ({
  id: 'r', name: 'CPU hot', enabled: true, agent: '*', metric: 'cpu.temp', op: '>', value: 90, forSec: 30,
  channels: { browser: true, email: false }, ignoreQuiet: false, ...over,
});
const sample = (temp: number | null): any => ({
  ts: 0, cpu: { usage: 10, mhz: null, watts: null, temp }, gpu: null, mem: { usedGb: 8, totalGb: 32 },
  fans: { 'nct-fan2': 900 }, nvme: {}, fanCtl: {},
});
const at = (sec: number, temp: number | null, online = true) => ({ ts: sec * 1000, agentId: 'pc', online, sample: online ? sample(temp) : null });

test('fires only after the condition held forSec, once', () => {
  const st = new Map<string, RuleState>();
  const rules = [rule()];
  assert.deepEqual(step(rules, st, at(0, 95)), []);
  assert.deepEqual(step(rules, st, at(29, 96)), []);
  const c = step(rules, st, at(30, 97));
  assert.equal(c.length, 1);
  assert.equal(c[0].kind, 'fired');
  assert.equal(c[0].value, 97);
  assert.deepEqual(step(rules, st, at(60, 99)), []); // no repeats while firing
});

test('a dip below the threshold restarts the hold', () => {
  const st = new Map<string, RuleState>();
  const rules = [rule()];
  step(rules, st, at(0, 95));
  step(rules, st, at(20, 80));
  assert.deepEqual(step(rules, st, at(30, 95)), []);
  assert.equal(step(rules, st, at(60, 95)).length, 1);
});

test('resolves after being normal for forSec', () => {
  const st = new Map<string, RuleState>();
  const rules = [rule({ forSec: 10 })];
  step(rules, st, at(0, 95)); step(rules, st, at(10, 95));
  assert.deepEqual(step(rules, st, at(11, 50)), []);
  const c = step(rules, st, at(21, 50));
  assert.equal(c[0].kind, 'resolved');
  assert.equal(c[0].firedAt, 10_000);
});

test('missing sensor = no change; disabled and other-PC rules are skipped', () => {
  const st = new Map<string, RuleState>();
  assert.deepEqual(step([rule({ forSec: 0 })], st, at(0, null)), []);
  assert.deepEqual(step([rule({ forSec: 0, enabled: false })], st, at(0, 99)), []);
  assert.deepEqual(step([rule({ forSec: 0, agent: 'other' })], st, at(0, 99)), []);
  assert.equal(step([rule({ forSec: 0, agent: 'pc' })], st, at(0, 99)).length, 1);
});

test('offline rule: fires after forSec offline, back online at once', () => {
  const st = new Map<string, RuleState>();
  const rules = [rule({ metric: 'pc.offline', forSec: 120 })];
  assert.deepEqual(step(rules, st, at(0, 50, false)), []);
  assert.equal(step(rules, st, at(120, 50, false))[0].kind, 'fired');
  assert.equal(step(rules, st, at(121, 50, true))[0].kind, 'resolved');
});

test('metric values: percentages, fans, below rules', () => {
  assert.equal(metricValue(sample(50), 'mem.pct'), 25);
  assert.equal(metricValue(sample(50), 'fan:nct-fan2'), 900);
  assert.equal(metricValue(sample(50), 'vram.pct'), null);
  const st = new Map<string, RuleState>();
  assert.equal(step([rule({ metric: 'fan:nct-fan2', op: '<', value: 1000, forSec: 0 })], st, at(0, 50))[0].kind, 'fired');
});

test('quiet hours, same day and across midnight', () => {
  const q = { on: true, from: '23:00', to: '07:00', days: 'Sun,Mon' };
  const d = (day: number, h: number, m = 0) => new Date(2026, 11, 6 + day, h, m); // 2026-12-06 = Sunday
  assert.equal(isQuiet(d(0, 23, 30), q), true);   // Sun night
  assert.equal(isQuiet(d(1, 3), q), true);        // Mon early = Sun night
  assert.equal(isQuiet(d(2, 3), q), true);        // Tue early = Mon night (Mon listed)
  assert.equal(isQuiet(d(3, 3), q), false);       // Wed early = Tue night (not listed)
  assert.equal(isQuiet(d(1, 12), q), false);
  assert.equal(isQuiet(d(2, 6, 59), { ...q, days: 'Mon' }), true);
  assert.equal(isQuiet(d(3, 23, 30), q), false);  // Wed night not listed
  assert.equal(isQuiet(d(0, 23, 30), { ...q, on: false }), false);
  const day = { on: true, from: '09:00', to: '17:00', days: 'Mon' };
  assert.equal(isQuiet(d(1, 9), day), true);
  assert.equal(isQuiet(d(1, 17), day), false);
});

test('rule validation: starters ok, bad ones listed', () => {
  assert.equal(validateRules(STARTER_RULES).length, 3);
  assert.throws(() => validateRules([rule({ id: 'a' }), rule({ id: 'a' })]), /id used twice/);
  assert.throws(() => validateRules([rule({ metric: 'disk.full' })]), /pick what to watch/);
  assert.throws(() => validateRules([{ ...rule(), forSec: -1 }]), /"for"/);
});
