// T5 step4: start ONE run from details page: command-bar Run > panel "Run flow" > "Done". No edit/save. Closes own page only.
const path = require('path'); const fs = require('fs');
const { chromium } = require('D:/Auto-Power-Automate/mcp-playwright/node_modules/playwright');
const OUT = path.dirname(__filename);
const ENV = 'Default-00000000-0000-0000-0000-000000000000';
const FLOW_ID = '00000000-0000-0000-0000-000000000000';
const TAG = 't5-run-start-' + new Date().toISOString().replace(/[:.]/g, '').slice(0, 15);
const r = { tag: TAG, steps: [] };
const step = (n, x) => { r.steps.push({ t: new Date().toISOString(), n, ...(x || {}) }); };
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
    const statusNow = (await page.evaluate(() => document.body.innerText)).match(/Status\s*\n\s*(On|Off)/);
    r.statusBeforeRun = statusNow ? statusNow[1] : 'NOT PARSED';
    if (r.statusBeforeRun !== 'On') throw new Error('flow not On; refusing to run');
    r.runCands = await page.evaluate(() => [...document.querySelectorAll('button, a, [role=menuitem], [role=button], span, div')].filter(e => (e.innerText || '').trim() === 'Run' && e.getBoundingClientRect().y < 200 && e.getBoundingClientRect().width > 0).map(e => { const b = e.getBoundingClientRect(); return { tag: e.tagName, role: e.getAttribute('role'), auto: e.getAttribute('data-automation-id'), x: b.x, y: b.y, w: b.width, h: b.height }; }).slice(0, 10));
    r.runBtnCount = r.runCands.length;
    if (r.runBtnCount === 0) throw new Error('command-bar Run button not found');
    const rc = r.runCands.sort((a, b) => a.tag === 'BUTTON' ? -1 : 1)[0];
    await page.mouse.click(rc.x + rc.w / 2, rc.y + rc.h / 2);
    step('clicked command-bar Run');
    await page.waitForTimeout(4000);
    const runFlow = page.getByRole('button', { name: /^\s*Run flow\s*$/ }).first();
    r.runFlowCount = await page.getByRole('button', { name: /^\s*Run flow\s*$/ }).count();
    if (r.runFlowCount === 0) throw new Error('Run flow button not found in panel');
    r.startedAtUtc = new Date().toISOString();
    await runFlow.click({ timeout: 15000 });
    step('clicked Run flow', { startedAtUtc: r.startedAtUtc });
    await page.waitForTimeout(8000);
    const done = page.getByRole('button', { name: /^\s*Done\s*$/ }).first();
    if (await done.count()) { await done.click({ timeout: 10000 }).catch(() => {}); step('clicked Done'); }
    await page.waitForTimeout(5000);
    r.afterRunText = (await page.evaluate(() => document.body.innerText)).slice(0, 2500);
    r.runLinks = await page.evaluate(() => [...document.querySelectorAll('a[href*="/runs/"]')].map(a => ({ href: a.getAttribute('href'), text: (a.innerText || '').trim().slice(0, 80) })).slice(0, 10));
    await page.bringToFront();
    await page.screenshot({ path: path.join(OUT, `${TAG}.png`), timeout: 120000 });
    r.shot = path.join(OUT, `${TAG}.png`);
  } catch (e) { r.error = String(e.message || e).slice(0, 1200); step('error', { error: r.error }); }
  finally { await page.close().catch(() => {}); }
  fs.writeFileSync(path.join(OUT, `${TAG}.json`), JSON.stringify(r, null, 2), 'utf8');
  console.log(JSON.stringify({ tag: TAG, statusBeforeRun: r.statusBeforeRun, runBtnCount: r.runBtnCount, runFlowCount: r.runFlowCount, startedAtUtc: r.startedAtUtc, steps: r.steps.map(s => s.n), error: r.error, runLinks: r.runLinks, afterRunHead: (r.afterRunText || '').slice(0, 1200), shot: r.shot }, null, 2));
  process.exit(0);
})().catch(e => { console.error('CONNECT_FAILED', e && e.message); process.exit(1); });

