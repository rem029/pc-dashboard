import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateConfig, profileDuty, floorOf, toFanPct, smoothStep, interp, DEFAULT_CONFIG } from '../apps/agent/src/modules/fans/engine.ts';

const ctx = { headers: ['chip-fan2', 'chip-fan6'], sources: ['cpu', 'gpuJunction', 'gpuEdge'], tests: { 'chip-fan2': { at: '', ok: true, rpmFull: 1, rpmHalf: 0 } } };
const limits = { hardFloor: 20, pumpFloor: 50 };

test('curve interpolation clamps at both ends', () => {
  const pts: [number, number][] = [[40, 30], [80, 100]];
  assert.equal(interp(pts, 20), 30);
  assert.equal(interp(pts, 60), 65);
  assert.equal(interp(pts, 99), 100);
});

test('missing sensor gives null (caller goes to 100%)', () => {
  assert.equal(profileDuty(DEFAULT_CONFIG, 'cpuCurve', { cpu: null }), null);
  assert.equal(profileDuty(DEFAULT_CONFIG, 'caseFans', { cpu: 50, gpuJunction: null }), null);
  assert.equal(profileDuty(DEFAULT_CONFIG, 'caseFans', { cpu: 85, gpuJunction: 45 }), 100);
});

test('allow needs a passed test, assign needs allow', () => {
  assert.throws(() => validateConfig({ profiles: {}, assign: {}, allow: { 'chip-fan6': true } }, ctx), /Test control/);
  assert.throws(() => validateConfig({ ...DEFAULT_CONFIG, assign: { 'chip-fan2': 'full' } }, ctx), /Allow control/);
  const c = validateConfig({ ...DEFAULT_CONFIG, assign: { 'chip-fan2': 'full' }, allow: { 'chip-fan2': true } }, ctx);
  assert.equal(c.assign['chip-fan2'], 'full');
});

test('unknown headers and sources are refused; sources skipped when loading', () => {
  assert.throws(() => validateConfig({ profiles: {}, assign: { fan9: null } }, ctx), /not a fan header/);
  const bad = { profiles: { x: { name: 'X', type: 'graph', source: 'gone', points: [[1, 1], [2, 2]], fn: 'standard' } }, assign: {} };
  assert.throws(() => validateConfig(bad, ctx), /unknown temp source/);
  assert.doesNotThrow(() => validateConfig(bad, { ...ctx, sources: null }));
});

test('floors: pump, calibrated, hard floor', () => {
  const cal = { at: '', maxRpm: 1500, stopPct: 15, startPct: 25, points: [] };
  assert.equal(floorOf({ pump: true }, cal, limits), 50);
  assert.equal(floorOf(undefined, cal, limits), 25);
  assert.equal(floorOf(undefined, undefined, limits), 20);
  assert.equal(toFanPct(0, undefined, undefined, limits), 20);
  assert.equal(toFanPct(0, { scale: true }, cal, limits), 25);
  assert.equal(toFanPct(100, { scale: true }, cal, limits), 100);
  assert.equal(toFanPct(10, { pump: true }, undefined, limits), 50);
});

test('smooth goes up fast and down slowly', () => {
  assert.equal(smoothStep(40, 80, 'smooth'), 60);
  assert.equal(smoothStep(80, 40, 'smooth'), 76);
  assert.equal(smoothStep(80, 40, 'standard'), 40);
});
