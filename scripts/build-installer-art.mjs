// Run from the repository root on macOS with Chrome installed. Packaging uses
// the checked-in composite, so building Relay never needs Chrome or a network.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const viewport = { width: 704, height: 476 };
const temp = await mkdtemp(join(tmpdir(), 'relay-installer-'));
const artwork = pathToFileURL(resolve('assets/app/installer.html'));
const run = (binary, ...args) => execFileSync('/usr/bin/' + binary, args, { stdio: 'pipe' });
let browser;

try {
  browser = await chromium.launch({ channel: 'chrome' });
  const versions = [];
  for (const scale of [1, 2]) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: scale });
    await page.goto(artwork.href);
    await page.evaluate(async () => {
      await Promise.all([...document.images].map(image => image.decode()));
      await document.fonts.ready;
    });
    assert.ok(await page.evaluate(() => document.fonts.check('650 41px Geist')), 'Geist must be loaded');
    const png = join(temp, scale + 'x.png');
    const tiff = join(temp, scale + 'x.tiff');
    const pixels = await page.screenshot({ path: png });

    // Finder draws black filenames on a custom background, even in dark mode.
    // Leave room for "Relay.app" as well as "Relay" and both alias label widths.
    const contrast = await page.evaluate(async (data) => {
      const source = new Image();
      source.src = 'data:image/png;base64,' + data;
      await source.decode();
      const canvas = document.createElement('canvas');
      const scale = devicePixelRatio;
      canvas.width = source.width;
      canvas.height = source.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(source, 0, 0);
      const linear = Array.from({ length: 256 }, (_, i) =>
        i <= 10 ? i / 3294.6 : ((i / 255 + .055) / 1.055) ** 2.4);
      let min = Infinity;
      for (const x of [190, 514]) {
        const { data } = ctx.getImageData((x - 72) * scale, 274 * scale, 144 * scale, 23 * scale);
        for (let i = 0; i < data.length; i += 4) {
          const y = .2126 * linear[data[i]] + .7152 * linear[data[i + 1]] + .0722 * linear[data[i + 2]];
          min = Math.min(min, 1 + y / .05);
        }
      }
      return min;
    }, pixels.toString('base64'));
    assert.ok(contrast >= 4.5, 'Insufficient contrast behind the Finder labels');
    console.log(scale + 'x minimum label contrast ' + contrast.toFixed(2) + ':1');
    const dpi = String(72 * scale);
    run('sips', '-s', 'format', 'tiff', '-s', 'formatOptions', 'lzw', png, '--out', tiff);
    // Set DPI after conversion. Otherwise the Retina representation can be
    // interpreted as a double-size background and lose its alignment.
    run('sips', '-s', 'dpiWidth', dpi, '-s', 'dpiHeight', dpi, tiff);
    versions.push(tiff);
    await page.close();
  }
  const combined = join(temp, 'installer.tiff');
  run('tiffutil', '-catnosizecheck', ...versions, '-out', combined);
  await copyFile(combined, 'assets/app/dmg-background.tiff');
} finally {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
}
