import { lstatSync, readdirSync, readlinkSync, realpathSync, statSync, watch, type FSWatcher } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

type Options = { home: string; codexHome?: string; claudeConfigDir?: string; stateHome?: string };
type Target = { path: string; recursive: boolean; ignoreUsage?: boolean };
type Binding = { path: string; recursive: boolean; names: Set<string>; inode: string; ignoreUsage: boolean; targets: Target[]; watcher?: FSWatcher; snapshot?: string };
const directory = (path: string) => { try { const stat = statSync(path); return stat.isDirectory() ? `${stat.dev}:${stat.ino}` : undefined; } catch { return undefined; } };

// Yield between small batches during polling; registration takes a baseline before callers can write.
function* fingerprint(binding: Binding): Generator<void, string | undefined> {
  const pending = [...binding.targets]; const parts: string[] = [];
  for (let index = 0; index < pending.length; index++) {
    const target = pending[index];
    try {
      const stat = lstatSync(target.path);
      if (stat.isSymbolicLink()) parts.push(`${target.path}:link:${stat.dev}:${stat.ino}:${readlinkSync(target.path)}`);
      else if (stat.isDirectory()) {
        // Directory timestamps also change for ignored plugin usage markers.
        parts.push(`${target.path}:dir:${stat.dev}:${stat.ino}`);
        if (target.recursive) {
          for (const child of readdirSync(target.path).sort()) {
            if (child === '.git' || child === 'node_modules' || (target.ignoreUsage && child === '.in_use')) continue;
            pending.push({ ...target, path: join(target.path, child) });
          }
        }
      } else parts.push(`${target.path}:file:${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`);
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code || '')) return undefined;
      parts.push(`${target.path}:missing`);
    }
    if (index % 128 === 127) yield;
  }
  return parts.sort().join('\n');
}

function baseline(binding: Binding) {
  const scan = fingerprint(binding); let result = scan.next();
  while (!result.done) result = scan.next();
  binding.snapshot = result.value;
}

