// T6 import: continuous.zip as NEW flow ("Create as new"), name OUTLOOK_02_CONTINUO_ANEXOS_ONEDRIVE, existing connections, Import.
// Never touches history flow fe1e9aac-... Never edits designer, never runs/tests. Closes only its own page. No browser.close().
const path = require('path'); const fs = require('fs');
const { chromium } = require('D:/Auto-Power-Automate/mcp-playwright/node_modules/playwright');
const OUT = path.dirname(__filename);
const ENV = 'Default-00000000-0000-0000-0000-000000000000';
const HISTORY_ID = '00000000-0000-0000-0000-000000000000';
const ZIP = 'D:\\Auto-Power-Automate\\flow-artifacts\\simple\\continuous.zip';
const NEW_NAME = 'OUTLOOK_02_CONTINUO_ANEXOS_ONEDRIVE';
const CONN_OUTLOOK = 'Outlook-Anexos';
const CONN_ONEDRIVE = 'usuario@exemplo.com.br';
const TAG = 't6-import-' + new Date().toISOString().replace(/[:.]/g, '').slice(0, 15);
const log = { tag: TAG, steps: [], screenshots: [], clicked: {} };
const step = (n, extra) => { const e = { t: new Date().toISOString(), n, ...(extra || {}) }; log.steps.push(e); console.error('STEP', JSON.stringify(e)); };
const sleep = (page, ms) => page.waitForTimeout(ms);
const writeLog = () => fs.writeFileSync(path.join(OUT, `${TAG}-log.json`), JSON.stringify(log, null, 2), 'utf8');

