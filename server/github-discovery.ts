import { createHash } from 'node:crypto';

type Options = { fetch?: (url: URL, init: RequestInit) => Promise<Response>; timeoutMs?: number };
const JSON_LIMIT = 1024 * 1024;
const SKILL_LIMIT = 256 * 1024;
const REPOSITORY = /^https:\/\/github\.com\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_.-]+)$/;

function checkedRepository(value: string): RegExpMatchArray {
  const match = value.match(REPOSITORY);
  if (!match || match[2] === '.' || match[2] === '..' || match[2]!.endsWith('.git')) throw new Error('Expected a clean public GitHub repository URL.');
  return match;
}

function active<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error('GitHub discovery timed out.'));
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Error('GitHub discovery timed out.'));
    signal.addEventListener('abort', abort, { once: true });
    promise.then(value => { signal.removeEventListener('abort', abort); resolve(value); }, error => { signal.removeEventListener('abort', abort); reject(error); });
  });
}

async function boundedBody(response: Response, limit: number, signal: AbortSignal): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Buffer[] = []; let size = 0;
  const abort = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    for (;;) {
      const next = await active(reader.read(), signal);
      if (next.done) break;
      size += next.value.byteLength;
      if (size > limit) { void reader.cancel().catch(() => undefined); throw new Error(`GitHub discovery response exceeded ${limit} bytes.`); }
      chunks.push(Buffer.from(next.value));
    }
    if (signal.aborted) throw new Error('GitHub discovery timed out.');
    return Buffer.concat(chunks);
  } finally { signal.removeEventListener('abort', abort); reader.releaseLock(); }
}

async function withClient<T>(options: Options, work: (get: (url: URL, limit?: number) => Promise<Buffer>) => Promise<T>): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 10_000) throw new Error('GitHub discovery timeout must be between 1 and 10000 ms.');
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), timeoutMs);
  const fetcher = options.fetch ?? fetch;
  try {
    return await work(async (url, limit = JSON_LIMIT) => {
      if (controller.signal.aborted) throw new Error('GitHub discovery timed out.');
      const response = await active(fetcher(url, { redirect: 'error', signal: controller.signal, headers: { Accept: url.hostname === 'api.github.com' ? 'application/vnd.github+json' : url.hostname === 'github.com' ? 'text/html' : 'text/plain' } }), controller.signal);
      if (!response.ok) throw new Error(`GitHub discovery returned HTTP ${response.status}.`);
      return boundedBody(response, limit, controller.signal);
    });
  } finally { clearTimeout(timer); }
}

function json(body: Buffer): unknown {
  try { return JSON.parse(body.toString('utf8')); } catch { throw new Error('Invalid GitHub discovery JSON response.'); }
}

/** Repository names are candidates only; callers must verify the installed payload. */
export async function searchRepositoryCandidates(query: string, options: Options = {}): Promise<string[]> {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{1,99}$/.test(query)) throw new Error('Repository search requires a safe slug of 2–100 characters.');
  return withClient(options, async get => {
    const url = new URL('https://api.github.com/search/repositories');
    url.search = new URLSearchParams({ q: `${query} in:name`, per_page: '5' }).toString();
    const value = json(await get(url));
    if (!value || typeof value !== 'object' || !Array.isArray((value as { items?: unknown }).items)) throw new Error('Invalid GitHub repository search response schema.');
    const items = (value as { items: unknown[] }).items;
    if (items.length > 5) throw new Error('GitHub repository search returned too many candidates.');
    const repositories: string[] = [];
    for (const item of items) {
      if (!item || typeof item !== 'object') throw new Error('Invalid GitHub repository candidate.');
      const { private: isPrivate, html_url: htmlUrl } = item as { private?: unknown; html_url?: unknown };
      if (isPrivate !== false || typeof htmlUrl !== 'string') continue;
      try { checkedRepository(htmlUrl); repositories.push(htmlUrl.toLowerCase()); } catch { /* Foreign or noncanonical URLs are not public candidates. */ }
    }
    return [...new Set(repositories)];
  });
}

