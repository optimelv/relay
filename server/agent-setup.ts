import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, lstat, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import type { AgentId, AgentSetupAction, AgentSetupStatus } from '../src/shared/types.js';

const agents = {
  codex: { name: 'Codex', installer: 'https://chatgpt.com/codex/install.sh', shell: '/bin/sh' },
  claude: { name: 'Claude Code', installer: 'https://claude.ai/install.sh', shell: '/bin/bash' },
};

const entrySchema = z.object({
  type: z.string().optional(),
  command: z.string(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).nullish(),
  env_vars: z.array(z.string()).optional(),
  cwd: z.string().nullish(),
});
type Entry = z.infer<typeof entrySchema>;
type ToolsStatus = AgentSetupStatus['tools'];

interface Options {
  home: string;
  launcher: string;
  bundledMcp: string;
  command: (id: AgentId) => string;
  env?: NodeJS.ProcessEnv;
}

export function createAgentSetup({ home, launcher, bundledMcp, command, env = process.env }: Options) {
  let busy = false;
  const controller = new AbortController();
  const run = (binary: string, args: string[], timeout = 12_000, environment = env) =>
    new Promise<{ stdout: string; stderr: string; code: number }>((done, reject) => {
      execFile(binary, args, { cwd: home, env: environment, timeout, maxBuffer: 256 * 1024, signal: controller.signal }, (error, stdout, stderr) => {
        if (error && typeof error.code !== 'number') reject(new Error('The command could not finish.'));
        else done({ stdout, stderr, code: error ? Number(error.code) : 0 });
      });
    });

  function matches(entry: Entry): boolean {
    if ((entry.type && entry.type !== 'stdio') || entry.cwd || entry.env_vars?.length || Object.keys(entry.env || {}).length) return false;
    const args = entry.args || [];
    return (entry.command === launcher && args.length === 0) ||
      (basename(entry.command) === 'node' && args.length === 1 && args[0] === bundledMcp);
  }

  async function toolsStatus(id: AgentId, binary: string): Promise<ToolsStatus> {
    try {
      if (id === 'codex') {
        const result = await run(binary, ['mcp', 'get', 'relay', '--json']);
        if (result.code !== 0) return /No MCP server named ['"]relay['"] found\./i.test(result.stderr + result.stdout) ? 'missing' : 'unavailable';
        const config = z.object({ enabled: z.boolean(), transport: z.unknown() }).parse(JSON.parse(result.stdout));
        const entry = entrySchema.safeParse(config.transport);
        return config.enabled && entry.success && matches(entry.data) ? 'enabled' : 'conflict';
      }
      // Claude's mcp get can start a configured server. Read the user entry without executing it.
      const root = env.CLAUDE_CONFIG_DIR;
      if (root && !isAbsolute(root)) return 'unavailable';
      const path = root ? join(root, '.claude.json') : join(home, '.claude.json');
      const info = await lstat(path).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      if (!info) return 'missing';
      if (!info.isFile() || info.size > 16 * 1024 * 1024) return 'unavailable';
      const data = z.object({ mcpServers: z.record(z.string(), z.unknown()).optional() }).parse(JSON.parse(await readFile(path, 'utf8')));
      if (!data.mcpServers || !Object.hasOwn(data.mcpServers, 'relay')) return 'missing';
      const entry = entrySchema.safeParse(data.mcpServers.relay);
      return entry.success && matches(entry.data) ? 'enabled' : 'conflict';
    } catch { return 'unavailable'; }
  }

  async function authStatus(id: AgentId, binary: string): Promise<AgentSetupStatus['auth']> {
    try {
      const result = await run(binary, id === 'codex' ? ['login', 'status'] : ['auth', 'status', '--json']);
      if (id === 'claude') return z.object({ loggedIn: z.boolean() }).parse(JSON.parse(result.stdout)).loggedIn ? 'signed-in' : 'signed-out';
      const output = result.stdout + result.stderr;
      if (result.code === 0 && /^Logged in\b/im.test(output)) return 'signed-in';
      if (/^Not logged in\b/im.test(output)) return 'signed-out';
    } catch { /* An unavailable check is distinct from being signed out. */ }
    return 'unknown';
  }

  // These paths disappear on eject or when macOS relaunches a translocated app.
  async function launcherIssue(): Promise<'not-packaged' | 'installer' | undefined> {
    if (!await access(launcher, constants.X_OK).then(() => true, () => false)) return 'not-packaged';
    const background = join(launcher, '../../../..', '.background/installer.tiff');
    if (launcher.includes('/AppTranslocation/') || await lstat(background).then(s => s.isFile(), () => false)) return 'installer';
  }

  async function status(id: AgentId): Promise<AgentSetupStatus> {
    const binary = command(id);
    if (!isAbsolute(binary)) return { id, installed: false, auth: 'unknown', tools: 'unavailable' };
    const issue = await launcherIssue();
    const [auth, tools] = await Promise.all([authStatus(id, binary), issue ?? toolsStatus(id, binary)]);
    return { id, installed: true, auth, tools };
  }

  async function testConnection() {
    const [{ Client }, { StdioClientTransport }] = await Promise.all([
      import('@modelcontextprotocol/client'), import('@modelcontextprotocol/client/stdio'),
    ]);
    const client = new Client({ name: 'relay-setup', version: '0.1.0' });
    const transport = new StdioClientTransport({
      command: launcher,
      env: Object.fromEntries(Object.entries(env).filter((pair): pair is [string, string] => pair[1] !== undefined)),
      stderr: 'pipe',
    });
    transport.stderr?.on('data', () => undefined);
    try {
      await client.connect(transport, { timeout: 8_000 });
      const response = await client.callTool({ name: 'status_ping', arguments: {} }, { timeout: 8_000 });
      if (response.isError || !z.object({ ready: z.literal(true) }).safeParse(response.structuredContent).success) throw new Error('Relay service did not respond.');
    } catch { throw new Error('Relay tools could not start. Try again from the installed Relay app.'); }
    finally { await client.close().catch(() => undefined); }
  }

  async function apply(id: AgentId, action: AgentSetupAction) {
    if (busy) throw new Error('Another agent setup step is running.');
    busy = true;
    const agent = agents[id];
    try {
      const binary = command(id);
      if (action === 'install') {
        if (isAbsolute(binary)) return status(id);
        const staging = await mkdtemp(join(tmpdir(), 'relay-agent-install-'));
        try {
          const script = join(staging, 'install.sh');
          const installEnv = { HOME: home, PATH: env.PATH, TMPDIR: env.TMPDIR, SHELL: env.SHELL };
          const download = await run('/usr/bin/curl', ['--fail', '--silent', '--show-error', '--location', '--proto', '=https', '--proto-redir', '=https', '--max-time', '30', '--max-filesize', '1048576', '--output', script, agent.installer], 35_000, installEnv);
          if (download.code) throw new Error('Download failed.');
          if (isAbsolute(command(id))) return status(id);
          const installed = await run(agent.shell, [script], 300_000, installEnv);
          if (installed.code || !isAbsolute(command(id))) throw new Error('Install failed.');
        } catch { throw new Error(`Could not finish installing ${agent.name}. Check your connection and try again.`); }
        finally { await rm(staging, { recursive: true, force: true }); }
      } else {
        if (!isAbsolute(binary)) throw new Error(`Install ${agent.name} first.`);
        if (action === 'sign-in') {
          if (await authStatus(id, binary) === 'signed-in') return status(id);
          await run(binary, id === 'codex' ? ['login'] : ['auth', 'login'], 300_000).catch(() => null);
          if (await authStatus(id, binary) !== 'signed-in') throw new Error(`Sign-in did not finish. Complete the ${agent.name} browser sign-in and try again.`);
        } else {
          const issue = await launcherIssue();
          if (issue === 'installer') throw new Error('Move Relay to Applications and open it there to enable tools.');
          if (issue === 'not-packaged') throw new Error('Open the installed Relay app to enable tools.');
          const current = await toolsStatus(id, binary);
          if (current !== 'missing' && current !== 'enabled') throw new Error('The current MCP configuration could not be verified. Relay left it as it was.');
          if (action === 'test' && current !== 'enabled') throw new Error('Enable Relay tools first.');
          await testConnection();
          if (current === 'missing') {
            const args = id === 'codex'
              ? ['mcp', 'add', 'relay', '--', launcher]
              : ['mcp', 'add', '--scope', 'user', '--transport', 'stdio', 'relay', '--', launcher];
            if (await toolsStatus(id, binary) !== 'missing') throw new Error('MCP settings changed. Close and reopen setup.');
            const result = await run(binary, args);
            if (result.code || await toolsStatus(id, binary) !== 'enabled') throw new Error(`Could not register Relay tools with ${agent.name}.`);
          }
        }
      }
      return status(id);
    } finally { busy = false; }
  }

  return { status: () => Promise.all((['codex', 'claude'] as const).map(status)), apply, dispose: () => controller.abort() };
}
