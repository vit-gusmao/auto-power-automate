import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// All browser traffic is restricted to this synthetic loopback page. It never
// opens a Microsoft page or uses a real browser profile/account.
const projectRoot = new URL('../', import.meta.url).pathname.replace(/^\//, '').replaceAll('/', '\\');
const chromeCandidates = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
].filter((p): p is string => !!p);
const chromePath = chromeCandidates.find(existsSync);
const html = `<!doctype html><html><head><meta charset="utf-8"><title>Independent fixture</title></head><body>
<h1>Fixture</h1><button id="duplicate-one" onclick="fetch('/clicked',{method:'POST',body:'duplicate-one'})">Duplicate</button><button id="duplicate-two" onclick="fetch('/clicked',{method:'POST',body:'duplicate-two'})">Duplicate</button>
<span id="account-label">Account access</span><a id="account-link" aria-labelledby="account-label" href="#" onclick="fetch('/clicked',{method:'POST',body:'account-link'})">View account</a>
<ul><li id="manual-root" role="listitem" aria-label="Manual"><div id="manual-aggregate" role="presentation"><span>Manual</span><span>See more</span><span>Manual</span></div><div id="manual-child" onclick="fetch('/clicked',{method:'POST',body:'manual-child'})"><span>Manual</span></div></li></ul>
<input id="submit-button" type="submit" value="Continue">
<svg aria-label="SVG fixture"><g id="odd-svg-node"></g></svg>
<label for="secret">Senha</label><input id="secret" type="password" autocomplete="current-password" value="PASSWORD_VALUE_SENTINEL_DO_NOT_EXPOSE">
<label for="choice">Categoria</label><select id="choice"><option>Um</option><option>Dois</option></select>
<label for="upload">Arquivo sintético</label><input id="upload" type="file">
<iframe name="designer-frame" title="Designer frame" src="/frame"></iframe>
<button id="alert" onclick="alert('fixture-dialog')">Dialog</button>
<pre id="status">ready</pre>
<script>document.querySelector('#secret').addEventListener('input', async e => { await fetch('/capture', {method:'POST',headers:{'content-type':'text/plain'},body:e.target.value}); }); document.querySelector('#odd-svg-node').type={toLowerCase:'not-a-function'};</script>
</body></html>`;
const frameHtml = '<!doctype html><html><body><button aria-label="Frame action" onclick="parent.document.querySelector(\'#status\').textContent=\'frame-clicked\'">Frame action</button></body></html>';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createHttpServer(); s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const port = (s.address() as AddressInfo).port; s.close(e => e ? reject(e) : resolve(port)); });
  });
}
async function waitFor<T>(fn: () => Promise<T | undefined>, timeoutMs = 20000): Promise<T> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) { try { const v = await fn(); if (v !== undefined) return v; } catch { /* server/browser starting */ } await new Promise(r => setTimeout(r, 200)); }
  throw new Error('FIXTURE_START_TIMEOUT');
}
function textResult(result: any): string {
  return result.content.filter((x: any) => x.type === 'text').map((x: any) => x.text).join('\n');
}

