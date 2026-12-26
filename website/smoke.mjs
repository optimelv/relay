import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, firefox, webkit } from 'playwright-core';
import { preview } from 'vite';

const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const assets = 'https://github.com/optimelv/relay/releases/download/v' + version;
const button = (root, name) => root.getByRole('button', { name, exact: true });
const live = process.argv.includes('--live');
const homepage = 'https://optimelv.github.io/relay/';
const html = live
  ? await fetch(homepage).then(response => {
      assert.equal(response.status, 200);
      return response.text();
    })
  : await readFile(new URL('./dist/index.html', import.meta.url), 'utf8');
assert(html.includes('<link rel="canonical" href="' + homepage + '"'));
assert.match(html, /Agent skills\.<br/);
assert.match(html, /<section id="install"/);

async function expectFocus(locator) {
  await locator.evaluate(el => new Promise((resolve, reject) => {
    const until = performance.now() + 1800;
    function check() {
      if (el === document.activeElement) resolve();
      else if (performance.now() > until) reject(Error('Unexpected focus on ' + document.activeElement.outerHTML.slice(0, 130)));
      else requestAnimationFrame(check);
    }
    check();
  }));
}

async function checkInstallRows(root) {
  const rows = await root.locator('.method-details').evaluateAll(panels => panels.map(panel => {
    const rect = el => el.getBoundingClientRect();
    const tabs = rect(panel.closest('.installer').querySelector('.chooser'));
    const action = rect(panel.querySelector('.command, .download-file'));
    const guide = rect(panel.querySelector('.text-link'));
    return {
      edges: [action.left - tabs.left, action.right - tabs.right, guide.left - tabs.left],
      gap: guide.top - action.bottom,
      positions: [action.top - tabs.top, guide.top - tabs.top],
    };
  }));
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert(row.edges.every(x => Math.abs(x) < 1), 'Actions and guides should align with the installation tabs');
    assert(Math.round(row.gap) === 12, 'Unexpected gap between the action and guide: ' + row.gap);
    assert(row.positions.every((y,i) => Math.abs(y - rows[0].positions[i]) < 1), 'Switching methods should keep the rows in place');
  }
}

async function testInstall(page) {
  const trigger = button(page, 'Get Relay for Mac');
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  const tabTop = () => dialog.locator('.chooser').evaluate(el => el.offsetTop - el.closest('[role="dialog"]').offsetHeight / 2);
  const position = await tabTop();
  const copy = button(dialog, 'Copy command');
  await copy.click();
  const copied = () => page.evaluate(() => window.testClipboard);
  assert.equal(await copied(), 'brew install optimelv/tap/relay-installer && relay-installer install');
  await button(dialog,'NPX').click();
  assert.equal(await tabTop(), position);
  await copy.click();
  assert.equal(await copied(), 'npx ' + assets + '/optimelv-relay-' + version + '.tgz install');
  await button(dialog,'DMG').click();
  assert.equal(await tabTop(), position);
  assert(await dialog.locator('.download-file').isVisible());
  assert.equal(await dialog.locator('.download-file').getAttribute('href'), assets + '/Relay-' + version + '-macos-arm64.dmg');
  assert.match(await dialog.innerText(), /not notarized/);
  await checkInstallRows(dialog);
  assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
  const titleGap = await dialog.evaluate(el => {
    const title = document.createRange();
    title.selectNodeContents(el.querySelector('[data-slot="dialog-title"]'));
    return el.querySelector('[data-slot="dialog-close"]').getBoundingClientRect().left - title.getBoundingClientRect().right;
  });
  assert(titleGap >= 12, 'Leave room between the dialog title and close button');
  await page.keyboard.press('Escape');
  await expectFocus(trigger);
  await dialog.waitFor({state:'detached'});

  const inline = page.locator('#install .installer');
  await button(inline,'DMG').click();
  await checkInstallRows(inline);
  assert.equal(await inline.getByRole('link',{name:'First-open guide'}).getAttribute('href'), 'https://github.com/optimelv/relay#run-on-your-mac');
  await button(inline,'Homebrew').click();
}

