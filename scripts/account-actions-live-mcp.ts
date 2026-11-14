import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import type { ReviewPlan, OperationResult } from '../src/shared/types.js';

// Genuine authenticated account test. The target must be absent in the durable baseline.
async function main() {
  assert.equal(process.argv[2], 'install');
  const receiptPath = resolve('artifacts/account-actions-live-verification.json');
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
  assert.equal(receipt.target, 'superpowers@openai-curated-remote');
  assert.ok(!receipt.baseline.installed.some((item: {id: string}) => item.id === receipt.target));
  const client = new Client({ name: 'relay-real-account-agent-test', version: '0.1.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [resolve('.electron/mcp.cjs')], stderr: 'pipe' });
  const call = async <T>(name: string, input: Record<string, unknown> = {}): Promise<T> => {
    const result = await client.callTool({ name, arguments: input });
    assert.notEqual(result.isError, true, JSON.stringify(result.content));
    assert.ok(result.structuredContent);
    return result.structuredContent as T;
  };
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    assert.ok(tools.tools.some(tool => tool.name === 'descriptions_configure'));
    assert.ok(tools.tools.some(tool => tool.name === 'account_plugin_install_preview'));
    const plan = await call<ReviewPlan>('account_plugin_install_preview', { pluginId: receipt.target });
    assert.equal(plan.accountDetails?.pluginId, receipt.target);
    assert.equal(plan.items?.length || 0, 0);
    receipt.mcpInstallation = { toolCount: tools.tools.length, planId: plan.id, declaredSkills: plan.accountDetails!.skills.length, status: 'intent', requestedAt: new Date().toISOString() };
    await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
    // Exactly one apply; do not retry an uncertain native result.
    const result = await call<OperationResult>('plan_apply', { planId: plan.id });
    assert.ok(result.undoId);
    receipt.mcpInstallation.status = 'confirmed';
    receipt.mcpInstallation.undoId = result.undoId;
    receipt.mcpInstallation.message = result.message;
    await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
    console.log(JSON.stringify(receipt.mcpInstallation, null, 2));
  } finally { await client.close(); }
}
void main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
