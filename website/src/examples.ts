import type { AgentId } from '../../src/shared/types';

export type Example = { name: string; description: string; agents: AgentId[] };
const skill = (name: string, description: string, ...agents: AgentId[]): Example => ({ name, description, agents });

// Small, entirely local example set. The site has no bridge to the native service.
export const topics = [
  { title: 'Design & frontend', color: '#426ed3', skills: [
    skill('design-review', 'Check spacing, contrast, and the order of actions.', 'codex', 'claude'),
    skill('keyboard-audit', 'Test keyboard navigation and focus in a web app.', 'codex'),
    skill('animate', 'Design transitions for buttons, menus, and dialogs.', 'claude'),
    skill('animation-performance', 'Find skipped frames and expensive browser effects.', 'codex'),
  ]},
  { title: 'Code & quality', color: '#249c83', skills: [
    skill('review-pull-request', 'Review a GitHub diff for regressions and missing tests.', 'codex'),
    skill('reproduce-bug', 'Turn a bug report into a failing test.', 'claude'),
    skill('api-docs', 'Document endpoints with request and response examples.', 'codex', 'claude'),
  ]},
  { title: 'Research', color: '#9661d3', skills: [
    skill('compare-sources', 'Trace a claim back to the original research.', 'claude'),
    skill('paper-notes', 'Collect methods and findings from a research paper.', 'codex', 'claude'),
  ]},
  { title: 'Writing', color: '#d18741', skills: [
    skill('write-career-documents', 'Write cover letters, CVs, and applications for a specific role.', 'codex', 'claude'),
    skill('release-notes', 'Turn a set of commits into a short changelog.', 'claude'),
    skill('edit-draft', 'Tighten a draft and keep the author’s voice.', 'codex'),
  ]},
  { title: 'Business & data', color: '#c95d78', skills: [
    skill('explore-csv', 'Locate outliers and missing values in a CSV file.', 'codex'),
    skill('forecast', 'Compare sales forecasts under different assumptions.', 'claude'),
  ]},
  { title: 'Agents & workflow', color: '#319cb7', skills: [
    skill('create-skill', 'Write a reusable SKILL.md from a recurring task.', 'codex', 'claude'),
    skill('handoff', 'Summarize open questions for the next coding session.', 'codex'),
  ]},
  { title: 'Media & audio', color: '#87974c', skills: [
    skill('transcribe-meeting', 'Turn a team recording into notes and actions.', 'claude'),
    skill('storyboard', 'Plan a product film scene by scene.', 'claude'),
  ]},
];

export function matches(skill: Example, query: string) {
  const clean = (s: string) => s.toLowerCase().replace(/[-_.,]/g, ' ');
  const haystack = clean(skill.name + ' ' + skill.description);
  return clean(query).trim().split(/\s+/).every(word => haystack.includes(word));
}