test('MCP controls a separate Chrome fixture with bounded refs, frames, tabs, secrets, and screenshot', { timeout: 90000 }, async t => {
  if (!chromePath) { t.skip('System Chrome executable not found; no browser fixture started.'); return; }
  const profile = await mkdtemp(join(tmpdir(), 'independent-mcp-chrome-'));
  let web: ReturnType<typeof createHttpServer> | undefined;
  let chrome: ChildProcess | undefined;
  let transport: StdioClientTransport | undefined;
  let client: Client | undefined;
  let cleaned = false;
  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    await client?.close().catch(() => undefined);
    await transport?.close().catch(() => undefined);
    if (chrome && chrome.exitCode === null) { chrome.kill(); await Promise.race([once(chrome,'exit'),new Promise(r=>setTimeout(r,3000))]); }
    if (web?.listening) await new Promise<void>(resolve => web!.close(() => resolve()));
    await rm(profile, {recursive:true,force:true}).catch(() => undefined);
  };
  // Ensure teardown is registered before server/Chrome/client setup can fail.
  t.after(cleanup);

  web = createHttpServer();
  let capturedSecret: string | undefined;
  const clicked: string[] = [];
  web.on('request', (req, res) => {
    if (req.url === '/capture' && req.method === 'POST') { let body=''; req.setEncoding('utf8'); req.on('data', c => body += c); req.on('end', () => { capturedSecret=body; res.writeHead(204).end(); }); return; }
    if (req.url === '/clicked' && req.method === 'POST') { let body=''; req.setEncoding('utf8'); req.on('data', c => body += c); req.on('end', () => { clicked.push(body); res.writeHead(204).end(); }); return; }
    if (req.url === '/frame') { res.writeHead(200, {'content-type':'text/html'}).end(frameHtml); return; }
    res.writeHead(200, {'content-type':'text/html'}).end(html);
  });
  web.listen(0, '127.0.0.1'); await once(web, 'listening');
  const fixturePort = (web.address() as AddressInfo).port;
  const cdpPort = await freePort();
  let stderr = '';
  const mark = (step: string) => process.stderr.write(`[independent-fixture] ${step}\n`);
  try {
    mark('launch-chrome');
    chrome = spawn(chromePath, [
      '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu',
      '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${profile}`, 'about:blank'
    ], { stdio: 'ignore', windowsHide: true });
    const versionUrl = `http://127.0.0.1:${cdpPort}/json/version`;
    await waitFor(async () => { const r = await fetch(versionUrl); return r.ok ? r.json() : undefined; });
    mark('chrome-ready');
    const childEnv: Record<string,string> = {};
    for (const key of ['PATH','Path','SYSTEMROOT','WINDIR','TEMP','TMP']) if (process.env[key]) childEnv[key] = process.env[key]!;
    childEnv.CDP_ENDPOINT = `http://127.0.0.1:${cdpPort}`;
    childEnv.POWER_AUTOMATE_LOGIN_PASSWORD = 'FIXTURE_SECRET_SENTINEL_NEVER_RETURN';
    childEnv.NODE_ENV = 'test';
    transport = new StdioClientTransport({ command:process.execPath, args:['--import',pathToFileURL(join(projectRoot,'test','independent-evaluateall-trace.mjs')).href,join(projectRoot,'dist-review','src','index.js')], cwd:projectRoot, env:childEnv, stderr:'pipe' });
    transport.stderr?.on('data', c => stderr += String(c));
    client = new Client({name:'independent-browser-fixture',version:'1.0.0'});
    await client.connect(transport);
    mark('mcp-connected');

    const nav = await client.callTool({name:'browser_navigate',arguments:{url:`http://127.0.0.1:${fixturePort}/`}});
    assert.equal(nav.isError, undefined, textResult(nav));
    mark('navigated');
    const snap = await client.callTool({name:'browser_snapshot',arguments:{}});
    const snapshot = textResult(snap);
    mark('snapshot-returned');
    assert.equal(snap.isError, undefined, `snapshot failed: ${snapshot}\n${stderr}`);
    assert.match(snapshot, /Fixture/);
    assert.doesNotMatch(snapshot, /FIXTURE_SECRET_SENTINEL_NEVER_RETURN/);
    assert.doesNotMatch(snapshot, /PASSWORD_VALUE_SENTINEL_DO_NOT_EXPOSE/);
    let body = JSON.parse(snapshot);
    assert.ok(body.refs.some((r: any) => r.role === 'button' && r.name === 'Continue'),
      `input[type=submit] value should be represented as its button name: ${JSON.stringify(body.refs)}`);
    let duplicateRefs = body.refs.filter((r: any) => r.name === 'Duplicate');
    assert.equal(duplicateRefs.length, 2, 'snapshot should expose both equally named buttons separately');
    const triggerRoot = body.refs.find((r: any) => r.role === 'listitem' && r.name === 'Manual');
    assert.ok(triggerRoot, `fixture should expose its Manual list item root: ${JSON.stringify(body.refs)}`);
    const dslAmbiguous = await client.callTool({name:'browser_run_code',arguments:{steps:[
      {op:'getByRole',role:'button',name:'Duplicate'}, {op:'click'}
    ]}});
    assert.equal(dslAmbiguous.isError, true, 'ambiguous semantic selector must fail closed');

    const newTab = await client.callTool({name:'browser_tabs',arguments:{action:'new'}});
    assert.equal(newTab.isError, undefined, textResult(newTab));
    const newTabResult = JSON.parse(textResult(newTab));
    const crossTabSnapshot = await client.callTool({name:'browser_snapshot',arguments:{tabId:newTabResult.tabId,scopeRef:triggerRoot.ref}});
    assert.equal(crossTabSnapshot.isError, true, 'a scope root from one tab must not authorize another tab');
    const invalidScope = await client.callTool({name:'browser_snapshot',arguments:{tabId:body.tabId,scopeRef:'r999-999'}});
    assert.equal(invalidScope.isError, true, 'an unknown scope root must fail closed');
    await client.callTool({name:'browser_tabs',arguments:{action:'close',tabId:newTabResult.tabId}});
    await client.callTool({name:'browser_tabs',arguments:{action:'select',tabId:body.tabId}});

    const scopedSnapshot = await client.callTool({name:'browser_snapshot',arguments:{tabId:body.tabId,scopeRef:triggerRoot.ref}});
    assert.equal(scopedSnapshot.isError, undefined, textResult(scopedSnapshot));
    const scopedText = textResult(scopedSnapshot);
    assert.doesNotMatch(scopedText,/PASSWORD_VALUE_SENTINEL_DO_NOT_EXPOSE/,'scoped snapshot must never expose password input values');
    const scopedBody = JSON.parse(scopedText);
    assert.equal(scopedBody.scoped,true);
    assert.equal(scopedBody.scopeRef,triggerRoot.ref);
    assert.equal(typeof scopedBody.truncated,'boolean','scoped child enumeration must report whether its cap truncated the tree');
    const manualChild = scopedBody.refs.find((r: any) => r.tag === 'div' && r.name === 'Manual');
    assert.ok(manualChild, `scoped child enumeration should expose roleless div: ${JSON.stringify(scopedBody.refs)}`);
    assert.ok(manualChild.depth > 0,'scoped item should provide nesting depth');
    assert.equal(manualChild.parentTag,'li','scoped item should identify its enclosing list item');
    assert.ok(manualChild.bounds, 'scoped item should provide bounded geometry context');
    const clickedBefore = clicked.slice();
    const childClick = await client.callTool({name:'browser_click',arguments:{target:manualChild.ref,tabId:body.tabId}});
    assert.equal(childClick.isError, undefined, textResult(childClick));
    await waitFor(async () => clicked.includes('manual-child') ? true : undefined);
    assert.deepEqual(clicked.filter(x => x === 'manual-child').length, 1);
    assert.deepEqual(clicked.slice(clickedBefore.length), ['manual-child'], 'scoped child ref must activate only the nested Manual option');
    const staleScope = await client.callTool({name:'browser_snapshot',arguments:{tabId:body.tabId,scopeRef:triggerRoot.ref}});
    assert.equal(staleScope.isError,true,'scope refs must expire after a page mutation');

    let fresh = await client.callTool({name:'browser_snapshot',arguments:{tabId:body.tabId}});
    body = JSON.parse(textResult(fresh));
    duplicateRefs = body.refs.filter((r: any) => r.name === 'Duplicate');

    const selectedDuplicate = await client.callTool({name:'browser_click',arguments:{target:duplicateRefs[1].ref,tabId:body.tabId}});
    assert.equal(selectedDuplicate.isError, undefined, textResult(selectedDuplicate));
    await waitFor(async () => clicked.includes('duplicate-two') ? true : undefined);
    assert.deepEqual(clicked.filter(x => x.startsWith('duplicate-')), ['duplicate-two'], 'the selected ref must click only its exact observed node');
    const staleRef = await client.callTool({name:'browser_click',arguments:{target:duplicateRefs[0].ref,tabId:body.tabId}});
    assert.equal(staleRef.isError, true, 'refs must expire after a page mutation');

    fresh = await client.callTool({name:'browser_snapshot',arguments:{tabId:body.tabId}});
    body = JSON.parse(textResult(fresh));
    const frameRef = body.refs.find((r: any) => r.role === 'frame' && r.name === 'designer-frame');
    assert.ok(frameRef, 'snapshot should expose named iframe as frame ref');
    const frameClick = await client.callTool({name:'browser_run_code',arguments:{steps:[
      {op:'frameLocator',frameRef:frameRef.ref}, {op:'getByRole',role:'button',name:'Frame action'}, {op:'click'}
    ]}});
    assert.equal(frameClick.isError, undefined, textResult(frameClick));

    fresh = await client.callTool({name:'browser_snapshot',arguments:{tabId:body.tabId}});
    body = JSON.parse(textResult(fresh));
    const accountRef = body.refs.find((r: any) => r.role === 'link' && r.name === 'View account');
    assert.ok(accountRef, `snapshot should preserve visible anchor text when its ARIA name differs: ${JSON.stringify(body.refs)}`);
    const accountClick = await client.callTool({name:'browser_click',arguments:{target:accountRef.ref,tabId:body.tabId}});
    assert.equal(accountClick.isError, undefined, textResult(accountClick));
    await waitFor(async () => clicked.includes('account-link') ? true : undefined);

    let actionSnapshot = await client.callTool({name:'browser_snapshot',arguments:{tabId:body.tabId}});
    let actionBody = JSON.parse(textResult(actionSnapshot));
    const categoryRef = actionBody.refs.find((r: any) => r.role === 'combobox' && r.name === 'Categoria');
    assert.ok(categoryRef);
    const selected = await client.callTool({name:'browser_select_option',arguments:{target:categoryRef.ref,label:'Dois',tabId:body.tabId}});
    assert.equal(selected.isError, undefined, textResult(selected));
    actionSnapshot = await client.callTool({name:'browser_snapshot',arguments:{tabId:body.tabId}});
    actionBody = JSON.parse(textResult(actionSnapshot));
    const uploadRef = actionBody.refs.find((r: any) => r.name === 'Arquivo sintético');
    assert.ok(uploadRef, `file input missing from snapshot: ${JSON.stringify(actionBody.refs)}`);
    const uploaded = await client.callTool({name:'browser_file_upload',arguments:{target:uploadRef.ref,path:join(projectRoot,'fixtures','sample.txt'),tabId:body.tabId}});
    assert.equal(uploaded.isError, undefined, textResult(uploaded));
    actionSnapshot = await client.callTool({name:'browser_snapshot',arguments:{tabId:body.tabId}});
    actionBody = JSON.parse(textResult(actionSnapshot));
    const dialogRef = actionBody.refs.find((r: any) => r.role === 'button' && r.name === 'Dialog');
    assert.ok(dialogRef);
    const dialogClick = await client.callTool({name:'browser_click',arguments:{target:dialogRef.ref,tabId:body.tabId}});
    assert.equal(dialogClick.isError, undefined, textResult(dialogClick));
    const dialog = await client.callTool({name:'browser_dialog',arguments:{action:'accept'}});
    assert.equal(dialog.isError, undefined, textResult(dialog));
    assert.match(textResult(dialog), /\[REDACTED\]/);

    const arbitraryCode = await client.callTool({name:'browser_run_code',arguments:{code:'process.env'}});
    assert.equal(arbitraryCode.isError, true, 'arbitrary JavaScript must be rejected by schema');
    const screenshot = await client.callTool({name:'browser_take_screenshot',arguments:{}});
    assert.equal(screenshot.isError, undefined, textResult(screenshot));
    assert.ok(screenshot.content.some((x: any) => x.type === 'image' && x.mimeType === 'image/png' && x.data.length > 100));

    // This call intentionally exercises the tool's current observed-ref contract.
    // If password fields are not observable, the test records the blocker instead
    // of inventing an unobserved element reference.
    const freshSecretSnapshot = await client.callTool({name:'browser_snapshot',arguments:{tabId:body.tabId}});
    const freshSecretBody = JSON.parse(textResult(freshSecretSnapshot));
    const secretRef = freshSecretBody.refs.find((r: any) => r.role === 'textbox' && r.name === 'Senha');
    if (secretRef) {
      const fill = await client.callTool({name:'browser_fill_secret',arguments:{target:secretRef.ref,secretRef:'microsoft_login_password'}});
      assert.equal(fill.isError, undefined, textResult(fill));
      await waitFor(async () => capturedSecret === 'FIXTURE_SECRET_SENTINEL_NEVER_RETURN' ? true : undefined);
      assert.doesNotMatch(textResult(fill), /FIXTURE_SECRET_SENTINEL_NEVER_RETURN/);
      const maskedScreenshot = await client.callTool({name:'browser_take_screenshot',arguments:{tabId:body.tabId}});
      assert.equal(maskedScreenshot.isError, undefined, textResult(maskedScreenshot));
      const png = maskedScreenshot.content.find((x: any) => x.type === 'image' && x.mimeType === 'image/png');
      assert.ok(png && png.data.length > 100);
      await writeFile(join(profile,'independent-password-mask.png'),Buffer.from(png.data,'base64'));
    } else {
      assert.fail('BLOCKER: password input cannot receive a fresh observed ref, so secret-fill is unreachable');
    }
    assert.doesNotMatch(stderr, /FIXTURE_SECRET_SENTINEL_NEVER_RETURN/);
  } finally { await cleanup(); }
});
