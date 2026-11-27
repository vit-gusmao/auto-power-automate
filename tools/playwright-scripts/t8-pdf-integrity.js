// T8 pdf-integrity: READ-ONLY. Lists personal /Documents/email-automacao, selects *.pdf, downloads each via GET $value
// inside a page on contoso-my.sharepoint.com, computes length, head (first 8 bytes as text), %%EOF in last 1024 bytes,
// SHA-256 (crypto.subtle). Bytes are NOT written to disk; only the JSON report is saved. Closes own page only.
const path = require('path'); const fs = require('fs');
const { chromium } = require('D:/Auto-Power-Automate/mcp-playwright/node_modules/playwright');
const OUT = path.dirname(__filename);
const P = '/personal/usuario_exemplo_com_br';
const FOLDER = P + '/Documents/email-automacao';
const TAG = 't8-pdf-integrity-' + new Date().toISOString().replace(/[:.]/g, '').slice(0, 15);
const r = { tag: TAG, observedAtUtc: new Date().toISOString(), listing: null, pdfs: [] };
(async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const page = await browser.contexts()[0].newPage();
  page.setDefaultTimeout(120000);
  try {
    await page.goto('https://contoso-my.sharepoint.com' + P + '/_layouts/15/onedrive.aspx', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    if (/login\.microsoftonline|login\.live|login\.windows/.test(page.url())) throw new Error('BLOCKED_LOGIN');

    const listing = await page.evaluate(async ({ P, FOLDER }) => {
      const h = { Accept: 'application/json;odata=nometadata' };
      const f = await fetch(P + "/_api/web/GetFolderByServerRelativeUrl('" + FOLDER + "')/Files?$select=Name,Length,TimeLastModified,ServerRelativeUrl&$top=5000", { headers: h, credentials: 'include' });
      if (!f.ok) return { status: f.status, body: (await f.text()).slice(0, 300) };
      return { status: f.status, files: (await f.json()).value };
    }, { P, FOLDER });
    r.listing = { status: listing.status, totalFiles: listing.files ? listing.files.length : null, body: listing.body || null,
      allNames: listing.files ? listing.files.map(x => x.Name) : null };

    const pdfFiles = (listing.files || []).filter(x => /\.pdf$/i.test(x.Name));
    r.pdfCount = pdfFiles.length;

    for (const f of pdfFiles) {
      const s = await page.evaluate(async ({ P, rel }) => {
        const x = await fetch(P + "/_api/web/GetFileByServerRelativeUrl('" + rel + "')/$value", { credentials: 'include' });
        if (!x.ok) return { httpStatus: x.status };
        const buf = new Uint8Array(await x.arrayBuffer());
        const head = String.fromCharCode(...buf.slice(0, 8)).replace(/[^\x20-\x7e]/g, '.');
        const tail = buf.slice(Math.max(0, buf.length - 1024));
        const tailStr = String.fromCharCode(...tail.map(b => (b >= 32 && b < 127) || b === 10 || b === 13 ? b : 46));
        const hashBuf = await crypto.subtle.digest('SHA-256', buf);
        const sha256 = [...new Uint8Array(hashBuf)].map(b => b.toString(16).padStart(2, '0')).join('');
        return { httpStatus: x.status, bytes: buf.length, head, headHex: [...buf.slice(0, 8)].map(b => b.toString(16).padStart(2, '0')).join(' '),
          hasEOF: tailStr.includes('%%EOF'), tailLen: tail.length, sha256 };
      }, { P, rel: f.ServerRelativeUrl });
      r.pdfs.push({ name: f.Name, declaredLength: f.Length, lastModified: f.TimeLastModified, ...s, lengthMatchesDeclared: s.bytes === f.Length });
    }

    const hashes = r.pdfs.map(x => x.sha256).filter(Boolean);
    r.allIdentical = hashes.length === 5 && new Set(hashes).size === 1;
    r.distinctHashes = new Set(hashes).size;
    r.hashesReturned = hashes.length;
    r.observedAtUtc = new Date().toISOString();
  } catch (e) { r.error = String(e.message || e).slice(0, 800); }
  finally { await page.close().catch(() => {}); }
  fs.writeFileSync(path.join(OUT, `${TAG}.json`), JSON.stringify(r, null, 2), 'utf8');
  console.log(JSON.stringify(r, null, 2));
  process.exit(0);
})().catch(e => { console.error('CONNECT_FAILED', e && e.message); process.exit(1); });
