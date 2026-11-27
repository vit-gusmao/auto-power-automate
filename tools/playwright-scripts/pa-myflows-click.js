// Read-only: open env home in a NEW page, click the left-nav "My flows" link, dump list. Never closes the browser.
const path = require('path'); const fs = require('fs');
const { chromium } = require('D:/Auto-Power-Automate/mcp-playwright/node_modules/playwright');
const OUT = path.dirname(__filename);
(async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const page = await browser.contexts()[0].newPage();
  const r = {};
  try {
    page.setDefaultTimeout(60000);
    await page.goto('https://make.powerautomate.com/environments/Default-00000000-0000-0000-0000-000000000000/home', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 45000 }).catch(() => {});
    await page.waitForTimeout(5000);
    await page.locator('a:has-text("My flows"), button:has-text("My flows"), [role="link"]:has-text("My flows"), [role="treeitem"]:has-text("My flows")').first().click({ timeout: 30000 }).catch(async e => { await page.screenshot({ path: path.join(OUT, 'home-debug.png') }); throw e; });
    await page.waitForLoadState('networkidle', { timeout: 45000 }).catch(() => {});
    await page.waitForTimeout(10000);
    r.finalUrl = page.url();
    const txt = await page.evaluate(() => document.body.innerText);
    fs.writeFileSync(path.join(OUT, 'myflows.txt'), txt, 'utf8');
    await page.bringToFront(); await page.waitForTimeout(2000); await page.screenshot({ path: path.join(OUT, 'myflows.png'), timeout: 120000 });
    r.textChars = txt.length; r.screenshot = path.join(OUT, 'myflows.png'); r.textDump = path.join(OUT, 'myflows.txt');
  } catch (e) { r.error = String(e.message || e); }
  finally { await page.close().catch(() => {}); }
  console.log(JSON.stringify(r, null, 2));
  process.exit(0);
})().catch(e => { console.error('CONNECT_FAILED', e && e.message); process.exit(1); });
