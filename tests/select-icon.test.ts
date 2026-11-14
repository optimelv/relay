import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Select, SelectTrigger, SelectValue } from '../src/components/ui/select.js';

test('select trigger uses a stroke chevron without the primitive default triangle', () => {
  const html = renderToStaticMarkup(createElement(Select, { defaultValue: 'all' }, createElement(SelectTrigger, { 'aria-label': 'Filter by agent' }, createElement(SelectValue, null, 'All agents'))));
  assert.match(html, /<path d="m6 9 6 6 6-6"/);
  assert.doesNotMatch(html, /▼|&#9660;|&#x25bc;/i);
});
