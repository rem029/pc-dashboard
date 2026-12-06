import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keysym, sendText } from '../apps/web/src/pages/remoteInput.ts';

test('keysym: letters, symbols, special keys, other scripts', () => {
  assert.equal(keysym('a'), 0x61);
  assert.equal(keysym('A'), 0x41);
  assert.equal(keysym('!'), 0x21);
  assert.equal(keysym('é'), 0xe9);
  assert.equal(keysym('€'), 0x01000000 + 0x20ac);
  assert.equal(keysym('Escape'), 0xff1b);
  assert.equal(keysym('F12'), 0xffc9);
  assert.equal(keysym('\n'), 0xff0d);
  assert.equal(keysym('Unidentified'), null);
});

test('sendText: one press + release per character', () => {
  const sent: any[] = [];
  sendText((m) => sent.push(m), 'Hi');
  assert.deepEqual(sent, [
    { t: 'key', sym: 0x48, down: true }, { t: 'key', sym: 0x48, down: false },
    { t: 'key', sym: 0x69, down: true }, { t: 'key', sym: 0x69, down: false },
  ]);
});