function publicHtmlParent(html: string, repository: string): string | undefined {
  const canonicalTag = html.match(/<meta\b[^>]*\bproperty=["']og:url["'][^>]*>/i)?.[0];
  const canonical = canonicalTag?.match(/\bcontent=["']([^"']+)["']/i)?.[1];
  const publicLabel = /<span\b[^>]*(?:data-testid=["']repo-visibility-label["']|class=["'][^"']*\brepo-visibility-label\b[^"']*["'])[^>]*>\s*Public\s*<\/span>/i.test(html);
  if (!canonical || !publicLabel) throw new Error('Invalid public GitHub repository HTML identity.');
  checkedRepository(canonical);
  if (canonical.toLowerCase() !== repository.toLowerCase()) throw new Error('GitHub HTML identity does not match the requested repository.');
  const marker = /<(span|div)\b[^>]*\bdata-testid=["']fork-parent["'][^>]*>/i.exec(html);
  if (!marker) {
    if (/fork-parent|forked from/i.test(html)) throw new Error('Invalid GitHub HTML fork marker.');
    return undefined;
  }
  const start = marker.index + marker[0].length;
  const tags = new RegExp(`<\\/?${marker[1]}\\b[^>]*>`, 'gi'); tags.lastIndex = start;
  let depth = 1; let end = -1;
  for (let tag = tags.exec(html); tag && tag.index - start <= 8192; tag = tags.exec(html)) {
    depth += tag[0].startsWith('</') ? -1 : 1;
    if (!depth) { end = tag.index; break; }
  }
  if (end < 0) throw new Error('Invalid GitHub HTML fork container.');
  const anchor = html.slice(start, end).match(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>/i)?.[1];
  if (!anchor) throw new Error('Invalid GitHub HTML fork link.');
  const parent = anchor.startsWith('/') ? `https://github.com${anchor}` : anchor;
  checkedRepository(parent);
  return parent.toLowerCase();
}

/** Fork metadata is a relationship only; callers must also match the upstream payload. */
export async function getRepositoryUpstream(repository: string, options: Options = {}): Promise<string> {
  const repo = checkedRepository(repository);
  return withClient(options, async get => {
    try {
      const value = json(await get(new URL(`https://api.github.com/repos/${repo[1]}/${repo[2]}`)));
      if (!value || typeof value !== 'object') throw new Error('Invalid GitHub repository metadata response schema.');
      const item = value as { private?: unknown; fork?: unknown; html_url?: unknown; source?: { private?: unknown; html_url?: unknown } };
      if (item.private !== false || typeof item.fork !== 'boolean' || typeof item.html_url !== 'string') throw new Error('Invalid public GitHub repository metadata.');
      checkedRepository(item.html_url);
      if (item.html_url.toLowerCase() !== repository.toLowerCase()) throw new Error('GitHub repository metadata does not match the requested repository.');
      if (!item.fork) return item.html_url.toLowerCase();
      if (!item.source || item.source.private !== false || typeof item.source.html_url !== 'string') throw new Error('Invalid public GitHub upstream metadata.');
      checkedRepository(item.source.html_url);
      return item.source.html_url.toLowerCase();
    } catch {
      // shortcut: GitHub HTML markers can change, fail closed until the parser is adapted.
      let current = repository.toLowerCase(); const visited = new Set<string>();
      for (let depth = 0; depth <= 5; depth++) {
        if (visited.has(current)) throw new Error('GitHub HTML fork chain contains a cycle.');
        visited.add(current);
        const parent = publicHtmlParent((await get(new URL(current))).toString('utf8'), current);
        if (!parent) return current;
        current = parent;
      }
      throw new Error('GitHub HTML fork chain exceeded five parents.');
    }
  });
}

/** Compare downloaded public bytes locally; hashes and local skill contents never leave the machine. */
export async function findHistoricalSkillRevision(repository: string, skillPath: string, hashes: string[], options: Options = {}): Promise<string | undefined> {
  const repo = checkedRepository(repository);
  if (skillPath.length > 300 || !/^(?:[A-Za-z0-9_.-]+\/)*SKILL\.md$/.test(skillPath) || skillPath.split('/').some(part => part === '.' || part === '..')) throw new Error('Expected a safe repository-relative SKILL.md path.');
  if (!Array.isArray(hashes) || hashes.length < 1 || hashes.length > 4 || !hashes.every(hash => /^[a-f0-9]{64}$/.test(hash))) throw new Error('Expected 1–4 SHA256 skill hashes.');
  return withClient(options, async get => {
    const commitsUrl = new URL(`https://api.github.com/repos/${repo[1]}/${repo[2]}/commits`);
    commitsUrl.search = new URLSearchParams({ path: skillPath, per_page: '10' }).toString();
    const commits = json(await get(commitsUrl));
    if (!Array.isArray(commits) || commits.length > 10 || !commits.every(commit => commit && typeof commit === 'object' && typeof commit.sha === 'string' && /^[a-f0-9]{40}$/.test(commit.sha))) throw new Error('Invalid GitHub commit history response schema.');
    for (const { sha } of commits as Array<{ sha: string }>) {
      const body = await get(new URL(`https://raw.githubusercontent.com/${repo[1]}/${repo[2]}/${sha}/${skillPath}`), SKILL_LIMIT);
      if (hashes.includes(createHash('sha256').update(body).digest('hex'))) return sha;
    }
    return undefined;
  });
}
