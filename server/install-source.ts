import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { assertSafeRoot, discoverSkills } from './files.js';

type Skill = Awaited<ReturnType<typeof discoverSkills>>[number] & { plugin?: string };
type Boundary = { name?: string; locations: Set<string>; exports?: Map<string, Set<string>>; blocked?: boolean; codexName?: string; claudeName?: string };
type Entry = { id: string; path: string; inline: boolean };
type Result = { standalone?: Map<string, string>; skills: Skill[]; pluginSource: boolean; nativeIds: string[]; skipped: string[] };
const manifests = ['.codex-plugin/plugin.json', '.claude-plugin/plugin.json', 'plugin.json', '.cursor-plugin/plugin.json'];
const catalogues = ['.agents/plugins/marketplace.json', '.claude-plugin/marketplace.json', '.cursor-plugin/marketplace.json', 'marketplace.json'];
const segment = /^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,127}$/;
const inside = (parent: string, dir: string) => dir === parent || dir.startsWith(parent + sep);
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// Manifests describe local boundaries. Never follow URLs, commands, globs or escaping paths.
function localPath(base: string, value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  if (value === '.' || value === './') return base;
  const path = value.replace(/^\.\//, '').replace(/\/$/, '');
  if (!path || !path.split('/').every(part => /^[\w.-]+$/.test(part) && !['.', '..', '.git'].includes(part))) return;
  return join(base, path);
}

async function readManifest(root: string, file: string) {
  await assertSafeRoot(file, root);
  const info = await lstat(file).catch(err => { if (err.code !== 'ENOENT') throw err; });
  if (!info) return;
  if (!info.isFile() || info.size > 512 * 1024) throw new Error('Invalid or oversized plugin manifest.');
  const data: unknown = JSON.parse(await readFile(file, 'utf8'));
  if (!object(data)) throw new Error('Invalid plugin metadata.');
  return data;
}

// A marketplace may copy one repository to several versioned caches. For
// inline Claude plugins only the paths declared by this exact entry belong to it.
export async function nativeSkillLocations(root: string, pluginId: string, agent: 'codex' | 'claude') {
  const [name, market] = pluginId.split('@');
  const locations = new Set([join(root, 'skills')]);
  const add = (value: unknown) => {
    for (const spec of Array.isArray(value) ? value : [value]) {
      const path = localPath(root, spec);
      if (path && path !== root) locations.add(path);
    }
  };
  if (agent === 'claude') {
    const catalogue = await readManifest(root, join(root, '.claude-plugin/marketplace.json'));
    if (catalogue?.name === market && Array.isArray(catalogue.plugins)) {
      const entries = catalogue.plugins.filter(entry => object(entry) && entry.name === name);
      if (entries.length === 1 && entries[0].strict === false && localPath(root, entries[0].source) === root) {
        locations.clear();
        add(entries[0].skills);
        return [...locations];
      }
    }
  }
  for (const marker of agent === 'codex' ? manifests.slice(0, 3) : [manifests[1]]) {
    const manifest = await readManifest(root, join(root, marker));
    if (manifest && (!manifest.name || manifest.name === name)) { add(manifest.skills); break; }
  }
  return [...locations];
}

export async function inspectInstallSource(root: string, subpath = '', directSkill = false, agent: 'codex' | 'claude' = 'codex', repository?: string): Promise<Result> {
  root = resolve(root);
  if (root === dirname(root)) throw new Error('Choose a repository folder.');
  const start = resolve(root, subpath || '.');
  await assertSafeRoot(start, root);
  const boundaries = new Map<string, Boundary>();
  const entries: Entry[] = [];
  const skipped = new Set<string>();
  const candidates: string[] = [];
  let count = 0, bytes = 0, hasCatalogue = false, codexCatalogue = false;

  function boundary(dir: string): Boundary {
    let found = boundaries.get(dir);
    if (!found) {
      found = { locations: new Set(['skills', '.agents/skills', '.claude/skills', '.codex/skills'].map(name => join(dir, name))) };
      boundaries.set(dir, found);
    }
    return found;
  }

  function declarations(dir: string, shape: Record<string, unknown>) {
    const b = boundary(dir);
    if (typeof shape.name === 'string' && segment.test(shape.name)) b.name ??= shape.name;
    if (shape.skills === undefined) return;
    for (const spec of Array.isArray(shape.skills) ? shape.skills : [shape.skills]) {
      const loc = localPath(dir, spec);
      if (loc) {
        b.locations.add(loc);
        if (typeof shape.name === 'string' && segment.test(shape.name) && shape.strict === false) {
          const exports = b.exports ??= new Map();
          if (!exports.has(loc)) exports.set(loc, new Set<string>());
          exports.get(loc)!.add(shape.name);
        }
      }
      else skipped.add(relative(root, dir) || 'plugin');
    }
  }

  async function metadata(dir: string, names: Set<string>) {
    for (const marker of [...catalogues, ...manifests]) {
      if (!names.has(marker.split('/')[0])) continue;
      const path = join(dir, marker);
      let data: Record<string, unknown> | undefined;
      try { data = await readManifest(root, path); }
      catch {
        // An unreadable manifest must not turn a plugin into an ordinary folder.
        boundary(dir).blocked = true;
        skipped.add(relative(root, path));
        continue;
      }
      if (!data) continue;
      if (manifests.includes(marker)) {
        declarations(dir, data);
        if (marker === manifests[0] && typeof data.name === 'string') boundary(dir).codexName = data.name;
        if (marker === manifests[1] && typeof data.name === 'string') boundary(dir).claudeName = data.name;
        continue;
      }
      hasCatalogue = true;
      const primary = dir === root && (agent === 'claude' ? marker === catalogues[1]
        : !codexCatalogue && (marker === catalogues[0] || marker === catalogues[1]));
      if (primary) codexCatalogue = true;
      if (!Array.isArray(data.plugins)) {
        skipped.add(relative(root,path));
        boundary(dir).blocked = true;
        continue;
      }
      for (const item of data.plugins) {
        if (!object(item)) { skipped.add(relative(root,path)); continue; }
        const spec = item.source;
        const local = object(spec) && spec.source === 'local' ? spec.path :
          object(spec) && spec.source === 'url' && spec.url === './' ? './' : spec;
        const target = localPath(dir, local);
        const label = typeof item.name === 'string' && segment.test(item.name) ? item.name : undefined;
        if (!target) { if (primary || !codexCatalogue) skipped.add(label || relative(root, path)); continue; }
        if (!inside(target, start) && !inside(start, target)) continue;
        declarations(target, item);
        if (object(item.policy) && item.policy.installation === 'NOT_AVAILABLE') {
          boundary(target).blocked = true;
          skipped.add(label || relative(root,path));
        } else if (primary && (agent === 'codex' || typeof spec === 'string') && label && typeof data.name === 'string' && segment.test(data.name) &&
          typeof local === 'string' && local.startsWith('./')) {
          const inline = agent === 'claude' && item.strict === false && Array.isArray(item.skills) && item.skills.length > 0
            && item.skills.every(location => localPath(target, location) !== undefined);
          entries.push({ id: label + '@' + data.name, path: target, inline });
        }
      }
    }
  }

  // Read only the chosen subtree plus metadata on its ancestors. Probing a
  // direct link must never turn it into a review of unrelated siblings.
  async function walk(dir: string, depth: number) {
    if (depth > 12) throw new Error('Skill source exceeds safety limits');
    const children = await readdir(dir, { withFileTypes: true });
    if ((count += children.length) > 16000) throw new Error('Skill source exceeds safety limits');
    const names = new Set(children.map(c => c.name));
    await metadata(dir, names);
    if (names.has('SKILL.md')) candidates.push(dir);
    if (directSkill) return;
    for (const child of children) {
      if (child.isDirectory() && !['.git', 'node_modules', '.claude-plugin', '.codex-plugin', '.cursor-plugin'].includes(child.name)) {
        await walk(join(dir, child.name), depth + 1);
      }
    }
  }
  for (let dir = root; dir !== start;) {
    await metadata(dir, new Set(await readdir(dir)));
    dir = join(dir, relative(dir, start).split(sep)[0]);
  }
  await walk(start, 0);
  const pluginSource = hasCatalogue || boundaries.size > 0;
  // A root skill owns its own contents. In a collection, validate each
  // selected directory separately so an unrelated symlink cannot poison it.
  if (!pluginSource && candidates.includes(start)) {
    const all = await discoverSkills(root, subpath, 'selected-skill');
    return { skills: all.filter(s => !directSkill || s.subpath === subpath), pluginSource, skipped: [], nativeIds: [] };
  }
  const blocked = (path: string) => {
    for (let dir = path; inside(root, dir); dir = dirname(dir)) if (boundaries.get(dir)?.blocked) return true;
    return false;
  };
  const idCounts = new Map<string, number>();
  for (const { id } of entries) idCounts.set(id, (idCounts.get(id) || 0) + 1);
  const nativeIds = directSkill ? [] : entries.filter(({ id, path, inline }) => {
    const b = boundaries.get(path);
    const declared = agent === 'codex' ? b?.codexName ?? b?.claudeName : b?.claudeName;
    return inside(start, path) && !blocked(path) && idCounts.get(id) === 1
      && (declared === id.split('@')[0] || (!declared && inline));
  }).map(e => e.id).sort();
  const standalone = new Map<string, string>();
  if (repository && !hasCatalogue && !directSkill) {
    for (const [dir, boundary] of boundaries) {
      const name = agent === 'codex' ? boundary.codexName ?? boundary.claudeName : boundary.claudeName;
      if (!name || !segment.test(name) || !inside(start, dir) || blocked(dir)) continue;
      const location = relative(root, dir);
      const key = createHash('sha256').update(repository + (location ? '/' + location : '')).digest('hex').slice(0, 12);
      standalone.set(name + '@relay-local-' + key, dir);
    }
    nativeIds.push(...[...standalone.keys()].sort());
  }
  const skills: Skill[] = [];
  for (const path of candidates.sort()) {
    let owner: string | undefined;
    for (let dir = path; inside(root,dir); dir = dirname(dir)) {
      if (boundaries.has(dir)) { owner = dir; break; }
    }
    const b = owner ? boundaries.get(owner) : undefined;
    const rel = relative(root, path);
    if (blocked(path) || owner === path || !rel || !/^[\w./-]+$/.test(rel) ||
        !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(basename(path))) {
      skipped.add(rel || 'plugin root'); continue;
    }
    // A marketplace can also contain unrelated example/test skills. Only
    // consider declared exports, conventional skill trees, or an exact link.
    const exported = b ? [...b.locations].some(loc => inside(loc, path))
      : rel.split('/').includes('skills') || (!hasCatalogue && !owner);
    if (!exported && path !== start) continue;
    try {
      const [skill] = await discoverSkills(root, rel, 'export', size => { bytes += size; });
      if (!skill) { skipped.add(rel); continue; }
      const labels = b?.exports && [...b.exports].filter(([dir]) => inside(dir, path)).flatMap(([, labels]) => [...labels]);
      const plugin = labels?.length ? [...new Set(labels)].join(', ') : b?.name || (owner ? basename(owner === root ? 'Plugin' : owner) : undefined);
      skills.push({ ...skill, plugin });
    } catch (error) {
      if (path === start || (error instanceof Error && error.message.includes('exceeds safety limits'))) throw error;
      skipped.add(rel);
    }
    if (bytes > 50 * 1024 * 1024 || skills.length > 2000) throw new Error('Skill source exceeds safety limits');
  }
  if (directSkill && !skills.length) throw new Error('No SKILL.md found at this GitHub location.');
  return { skills, pluginSource, nativeIds, standalone, skipped: [...skipped].sort() };
}

