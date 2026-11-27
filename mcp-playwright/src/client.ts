import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';

const root = dirname(fileURLToPath(import.meta.url));
const client = new Client({ name: 'playwright-mcp-jsonl-client', version: '1.0.0' });
const serverEnv: Record<string,string> = { ...getDefaultEnvironment() };
let secret: string | undefined;
const secretStdin = process.argv.includes('--secret-stdin');
if (secretStdin) {
  try { secret = await readSecretLine(); }
  catch { process.stderr.write('Secret input ended before a value was received.\n'); process.exit(2); }
  if (!secret) { process.stderr.write('Secret input was empty.\n'); process.exit(2); }
  serverEnv.POWER_AUTOMATE_LOGIN_PASSWORD = secret;
} else if (process.env.POWER_AUTOMATE_LOGIN_PASSWORD) serverEnv.POWER_AUTOMATE_LOGIN_PASSWORD = process.env.POWER_AUTOMATE_LOGIN_PASSWORD;
if (process.env.CDP_ENDPOINT) serverEnv.CDP_ENDPOINT = process.env.CDP_ENDPOINT;
if (process.env.BROWSER_UPLOAD_ALLOW_DIR) serverEnv.BROWSER_UPLOAD_ALLOW_DIR = process.env.BROWSER_UPLOAD_ALLOW_DIR;
const transport = new StdioClientTransport({ command: process.execPath, args: [resolve(root, 'index.js')], stderr: 'pipe', cwd: root, env: serverEnv });
transport.onerror = error => process.stderr.write(`MCP transport error: ${error.message.slice(0, 200)}\n`);
await client.connect(transport);
if (secret !== undefined) { secret = undefined; delete serverEnv.POWER_AUTOMATE_LOGIN_PASSWORD; delete process.env.POWER_AUTOMATE_LOGIN_PASSWORD; }
process.stdout.write(JSON.stringify({ ready: true, usage: 'one JSON request per line: {"op":"list"} or {"tool":"browser_doctor","arguments":{}}' }) + '\n');
const readline = createInterface({ input: process.stdin, crlfDelay: Infinity });
let busy = false;
readline.on('line', line => void handle(line));
async function handle(line: string): Promise<void> {
  if (busy) { process.stdout.write('{"error":"BUSY"}\n'); return; }
  busy = true; let id: unknown;
  try {
    if (Buffer.byteLength(line) > 65536) throw new Error('REQUEST_TOO_LARGE');
    const request = JSON.parse(line); id = request.id;
    if (request.op === 'list') {
      const result = await client.listTools();
      process.stdout.write(JSON.stringify({ id, tools: result.tools.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) }) + '\n');
    } else if (typeof request.tool === 'string' && /^[a-z_]+$/.test(request.tool)) {
      const result = await client.callTool({ name: request.tool, arguments: request.arguments ?? {} });
      const content: unknown[] = [];
      for (const item of (result.content as any[] | undefined) ?? []) {
        if (item.type === 'image') {
          const dir = resolve(root, '..', '..', '.runtime', 'artifacts'); await mkdir(dir, { recursive: true });
          const path = resolve(dir, `screenshot-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.png`);
          await writeFile(path, Buffer.from(item.data, 'base64'));
          content.push({ type: 'image', mimeType: item.mimeType, path });
        } else if (item.type === 'text') content.push(item);
        else content.push({ type: item.type });
      }
      process.stdout.write(JSON.stringify({ id, result: { isError: result.isError ?? false, content } }) + '\n');
    } else throw new Error('INVALID_REQUEST');
  } catch (error) {
    process.stdout.write(JSON.stringify({ id, error: error instanceof Error ? error.message.slice(0, 200) : 'REQUEST_FAILED' }) + '\n');
  } finally { busy = false; }
}
readline.on('close', async () => { await client.close(); });

async function readSecretLine(): Promise<string> {
  return new Promise((resolveSecret, rejectSecret) => {
    let value = '';
    const wasTty = Boolean(process.stdin.isTTY);
    if (wasTty) process.stdin.setRawMode(true);
    const finish = (remainder = '') => {
      process.stdin.off('data', onData); process.stdin.off('error', onError);
      if (wasTty) process.stdin.setRawMode(false);
      if (remainder) process.stdin.unshift(Buffer.from(remainder));
      resolveSecret(value.replace(/\r$/, ''));
    };
    const onError = () => { if (wasTty) process.stdin.setRawMode(false); rejectSecret(new Error('SECRET_INPUT_FAILED')); };
    const onData = (chunk: Buffer | string) => {
      const data = chunk.toString(); const newline = data.search(/[\r\n]/);
      if (newline < 0) { value += data; return; }
      value += data.slice(0, newline);
      let next = newline + 1;
      if (data[newline] === '\r' && data[next] === '\n') next++;
      finish(data.slice(next));
    };
    process.stdin.on('data', onData); process.stdin.once('error', onError); process.stdin.resume();
  });
}