(async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const page = await browser.contexts()[0].newPage();
  page.setDefaultTimeout(30000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  let fr = null;
  const snap = async (name) => {
    const p = path.join(OUT, `${TAG}-${name}.png`);
    await page.bringToFront(); await page.screenshot({ path: p, timeout: 120000 }); log.screenshots.push(p);
    const t = fr ? await fr.evaluate(() => document.body.innerText).catch(() => '') : '';
    fs.writeFileSync(path.join(OUT, `${TAG}-${name}.txt`), t, 'utf8');
    return t;
  };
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
    const sha = require('crypto').createHash('sha256').update(require('fs').readFileSync(ZIP)).digest('hex').toUpperCase();
    step('zip-sha256', { sha });
    if (sha !== '6B3754E9370AF0549AF37581538EF2A4ADCBBD98CD137E35FF653329E00ADD77') throw new Error('sha mismatch; not imported');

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
    await snap('01-uploaded');

    // 1) Flow row: Create as new + name.
    await fr.locator('.package-resource-configuration').nth(0).click({ timeout: 15000 });
    await sleep(page, 2500);
    await snap('02-flow-panel-open');
    const sel = fr.locator('select').first();
    const opts = await sel.evaluate(s => [...s.options].map(o => ({ text: o.text.trim(), value: o.value }))).catch(() => []);
    step('flow-setup-options', { opts });
    await sel.selectOption({ label: 'Create as new' });
    await sleep(page, 1500);
    const inputs = await fr.evaluate(() => [...document.querySelectorAll('input')].filter(i => { const b = i.getBoundingClientRect(); return b.x > 520 && b.width > 0 && b.height > 0 && !['file', 'hidden', 'checkbox', 'radio'].includes(i.type); }).map(i => ({ type: i.type, value: i.value, placeholder: i.placeholder, aria: i.getAttribute('aria-label'), id: i.id, name: i.name })));
    step('panel-inputs-after-create-as-new', { inputs });
    await snap('03-create-as-new-selected');
    const visibleTextInputs = fr.locator('input[type=text], input:not([type])');
    let filled = false;
    const cnt = await visibleTextInputs.count();
    for (let i = 0; i < cnt; i++) {
      const el = visibleTextInputs.nth(i);
      const box = await el.boundingBox().catch(() => null);
      if (box && box.x > 520 && box.width > 0) { await el.fill(''); await el.fill(NEW_NAME); filled = true; step('name-filled', { index: i }); break; }
    }
    if (!filled) throw new Error('resource name input not found in flow panel; nothing saved');
    await sleep(page, 1000);
    const st1 = await saveState();
    step('flow-save-after-name', { count: st1.count, enabled: st1.enabled });
    await snap('04-flow-panel-before-save');
    if (!st1.enabled) throw new Error('flow row Save still disabled after Create as new + name');
    await st1.save.first().click({ timeout: 8000 });
    step('clicked flow save');
    await sleep(page, 2500);
    await snap('05-after-flow-save');

    // 2) Outlook connection row.
    await fr.locator('.package-resource-configuration').nth(1).click({ timeout: 15000 });
    await sleep(page, 2500);
    await clickPanelItem('outlook-connection', CONN_OUTLOOK, true);
    await sleep(page, 2000);
    let st = await saveState();
    step('outlook-save-state', { count: st.count, enabled: st.enabled });
    if (st.enabled) { await st.save.first().click({ timeout: 8000 }); step('clicked outlook save'); }
    await sleep(page, 2500);
    await snap('06-after-outlook');

    // 3) OneDrive connection row.
    await fr.locator('.package-resource-configuration').nth(2).click({ timeout: 15000 });
    await sleep(page, 2500);
    await clickPanelItem('onedrive-connection', CONN_ONEDRIVE, true);
    await sleep(page, 2000);
    st = await saveState();
    step('onedrive-save-state', { count: st.count, enabled: st.enabled });
    if (st.enabled) { await st.save.first().click({ timeout: 8000 }); step('clicked onedrive save'); }
    await sleep(page, 2500);
    await snap('07-after-onedrive');

    // 4) Import button state.
    const importState = await fr.evaluate(() => { const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').trim() === 'Import'); return b ? { found: true, disabled: b.disabled } : { found: false }; });
    step('import-button-state', importState);
    await snap('08-pre-import');
    if (!importState.found || importState.disabled) throw new Error('wizard Import still disabled; not clicked');

    // 5) Commit: one click on the wizard Import button.
    const finalBtn = fr.locator('button.import-package-confirm');
    if (await finalBtn.count() === 0) throw new Error('final Import button selector not found; not clicked');
    await finalBtn.first().click({ timeout: 15000 });
    step('clicked-final-import');
    const deadline = Date.now() + 240000;
    let resultText = '';
    while (Date.now() < deadline) {
      await sleep(page, 4000);
      resultText = await fr.evaluate(() => document.body.innerText).catch(() => '');
      if (!/Import package/.test(resultText) || /imported|success|failed|error|could not|conflict/i.test(resultText.slice(0, 600))) break;
    }
    log.resultText = resultText;
    const links = await fr.evaluate(() => [...document.querySelectorAll('a')].map(a => ({ text: (a.innerText || '').trim(), href: a.href })).filter(a => /flows|Open flow/i.test(a.text + a.href)));
    log.resultLinks = links;
    await snap('09-result');
    step('result-captured', { head: resultText.slice(0, 800), links });
    log.imported = /successfully imported|imported successfully|import succeeded|was imported|successfully/i.test(resultText);
    const m = (links.map(l => l.href).join(' ') + ' ' + resultText).match(/flows\/([0-9a-f-]{36})/i);
    log.newFlowId = m ? m[1] : null;
    step('new-flow-id', { id: log.newFlowId, historyUntouched: log.newFlowId !== HISTORY_ID });
  } catch (e) {
    log.error = String(e && e.message || e);
    step('error', { error: log.error });
    try { if (fr) await snap('error-state'); } catch (_) {}
  } finally {
    await page.close().catch(() => {});
  }
  writeLog();
  console.log(JSON.stringify({ tag: TAG, error: log.error || null, imported: log.imported || false, newFlowId: log.newFlowId || null, resultText: (log.resultText || '').slice(0, 2000), resultLinks: log.resultLinks || null, screenshots: log.screenshots }, null, 2));
  process.exit(0);
})().catch(e => { console.error('CONNECT_FAILED', e && e.message); process.exit(1); });
