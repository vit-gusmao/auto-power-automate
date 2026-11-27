import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// Independent wire-protocol checks. Run from mcp-playwright with:
// npx tsx --test test/independent-protocol.test.ts
// This launches only the local server; no Microsoft/browser profile is used.
const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const expectedTools = [
  'browser_navigate',
  'browser_snapshot',
  'browser_click',
  'browser_type',
  'browser_fill_form',
  'browser_fill_secret',
  'browser_file_upload',
  'browser_select_option',
  'browser_press_key',
  'browser_wait_for',
  'browser_tabs',
  'browser_dialog',
  'browser_take_screenshot',
  'browser_evaluate',
  'browser_run_code',
  'browser_doctor'
].sort();

function minimalChildEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of ['PATH', 'Path', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP']) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  // Controlled test sentinels only. Never inherit user credentials into the child.
  env.POWER_AUTOMATE_LOGIN_PASSWORD = 'INDEPENDENT_TEST_SENTINEL_DO_NOT_USE';
  env.INDEPENDENT_UNRELATED_SECRET = 'UNRELATED_SENTINEL_DO_NOT_EXPOSE';
  env.NODE_ENV = 'test';
  return env;
}

async function withMcpClient<T>(run: (client: Client, stderrText: () => string) => Promise<T>): Promise<T> {
  const childEnv = minimalChildEnv();
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', 'src/index.ts'],
    cwd: projectRoot,
    env: childEnv,
    stderr: 'pipe'
  });
  let stderr = '';
  transport.stderr?.on('data', chunk => { stderr += String(chunk); });
  const client = new Client({ name: 'independent-protocol-auditor', version: '1.0.0' });
  try {
    await client.connect(transport);
    return await run(client, () => stderr);
  } finally {
    await client.close().catch(() => undefined);
    await transport.close().catch(() => undefined);
    // Do not retain the test sentinel in this helper's object longer than needed.
    delete childEnv.POWER_AUTOMATE_LOGIN_PASSWORD;
    delete childEnv.INDEPENDENT_UNRELATED_SECRET;
  }
}

test('independent stdio client initializes, lists the full tool contract, and calls doctor', async () => {
  await withMcpClient(async client => {
    const serverVersion = client.getServerVersion();
    assert.ok(serverVersion, 'initialize handshake must publish server identity');
    assert.equal(typeof serverVersion.name, 'string');

    const allTools: Array<{ name: string; inputSchema: Record<string, unknown>; description?: string }> = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined);
      allTools.push(...page.tools);
      cursor = page.nextCursor;
    } while (cursor);

    assert.deepEqual(allTools.map(tool => tool.name).sort(), expectedTools);
    for (const tool of allTools) {
      assert.equal(tool.inputSchema.type, 'object', `${tool.name} must have object input schema`);
      assert.ok(tool.description && tool.description.length > 0, `${tool.name} must be described`);
    }

    const secretTool = allTools.find(tool => tool.name === 'browser_fill_secret');
    assert.ok(secretTool);
    const secretSchema = JSON.stringify(secretTool.inputSchema);
    assert.match(secretSchema, /secretRef/);
    assert.doesNotMatch(secretSchema, /POWER_AUTOMATE_LOGIN_PASSWORD|passwordValue|secretValue/i);
    assert.doesNotMatch(secretSchema, /additionalProperties":true/);

    const doctor = await client.callTool({ name: 'browser_doctor', arguments: {} });
    assert.equal(doctor.isError, undefined, 'doctor should return an MCP success result without requiring a browser');
    assert.ok(doctor.content.some(block => block.type === 'text' && block.text.length > 0));
    const doctorText = doctor.content.map(block => block.type === 'text' ? block.text : '').join('\n');
    assert.doesNotMatch(doctorText, /POWER_AUTOMATE_LOGIN_PASSWORD|INDEPENDENT_TEST_SENTINEL|UNRELATED_SENTINEL_DO_NOT_EXPOSE/);
  });
});

test('independent MCP client cannot ask server to resolve arbitrary secret references', async () => {
  await withMcpClient(async client => {
    const result = await client.callTool({
      name: 'browser_fill_secret',
      arguments: { target: 'e1', secretRef: 'INDEPENDENT_UNRELATED_SECRET' }
    });
    assert.equal(result.isError, true, 'unrecognized secretRef must fail closed');
    const text = result.content.map(block => block.type === 'text' ? block.text : '').join('\n');
    assert.doesNotMatch(text, /INDEPENDENT_TEST_SENTINEL|UNRELATED_SENTINEL_DO_NOT_EXPOSE/);
  });
});

test('server protocol output stays clean JSON-RPC and logs do not contain sentinels', async () => {
  await withMcpClient(async (client, stderrText) => {
    await client.listTools();
    await client.callTool({ name: 'browser_doctor', arguments: {} });
    assert.doesNotMatch(stderrText(), /INDEPENDENT_TEST_SENTINEL|UNRELATED_SENTINEL_DO_NOT_EXPOSE/);
  });
});
