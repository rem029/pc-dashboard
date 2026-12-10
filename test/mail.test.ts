import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskSecrets, validateSection, SECRET_SET, type Section } from '../apps/shared/settings.ts';
process.env.DB_PATH = '/tmp/pc-dashboard-test-mail.db';
const { allowed } = await import('../apps/core/src/mail.ts');

const s: Section = { id: 'm', title: 'M', fields: [
  { key: 'host', label: 'Host', type: 'string', maxLength: 50, default: '' },
  { key: 'password', label: 'Password', type: 'secret', maxLength: 50, default: '' },
] };

test('secrets: masked for the browser, SECRET_SET keeps the stored one, other values replace it', () => {
  assert.deepEqual(maskSecrets(s, { host: 'h', password: 'hunter2' }), { host: 'h', password: SECRET_SET });
  assert.deepEqual(maskSecrets(s, { host: 'h', password: '' }), { host: 'h', password: '' });
  const cur = { host: 'h', password: 'hunter2' };
  assert.equal(validateSection(s, cur, { password: SECRET_SET }).password, 'hunter2');
  assert.equal(validateSection(s, cur, { password: 'new' }).password, 'new');
  assert.equal(validateSection(s, cur, { password: '' }).password, '');
});

test('email rate limit: once per alert per 10 min, 20 per hour', () => {
  const t0 = 1_000_000_000;
  assert.equal(allowed('cpu|pc|fired', t0), null);
  assert.match(allowed('cpu|pc|fired', t0 + 60e3)!, /10 min/);
  assert.equal(allowed('cpu|pc|resolved', t0 + 60e3), null);   // "back to normal" is its own key
  assert.equal(allowed('cpu|pc|fired', t0 + 11 * 60e3), null);
  for (let i = 0; i < 17; i++) assert.equal(allowed(`k${i}`, t0 + 12 * 60e3), null);
  assert.match(allowed('one-more', t0 + 12 * 60e3)!, /20 emails/);
  assert.equal(allowed('one-more', t0 + 62 * 60e3), null);     // the first ones are an hour old
});
