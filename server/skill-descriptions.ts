import { createHash, randomUUID } from 'node:crypto';
import { lstat, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { AgentId, DescriptionSettings, Installation } from '../src/shared/types.js';
import { libraryTopics, taskTagVocabulary } from '../src/shared/library-organization.js';
import { classificationShape, descriptionText, DescriptionResponseError, parseDescriptions, type DescribeSkills, type DescriptionInput, type DescriptionResult } from './description-agent.js';

const version = 'purpose-v2-organization-sol-low-haiku';
const legacyKey = (item: Pick<Installation, 'name' | 'description'>, provider: AgentId) => createHash('sha256').update(JSON.stringify(['purpose-v1-sol-low-haiku', provider, item.name, item.description])).digest('hex');
export const descriptionKey = (item: Pick<Installation, 'name' | 'description'>, provider: AgentId) => createHash('sha256').update(JSON.stringify([version, provider, item.name, item.description, libraryTopics, taskTagVocabulary])).digest('hex');
const entry = z.object({ text: descriptionText.nullable(), topics: classificationShape.topics.optional(), tags: classificationShape.tags.optional(), provider: z.enum(['codex', 'claude']), generatedAt: z.string().datetime() }).strict().refine(value => (value.topics === undefined) === (value.tags === undefined) && !(value.text === null && (value.topics?.length || value.tags?.length)), 'Inconsistent cached organization');
const failure = z.object({ at: z.number(), message: z.string().max(160) }).strict();
const schema = z.object({ version: z.literal(1), entries: z.record(z.string().regex(/^[a-f0-9]{64}$/), entry), failures: z.record(z.string(), failure) }).strict();
type Cache = z.infer<typeof schema>;

export async function createSkillDescriptions(env: { dataDir: string; describe: DescribeSkills; changed?: () => void; now?: () => number }) {
  const path = join(env.dataDir, 'skill-descriptions.json');
  const now = env.now || Date.now;
  let cache: Cache = { version: 1, entries: {}, failures: {} };
  let cacheError: string | undefined;
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8_000_000) throw new Error('Invalid cache');
    cache = schema.parse(JSON.parse(await readFile(path, 'utf8')));
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') cacheError = 'The description cache could not be read. Existing data was preserved.'; }
  let provider: DescriptionSettings['provider'] = 'off';
  let generation = 0, disposed = false;
  let running: Promise<void> | undefined;
  let abort: AbortController | undefined;
  const queued = new Map<string, DescriptionInput>();
  const active = new Set<string>();
  const retrying = new Set<string>();
  let inventoryIds = new Set<string>();
  const itemFailureKey = (id: string, selected: AgentId) => `${selected}:${id}`;
  const itemFailureMessage = 'Some skills could not be organized after two attempts. Retry to try them again.';
  async function persist(next: Cache) {
    if (cacheError) throw new Error(cacheError);
    const bytes = JSON.stringify(next);
    if (Buffer.byteLength(bytes) > 8_000_000) throw new Error('Description cache is full.');
    const temporary = `${path}.${randomUUID()}.tmp`;
    try { await writeFile(temporary, bytes + '\n', { mode: 0o600 }); await rename(temporary, path); }
    finally { await rm(temporary, { force: true }); }
    cache = next;
  }
  function select(next: DescriptionSettings['provider']) {
    if (next === provider) return;
    provider = next; generation++; abort?.abort(); queued.clear(); retrying.clear(); inventoryIds.clear();
  }
  function start() {
    if (disposed || running || provider === 'off' || cacheError || (cache.failures[provider] && now() - cache.failures[provider].at < 3_600_000)) return;
    const batch: DescriptionInput[] = []; let size = 0;
    for (const item of queued.values()) {
      if (batch.length && (retrying.has(item.id) || retrying.has(batch[0].id) || batch.length === 16 || size + item.description.length > 24_000)) break;
      batch.push(item); size += item.description.length;
    }
    if (!batch.length) return;
    const selected = provider, revision = generation;
    abort = new AbortController(); const signal = abort.signal;
    for (const item of batch) { queued.delete(item.id); active.add(item.id); }
    running = (async () => {
      try {
        let values: DescriptionResult[];
        try { values = parseDescriptions({ descriptions: await env.describe(selected, batch, signal) }, batch); }
        catch (error) { if (!(error instanceof DescriptionResponseError)) throw error; values = []; }
        if (disposed || revision !== generation) return;
        const entries = { ...cache.entries };
        for (const value of values) entries[value.id] = { text: value.text, topics: value.topics, tags: value.tags, provider: selected, generatedAt: new Date(now()).toISOString() };
        // Keep a bounded cache of recent content, including explicit null results.
        const retained = Object.fromEntries(Object.entries(entries).sort((a, b) => b[1].generatedAt.localeCompare(a[1].generatedAt)).slice(0, 10_000));
        const failures = { ...cache.failures }; delete failures[selected];
        const accepted = new Set(values.map(value => value.id));
        for (const item of batch) {
          const key = itemFailureKey(item.id, selected);
          if (accepted.has(item.id)) { retrying.delete(item.id); delete failures[key]; }
          else if (retrying.has(item.id)) { retrying.delete(item.id); failures[key] = { at: now(), message: itemFailureMessage }; }
          else { retrying.add(item.id); queued.set(item.id, item); }
        }
        const retainedFailures = Object.fromEntries(Object.entries(failures).sort((a, b) => b[1].at - a[1].at).filter(([key], index) => index < 10_000 || key === 'codex' || key === 'claude'));
        await persist({ version: 1, entries: retained, failures: retainedFailures });
      } catch (error) {
        if (disposed || revision !== generation || signal.aborted) return;
        const message = error instanceof Error && /usage allowance|Sign in|timed out|input limit/.test(error.message) ? error.message : 'The agent could not generate skill metadata. Check its CLI and account, then retry.';
        const failures = { ...cache.failures, [selected]: { at: now(), message } };
        try { await persist({ ...cache, failures }); } catch { cacheError = 'Descriptions could not be saved. Existing data was preserved.'; }
      }
    })().finally(() => {
      for (const item of batch) active.delete(item.id);
      running = undefined; abort = undefined;
      if (!disposed) { env.changed?.(); start(); }
    });
  }
  return {
    enqueue(items: Installation[], selected: DescriptionSettings['provider']) {
      select(selected);
      if (selected === 'off' || disposed || cacheError) return;
      inventoryIds = new Set();
      for (const item of items) {
        if (!/(?:^|\/)SKILL\.md$/.test(item.path) || !item.description.trim()) continue;
        const id = descriptionKey(item, selected);
        inventoryIds.add(id);
        const failed = cache.failures[itemFailureKey(id, selected)];
        if (!cache.entries[id] && (!failed || now() - failed.at >= 3_600_000) && !queued.has(id) && !active.has(id) && queued.size < 10_000) queued.set(id, { id, name: item.name, description: item.description });
      }
      start();
    },
    attach(items: Installation[], selected: DescriptionSettings['provider']): Installation[] {
      return items.map(item => {
        const { shortDescription: _previous, classification: _classification, ...original } = item;
        const saved = selected === 'off' ? undefined : cache.entries[descriptionKey(item, selected)] || cache.entries[legacyKey(item, selected)];
        return { ...original, ...(saved?.text ? { shortDescription: { text: saved.text, provider: saved.provider, generatedAt: saved.generatedAt } } : {}), ...(saved?.topics && saved.tags ? { classification: { topics: saved.topics, tags: saved.tags, provider: saved.provider, generatedAt: saved.generatedAt } } : {}) };
      });
    },
    status(selected: DescriptionSettings['provider']) {
      const error = cacheError || (selected !== 'off' ? cache.failures[selected]?.message || ([...inventoryIds].some(id => cache.failures[itemFailureKey(id, selected)]) ? itemFailureMessage : undefined) : undefined);
      return { provider: selected, pending: selected === 'off' ? 0 : queued.size + active.size, ...(error ? { error } : {}) };
    },
    async configure(selected: DescriptionSettings['provider'], retry = false) {
      select(selected);
      if (retry && selected !== 'off' && !running) { const failures = Object.fromEntries(Object.entries(cache.failures).filter(([key]) => key !== selected && !key.startsWith(`${selected}:`))); retrying.clear(); await persist({ ...cache, failures }); }
    },
    async dispose() { disposed = true; generation++; queued.clear(); abort?.abort(); await running; },
  };
}
