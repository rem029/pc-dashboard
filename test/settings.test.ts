import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withDefaults, validateSection, type Section } from '../apps/shared/settings.ts';

const s: Section = { id: 'x', title: 'X', fields: [
  { key: 'n', label: 'N', type: 'int', min: 1, max: 10, default: 5 },
  { key: 'on', label: 'On', type: 'bool', default: true },
] };

test('stored values on top of defaults, bad ones dropped', () => {
  assert.deepEqual(withDefaults(s, { n: 7, on: 'yes', old: 1 }), { n: 7, on: true });
  assert.deepEqual(withDefaults(s, null), { n: 5, on: true });
});

test('validation lists every problem', () => {
  assert.throws(() => validateSection(s, { n: 5, on: true }, { n: 11, on: 1, zz: 2 }), /N: a whole number 1-10; On: on or off; X: unknown setting zz/);
  assert.deepEqual(validateSection(s, { n: 5, on: true }, { n: 2 }), { n: 2, on: true });
});
