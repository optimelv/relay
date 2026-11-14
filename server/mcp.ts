import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { callRelay } from './client.js';
import { toolDefinitions } from './tools.js';

const server = new McpServer({ name: 'relay', version: '0.1.0' });
for (const [name, definition] of Object.entries(toolDefinitions)) {
  server.registerTool(name, { description: definition.description, inputSchema: definition.schema as z.ZodObject<z.ZodRawShape>, annotations: { readOnlyHint: definition.readOnly, destructiveHint: name === 'plan_apply' || name === 'operation_undo' || name === 'updates_run', openWorldHint: name === 'descriptions_configure' || name === 'catalog_search' || name === 'sources_check' || name.includes('preview') || name === 'updates_check' || name === 'agent_updates_check' || name === 'updates_run' || name === 'plan_apply' } }, async (input: Record<string, unknown>) => {
    try {
      const result = await callRelay({ tool: name, input });
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: Array.isArray(result) ? { results: result } : result as Record<string, unknown> };
    } catch (error) { return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] }; }
  });
}
void server.connect(new StdioServerTransport()).catch(error => { process.stderr.write(String(error) + '\n'); process.exitCode = 1; });
