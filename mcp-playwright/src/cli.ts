import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { BrowserController } from './browser/controller.js';

const runtime = resolve('.runtime');
const manifest = join(runtime, 'chrome-owner.json');
const profile = join(runtime, 'chrome-profile');
const command = process.argv[2];
if (!command || command === '--help' || command === 'help') {
  process.stdout.write('Usage: npm run doctor | npm run browser:start | npm run browser:stop | npm start | npm run client\n');
} else if (command === 'doctor') {
  const browser = new BrowserController();
  try { process.stdout.write(JSON.stringify(await browser.doctor(), null, 2) + '\n'); }
  finally { await browser.close(); }
} else if (command === 'browser:start') await startChrome();
else if (command === 'browser:stop') await stopChrome();
else { process.stderr.write('Unknown command. Use --help.\n'); process.exitCode = 2; }

async function startChrome(): Promise<void> {
  const portOccupied = await fetch('http://127.0.0.1:9222/json/version', { signal: AbortSignal.timeout(500) }).then(r => r.ok).catch(() => false);
  if (portOccupied) throw new Error('CDP port 9222 is occupied; refusing to attach to or stop an unknown process.');
  const chrome = process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  if (!existsSync(chrome)) throw new Error('Chrome executable not found; set CHROME_PATH to an installed Chrome executable.');
  await mkdir(profile, { recursive: true });
  const child = spawn(chrome, ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=9222', `--user-data-dir=${profile}`, '--no-first-run', '--disable-sync', '--disable-save-password-bubble', '--disable-features=PasswordManagerOnboarding', 'about:blank'], { detached: true, stdio: 'ignore', windowsHide: true });
  if (!child.pid) throw new Error('Chrome start did not return a process id.');
  child.unref();
  await writeFile(manifest, JSON.stringify({ pid: child.pid, executable: resolve(chrome), profile: resolve(profile), port: 9222, startedAt: new Date().toISOString() }), 'utf8');
  for (let i = 0; i < 60; i++) {
    if (await fetch('http://127.0.0.1:9222/json/version', { signal: AbortSignal.timeout(300) }).then(r => r.ok).catch(() => false)) {
      process.stdout.write(JSON.stringify({ state: 'started', pid: child.pid, endpoint: 'http://127.0.0.1:9222', profile: '<project>/.runtime/chrome-profile' }) + '\n'); return;
    }
    await delay(250);
  }
  throw new Error('Chrome did not expose the loopback CDP endpoint within 15 seconds; owner manifest retained for safe stop.');
}
async function stopChrome(): Promise<void> {
  if (!existsSync(manifest)) { process.stdout.write('{"state":"not-started-by-this-tool"}\n'); return; }
  const owner = JSON.parse(await readFile(manifest, 'utf8')) as { pid: number; executable: string; profile: string; port: number };
  if (owner.port !== 9222 || owner.profile !== resolve(profile) || !Number.isInteger(owner.pid)) throw new Error('Chrome owner manifest failed validation; refusing termination.');
  const script = `$p=Get-CimInstance Win32_Process -Filter 'ProcessId = ${owner.pid}'; if ($null -eq $p) { exit 3 }; [pscustomobject]@{Path=$p.ExecutablePath;CommandLine=$p.CommandLine}|ConvertTo-Json -Compress`;
  const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  let output = ''; for await (const chunk of ps.stdout) output += chunk.toString();
  const code = await new Promise<number>(resolveExit => ps.on('close', c => resolveExit(c ?? 1)));
  if (code !== 0) throw new Error('Registered Chrome process is absent; refusing to target another process.');
  const processInfo = JSON.parse(output) as { Path: string; CommandLine: string };
  if (resolve(processInfo.Path) !== resolve(owner.executable) || !processInfo.CommandLine.includes(`--remote-debugging-port=${owner.port}`) || !processInfo.CommandLine.includes(`--user-data-dir=${owner.profile}`)) throw new Error('Chrome process identity did not match owner manifest; refusing termination.');
  process.kill(owner.pid);
  await delay(500);
  await unlink(manifest).catch(() => undefined);
  process.stdout.write(JSON.stringify({ state: 'stopped-owned-process', pid: owner.pid, profilePreserved: true }) + '\n');
}
