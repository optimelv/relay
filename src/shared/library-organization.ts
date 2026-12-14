import type { Installation, PackageRecord } from './types.js';

export const libraryTopics = [
  { id: 'design', name: 'Design & frontend', description: 'Interfaces, components and motion', tone: 0 },
  { id: 'code', name: 'Code & quality', description: 'Implementation, testing and code review', tone: 2 },
  { id: 'research', name: 'Research & knowledge', description: 'Sources, evidence and deeper research', tone: 1 },
  { id: 'writing', name: 'Writing & documents', description: 'Writing, editing and document creation', tone: 3 },
  { id: 'business', name: 'Business & data', description: 'Planning, marketing and data analysis', tone: 4 },
  { id: 'workflow', name: 'Agents & workflow', description: 'Agent tools, context and working methods', tone: 5 },
  { id: 'media', name: 'Media & audio', description: 'Music, podcasts and media collections', tone: 7 },
  { id: 'unsorted', name: 'Unsorted', description: 'Tasks without a matching topic', tone: 6 },
] as const;
export type TopicId = typeof libraryTopics[number]['id'];
export interface LibraryOrganization {
  kind: 'skills' | 'integration' | 'uninspected';
  topics: TopicId[];
  tags: string[];
  summary: string;
}

// Match tasks, never repository/author allowlists. Unrecognized vocabulary stays Unsorted.
const rules: Array<{ topic: TopicId; tag: string; purpose: string; match: RegExp; generic?: boolean }> = [
  { topic: 'design', tag: 'Animation', purpose: 'Build and review animations', match: /\b(animat\w*|motion|transitions?|easing|frame budget)\b/i },
  { topic: 'design', tag: 'Accessibility', purpose: 'Improve accessibility', match: /\b(accessib\w*|a11y|screen readers?|aria|keyboard (?:navigation|interaction)|barrierefrei\w*)\b/i },
  { topic: 'design', tag: 'Components', purpose: 'Build UI components and design systems', match: /\b(components?|design systems?)\b/i },
  { topic: 'design', tag: 'Interfaces', purpose: 'Design and refine interfaces', match: /\b(ui|ux|interfaces?|typography|colors?|colours?|visual design|redesign|design|frontend|front.end|css|websites?|landing pages?|raster images|image generation|oberfl\S*chen)\b/i },
  { topic: 'code', tag: 'Testing', purpose: 'Test software and catch regressions', match: /\b(tests|testing|test software|regressions?|end.to.end|playwright|vitest)\b/i },
  { topic: 'code', tag: 'Security', purpose: 'Find security risks', match: /\b(security|vulnerabilit\w*|trust boundaries|authentication|sicherheit)\b/i },
  { topic: 'code', tag: 'Development', purpose: 'Build and review software', match: /\b(coding|code review|codebase|refactor\w*|debug\w*|implement\w*|pull requests?|repositories|repository|deployment|deploy|backend|api|software)\b/i },
  { topic: 'research', tag: 'Research', purpose: 'Research sources and evaluate evidence', match: /\b(research|literature|academic|scientific|evidence|sources|recherche|wissenschaft\w*)\b/i },
  { topic: 'research', tag: 'Visualization', purpose: 'Explain ideas with diagrams and interactive visuals', match: /\b(visuali[sz](?:e|es|ing|ations?)|diagrams?|simulations?|interactive explanations?|concept maps?)\b/i },
  { topic: 'writing', tag: 'Writing', purpose: 'Write and edit content', match: /\b(writ(?:e|es|ing)|copywriting|prose|wording|manuscripts?|proofread\w*|editing|schreib\w*|texte?)\b/i },
  { topic: 'writing', tag: 'Documents', purpose: 'Create and edit documents', match: /\b(documents?|docx|pdf|presentations?|slides?|powerpoint|dokument\w*)\b/i },
  { topic: 'business', tag: 'Data analysis', purpose: 'Analyze data and explain results', match: /\b(data analysis|datasets?|sql|analytics|spreadsheets?|dashboards?|business metrics|statistics|datenanalyse)\b/i },
  { topic: 'business', tag: 'Marketing', purpose: 'Plan marketing and growth', match: /\b(marketing|seo|sales|selling|conversion|campaigns?|keywords?|backlinks?|vertrieb)\b/i },
  { topic: 'business', tag: 'Business', purpose: 'Plan and evaluate business decisions', match: /\b(business|startups?|competitors?|customer research|customer interviews|market research|invest\w*|valuation|financ\w*|pricing|m&a)\b/i },
  { topic: 'workflow', tag: 'Ideation', purpose: 'Explore ideas from different perspectives', match: /\b(ideat\w*|brainstorm\w*|divergent thinking|cognitive frames?|parallel reasoning|multiple perspectives?)\b/i },
  { topic: 'workflow', tag: 'Agent workflow', purpose: 'Improve agent workflows', generic: true, match: /\b(workflows?|context|delegat\w*|token\w*|memories|memory|mcp|automation|automations|orientation layer|focus mode|low.friction|(?:manage|install|create|discover|configure|organize|find)\w*[^.!\n]{0,80}\b(?:agents?|skills?|plugins?)|(?:agents?|skills?|plugins?) (?:management|installation|setup|configuration|creator))\b/i },
  { topic: 'media', tag: 'Music & audio', purpose: 'Find and organize music and audio', match: /\b(music|playlists?|podcasts?|audiobooks?|audio|songs?|albums?|playback|now playing|currently playing|listening)\b/i },
];

