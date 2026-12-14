// Adapted from vercel-labs/skills at 13e4063a1cf913f5606d57d42ab83a86f5001e04, src/frontmatter.ts (MIT).
// Runtime mapping validation added; see THIRD_PARTY_NOTICES.md.
import { parse as parseYaml } from 'yaml';
export function parseFrontmatter(raw: string): { data: Record<string, unknown>; content: string } {
  const match = raw.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { data: {}, content: raw };
  let value: unknown;
  try { value = parseYaml(match[1]); }
  catch (error) {
    // Some publishers leave colons unquoted in a single-line description.
    const description = /^description:[ \t]+([^"'|>\[\{\r\n][^\r\n]*:[ \t]+[^\r\n]+)$/m;
    if (!description.test(match[1])) throw error;
    value = parseYaml(match[1].replace(description, (_, text: string) => 'description: ' + JSON.stringify(text.trim())));
  }
  if (value !== null && value !== undefined && (typeof value !== 'object' || Array.isArray(value))) throw new Error('Skill frontmatter must be a mapping');
  return { data: (value || {}) as Record<string, unknown>, content: match[2] || '' };
}
