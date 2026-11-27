// v4: fresh upload of history.zip; flow row explicit Update reselect + Save; both connections Save; dump row status before Import;
// Import only if enabled; then read-only verification of flow details/designer. Never calls browser.close(). Closes only its own page. No Test/Run/Delete.
const path = require('path'); const fs = require('fs');
const { chromium } = require('D:/Auto-Power-Automate/mcp-playwright/node_modules/playwright');
const OUT = path.dirname(__filename);
const ENV = 'Default-00000000-0000-0000-0000-000000000000';
const FLOW_ID = '00000000-0000-0000-0000-000000000000';
const ZIP = 'D:\\Auto-Power-Automate\\flow-artifacts\\simple\\history.zip';
const FLOW = 'OUTLOOK_01_HISTORICO_ANEXOS_ONEDRIVE';
const CONN_OUTLOOK = 'Outlook-Anexos';
const CONN_ONEDRIVE = 'usuario@exemplo.com.br';
const TAG = 'v4-' + new Date().toISOString().replace(/[:.]/g, '').slice(0, 15);
const log = { tag: TAG, steps: [], screenshots: [], clicked: {} };
const step = (n, extra) => { const e = { t: new Date().toISOString(), n, ...(extra || {}) }; log.steps.push(e); console.error('STEP', JSON.stringify(e)); };
const sleep = (page, ms) => page.waitForTimeout(ms);
const finish = () => { fs.writeFileSync(path.join(OUT, `${TAG}-log.json`), JSON.stringify(log, null, 2), 'utf8'); console.log(JSON.stringify({ tag: TAG, error: log.error || null, steps: log.steps.map(s => s.n), clicked: log.clicked, screenshots: log.screenshots, resultTextHead: (log.resultText || '').slice(0, 1500), flowDetails: log.flowDetails || null, designerActions: log.designerActions || null }, null, 2)); };