async function testFilm(page, films) {
  assert.equal(films.length, 0, 'Film should load on demand');
  const trigger = page.getByRole('button', {name:/Watch film/});
  await trigger.click();
  await page.waitForFunction(() => document.querySelector('video')?.currentTime > 0.1);
  const duration = await page.locator('video').evaluate(el => el.duration);
  assert(duration > 36 && duration < 38);
  assert(films.length > 0);
  await button(page, 'Close').click();
  await page.locator('video').waitFor({state:'detached'});
  await expectFocus(trigger);
}

async function testFolderMotion(page) {
  const tiles = page.locator('#features .tile');
  const first = tiles.first();
  await first.evaluate(el => el.scrollIntoView({block:'center', behavior:'instant'}));
  await page.mouse.move(1, 1);
  const measure = () => first.evaluate(async el => {
    await Promise.allSettled(el.getAnimations({subtree:true}).map(a => a.finished));
    const top = el.getBoundingClientRect().top;
    const rect = sel => el.querySelector(sel).getBoundingClientRect();
    const face = rect('.folder-face');
    return [rect('.folder-object').top - top, rect('.folder-paper-middle').top - top, face.width, face.height];
  });
  const rest = await measure();
  await first.hover();
  await tiles.nth(1).hover();
  await first.hover();
  const open = await measure();
  if (await page.evaluate(() => matchMedia('(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference)').matches)) {
    assert(open[0] < rest[0] && open[1] < rest[1], 'Folder and sheets lift together');
    assert(open[2] > rest[2] && open[3] < rest[3], 'Flap opens toward the viewer');
    // Temporarily hit-test the decorative layers to catch WebKit sorting the papers above the flap.
    assert(await first.evaluate(el => {
      const slot = el.querySelector('.folder-slot');
      const face = el.querySelector('.folder-face');
      const rect = face.getBoundingClientRect();
      slot.style.pointerEvents = 'auto';
      const front = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 3);
      slot.style.removeProperty('pointer-events');
      return face.contains(front);
    }), 'Papers must stay behind the flap');
  } else {
    assert.deepEqual(open,rest,'Keep the whole folder still with reduced motion or touch');
  }
  const box = await first.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y - 2);
  assert.deepEqual(await measure(), rest, 'Folder closes at the edge of its button');
}

