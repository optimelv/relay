// Adapted from vercel-labs/skills at 13e4063a1cf913f5606d57d42ab83a86f5001e04, src/frontmatter.ts (MIT).
// Runtime mapping validation added; see THIRD_PARTY_NOTICES.md.
import { parse as parseYaml } from 'yaml';
export function parseFrontmatter(raw: string): { data: Record<string, unknown>; content: string } {
  const match = raw.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { data: {}, content: raw };
  const value: unknown = parseYaml(match[1]);
  if (value !== null && value !== undefined && (typeof value !== 'object' || Array.isArray(value))) throw new Error('Skill frontmatter must be a mapping');
  return { data: (value || {}) as Record<string, unknown>, content: match[2] || '' };
}
