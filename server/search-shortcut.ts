import { readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { SearchShortcut, ShortcutStatus } from '../src/shared/quick-search.js';

interface ShortcutRegistry {
  register(key: string, handler: () => void): boolean;
  unregister(key: string): void;
}

export function shortcutPreference(dataDir: string) {
  const path = join(dataDir, 'search-shortcut.json');
  return {
    load(): SearchShortcut {
      try {
        const value = JSON.parse(readFileSync(path, 'utf8'));
        return value === 'off' || value === 'Alt+R' || value === 'Alt+Command+R' ? value : 'off';
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'Alt+R' : 'off';
      }
    },
    save(preference: SearchShortcut) {
      const temp = path + '.' + process.pid + '.tmp';
      writeFileSync(temp, JSON.stringify(preference), { flag: 'wx', mode: 0o600 });
      try { renameSync(temp, path); } finally { rmSync(temp, { force: true }); }
    },
  };
}

export function searchShortcut(registry: ShortcutRegistry, store: ReturnType<typeof shortcutPreference>, show: () => void) {
  let preference = store.load();
  let active: SearchShortcut = 'off';
  const register = (key: SearchShortcut) => {
    try { return registry.register(key, show); } catch { return false; }
  };
  const status = (): ShortcutStatus => ({ preference, active: active !== 'off' });
  const dispose = () => {
    if (active !== 'off') registry.unregister(active);
    active = 'off';
  };
  return {
    status,
    start() {
      if (preference !== 'off' && active === 'off' && register(preference)) active = preference;
      return status();
    },
    configure(key: SearchShortcut) {
      if (key === active && key === preference) return status();
      // Keep the previous binding if macOS refuses a replacement or saving fails.
      if (key !== 'off' && !register(key)) throw new Error('Shortcut unavailable. Choose a different shortcut or free it in the other app.');
      try { store.save(key); } catch {
        if (key !== 'off') registry.unregister(key);
        throw new Error('Could not save your shortcut. Your previous setting is unchanged.');
      }
      dispose();
      preference = active = key;
      return status();
    },
    dispose,
  };
}
