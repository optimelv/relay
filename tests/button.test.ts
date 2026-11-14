import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Button, buttonVariants } from '../src/components/ui/button.js';

test('action variants supply the visual recipe without caller styling classes', () => {
  for (const [variant, recipe] of [['default', 'primary'], ['outline', 'quiet'], ['destructive', 'destructive']] as const) {
    const classes = buttonVariants({ variant }).split(' ');
    assert.ok(classes.includes('button'));
    assert.ok(classes.includes(recipe));
  }
  assert.ok(!buttonVariants({ variant: 'ghost' }).split(' ').includes('button'), 'contextual actions must not inherit standard dimensions');
  assert.match(buttonVariants({ variant: 'outline', size: 'sm' }), /button-sm/);
});

test('Base UI retains disabled, submit and state-function className contracts', () => {
  const html = renderToStaticMarkup(createElement(Button, {
    variant: 'outline', disabled: true, type: 'submit',
    className: state => state.disabled ? 'state-disabled' : 'state-enabled',
    'aria-label': 'Apply changes',
  }, 'Apply'));
  assert.match(html, /disabled=""/);
  assert.match(html, /type="submit"/);
  assert.match(html, /state-disabled/);
  assert.match(html, /button quiet/);
  assert.match(html, /aria-label="Apply changes"/);
});

test('render composition stays one button, and URL recipes keep native link semantics', () => {
  const html = renderToStaticMarkup(createElement(Button, { variant: 'ghost', render: createElement('button', { className: 'icon-button' }), 'aria-label': 'Close' }));
  assert.equal((html.match(/<button/g) || []).length, 1);
  assert.match(html, /icon-button/);
  const link = renderToStaticMarkup(createElement('a', { href: 'https://github.com/example/skills', className: buttonVariants({ variant: 'outline' }) }, 'GitHub'));
  assert.match(link, /^<a /);
  assert.doesNotMatch(link, /role="button"/);
});