export const skillFiles = (pack: PackageRecord) => pack.installations.filter(item => /(?:^|\/)SKILL\.md$/.test(item.path));

function taskText(value: string) {
  // Exclusions describe what the skill does NOT do; they must not assign a topic.
  return value.slice(0, 4000).replace(/\b(?:do not use|not for|don['’]t use|does not|excludes?|excluding|skip(?: for)?|never use|nicht f[üu]r)\b[^.!\n]*(?:[.!]|$)/gi, '').replace(/\bcoding agents?\b/gi, '').replace(/https?:\/\/\S+/g, '').replace(/[`*_#]/g, ' ');
}

function taskLead(value: string) {
  return taskText(value).split(/\.(?:\s|$)|\s+(?:Use when|Trigger:|For example|Examples?:)\b/i)[0].slice(0, 350);
}

function taskRules(name: string, description: string) {
  const lead = taskLead(description);
  const body = taskText(description).slice(0, 2000);
  const scored = rules.map(rule => {
    const mention = lead.match(rule.match);
    const primary = (rule.match.test(taskText(name.replace(/[-_]/g, ' '))) ? 4 : 0) + (mention ? 2 + 1 / (1 + mention.index!) : 0);
    return { ...rule, primary, score: primary || (rule.match.test(body) ? .75 : 0) };
  }).filter(rule => rule.score > 0);
  // Trigger examples are fallback evidence; they cannot overrule a concrete leading task.
  const primary = scored.filter(rule => !rule.generic && rule.primary > 0);
  const leading = scored.filter(rule => rule.primary > 0);
  const concrete = scored.filter(rule => !rule.generic);
  return primary.length ? primary : leading.length ? leading : concrete.length ? concrete : scored;
}

export const taskTagVocabulary = [...new Set(rules.map(rule => rule.tag))];

export function skillOrganization(item: Pick<Installation, 'name' | 'description' | 'classification'>) {
  if (item.classification) return { topics: item.classification.topics.length ? item.classification.topics : ['unsorted'] as TopicId[], tags: item.classification.tags };
  const candidates = taskRules(item.name.split(':').at(-1)!, item.description);
  const scores = new Map<TopicId, number>();
  for (const rule of candidates) scores.set(rule.topic, (scores.get(rule.topic) || 0) + rule.score);
  const ranked = [...scores].sort((a, b) => b[1] - a[1]);
  const topics = ranked.filter(([, score], index) => index < 2 && score >= ranked[0][1] * .75).map(([topic]) => topic);
  return { topics: topics.length ? topics : ['unsorted'] as TopicId[], tags: candidates.filter(rule => topics.includes(rule.topic)).map(rule => rule.tag) };
}

export function skillInView(item: Installation, topic?: TopicId, tag = '', agent: 'all' | Installation['agent'] = 'all') {
  const organization = skillOrganization(item);
  return (agent === 'all' || item.agent === agent) && (!topic || organization.topics.includes(topic)) && (!tag || organization.tags.includes(tag));
}

export function organizePackage(pack: PackageRecord): LibraryOrganization {
  const files = skillFiles(pack);
  if (!files.length && !pack.skillCount) {
    const uninspected = pack.installations.some(item => item.localAvailable === false);
    return { kind: uninspected ? 'uninspected' : 'integration', topics: [], tags: [], summary: cleanDescription(pack.description) || (uninspected ? 'Package contents are not available locally.' : 'Agent tools without bundled skills.') };
  }
  const members = new Map<string, typeof files[number]>();
  const described = new Set(files.filter(item => item.description.trim()).map(item => item.name.toLowerCase()));
  for (const item of files) {
    if (!item.description.trim() && described.has(item.name.toLowerCase())) continue;
    const key = `${item.name.toLowerCase()}\0${item.description}`, previous = members.get(key);
    if (!previous || (!previous.classification && item.classification)) members.set(key, item);
  }
  const skills = [...members.values()];
  let tasks = skills.map(skillOrganization);
  const nativeDescription = pack.installations.find(item => item.scope === 'plugin')?.description;
  if (!skills.some(item => item.classification) && !tasks.some(task => task.topics.some(topic => topic !== 'unsorted'))) tasks = [skillOrganization({ name: '', description: cleanDescription(nativeDescription || pack.description) })];
  const topicScores = new Map<TopicId, number>();
  for (const task of tasks) for (const topic of task.topics) topicScores.set(topic, (topicScores.get(topic) || 0) + 1);
  const ranked = [...topicScores].filter(([id]) => id !== 'unsorted').sort((a, b) => b[1] - a[1]);
  const learned = skills.some(item => item.classification);
  // Every learned member remains reachable, including minority tasks in a large mixed library.
  const topics = (learned ? [...ranked, ...(tasks.some(task => task.topics.includes('unsorted')) ? [['unsorted', 0] as [TopicId, number]] : [])] : ranked.filter(([, score], index) => index < 2 && score >= ranked[0][1] * .4)).map(([id]) => id);
  const scores = new Map<string, number>();
  for (const task of tasks) if (task.topics.some(topic => topics.includes(topic))) for (const tag of task.tags) scores.set(tag, (scores.get(tag) || 0) + 1);
  const tags = [...scores].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag]) => tag);
  const original = nativeDescription || (pack.skillCount === 1 ? files[0]?.description || pack.description : '') || '';
  const description = !/^(?:use\b|when\b|this skill\b|helps\b)/i.test(original) && original.length <= 160 ? cleanDescription(original) : '';
  const summary = skills.length === 1 ? skills[0].shortDescription?.text : undefined;
  return { kind: 'skills', topics: topics.length ? topics : ['unsorted'], tags, summary: summary || description || (tags.length ? rules.filter(rule => tags.includes(rule.tag)).slice(0, 2).map(rule => `${rule.purpose}.`).join(' ') : '') || 'No clear task description provided.' };
}

