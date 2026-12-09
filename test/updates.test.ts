import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions, TAG_RE } from '../apps/shared/updates.ts';

test('compareVersions: semver order, a pre-release is below its release', () => {
  const sorted = ['0.6.0', '0.7.0-beta.0', '0.7.0-beta.1', '0.7.0-beta.10', '0.7.0-rc.1', '0.7.0', '0.7.1', '0.10.0', '1.0.0'];
  for (let i = 0; i < sorted.length - 1; i++) {
    assert.equal(compareVersions(sorted[i], sorted[i + 1]), -1, `${sorted[i]} < ${sorted[i + 1]}`);
    assert.equal(compareVersions(sorted[i + 1], sorted[i]), 1, `${sorted[i + 1]} > ${sorted[i]}`);
  }
  assert.equal(compareVersions('v0.7.0', '0.7.0'), 0);
  assert.equal(compareVersions('0.7.0-beta.1', '0.7.0-beta.1'), 0);
});

test('TAG_RE: only release tags', () => {
  for (const t of ['v0.6.0', 'v0.7.0-beta.0', 'v1.2.3-rc.1']) assert.match(t, TAG_RE);
  for (const t of ['0.6.0', 'v0.6', 'v0.6.0; rm -rf ~', 'v0.6.0/../x', 'latest']) assert.doesNotMatch(t, TAG_RE);
});
