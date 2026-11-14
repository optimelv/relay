import type { Installation, PackageRecord } from '../shared/types';

export function unknownSkillLibraries(packages: PackageRecord[]) {
  return packages.filter(pack => pack.installations.some(item => /(?:^|\/)SKILL\.md$/.test(item.path) && (item.enabled === null || Boolean(item.staleAt))));
}

export function agentAvailability(rows: Installation[]) {
  const owners = rows.filter(item => !item.pluginId || !item.path.endsWith('/SKILL.md'));
  return {
    owners,
    enabled: owners.filter(item => item.enabled === true).length,
    unknown: owners.filter(item => item.enabled === null).length,
    bundledSkills: rows.filter(item => item.pluginId && item.path.endsWith('/SKILL.md')).length,
  };
}

export function installationMode(item: Installation) {
  return item.mode ?? (item.enabled === true ? 'on' : item.enabled === false ? 'off' : null);
}
