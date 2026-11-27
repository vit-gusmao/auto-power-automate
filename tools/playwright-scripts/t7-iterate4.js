// T7 iterate4: READ-ONLY. Navigates the For-each-message pager by typing the iteration number into its box (no run/edit actions). Per iteration: expands Scope Message, selects Get Attachments / Filter Attachments, opens OUTPUTS raw view, captures panels (long lines truncated), records message id. Never clicks Resubmit/Cancel/Edit/Delete/Run. Closes own page only. Saves JSON after each iteration.
const path = require('path'); const fs = require('fs');
const { chromium } = require('D:/Auto-Power-Automate/mcp-playwright/node_modules/playwright');
const OUT = path.dirname(__filename);
const ENV = 'Default-00000000-0000-0000-0000-000000000000';
const FLOW_ID = '00000000-0000-0000-0000-000000000000';
const RUN = '<RUN_ID>';
const TAG = 't7-iter4-' + new Date().toISOString().replace(/[:.]/g, '').slice(0, 15);
const JSONF = path.join(OUT, TAG + '.json');
const r = { tag: TAG, observedAtUtc: new Date().toISOString(), iterations: [] };
const save = () => fs.writeFileSync(JSONF, JSON.stringify(r, null, 2), 'utf8');
const TRUNC = (s) => s.split('\n').map(l => l.length > 300 ? l.slice(0, 120) + ' ...[TRUNCATED len=' + l.length + ']' : l).join('\n');
const UNSAFE = /^(Resubmit|Cancel|Edit|Delete|Run|Submit)$/i;
(async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const page = await browser.contexts()[0].newPage();
  page.setDefaultTimeout(30000);
  await page.setViewportSize({ width: 1600, height: 1100 });
  const clickAria = async (re) => {
    const loc = page.locator('[aria-label]'); const n = await loc.count();
    for (let i = 0; i < n; i++) { const a = await loc.nth(i).getAttribute('aria-label'); if (a && re.test(a) && !UNSAFE.test(a)) { await loc.nth(i).click({ timeout: 10000 }).catch(() => {}); await page.waitForTimeout(2500); return a; } }
    return null;
  };
  const clickLastVisibleText = async (t) => {
    const loc = page.getByText(t, { exact: true }); const n = await loc.count();
    for (let i = n - 1; i >= 0; i--) { if (await loc.nth(i).isVisible().catch(() => false)) { await loc.nth(i).click({ timeout: 10000 }).catch(() => {}); await page.waitForTimeout(2000); return 'clicked#' + i + '/' + n; } }
    return 'none';
  };
  const pagerBox = async () => page.evaluate(() => {
    const norm = (t) => (t || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    const els = Array.from(document.querySelectorAll('*')).filter(e => /^of \d+$/.test(norm(e.textContent)) && Array.from(e.children).every(ch => !/^of \d+$/.test(norm(ch.textContent))));
    const c = els.map(e => { const bb = e.getBoundingClientRect(); return { n: parseInt(norm(e.textContent).replace(/\D/g, ''), 10), x: bb.x, y: bb.y, w: bb.width, h: bb.height }; }).filter(o => o.w > 0);
    c.sort((a, b) => b.n - a.n); return c[0] || null;
  });
  const gotoIter = async (n) => {
    const pb = await pagerBox(); if (!pb) return 'no pager';
    const inputs = page.locator('input');
    const cnt = await inputs.count();
    for (let i = 0; i < cnt; i++) {
      const bb = await inputs.nth(i).boundingBox().catch(() => null);
      if (bb && Math.abs(bb.y - pb.y) < 20 && bb.x < pb.x && bb.x > pb.x - 80) {
        await inputs.nth(i).click({ clickCount: 3 }).catch(() => {});
        await inputs.nth(i).fill(String(n)).catch(() => {});
        await page.keyboard.press('Enter').catch(() => {});
        await page.waitForTimeout(4000);
        return 'typed ' + n + ' into input#' + i;
      }
    }
    return 'input-not-found';
  };
  const panel = async () => TRUNC(await page.evaluate(() => document.body.innerText));
  try {
    await page.goto(`https://make.powerautomate.com/environments/${ENV}/flows/${FLOW_ID}/runs/${RUN}`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(12000);
    if (/login\.microsoftonline|login\.live|login\.windows/.test(page.url())) throw new Error('BLOCKED_LOGIN');
    const ex1 = page.locator('[aria-label="Expand Ate acabar paginas"]').first(); if (await ex1.count()) { await ex1.click(); await page.waitForTimeout(3000); }
    const b = await page.getByText('2 Actions', { exact: true }).first().boundingBox();
    await page.mouse.click(b.x + 20, b.y - 22); await page.waitForTimeout(3000);
    const ex2 = page.locator('[aria-label="Expand For each message"]').first(); if (await ex2.count()) { await ex2.click(); await page.waitForTimeout(3000); }
    const pb0 = await pagerBox(); r.total = pb0 ? pb0.n : null; save();
    if (!pb0) throw new Error('pager not found');
    for (let it = 1; it <= pb0.n; it++) {
      const rec = { iteration: it };
      rec.goto = it === 1 ? 'initial' : await gotoIter(it);
      const ex3 = page.locator('[aria-label="Expand Scope Message"]').first(); if (await ex3.count()) { await ex3.click(); await page.waitForTimeout(2500); }
      rec.getAttachmentsNode = await clickAria(/^Get Attachments operation/);
      rec.getAttachmentsOutRaw = await clickLastVisibleText('Show raw outputs');
      rec.getAttachments = await panel();
      rec.msgId = ((rec.getAttachments.match(/messages\('([^']+)'\)/) || [])[1] || '?').slice(-12);
      rec.filterNode = await clickAria(/^Filter Attachments operation/);
      rec.filterOutRaw = await clickLastVisibleText('Show raw outputs');
      rec.filter = await panel();
      rec.pagerNow = await pagerBox();
      rec.attachAria = await page.evaluate(() => Array.from(document.querySelectorAll('[aria-label]')).map(e => e.getAttribute('aria-label')).filter(a => /each|attach/i.test(a) && !/Edge/.test(a)));
      await page.screenshot({ path: path.join(OUT, `${TAG}-i${it}.png`), timeout: 60000 }).catch(() => {});
      rec.shot = `${TAG}-i${it}.png`;
      r.iterations.push(rec); save();
    }
  } catch (e) { r.error = String(e.message || e).slice(0, 800); save(); }
  finally { await page.close().catch(() => {}); }
  save();
  console.log(JSON.stringify({ tag: TAG, total: r.total, error: r.error, iterations: r.iterations.map(x => ({ it: x.iteration, goto: x.goto, msgId: x.msgId, pagerNow: x.pagerNow && x.pagerNow.n, getAttachmentsNode: x.getAttachmentsNode, filterNode: x.filterNode, attachAria: x.attachAria })) }, null, 2));
  process.exit(0);
})().catch(e => { console.error('CONNECT_FAILED', e && e.message); process.exit(1); });