async function testLibrary(page) {
  await testFolderMotion(page);
  const sample = page.locator('#features');
  const agent = sample.getByRole('group',{name:'Filter by agent'});
  const size = () => sample.evaluate(el => [el.offsetHeight, el.querySelector('.app-toolbar').offsetHeight]);
  const start = await size();
  const tiles = sample.locator('.tile:visible');
  assert.equal(await tiles.count(), 7);
  const research = sample.locator('[data-topic="Research"]');
  await research.click();
  await page.keyboard.press('Escape');
  await expectFocus(research);
  await button(agent,'Codex').click();
  assert.equal(await tiles.count(), 6);
  assert.deepEqual(await size(), start);
  await button(agent,'Claude').click();
  const writing = sample.locator('[data-topic="Writing"]');
  await writing.focus();
  await page.keyboard.press('Enter');
  await expectFocus(sample.locator('h2'));
  assert.equal(await sample.locator('.match').count(), 2);
  assert.equal(await sample.locator('.agent-tag:not(.claude)').count(), 0);
  const input = sample.getByRole('textbox');
  await input.fill('cover letters');
  assert.equal(await sample.locator('.match strong').innerText(),'write-career-documents');
  await input.fill('not found');
  await sample.locator('.no-hits').waitFor();
  await page.keyboard.press('Escape');
  await expectFocus(input);
  await page.keyboard.press('Escape');
  await expectFocus(writing);
  await button(agent,'All').click();
  const design = sample.locator('[data-topic="Design & frontend"]');
  await design.click();
  assert.deepEqual(await size(), start);
  await button(sample,'Back to folders').click();
  await expectFocus(design);
  await input.fill('a');
  assert.deepEqual(await size(), start);
  await input.fill('keyboard');
  assert.equal(await sample.locator('.match strong').innerText(),'keyboard-audit');
  await button(sample,'Clear search').click();
  await expectFocus(input);
  await sample.locator('.add-source').click();
  await page.waitForURL(/#sources$/);
}

async function testFeatures(page) {
  const agent = page.getByRole('group',{name:'Example agent',exact:true});
  await button(agent,'Claude Code').click();
  await page.locator('#project').selectOption('Personal');
  assert.equal(await page.locator('.destination code').innerText(),'~/.claude/skills/');
  await page.locator('#project').selectOption('Atlas');
  await button(agent,'Codex').click();
  assert.equal(await page.locator('.destination code').innerText(),'Atlas/.agents/skills/');
  await button(page,'Try update').click();
  assert.match(await page.locator('.diff-actions').innerText(),/Update applied/);
  assert.equal(await page.locator('.diff del').getAttribute('aria-hidden'),'true');
  await button(page,'Undo').click();
  assert.equal(await page.locator('.diff del').getAttribute('aria-hidden'),'false');
  await button(page,'Check updates').click();
  await button(page,'Copy prompt').click();
  assert.equal(await page.evaluate(() => window.testClipboard), await page.locator('.prompt-line p:visible').innerText());
  await page.locator('.prompt-tools [data-state="copied"]').waitFor();
  await button(page,'Compare').click();
  assert.equal(await page.locator('.prompt-tools [role="status"]').innerText(), '');
  const faq = page.locator('details').last();
  await faq.locator('summary').click();
  await faq.locator('p').waitFor({state:'visible'});
  assert.equal(await faq.evaluate(el => el.open), true);
  await faq.locator('summary').click();
  await faq.locator('p').waitFor({state:'hidden'});

  for (const name of ['Try quick search','Try the Option R shortcut']) {
    const trigger = button(page, name);
    await trigger.click();
    const search = page.getByRole('textbox',{name:'Search by task'});
    await expectFocus(search);
    assert.equal(await search.inputValue(),'cover letters');
    const fieldTop = () => search.evaluate(el=>el.getBoundingClientRect().top);
    await page.waitForFunction(() => {
      const dialog = document.querySelector('.quick-popup');
      return dialog && !dialog.hasAttribute('data-starting-style') && !dialog.getAnimations().length;
    });
    const pos = await fieldTop();
    await search.fill('a');
    assert(Math.abs(pos - await fieldTop()) < 1, 'Typing moved the search box');
    await search.fill('keyboard');
    assert.equal(await page.locator('.quick-results .match strong').innerText(),'keyboard-audit');
    await page.keyboard.press('Escape');
    await expectFocus(trigger);
  }
}

async function testWidth(browser, url, width, height, full) {
  const page = await browser.newPage({viewport:{width,height}, reducedMotion:width < 800 ? 'reduce' : 'no-preference'});
  page.setDefaultTimeout(5000);
  const problems = [], films = [];
  page.on('pageerror', e => problems.push(e.message));
  page.on('console', m => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('request', r => {
    if (r.url().includes('.mp4')) films.push(r.url());
    // WebKit exposes same-origin blob URLs for its built-in video controls.
    if (new URL(r.url()).origin !== new URL(url).origin) problems.push('Unexpected request ' + r.url());
  });
  // Keep the Mac clipboard untouched.
  await page.addInitScript(() => Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>{ window.testClipboard=t; }}}));
  try {
    const response = await page.goto(url, {waitUntil:'networkidle'});
    assert.equal(response?.status(), 200);
    assert.equal(page.url(), url);
    assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), homepage);
    await page.evaluate(() => document.fonts.ready);
    const layout = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      lines: ['#headline','#shortcut'].map(sel => {
        const el = document.querySelector(sel);
        return Math.round(el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight));
      }),
      broken: [...document.images].filter(el=>!el.naturalWidth).map(el=>el.src),
    }));
    assert.equal(layout.width, width);
    assert.deepEqual(layout.broken, []);
    assert.deepEqual(layout.lines,[2,2]);
    assert.equal(await page.locator('main section').count(),8);
    if (width <= 760) {
      const menu = button(page,'Open menu');
      await menu.click();
      await page.getByRole('link',{name:'Features'}).waitFor();
      await page.keyboard.press('Escape');
      await expectFocus(menu);
    }
    if (width > 860) {
      const metrics = await page.evaluate(() => {
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        const left=rect('.diff-art').left;
        const a=rect('.source-panel'), b=rect('.diff-panel');
        return [a.top - b.top, a.bottom - b.bottom, ...['.qa','.prompt-sample','#install .installer'].map(selector=>rect(selector).left-left)];
      });
      assert(metrics.every(value => Math.abs(value) < 1), 'Shared column and card edges ' + metrics);
    }
    await testInstall(page);
    if (full) {
      await testFilm(page,films);
      await testLibrary(page);
      await testFeatures(page);
    }
    if (width < 800) {
      const active = await page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running').length);
      assert.equal(active, 0, 'Reduced motion must suppress animations');
    }
    assert.deepEqual(problems,[]);
    console.log(width + 'px passed: layout, install' + (full ? ', playback, library, project, undo, prompts, FAQ, quick search' : ''));
  } finally { await page.close(); }
}

