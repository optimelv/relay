import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';
import { writeFile } from 'node:fs/promises';
const result = await build({ entryPoints: ['server/main.ts', 'server/preload.ts', 'server/cli.ts', 'server/mcp.ts'], outdir: '.electron', outExtension: { '.js': '.cjs' }, bundle: true, platform: 'node', target: 'node24', format: 'cjs', external: ['electron'], sourcemap: true, metafile: true });
await writeFile('.electron/bundle-inputs.json', JSON.stringify(Object.keys(result.metafile.inputs)));

if (process.platform === 'darwin') {
  execFileSync('/usr/bin/clang', ['-O2', '-mmacosx-version-min=12.0', '-framework', 'Carbon', 'scripts/shortcut-availability.c', '-o', '.electron/relay-key-check'], { stdio: 'inherit' });
}
