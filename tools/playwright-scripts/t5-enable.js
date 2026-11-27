// T5 step2: turn the flow ON from the details page (command bar toggle / Turn on). Only this flow. No edit/save/run. Closes own page only.
const path = require('path'); const fs = require('fs');
const { chromium } = require('D:/Auto-Power-Automate/mcp-playwright/node_modules/playwright');
const OUT = path.dirname(__filename);
const ENV = 'Default-00000000-0000-0000-0000-000000000000';
const FLOW_ID = '00000000-0000-0000-0000-000000000000';
const TAG = 't5-enable-' + new Date().toISOString().replace(/[:.]/g, '').slice(0, 15);
const r = { tag: TAG, enableAt: null };
(async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const page = await browser.contexts()[0].newPage();
  page.setDefaultTimeout(60000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  try {
    await page.goto(`https://make.powerautomate.com/environments/${ENV}/flows/${FLOW_ID}/details`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(10000);
    if (/login\.microsoftonline|login\.live|login\.windows/.test(page.url())) throw new Error('BLOCKED_LOGIN');
    r.switches = await page.evaluate(() => [...document.querySelectorAll('[role=switch], input[type=checkbox], button[aria-checked]')].map(e => { const b = e.getBoundingClientRect(); return { tag: e.tagName, role: e.getAttribute('role'), checked: e.getAttribute('aria-checked') || e.checked, label: e.getAttribute('aria-label'), text: (e.innerText||'').trim().slice(0,40), x: b.x, y: b.y, w: b.width }; }));
    const turnOn = page.getByRole('button', { name: /Turn on/ }).first();
    const sw = page.locator('[role=switch]').first();
    let method = null;
    if (await turnOn.count()) { await turnOn.click({ timeout: 15000 }); method = 'Turn on button'; }
    else if (await sw.count()) { await sw.click({ timeout: 15000 }); method = 'switch role'; }
    else throw new Error('no Turn on button or switch found');
    r.method = method; r.enableAt = new Date().toISOString();
    await page.waitForTimeout(8000);
    const panelOk = page.getByRole('button', { name: /^(OK|Turn on|Yes|Confirm)$/ }).first();
    if (await panelOk.count() && await panelOk.isVisible().catch(() => false)) { r.confirmBtn = await panelOk.innerText().catch(() => 'n/a'); await panelOk.click({ timeout: 8000 }).catch(() => {}); await page.waitForTimeout(6000); }
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(10000);
    const body = await page.evaluate(() => document.body.innerText);
    r.statusAfterReload = (body.match(/Status\s*\n\s*(On|Off)/) || [])[1] || 'NOT PARSED';
    r.bodyHeadAfter = body.slice(body.indexOf('Enabled') - 200 < 0 ? 0 : body.indexOf('Enabled') - 200, body.indexOf('Enabled') + 300);
    await page.bringToFront();
    await page.screenshot({ path: path.join(OUT, `${TAG}.png`), timeout: 120000 });
    r.shot = path.join(OUT, `${TAG}.png`);
  } catch (e) { r.error = String(e.message || e).slice(0, 1500); }
  finally { await page.close().catch(() => {}); }
  fs.writeFileSync(path.join(OUT, `${TAG}.json`), JSON.stringify(r, null, 2), 'utf8');
  console.log(JSON.stringify(r, null, 2));
  process.exit(0);
})().catch(e => { console.error('CONNECT_FAILED', e && e.message); process.exit(1); });
