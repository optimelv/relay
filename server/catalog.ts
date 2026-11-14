import { z } from 'zod';
import type { CatalogSkill } from '../src/shared/types.js';
export type { CatalogSkill } from '../src/shared/types.js';

const SEARCH_HOST = 'https://skills.sh';
const SEARCH_PATH = '/api/search';
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 20;
const MAX_QUERY_LENGTH = 200;
const MAX_BODY_BYTES = 1_000_000;
const DEFAULT_TIMEOUT_MS = 10_000;

type CatalogResponse = Pick<Response, 'ok' | 'status' | 'text'> & { body?: ReadableStream<Uint8Array> | null };
export type CatalogFetch = (input: URL, init: RequestInit) => Promise<CatalogResponse>;
export type CatalogClientOptions = { fetch?: CatalogFetch; timeoutMs?: number };

const source = z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
const skillId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/);
const searchResult = z.object({
  id: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/),
  source,
  skillId,
  name: z.string().trim().min(1).max(200),
  installs: z.number().int().nonnegative().optional(),
}).passthrough().refine((item) => item.id === `${item.source}/${item.skillId}`);
const searchResponse = z.object({ skills: z.array(z.unknown()).max(MAX_LIMIT) }).passthrough();

function checkedQuery(query: string): string {
  const value = query.trim();
  if (value.length < 2 || value.length > MAX_QUERY_LENGTH) throw new Error('Search queries must contain 2–200 characters.');
  return value;
}

function checkedLimit(limit: number | undefined): number {
  const value = limit ?? DEFAULT_LIMIT;
  if (!Number.isInteger(value) || value < 1 || value > MAX_LIMIT) throw new Error(`Search limit must be an integer from 1 to ${MAX_LIMIT}.`);
  return value;
}

function whileActive<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error('skills.sh search timed out.'));
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Error('skills.sh search timed out.'));
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

async function readBounded(response: CatalogResponse, signal: AbortSignal): Promise<string> {
  if (!response.body) {
    const text = await whileActive(response.text(), signal);
    if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) throw new Error('skills.sh search response exceeded the 1 MB limit.');
    return text;
  }
  const reader = response.body.getReader(); const chunks: Buffer[] = []; let size = 0;
  const abort = () => { void reader.cancel(); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    for (;;) {
      const next = await whileActive(reader.read(), signal);
      if (next.done) break;
      const chunk = Buffer.from(next.value); size += chunk.length;
      if (size > MAX_BODY_BYTES) { await reader.cancel(); throw new Error('skills.sh search response exceeded the 1 MB limit.'); }
      chunks.push(chunk);
    }
  } finally { signal.removeEventListener('abort', abort); reader.releaseLock(); }
  return Buffer.concat(chunks).toString('utf8');
}

export function createSkillsCatalog(options: CatalogClientOptions = {}) {
  const fetcher = options.fetch ?? ((input: URL, init: RequestInit) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1) throw new Error('Catalog timeout must be a positive number.');

  return {
    async searchSkills(input: { query: string; limit?: number }): Promise<CatalogSkill[]> {
      const query = checkedQuery(input.query); const limit = checkedLimit(input.limit);
      const url = new URL(SEARCH_PATH, SEARCH_HOST);
      url.search = new URLSearchParams({ q: query, limit: String(limit) }).toString();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await whileActive(fetcher(url, { method: 'GET', signal: controller.signal, redirect: 'error', headers: { Accept: 'application/json' } }), controller.signal);
        if (!response.ok) throw new Error(`skills.sh search returned HTTP ${response.status}.`);
        const body = await readBounded(response, controller.signal);
        let parsed: unknown;
        try { parsed = JSON.parse(body); }
        catch (error) { throw new Error(`Invalid skills.sh search response: ${error instanceof Error ? error.message : String(error)}`); }
        const checked = searchResponse.safeParse(parsed);
        if (!checked.success) throw new Error('Invalid skills.sh search response schema.');
        return checked.data.skills.flatMap(value => { const item = searchResult.safeParse(value); return item.success ? [item.data] : []; }).slice(0, limit).map((item) => ({
          id: item.id, source: item.source, skillId: item.skillId, name: item.name,
          ...(item.installs === undefined ? {} : { installs: item.installs }),
          url: `${SEARCH_HOST}/${item.id}`, repository: `https://github.com/${item.source}`,
        }));
      }
      catch (error) {
        if (controller.signal.aborted) throw new Error('skills.sh search timed out.');
        if (error instanceof Error && (/^skills\.sh search returned HTTP/.test(error.message) || /^Invalid skills\.sh search response/.test(error.message) || /1 MB limit/.test(error.message))) throw error;
        throw new Error(`skills.sh search failed: ${error instanceof Error ? error.message : String(error)}`);
      } finally { clearTimeout(timer); }
    },
  };
}

/** Exact provenance check only; display names and fuzzy catalog matches are deliberately ignored. */
export function matchesCatalogSkill(installed: { repository: string; skillPath: string }, catalog: Pick<CatalogSkill, 'source' | 'skillId'>): boolean {
  const repository = installed.repository.replace(/\.git$/i, '').replace(/\/$/, '');
  if (repository !== `https://github.com/${catalog.source}`) return false;
  const parts = installed.skillPath.split('/');
  return parts.length >= 2 && parts.at(-1) === 'SKILL.md' && parts.at(-2) === catalog.skillId;
}
