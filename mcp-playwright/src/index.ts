import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';

const { server, browser } = createServer();
const transport = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 2 * 1024 * 1024 });
transport.onerror = error => { process.stderr.write(`MCP transport error: ${error.message.slice(0,200)}\n`); };
transport.onclose = () => { void shutdown(); };
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
async function shutdown() { try { await server.close(); } finally { await browser.close(); process.exit(0); } }
await server.connect(transport);
