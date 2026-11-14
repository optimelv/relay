import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LibraryLoading, scanSteps } from '../src/components/LibraryLoading.js';
import type { ScanPhase } from '../src/shared/types.js';

const render = (phase: ScanPhase | null, error: string | null = null) => renderToStaticMarkup(createElement(LibraryLoading, { phase, error, mark: '/mark.svg', onRetry() {} }));
test('connecting remains indeterminate instead of inventing a percentage', () => {
  const html = render(null);
  assert.match(html, /role="progressbar"/);
  assert.match(html, /data-indeterminate=""/);
  assert.match(html, /Progress is not available yet/);
  assert.doesNotMatch(html.match(/<div data-indeterminate[^>]+>/)?.[0] || 'missing', /aria-valuenow|[0-9]+%/);
});
test('progress names the real current task and counts completed tasks', () => {
  scanSteps.forEach(({ phase, label }, index) => {
    const html = render(phase);
    assert.match(html, new RegExp(`Step ${index + 1} of 3`));
    assert.match(html, new RegExp(`aria-valuenow="${index}"`));
    assert.match(html, new RegExp(label));
    assert.equal((html.match(/data-complete="true"/g) || []).length, index);
    assert.doesNotMatch(html.match(/aria-valuetext="[^"]+"/)?.[0] || 'missing', /[0-9]+%/);
  });
});
test('failure replaces loading with one retryable error', () => {
  const html = render('sources', 'Could not reach the local service');
  assert.match(html, /Try again/);
  assert.match(html, /role="alert"/);
  assert.doesNotMatch(html, /role="progressbar"|library-loading-shelf/);
});
