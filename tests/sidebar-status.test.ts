import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AgentStatusLine } from '../src/components/AgentStatusLine.js';
import { ScanTime } from '../src/components/ScanTime.js';
import { relativeTime } from '../src/lib/utils.js';

test('agent availability has an accessible label and title alongside the existing compact version', () => {
  const html = renderToStaticMarkup(createElement(AgentStatusLine, { status: { name: 'Codex', available: true, version: 'codex-cli 0.165.0' } }));
  assert.match(html, /role="img" aria-label="Codex available"/);
  assert.match(html, /title="Codex available\. codex-cli 0\.165\.0"/);
  assert.match(html, /<span>Codex<\/span><small title="codex-cli 0\.165\.0">0\.165\.0<\/small>/);
});

test('unavailable agents expose their state without a version or an error', () => {
  const html = renderToStaticMarkup(createElement(AgentStatusLine, { status: { name: 'Claude Code', available: false } }));
  assert.match(html, /title="Claude Code unavailable"/);
  assert.match(html, /role="img" aria-label="Claude Code unavailable"/);
  assert.doesNotMatch(html, /<small(?:\s|>)/);
});

test('unavailable agents retain their concrete error in the status tooltip', () => {
  const html = renderToStaticMarkup(createElement(AgentStatusLine, { status: { name: 'Codex', available: false, version: '0.165.0', error: 'Executable could not be started.' } }));
  assert.match(html, /title="Codex unavailable\. Executable could not be started\."/);
  assert.match(html, /<small title="0\.165\.0">0\.165\.0<\/small>/);
});

test('scan age uses the current clock and keeps the existing minute and hour labels', context => {
  const scannedAt = '2026-10-29T10:00:00.000Z';
  const now = context.mock.method(Date, 'now', () => Date.parse(scannedAt));
  assert.equal(relativeTime(scannedAt), 'scanned just now');
  now.mock.mockImplementation(() => Date.parse(scannedAt) + 2 * 60_000);
  assert.equal(relativeTime(scannedAt), 'scanned 2m ago');
  assert.equal(renderToStaticMarkup(createElement(ScanTime, { scannedAt })), '<span>scanned 2m ago</span>');
  now.mock.mockImplementation(() => Date.parse(scannedAt) + 90 * 60_000);
  assert.equal(relativeTime(scannedAt), 'scanned 2h ago');
  now.mock.mockImplementation(() => Date.parse(scannedAt) - 60_000);
  assert.equal(relativeTime(scannedAt), 'scanned just now');
});
