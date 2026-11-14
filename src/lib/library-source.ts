import type { PackageRecord } from '../shared/types';

export function librarySource(pack: Pick<PackageRecord, 'source' | 'installations'>): string | undefined {
  const sources = pack.source ? [pack.source] : [...new Set(pack.installations.map(item => item.source?.repository).filter((value): value is string => Boolean(value)))];
  if (sources.length !== 1) return;
  try {
    const url = new URL(sources[0]);
    const parts = url.pathname.split('/').filter(Boolean);
    if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.username || url.password || url.port || parts.length < 2) return;
    return `https://github.com/${parts[0]}/${parts[1].replace(/\.git$/, '')}`;
  } catch { return; }
}
