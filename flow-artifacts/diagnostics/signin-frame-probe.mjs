import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';

const cdp = 'http://127.0.0.1:9222';
const browser = await chromium.connectOverCDP(cdp);
const safeUrl = (value) => {
  try { const u = new URL(value); return `${u.origin}${u.pathname}`; }
  catch { return '[unavailable]'; }
};
const framesOut = [];
try {
  const contexts = browser.contexts();
  for (let ci = 0; ci < contexts.length; ci++) {
    const pages = contexts[ci].pages();
    for (let pi = 0; pi < pages.length; pi++) {
      const page = pages[pi];
      const frames = page.frames();
      for (let fi = 0; fi < frames.length; fi++) {
        const frame = frames[fi];
        const entry = { contextIndex: ci, pageIndex: pi, frameIndex: fi, frameName: frame.name() || '', url: safeUrl(frame.url()), roleButtonExactCount: 0, textExactCount: 0, roleButtonCandidates: [], textCandidates: [] };
        try {
          const roleLoc = frame.getByRole('button', { name: 'Sign in', exact: true });
          entry.roleButtonExactCount = await roleLoc.count();
          for (let i = 0; i < Math.min(entry.roleButtonExactCount, 20); i++) {
            entry.roleButtonCandidates.push(await roleLoc.nth(i).evaluate(el => {
              const s = getComputedStyle(el); const r = el.getBoundingClientRect();
              const ancestors = []; let n = el.parentElement;
              for (let d = 0; n && d < 6; d++, n = n.parentElement) {
                const a = getComputedStyle(n);
                ancestors.push({ depth: d + 1, tag: n.tagName.toLowerCase(), role: n.getAttribute('role'), ariaHidden: n.getAttribute('aria-hidden'), ariaModal: n.getAttribute('aria-modal'), inert: n.hasAttribute('inert'), display: a.display, visibility: a.visibility, opacity: a.opacity });
              }
              return { tag: el.tagName.toLowerCase(), role: el.getAttribute('role'), ariaLabel: el.getAttribute('aria-label'), display: s.display, visibility: s.visibility, opacity: s.opacity, pointerEvents: s.pointerEvents, bounds: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }, positiveBounds: r.width > 0 && r.height > 0, ancestors };
            }));
          }
        } catch (e) { entry.roleButtonError = String(e).slice(0, 180); }
        try {
          const textLoc = frame.getByText('Sign in', { exact: true });
          entry.textExactCount = await textLoc.count();
          for (let i = 0; i < Math.min(entry.textExactCount, 20); i++) {
            entry.textCandidates.push(await textLoc.nth(i).evaluate(el => {
              const s = getComputedStyle(el); const r = el.getBoundingClientRect();
              const ancestors = []; let n = el.parentElement;
              for (let d = 0; n && d < 6; d++, n = n.parentElement) {
                const a = getComputedStyle(n);
                ancestors.push({ depth: d + 1, tag: n.tagName.toLowerCase(), role: n.getAttribute('role'), ariaHidden: n.getAttribute('aria-hidden'), ariaModal: n.getAttribute('aria-modal'), inert: n.hasAttribute('inert'), display: a.display, visibility: a.visibility, opacity: a.opacity });
              }
              return { tag: el.tagName.toLowerCase(), role: el.getAttribute('role'), ariaLabel: el.getAttribute('aria-label'), display: s.display, visibility: s.visibility, opacity: s.opacity, pointerEvents: s.pointerEvents, bounds: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }, positiveBounds: r.width > 0 && r.height > 0, ancestors };
            }));
          }
        } catch (e) { entry.textError = String(e).slice(0, 180); }
        framesOut.push(entry);
      }
    }
  }
  console.log(JSON.stringify({ contexts: browser.contexts().length, frames: framesOut }, null, 2));
} finally {
  // Disconnect only this diagnostic client; preserve Chrome and its pages.
  await browser.close();
}
