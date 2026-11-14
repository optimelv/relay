import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

// Original Relay vector artwork; no remote assets or generation service.
const svg = await readFile('assets/app/relay-icon.svg', 'utf8');
const temp = await mkdtemp('/private/tmp/relay-icon-');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  await mkdir('assets/app', { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 });
  await page.setContent(`<style>html,body{margin:0;width:1024px;height:1024px;background:transparent}svg{display:block}</style>${svg}`);
  const png = 'assets/app/relay-icon.png';
  await page.screenshot({ path: png, omitBackground: true });
  const iconset = join(temp, 'relay.iconset'); await mkdir(iconset);
  for (const size of [16, 32, 128, 256, 512]) for (const scale of [1, 2]) {
    execFileSync('sips', ['-z', String(size * scale), String(size * scale), png, '--out', join(iconset, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`)], { stdio: 'ignore' });
  }
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', 'assets/app/relay.icns']);
  await writeFile('assets/app/README.md', '# Relay app icon\n\nOriginal vector artwork in `relay-icon.svg`, based on Relay\'s existing folder/R mark. Graphite tile, white folder, static lighting. The app wordmark is unchanged.\n\nRun `node scripts/build-app-icon.mjs` on macOS with Chrome installed to reproduce the PNG and ICNS. The ICNS includes 16 through 1024 px representations. Packaging uses it for the app and disk-image volume icon.\n\nApple icon guidance: https://developer.apple.com/design/human-interface-guidelines/app-icons\n\nThis is a static ICNS for the Electron packaging path, not a layered Icon Composer asset.\n');
  console.log('Built assets/app/relay-icon.png and relay.icns');
} finally { await browser.close(); await rm(temp, { recursive: true, force: true }); }
