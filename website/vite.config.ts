import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const path = (subpath: string) => fileURLToPath(new URL(subpath, import.meta.url));

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: { alias: { '@': path('../src') } },
  server: {
    host: '127.0.0.1',
    fs: { allow: [path('.'), path('../src'), path('../docs/media'), path('../node_modules'), path('../package.json')] },
  },
  build: { target: 'es2022', license: { fileName: 'dependencies.md' } },
});
