import assert from 'node:assert/strict';
import test from 'node:test';
import { sidebarWidth, sidebarDefault } from '../src/lib/sidebar-width.js';
test('sidebar defaults and limits remain useful across desktop and narrow windows', () => {
  assert.equal(sidebarWidth(NaN), sidebarDefault);
  assert.equal(sidebarWidth(150), 220);
  assert.equal(sidebarWidth(500), 360);
  assert.equal(sidebarWidth(286.7), 287);
  assert.equal(sidebarWidth(360, 720), 240);
  assert.equal(sidebarWidth(260, 1440), 260);
});
