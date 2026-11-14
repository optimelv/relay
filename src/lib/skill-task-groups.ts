import type { Installation } from '../shared/types';
import { skillOrganization } from '../shared/library-organization';

type Skill = [string, Installation[]];

export function groupSkillsByTask(skills: Skill[]): Array<{ task: string; skills: Skill[] }> {
  const groups = new Map<string, { task: string; skills: Skill[] }>();
  for (const skill of skills) {
    const installations = skill[1];
    const classified = installations.filter(item => item.classification).sort((a, b) => b.classification!.generatedAt.localeCompare(a.classification!.generatedAt));
    const item = classified[0] || installations.find(item => item.description.trim()) || installations[0];
    const task = (item && skillOrganization(item).tags[0]?.trim()) || 'Other skills';
    const key = task.toLowerCase();
    const group = groups.get(key) || { task, skills: [] };
    group.skills.push(skill);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => Number(a.task === 'Other skills') - Number(b.task === 'Other skills') || b.skills.length - a.skills.length || a.task.localeCompare(b.task, 'en'));
}
