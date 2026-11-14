import type { PackageRecord } from '../shared/types';

export function sourceColorIdentity(pack: PackageRecord): string {
  const declared = [...new Set(pack.installations.flatMap(item => item.source ? [item.source.repository] : []))];
  const source = pack.source || (declared.length === 1 ? declared[0] : '');
  if (!source) return `local:${pack.id}`;
  try {
    const url = new URL(source.replace(/^git@([^:]+):/, 'https://$1/'));
    let path = url.pathname.replace(/\/+$/, '').replace(/\.git$/i, '');
    if (url.hostname.toLowerCase() === 'github.com') path = '/' + path.split('/').filter(Boolean).slice(0, 2).join('/').toLowerCase().replace(/\.git$/, '');
    return `${url.hostname.toLowerCase()}${path}`;
  } catch { return source.trim().replace(/\/+$/, ''); }
}

export function libraryColor(pack: PackageRecord): string {
  let hash = 2166136261;
  for (const character of sourceColorIdentity(pack)) hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619) >>> 0;
  return `var(--library-color-${hash % 12})`;
}
