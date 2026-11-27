// T5 step5 gate: READ-ONLY. Polls personal /Documents/email-automacao Files for up to 8 min; when >=3 files, samples first 2 by GET $value and checks magic bytes / JSON envelope. Does NOT cancel. Closes own page only.
const path = require('path'); const fs = require('fs');
const { chromium } = require('D:/Auto-Power-Automate/mcp-playwright/node_modules/playwright');
const OUT = path.dirname(__filename);
const P = '/personal/usuario_exemplo_com_br';
const FOLDER = P + '/Documents/email-automacao';
const TAG = 't5-gate-' + new Date().toISOString().replace(/[:.]/g, '').slice(0, 15);
const r = { tag: TAG, polls: [], samples: [] };
const sleep = (ms) => new Promise(res => setTimeout(res, ms));
(async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const page = await browser.contexts()[0].newPage();
  page.setDefaultTimeout(60000);
  try {
    await page.goto('https://contoso-my.sharepoint.com' + P + '/_layouts/15/onedrive.aspx', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    if (/login\.microsoftonline|login\.live|login\.windows/.test(page.url())) throw new Error('BLOCKED_LOGIN');
    const listFiles = () => page.evaluate(async ({ P, FOLDER }) => {
      const h = { Accept: 'application/json;odata=nometadata' };
      const f = await fetch(P + "/_api/web/GetFolderByServerRelativeUrl('" + FOLDER + "')/Files?$select=Name,Length,TimeCreated,ServerRelativeUrl", { headers: h, credentials: 'include' });
      return f.ok ? (await f.json()).value : { err: f.status };
    }, { P, FOLDER });
    const t0 = Date.now();
    let files = [];
    while (Date.now() - t0 < 8 * 60 * 1000) {
      const res = await listFiles();
      files = Array.isArray(res) ? res : [];
      r.polls.push({ t: new Date().toISOString(), count: files.length, err: res.err || null });
      if (files.length >= 3) break;
      await sleep(20000);
    }
    r.finalCount = files.length;
    r.files = files.map(x => ({ name: x.Name, length: x.Length, created: x.TimeCreated }));
    const sampleList = files.slice(0, 2);
    for (const f of sampleList) {
      const s = await page.evaluate(async ({ P, rel }) => {
        const x = await fetch(P + "/_api/web/GetFileByServerRelativeUrl('" + rel + "')/$value", { credentials: 'include' });
        const buf = new Uint8Array(await x.arrayBuffer());
        const hex = [...buf.slice(0, 64)].map(b => b.toString(16).padStart(2, '0')).join(' ');
        const ascii = [...buf.slice(0, 200)].map(b => (b >= 32 && b < 127) || b === 10 || b === 13 || b === 9 ? String.fromCharCode(b) : '.').join('');
        return { status: x.status, bytes: buf.length, hexHead64: hex, asciiHead200: ascii };
      }, { P, rel: f.ServerRelativeUrl });
      const hex = s.hexHead64 || '';
      const magic = /^25 50 44 46/.test(hex) ? 'PDF(%PDF)' : /^89 50 4e 47/.test(hex) ? 'PNG' : /^50 4b 03 04/.test(hex) ? 'ZIP/OOXML(PK)' : /^ff d8 ff/.test(hex) ? 'JPEG' : 'UNRECOGNIZED';
      const jsonEnvelope = s.asciiHead200.startsWith('{"$content-type"');
      r.samples.push({ name: f.Name, declaredLength: f.Length, ext: (f.Name.match(/\.[^.]+$/) || [''])[0], downloadedBytes: s.bytes, httpStatus: s.status, magic, jsonEnvelope, zeroBytes: s.bytes === 0, hexHead64: hex, asciiHead200: s.asciiHead200 });
    }
    r.gate = { filesSeen: r.finalCount, sampled: r.samples.length, anyJsonEnvelope: r.samples.some(x => x.jsonEnvelope), anyZero: r.samples.some(x => x.zeroBytes), sizeMatchesDeclared: r.samples.every(x => x.downloadedBytes === x.declaredLength) };
    r.observedAtUtc = new Date().toISOString();
  } catch (e) { r.error = String(e.message || e).slice(0, 800); }
  finally { await page.close().catch(() => {}); }
  fs.writeFileSync(path.join(OUT, `${TAG}.json`), JSON.stringify(r, null, 2), 'utf8');
  console.log(JSON.stringify({ tag: TAG, polls: r.polls.length, lastPoll: r.polls[r.polls.length - 1], files: r.files, samples: r.samples, gate: r.gate, error: r.error }, null, 2));
  process.exit(0);
})().catch(e => { console.error('CONNECT_FAILED', e && e.message); process.exit(1); });
