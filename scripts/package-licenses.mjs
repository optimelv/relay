import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

export async function runtimeNotices(root) {
  const lock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'));
  const packages = new Set(Object.keys(lock.packages).filter(path => path && !lock.packages[path].dev));
  // Build inputs also identify runtime imports declared as development dependencies.
  for (const source of JSON.parse(await readFile(join(root, '.electron/bundle-inputs.json'), 'utf8'))) {
    const match = source.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)/);
    if (match) packages.add(match[1].slice(match[1].indexOf('node_modules/')));
  }
  const sections = [];
  for (const path of [...packages].sort()) {
    const directory = join(root, path);
    const pkg = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
    if (pkg.version !== lock.packages[path]?.version) throw new Error(`License version does not match lockfile: ${path}`);
    const files = (await readdir(directory)).filter(name => /^(licen[cs]e|copying|notice)(\.|$)/i.test(name)).sort();
    if (!files.some(name => /^(licen[cs]e|copying)(\.|$)/i.test(name))) throw new Error(`Missing runtime license text: ${pkg.name}`);
    const texts = await Promise.all(files.map(async name => `### ${name}\n\n${await readFile(join(directory, name), 'utf8')}`));
    sections.push(`## ${pkg.name} ${pkg.version}\n\n${texts.join('\n\n')}`);
  }
  return `# Installed runtime dependency licenses\n\nGenerated from package-lock.json and the Electron bundle inputs. Production dependency notices are included conservatively, even when a package is tree-shaken.\n\n${sections.join('\n\n')}`;
}
