import assert from 'node:assert/strict';
import test from 'node:test';
import { selectVersionTags } from '../server/github.js';

const ref = (tag: string) => `${'a'.repeat(40)}\trefs/tags/${tag}`;

test('selects published full versions and ignores peeled refs and duplicates', () => {
  assert.deepEqual(selectVersionTags([
    ref('skill-v4.3.1'), ref('skill-v4.3.1^{}'), ref('skill-v4.3.1'),
    ref('v4.5.1'), ref('4.5.1'), ref('14.3.1'), ref('v14.3.1'),
    ref('skill-v4.3.10'), ref('skill-v4.3.1-beta'), ref('skillv4.3.1'),
    `${'a'.repeat(40)}\trefs/heads/v4.3.1`,
  ].join('\n'), ['4.3.1', '4.5.1']), ['skill-v4.3.1', 'v4.5.1', '4.5.1']);
});

test('rejects unsafe or malformed Git refs', () => {
  assert.deepEqual(selectVersionTags([
    'bad\trefs/tags/v4.3.1', ref('-v4.3.1'), ref('bad..-v4.3.1'),
    ref('bad.lock/v4.3.1'), ref('.hidden/v4.3.1'), ref('bad//v4.3.1'),
    ref('bad@{v4.3.1'), ref('bad;v4.3.1'), ref('bad v4.3.1'),
    ref('safe/v4.3.1'),
  ].join('\n'), ['4.3.1']), ['safe/v4.3.1']);
});

test('requires strict SemVer including prerelease numeric rules', () => {
  const versions = ['04.3.1', '4.03.1', '4.3.01', 'v4.3.1', '4.3', '4.3.1-01', `4.3.1+${'a'.repeat(60)}`, '4.3.1-rc.1+build.01'];
  assert.deepEqual(selectVersionTags(versions.map(version => ref(`skill-v${version}`)).join('\n'), versions), ['skill-v4.3.1-rc.1+build.01']);
});

test('caps distinct requested versions at three and matching tags at three each', () => {
  const versions = ['1.0.0', '2.0.0', '3.0.0', '4.0.0'];
  const output = versions.flatMap(version => ['a', 'b', 'c', 'd'].map(prefix => ref(`${prefix}-v${version}`))).join('\n');
  assert.deepEqual(selectVersionTags(output, ['invalid', versions[0], ...versions]), versions.slice(0, 3).flatMap(version => ['a', 'b', 'c'].map(prefix => `${prefix}-v${version}`)));
  assert.deepEqual(selectVersionTags(ref('v1.0.0'), ['2.0.0']), []);
});
