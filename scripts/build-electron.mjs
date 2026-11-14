import { build } from 'esbuild';
await build({ entryPoints: ['server/main.ts', 'server/preload.ts', 'server/cli.ts', 'server/mcp.ts'], outdir: '.electron', outExtension: { '.js': '.cjs' }, bundle: true, platform: 'node', target: 'node24', format: 'cjs', external: ['electron'], sourcemap: true });
