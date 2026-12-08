import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
process.env.DB_PATH = '/tmp/pc-dashboard-test-push.db';
const { encrypt, vapidAuth, publicKey, subscribe, listSubs, removeSub } = await import('../apps/core/src/push.ts');

const u = (s: string) => Buffer.from(s, 'base64url');

test('encrypt: RFC 8291 section 5 example gives the exact same message', () => {
  const out = encrypt(
    Buffer.from('When I grow up, I want to be a watermelon'),
    u('BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'),
    u('BTBZMqHH6r4Tts7J_aSIgg'),
    { asPrivate: u('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'), salt: u('DGv6ra1nlYgDCS1FRnbzlw') },
  );
  assert.equal(out.toString('base64url'),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('vapid: ES256 JWT for the push service origin, signed by the public key we hand out', () => {
  const now = Date.UTC(2026, 11, 9);
  const h = vapidAuth('https://fcm.googleapis.com/fcm/send/abc', now);
  const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(h)!;
  assert.ok(m, h);
  assert.equal(m[4], publicKey());
  const claims = JSON.parse(u(m[2]).toString());
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.equal(claims.exp, now / 1000 + 12 * 3600);
  assert.match(claims.sub, /^(mailto:|https:)/);
  const raw = u(publicKey());
  const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key, dsaEncoding: 'ieee-p1363' }, u(m[3])));
});

test('subscribe: checks the endpoint + keys, same endpoint = update, replaces keeps the label', () => {
  for (const s of listSubs()) removeSub(s.id);
  const keys = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
  assert.throws(() => subscribe({ subscription: { endpoint: 'http://x.test/a', keys } }), /https/);
  assert.throws(() => subscribe({ subscription: { endpoint: 'https://x.test/a', keys: { ...keys, auth: 'AAAA' } } }), /keys/);
  const a = subscribe({ subscription: { endpoint: 'https://x.test/a', keys }, label: 'Phone' });
  subscribe({ subscription: { endpoint: 'https://x.test/a', keys }, label: 'Phone 2' });
  assert.equal(listSubs().length, 1);
  assert.equal(listSubs()[0].label, 'Phone 2');
  subscribe({ subscription: { endpoint: 'https://x.test/b', keys }, replaces: 'https://x.test/a' });
  assert.deepEqual(listSubs().map((s) => [s.endpoint, s.label]), [['https://x.test/b', 'Phone 2']]);
  assert.equal(removeSub(a.id + 1000), null);
});
