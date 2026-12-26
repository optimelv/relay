import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { renderToString } from 'react-dom/server';
import App from './src/App';

const file = 'dist/index.html';
const html = await readFile(file, 'utf8');
if (!html.includes('<!--relay-page-->')) throw Error('Missing prerender target');
const page = renderToString(<App/>);
await writeFile(file, html.replace('<!--relay-page-->', () => page));
await Promise.all([
  copyFile('../LICENSE', 'dist/LICENSE.txt'),
  copyFile('../THIRD_PARTY_NOTICES.md', 'dist/THIRD_PARTY_NOTICES.md'),
]);