export function cleanDescription(value = '') {
  if (/^(?:Codex (?:account )?plugin|\d+ installed skills grouped in Relay\.?)$/i.test(value.trim())) return '';
  const text = value.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[`*_#]/g, '').replace(/\s+/g, ' ').trim();
  const sentence = text.split(/\s+(?:Use when|Trigger:|Not for|Do not use)\b/i)[0];
  return sentence.length > 150 ? sentence.slice(0, 147).replace(/\s+\S*$/, '') + '…' : sentence;
}

export function packageName(pack: PackageRecord) {
  if (pack.grouping === 'plugin') return pack.name.split('@')[0];
  if (pack.source && pack.name === pack.source.replace(/^https:\/\/github\.com\//, '')) {
    const [owner, repo] = pack.name.split('/');
    return /^(skills?|ui|agents)$/i.test(repo || '') ? `${owner} skills` : repo || pack.name;
  }
  return pack.name;
}

export function packageMatches(pack: PackageRecord, query: string, agent: 'all' | 'codex' | 'claude' = 'all') {
  if (agent !== 'all') {
    pack = { ...pack, description: '', installations: pack.installations.filter(item => item.agent === agent), organization: undefined };
    if (!pack.installations.length) return false;
  }
  const organization = pack.organization || organizePackage(pack);
  const metadata = [pack.name, pack.description, pack.source, organization.summary, ...organization.tags, ...organization.topics.map(id => libraryTopics.find(topic => topic.id === id)?.name)].filter(Boolean).join(' ');
  return textMatches(metadata, query) || matchingSkills(pack, query).length > 0;
}

const searchText = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[-_]+/g, ' ');
export function textMatches(text: string, query: string) {
  const words: string[] = searchText(text).match(/[\p{L}\p{N}]+/gu) || [];
  const terms: string[] = searchText(query).match(/[\p{L}\p{N}]+/gu) || [];
  if (!terms.length) return !query.trim();
  // Complete multiword queries refer to words, not unrelated prefixes such as frame/framework.
  return terms.length === 1 ? words.some(word => word.startsWith(terms[0])) : terms.every(term =>
    words.includes(term) || (/^[a-z]{4,}$/.test(term) && words.includes(term + 's')));
}

export function matchingSkills(pack: PackageRecord, query: string) {
  if (!query.trim()) return [];
  const identity = `${pack.name} ${pack.source || ''}`;
  const identityOnly = textMatches(identity, query);
  return [...new Map(skillFiles(pack).filter(item => textMatches(`${item.name} ${item.description} ${item.shortDescription?.text || ''} ${item.classification?.tags.join(' ') || ''}`, query) || (!identityOnly && textMatches(`${identity} ${item.name} ${item.description} ${item.shortDescription?.text || ''} ${item.classification?.tags.join(' ') || ''}`, query))).map(item => [item.name, item])).values()];
}

export function organizationOf(pack: PackageRecord) { return pack.organization || organizePackage(pack); }

export function topicTags(id: TopicId, packages: PackageRecord[]) {
  const counts = new Map<string, number>();
  for (const pack of packages) for (const tag of organizationOf(pack).tags) if (skillFiles(pack).some(item => { const task = skillOrganization(item); return task.topics.includes(id) && task.tags.includes(tag); })) counts.set(tag, (counts.get(tag) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([tag]) => tag);
}
