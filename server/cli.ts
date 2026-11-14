import { z } from 'zod';
import { callRelay } from './client.js';
import { toolDefinitions } from './tools.js';

async function main() {
  const [tool = 'tools', input = '{}', ...extra] = process.argv.slice(2);
  if (extra.length) throw new Error('Usage: relay <tool> \'{"argument":"value"}\' or relay tools');
  const output = tool === 'tools'
    ? Object.entries(toolDefinitions).map(([name, definition]) => ({ name, description: definition.description, inputSchema: z.toJSONSchema(definition.schema) }))
    : await callRelay({ tool, input: JSON.parse(input) });
  process.stdout.write(JSON.stringify(output, null, 2) + '\n');
}
void main().catch(error => { process.stderr.write((error instanceof Error ? error.message : String(error)) + '\n'); process.exitCode = 1; });
