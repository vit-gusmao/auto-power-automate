// Read-only helper: attaches to the running dedicated Chrome over CDP (127.0.0.1:9222),
// opens a NEW page, navigates to a URL, saves a screenshot + innerText dump, closes ONLY its own page.
// It never calls browser.close(). Usage: node pa-dump.js <url> <outBaseName>
const path = require('path');
const fs = require('fs');
const { chromium } = require('D:/Auto-Power-Automate/mcp-playwright/node_modules/playwright');

const OUT = path.dirname(__filename);
const [, , url, outName = 'page'] = process.argv;
if (!url) { console.error('usage: node pa-dump.js <url> <outBaseName>'); process.exit(2); }

(async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const context = browser.contexts()[0];
  const page = await context.newPage();
  const result = { requested: url, outName };
  try {
    page.setDefaultTimeout(60000);
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    // Let the SPA settle; tolerate networkidle timeouts on PA pages.
    await page.waitForLoadState('networkidle', { timeout: 45000 }).catch(() => {});
    await page.waitForTimeout(8000);
    result.finalUrl = page.url();
    result.title = await page.title();
    const bodyText = await page.evaluate(() => document.body ? document.body.innerText : '');
    fs.writeFileSync(path.join(OUT, outName + '.txt'), bodyText, 'utf8');
    await page.bringToFront(); await page.waitForTimeout(1500); await page.screenshot({ path: path.join(OUT, outName + '.png'), fullPage: false, timeout: 120000 });
    result.textChars = bodyText.length;
    result.loginDetected = /login\.microsoftonline|login\.live|login\.windows/.test(result.finalUrl);
    result.screenshot = path.join(OUT, outName + '.png');
    result.textDump = path.join(OUT, outName + '.txt');
  } catch (e) {
    result.error = String(e && e.message || e);
  } finally {
    await page.close().catch(() => {});
    // Deliberately NO browser.close(): this would kill the shared Chrome.
  }
  console.log(JSON.stringify(result, null, 2));
  process.exit(0); // exit without browser.close(); the shared Chrome stays alive
})().catch(e => { console.error('CONNECT_FAILED', e && e.message); process.exit(1); });