/** Observe native files without writing them or recursively watching a whole project. */
export function watchNativeSkills(options: Options, onChanged: () => void): { setProjects(paths: string[]): void; close(): void } {
  const bindings = new Map<string, Binding>();
  const registering = new Set<Binding>();
  let projects: string[] = []; let closed = false; let polling = false; let pollDelay = 1000; let activity = 0; let shape = ''; let timer: ReturnType<typeof setTimeout> | undefined; let poll: ReturnType<typeof setTimeout> | undefined; let check: ReturnType<typeof setTimeout> | undefined;
  const codex = options.codexHome || join(options.home, '.codex'); const claude = options.claudeConfigDir || join(options.home, '.claude');
  const userTargets: Target[] = [
    ...[join(options.home, '.agents', 'skills'), ...[codex, claude].flatMap(agent => ['skills', 'plugins'].map(folder => join(agent, folder)))].map(path => ({ path, recursive: true })),
    ...[join(codex, 'config.toml'), join(claude, 'settings.json')].map(path => ({ path, recursive: false })),
    { path: options.stateHome ? join(options.stateHome, 'skills', '.skill-lock.json') : join(options.home, '.agents', '.skill-lock.json'), recursive: false },
  ];
  function changed() {
    if (closed) return;
    pollFailed(true);
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = undefined; refresh(); if (!closed) onChanged(); }, 300);
  }
  function pollFailed(reset = false) {
    if (reset) { activity++; pollDelay = 1000; if (poll) { clearTimeout(poll); poll = undefined; } }
    if (closed || poll || polling || ![...bindings.values()].some(binding => !binding.watcher)) return;
    poll = setTimeout(async () => {
      poll = undefined;
      polling = true;
      const before = activity;
      let dirty = false;
      for (const [key, binding] of bindings) {
        if (closed) return;
        if (binding.watcher) continue;
        const targets = binding.targets;
        const scan = fingerprint(binding); let result = scan.next();
        while (!result.done && !closed) { await new Promise<void>(resolve => setImmediate(resolve)); result = scan.next(); }
        if (closed) return;
        if (bindings.get(key) !== binding || binding.targets !== targets || result.value === undefined) continue;
        if (binding.snapshot !== result.value) dirty = true;
        binding.snapshot = result.value;
      }
      if (dirty) changed();
      else if (activity === before) pollDelay = Math.min(pollDelay * 2, 5000);
      polling = false;
      pollFailed();
    }, pollDelay);
    poll.unref();
  }
  function refresh() {
    if (closed) return false;
    const targets: Target[] = [...userTargets.map(target => ({ ...target })), ...projects.flatMap(project => [
      ...['.agents', '.claude', '.codex'].map(agent => ({ path: join(project, agent, 'skills'), recursive: true })),
      ...['.claude', '.codex'].map(agent => ({ path: join(project, agent, 'plugins'), recursive: true })),
      ...['.codex/config.toml', '.claude/settings.json', '.claude/settings.local.json'].map(file => ({ path: join(project, file), recursive: false })),
      { path: join(project, 'skills-lock.json'), recursive: false },
    ])];
    let entries = 0;
    let pending: Array<{ path: string; ignoreUsage: boolean; depth: number }> = [];
    const visited = new Set<string>();
    const protectedRoots = [options.home, ...projects].map(root => { try { return realpathSync(root); } catch { return resolve(root); } });
    const broadTarget = (path: string) => dirname(path) === path || protectedRoots.some(root => path === root || root.startsWith(`${path}${sep}`));
    function links(path: string, ignoreUsage: boolean, depth: number) {
      if (depth > 12 || ++entries > 2_000) return;
      try {
        const info = lstatSync(path);
        if (info.isSymbolicLink()) {
          // Observe the link itself too, so replacing a whole native root can rebind its target.
          targets.push({ path, recursive: false });
          let canonical: string;
          try { canonical = realpathSync(path); } catch { canonical = resolve(dirname(path), readlinkSync(path)); }
          const target = (() => { try { return statSync(canonical); } catch { return undefined; } })();
          if (broadTarget(canonical)) return;
          if (!target || target.isFile()) {
            // Watch only this filename (or missing entry), including delete/recreate.
            targets.push({ path: canonical, recursive: !target, ignoreUsage });
            return;
          }
          if (!target.isDirectory()) return;
          targets.push({ path: canonical, recursive: true, ignoreUsage });
          path = canonical;
        } else if (!info.isDirectory()) return;
        const canonical = `${realpathSync(path)}:${ignoreUsage}`; if (visited.has(canonical)) return; visited.add(canonical);
        const children = readdirSync(path, { withFileTypes: true }).filter(entry => (entry.isDirectory() || entry.isSymbolicLink()) && !['.git', 'node_modules', '.in_use'].includes(entry.name));
        children.sort((a, b) => Number(b.isSymbolicLink()) - Number(a.isSymbolicLink()));
        for (const child of children) {
          pending.push({ path: join(path, child.name), ignoreUsage, depth: depth + 1 });
        }
      } catch { /* Missing or unsupported native links have no target to observe. */ }
    }
    for (const target of [...targets]) if (target.recursive) {
      target.ignoreUsage = basename(target.path) === 'plugins';
      entries = 0;
      try { if (lstatSync(target.path).isSymbolicLink() && broadTarget(realpathSync(target.path))) target.recursive = false; } catch { /* missing native root */ }
      pending = [{ path: target.path, ignoreUsage: target.ignoreUsage, depth: 0 }];
      for (let index = 0; index < pending.length && entries < 2_000; index++) { const next = pending[index]; links(next.path, next.ignoreUsage, next.depth); }
    }
    const desired = new Map<string, Binding>();
    for (const target of targets) {
      const full = resolve(target.path);
      let path = target.recursive ? full : dirname(full);
      let inode = directory(path);
      while (!inode && dirname(path) !== path) { path = dirname(path); inode = directory(path); }
      if (!inode) continue;
      const recursive = target.recursive && path === full;
      const key = `${path}:${recursive}`;
      const binding = desired.get(key) || { path, recursive, names: new Set<string>(), inode, ignoreUsage: Boolean(target.ignoreUsage), targets: [] };
      binding.ignoreUsage &&= Boolean(target.ignoreUsage);
      if (!recursive) binding.names.add(relative(path, full).split(sep)[0]);
      binding.targets.push({ ...target, path: full });
      desired.set(key, binding);
    }
    const nextShape = [...desired].map(([key, binding]) => `${key}:${binding.inode}`).sort().join('\n');
    const shapeChanged = nextShape !== shape; shape = nextShape;
    for (const [key, binding] of bindings) {
      if (desired.get(key)?.inode === binding.inode) {
        const next = desired.get(key)!;
        binding.names = next.names; binding.ignoreUsage = next.ignoreUsage;
        if (JSON.stringify(binding.targets) !== JSON.stringify(next.targets)) { binding.targets = next.targets; baseline(binding); registering.add(binding); }
        desired.delete(key);
      }
      else { registering.delete(binding); binding.watcher?.close(); bindings.delete(key); }
    }
    for (const [key, binding] of desired) {
      baseline(binding);
      try {
        binding.watcher = watch(binding.path, { recursive: binding.recursive, persistent: false }, (_event, filename) => {
          if (closed || (filename && !binding.recursive && !binding.names.has(filename.toString().split(/[\\/]/)[0]))) return;
          if (binding.recursive && filename?.toString().split(/[\\/]/).some(name => name === '.git' || name === 'node_modules')) return;
          // Claude inventory creates temporary plugin usage markers on every read.
          if (binding.recursive && binding.ignoreUsage && filename?.toString().split(/[\\/]/).includes('.in_use')) return;
          changed();
        });
        binding.watcher.on('error', () => {
          binding.watcher?.close(); binding.watcher = undefined;
          if (bindings.get(key) !== binding || closed) return;
          pollFailed(true);
        });
      } catch { /* The metadata baseline covers registration failures too. */ }
      bindings.set(key, binding);
      if (binding.watcher) registering.add(binding);
    }
    pollFailed();
    if (shapeChanged || registering.size) checkRegistration();
    return shapeChanged;
  }
  function checkRegistration() {
    if (check) clearTimeout(check);
    // macOS may coalesce the next filesystem event while a watch moves from
    // a parent directory to a newly created root. Reconcile only the new
    // bindings once, including edits that leave the directory shape unchanged.
    check = setTimeout(async () => {
      check = undefined;
      const pending = [...registering];
      registering.clear();
      if (closed || timer) return; // A debounced refresh will already read the latest inventory.
      const before = activity;
      for (const binding of pending) {
        if (!binding.watcher) continue;
        const scan = fingerprint(binding);
        let result = scan.next();
        while (!result.done) {
          await new Promise<void>(resolve => setImmediate(resolve));
          if (closed || before !== activity || check) return;
          result = scan.next();
        }
        if (result.value !== undefined && result.value !== binding.snapshot) {
          changed();
          return;
        }
      }
      // An intermediate folder may now exist even if the target is still missing.
      if (refresh()) changed();
    }, 300);
  }
  refresh();
  return {
    setProjects(paths) {
      if (closed) return;
      const next = [...new Set(paths.map(path => resolve(path)))].sort();
      if (next.length === projects.length && next.every((path, index) => path === projects[index])) return;
      projects = next; refresh();
    },
    close() { closed = true; registering.clear(); if (timer) clearTimeout(timer); if (poll) clearTimeout(poll); if (check) clearTimeout(check); for (const binding of bindings.values()) binding.watcher?.close(); bindings.clear(); },
  };
}