async function testFallbacks(browser, url) {
  const page = await browser.newPage({viewport:{width:390,height:844}, hasTouch:true, reducedMotion:'reduce'});
  page.setDefaultTimeout(5000);
  try {
    await page.addInitScript(() => Object.defineProperty(navigator,'clipboard',{value:{
      writeText:async () => { throw new Error('Permission denied'); }
    }}));
    await page.route('**/*.mp4', route => route.abort());
    await page.goto(url);
    await button(page,'Open menu').tap();
    await page.getByRole('link',{name:'Features',exact:true}).tap();
    await page.waitForURL(/#features$/);
    assert(await button(page,'Open menu').isVisible());
    await button(page,'Get Relay for Mac').tap();
    const dialog = page.getByRole('dialog');
    await button(dialog,'Copy command').tap();
    await dialog.locator('[role=status]:visible').waitFor();
    assert.match(await dialog.locator('[role=status]:visible').innerText(),/copy/i);
    assert.equal(await page.evaluate(()=>window.getSelection()?.toString()),'brew install optimelv/tap/relay-installer && relay-installer install');
    await button(dialog,'Close').tap();
    await dialog.waitFor({state:'detached'});
    await page.getByRole('button',{name:/Watch film/}).tap();
    const link = dialog.getByRole('link',{name:/Watch on GitHub/});
    await link.waitFor();
    assert.match(await link.getAttribute('href'), /optimelv\/relay#one-place$/);
  } finally { await page.close(); }

  const basic = await browser.newPage({javaScriptEnabled:false,viewport:{width:390,height:844}});
  try {
    await basic.goto(url);
    const install = basic.getByRole('link',{name:'Get Relay for Mac'});
    assert(await install.isVisible());
    assert.equal(await install.getAttribute('href'), 'https://github.com/optimelv/relay/releases/tag/v'+version);
    assert.equal(await basic.locator('.chooser:visible').count(), 0);
    assert.equal(await basic.locator('.menu-toggle:visible').count(), 0);
  } finally { await basic.close(); }
  console.log('Passed: touch navigation, clipboard denied, video unavailable, JavaScript disabled');
}

const server = live ? null : await preview({root:import.meta.dirname, preview:{ host:'127.0.0.1', port:0,open:false }});
let browser;
try {
  const url = server ? 'http://127.0.0.1:' + server.httpServer.address().port + '/' : homepage;
  console.log('Testing ' + url);
  const engine = process.env.RELAY_BROWSER || (process.env.RELAY_WEBKIT ? 'webkit' : 'chrome');
  const launcher = process.env.RELAY_WEBKIT;
  if (engine === 'webkit') browser = await webkit.launch(launcher && launcher !== '1' ? {executablePath:launcher} : {});
  else if (engine === 'firefox') browser = await firefox.launch();
  else if (engine === 'chrome' || engine === 'msedge') browser = await chromium.launch({channel:engine});
  else throw new Error('Unsupported RELAY_BROWSER: ' + engine);
  console.log(engine, browser.version());
  await testFallbacks(browser, url);
  for (const args of [[1440,900,true],[390,844,true],[320,640,true],[768,1024,true],[1024,768,true]]) {
    await testWidth(browser, url, ...args);
  }
} finally {
  await browser?.close();
  await server?.close();
}
