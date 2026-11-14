import type { CatalogSkill, PlanItem, PackageRecord } from '../shared/types';

// A directory ID is stronger than a display name. Ambiguous results need an explicit choice.
export function catalogSelection(items: PlanItem[], skill: CatalogSkill): string[] {
  const folders = items.filter(item => item.destination.split('/').at(-1) === skill.skillId);
  const matches = folders.length ? folders : items.filter(item => item.name === skill.name);
  return matches.length === 1 && !matches[0].conflict ? [matches[0].id] : [];
}

export function installedCatalogPackage(packages: PackageRecord[], skill: CatalogSkill): PackageRecord | undefined {
  const repository = (value: string) => value.replace(/\.git$/i, '').replace(/\/$/, '').toLowerCase();
  return packages.find(pack => pack.installations.some(item => { const source = item.source || item.adoptableSource; return source && repository(source.repository) === repository(skill.repository) && source.subpath.replace(/\/SKILL\.md$/, '').split('/').at(-1) === skill.skillId; }));
}