(async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const page = await browser.contexts()[0].newPage();
  page.setDefaultTimeout(30000);
  let fr = null;
  const snap = async (name) => {
    const p = path.join(OUT, `${TAG}-${name}.png`);
    await page.bringToFront(); await page.screenshot({ path: p, timeout: 120000 }); log.screenshots.push(p);
    const t = fr ? await fr.evaluate(() => document.body.innerText).catch(() => '') : '';
    fs.writeFileSync(path.join(OUT, `${TAG}-${name}.txt`), t, 'utf8');
    return t;
  };
  // Click an element located in the open side panel (x > 520).
  const clickPanelItem = async (label, name, exact) => {
    const loc = exact ? fr.getByText(name, { exact: true }) : fr.getByText(name);
    const n = await loc.count();
    for (let i = 0; i < n; i++) {
      const box = await loc.nth(i).boundingBox().catch(() => null);
      if (box && box.x > 520) { await loc.nth(i).click({ timeout: 8000 }); log.clicked[label] = `panel item "${name}" #${i} (${n} matches)`; step('clicked ' + label, { via: log.clicked[label] }); return true; }
    }
    throw new Error(`panel item not found: ${label} (${name}), matches=${n}`);
  };
  const saveState = async () => {
    const save = fr.getByRole('button', { name: /^Save$/ });
    const cnt = await save.count();
    return { count: cnt, enabled: cnt > 0 ? await save.first().isEnabled().catch(() => false) : false, save };
  };
  try {
    await page.goto(`https://make.powerautomate.com/environments/${ENV}/flows/import`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 45000 }).catch(() => {});
    await sleep(page, 6000);
    if (/login\.microsoftonline|login\.live|login\.windows/.test(page.url())) throw new Error('BLOCKED_LOGIN');
    fr = page.frames().find(f => f.url().includes('make.powerapps.com') && f.url().includes('/flows/import'));
    if (!fr) throw new Error('import iframe not found');

    await fr.locator('input[type=file][accept=".zip"]').setInputFiles(ZIP);
    step('zip-set');
    await fr.locator('text=uploaded successfully').first().waitFor({ timeout: 180000 });
    await sleep(page, 3000);
    step('upload-ok');

    // 1) Flow row. Open the Import setup panel.
    await fr.locator('.package-resource-configuration').nth(0).click({ timeout: 15000 });
    await sleep(page, 2500);
    await snap('01-flow-panel-open');
    const sel = fr.locator('select').first();
    const opts = await sel.evaluate(s => [...s.options].map(o => ({ text: o.text.trim(), value: o.value, selected: o.selected }))).catch(() => []);
    step('flow-setup-options', { opts });
    let st = await saveState();
    step('flow-save-before-reselect', { count: st.count, enabled: st.enabled });
    // Explicit reselect: Create as new, then Update.
    await sel.selectOption({ label: 'Create as new' }).catch(e => step('select-create-as-new-failed', { e: String(e.message).slice(0, 200) }));
    await sleep(page, 1500);
    await snap('02-flow-after-create-as-new');
    await sel.selectOption({ label: 'Update' });
    await sleep(page, 1500);
    step('flow-setup-value', { value: await sel.inputValue().catch(() => null) });
    // Explicitly select the existing flow in the panel list.
    await clickPanelItem('flow-existing-row', FLOW, false);
    await sleep(page, 1500);
    st = await saveState();
    step('flow-save-after-reselect', { count: st.count, enabled: st.enabled });
    await snap('03-flow-panel-before-save');
    if (!st.enabled) throw new Error('flow row Save still disabled after explicit Update reselect and list click');
    await st.save.first().click({ timeout: 8000 });
    step('clicked flow save');
    await sleep(page, 2500);
    await snap('04-after-flow-save');

    // 2) Outlook connection row.
    await fr.locator('.package-resource-configuration').nth(1).click({ timeout: 15000 });
    await sleep(page, 2500);
    await clickPanelItem('outlook-connection', CONN_OUTLOOK, true);
    await sleep(page, 2000);
    st = await saveState();
    step('outlook-save-state', { count: st.count, enabled: st.enabled });
    if (st.enabled) { await st.save.first().click({ timeout: 8000 }); step('clicked outlook save'); }
    await sleep(page, 2500);
    await snap('05-after-outlook');

    // 3) OneDrive connection row.
    await fr.locator('.package-resource-configuration').nth(2).click({ timeout: 15000 });
    await sleep(page, 2500);
    await clickPanelItem('onedrive-connection', CONN_ONEDRIVE, true);
    await sleep(page, 2000);
    st = await saveState();
    step('onedrive-save-state', { count: st.count, enabled: st.enabled });
    if (st.enabled) { await st.save.first().click({ timeout: 8000 }); step('clicked onedrive save'); }
    await sleep(page, 2500);
    await snap('06-after-onedrive');

    // 4) Pre-Import dump: each row's status icon attributes and hover tooltip, plus Import button state.
    const rows = await fr.evaluate(() => [...document.querySelectorAll('.package-resource-configuration')].map(r => ({ text: r.innerText.trim(), html: r.outerHTML.slice(0, 1500) })));
    log.rowsPreImport = rows;
    const icons = await fr.evaluate(() => [...document.querySelectorAll('body *')].filter(el => el.closest('table, [role=table], .resource-list, .package-resources, .package-resource-row, tr') && (el.getAttribute('title') || el.getAttribute('aria-label') || /icon|status|error|warning|check|cross/i.test(el.getAttribute('class') || ''))).slice(0, 80).map(el => ({ tag: el.tagName, cls: (el.getAttribute('class') || '').slice(0, 120), title: el.getAttribute('title'), aria: el.getAttribute('aria-label'), text: (el.innerText || '').trim().slice(0, 80) })));
    log.iconAttrsPreImport = icons;
    const rowCount = await fr.locator('.package-resource-configuration').count();
    log.hoverTooltips = [];
    for (let i = 0; i < rowCount; i++) {
      const row = fr.locator('.package-resource-configuration').nth(i);
      const iconEl = row.locator('svg, i, [class*=icon], [class*=status]').first();
      if (await iconEl.count()) {
        await iconEl.hover({ timeout: 5000 }).catch(() => {});
        await sleep(page, 1200);
        const tip = await fr.evaluate(() => [...document.querySelectorAll('[role=tooltip], .tooltip, .ms-Callout, [class*=tooltip]')].map(t => (t.innerText || t.getAttribute('aria-label') || '').trim()).filter(Boolean));
        log.hoverTooltips.push({ row: i, tooltips: tip });
      } else { log.hoverTooltips.push({ row: i, tooltips: 'no icon element found' }); }
    }
    const importEnabled = await fr.evaluate(() => { const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').trim() === 'Import'); return b ? { found: true, disabled: b.disabled } : { found: false }; });
    step('import-button-state', importEnabled);
    await snap('07-pre-import');
    if (!importEnabled.found || importEnabled.disabled) {
      log.hiddenValidation = await fr.evaluate(() => [...document.querySelectorAll('[role=alert], .error, .validation, [class*=error], [class*=warning]')].map(e => (e.innerText || '').trim()).filter(Boolean).slice(0, 30));
      log.frameHtmlTail = await fr.evaluate(() => document.body.innerHTML.slice(0, 120000));
      fs.writeFileSync(path.join(OUT, `${TAG}-frame-html.txt`), log.frameHtmlTail, 'utf8');
      log.frameHtmlTail = `${TAG}-frame-html.txt`;
      throw new Error('wizard Import still disabled after flow reselect+save and both connections; not clicked');
    }

    // 5) Commit. One click on the wizard Import button.
    const finalBtn = fr.locator('button.import-package-confirm');
    if (await finalBtn.count() === 0) throw new Error('final Import button selector (button.import-package-confirm) not found; not clicked');
    await finalBtn.first().click({ timeout: 15000 });
    step('clicked-final-import');
    const deadline = Date.now() + 180000;
    let resultText = '';
    while (Date.now() < deadline) {
      await sleep(page, 4000);
      resultText = await fr.evaluate(() => document.body.innerText).catch(() => '');
      if (!/Import package/.test(resultText) || /imported|success|failed|error|could not|conflict/i.test(resultText.slice(0, 600))) break;
    }
    log.resultText = resultText;
    await snap('08-result');
    step('result-captured', { head: resultText.slice(0, 800) });
    log.imported = /successfully imported|imported successfully|import succeeded|was imported/i.test(resultText);

    // 6) Verification only if the import reports success.
    if (log.imported) {
      await page.goto(`https://make.powerautomate.com/environments/${ENV}/flows/${FLOW_ID}/details`, { waitUntil: 'domcontentloaded' });
      await page.waitForLoadState('networkidle', { timeout: 45000 }).catch(() => {});
      await sleep(page, 8000);
      const det = await page.evaluate(() => document.body.innerText);
      fs.writeFileSync(path.join(OUT, `${TAG}-flow-details.txt`), det, 'utf8');
      await snap('09-flow-details');
      log.flowDetails = det.slice(0, 2000);
      step('flow-details-captured');
    }
  } catch (e) {
    log.error = String(e && e.message || e);
    step('error', { error: log.error });
    try { if (fr) await snap('error-state'); } catch (_) {}
  } finally {
    await page.close().catch(() => {});
  }
  fs.writeFileSync(path.join(OUT, `${TAG}-log.json`), JSON.stringify(log, null, 2), 'utf8');
  finish();
  process.exit(0);
})().catch(e => { console.error('CONNECT_FAILED', e && e.message); process.exit(1); });
