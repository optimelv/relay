import { fetchSource } from '../server/github.js';
import { discoverSkills } from '../server/files.js';
const source = await fetchSource('https://github.com/emilkowalski/skills/tree/main/skills/break-ui', '/private/tmp/relay-source-smoke');
try { const skills = await discoverSkills(source.root, source.subpath); if (skills.length !== 1 || skills[0].name !== 'break-ui') throw new Error('Remote source mismatch'); console.log(JSON.stringify({ repository: source.repository, revision: source.revision, skills: skills.map(s => ({ name: s.name, subpath: s.subpath })) })); } finally { await source.cleanup(); }
