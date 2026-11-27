// T7 step1: READ-ONLY SharePoint REST GET of personal /Documents/email-automacao (all files, all dates). Closes own page only.
const path = require('path'); const fs = require('fs');
const { chromium } = require('D:/Auto-Power-Automate/mcp-playwright/node_modules/playwright');
const OUT = path.dirname(__filename);
const P = '/personal/usuario_exemplo_com_br';
const FOLDER = P + '/Documents/email-automacao';
const TAG = 't7-list-' + new Date().toISOString().replace(/[:.]/g, '').slice(0, 15);
const r = { tag: TAG, observedAtUtc: new Date().toISOString() };
(async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const page = await browser.contexts()[0].newPage();
  page.setDefaultTimeout(60000);
  try {
    await page.goto('https://contoso-my.sharepoint.com' + P + '/_layouts/15/onedrive.aspx', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000);
    if (/login\.microsoftonline|login\.live|login\.windows/.test(page.url())) throw new Error('BLOCKED_LOGIN');
    const res = await page.evaluate(async ({ P, FOLDER }) => {
      const h = { Accept: 'application/json;odata=nometadata' };
      const base = P + "/_api/web/GetFolderByServerRelativeUrl('" + FOLDER + "')";
      const f = await fetch(base + '/Files?$select=Name,Length,TimeCreated,TimeLastModified,ServerRelativeUrl&$top=5000', { headers: h, credentials: 'include' });
      return { status: f.status, body: f.ok ? (await f.json()).value : (await f.text()).slice(0, 300) };
    }, { P, FOLDER });
    r.status = res.status; r.files = res.body;
    r.count = Array.isArray(res.body) ? res.body.length : null;
  } catch (e) { r.error = String(e.message || e).slice(0, 800); }
  finally { await page.close().catch(() => {}); }
  fs.writeFileSync(path.join(OUT, `${TAG}.json`), JSON.stringify(r, null, 2), 'utf8');
  console.log(JSON.stringify(r, null, 2));
  process.exit(0);
})().catch(e => { console.error('CONNECT_FAILED', e && e.message); process.exit(1); });
