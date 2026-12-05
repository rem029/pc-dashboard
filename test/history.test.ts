import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH = '/tmp/pc-dashboard-test.db';
const { average } = await import('../apps/core/src/history.ts');

test('average of nested samples', () => {
  const a = { cpu: { temp: 50, usage: null }, gpu: null, fans: { a: 1000 } };
  const b = { cpu: { temp: 61, usage: 10 }, gpu: { usage: 4 }, fans: { a: 1100, b: 0 } };
  assert.deepEqual(average([a, b]), { cpu: { temp: 55.5, usage: 10 }, gpu: { usage: 4 }, fans: { a: 1050, b: 0 } });
});
