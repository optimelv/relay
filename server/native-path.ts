import { join } from 'node:path';

export function nativePath(home: string, inherited = '') {
  return [...new Set([...inherited.split(':').filter(Boolean), join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'])].join(':');
}
