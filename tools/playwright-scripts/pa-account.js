// Read-only: open the account (avatar) panel in a NEW page to read the signed-in email. Never closes the browser.
const { chromium } = require('D:/Auto-Power-Automate/mcp-playwright/node_modules/playwright');
(async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const page = await browser.contexts()[0].newPage();
  const r = {};
  try {
    page.setDefaultTimeout(60000);
    await page.goto('https://make.powerautomate.com/environments/Default-00000000-0000-0000-0000-000000000000/connections', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 45000 }).catch(() => {});
    await page.waitForTimeout(5000);
    await page.locator('button[aria-label*="Account manager"], button[aria-label*="USUARIO"], button:has-text("XX")').first().click({ timeout: 20000 });
    await page.waitForTimeout(3000);
    const panel = await page.evaluate(() => {
      const hits = [...document.querySelectorAll('*')].filter(e => /@exemplo|@/.test(e.innerText || '') && e.children.length < 6).map(e => e.innerText.trim()).filter(t => t.length < 300);
      return [...new Set(hits)].slice(0, 15);
    });
    r.emailsFoundOnPage = panel;
    await page.keyboard.press('Escape');
  } catch (e) { r.error = String(e.message || e).slice(0, 400); }
  finally { await page.close().catch(() => {}); }
  console.log(JSON.stringify(r, null, 2));
  process.exit(0);
})().catch(e => { console.error('CONNECT_FAILED', e && e.message); process.exit(1); });
