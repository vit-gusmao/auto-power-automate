import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
const safeUrl = v => { try { const u = new URL(v); return `${u.origin}${u.pathname}`; } catch { return '[unavailable]'; } };
const results = [];
try {
  for (const [ci, context] of browser.contexts().entries()) {
    for (const [pi, page] of context.pages().entries()) {
      for (const [fi, frame] of page.frames().entries()) {
        const item = { contextIndex: ci, pageIndex: pi, frameIndex: fi, frameName: frame.name() || '', url: safeUrl(frame.url()), signInCandidates: [], fieldMetadata: [] };
        const loc = frame.getByRole('button', { name: 'Sign in to connector', exact: true });
        item.signInCount = await loc.count().catch(e => { item.countError = String(e).slice(0, 160); return -1; });
        for (let i = 0; i < Math.min(item.signInCount, 10); i++) {
          const candidate = loc.nth(i);
          item.signInCandidates.push(await candidate.evaluate(el => {
            const s = getComputedStyle(el), r = el.getBoundingClientRect();
            const x = r.left + r.width / 2, y = r.top + r.height / 2;
            const hit = document.elementFromPoint(x, y);
            return {
              tag: el.tagName.toLowerCase(), role: el.getAttribute('role'), ariaLabel: el.getAttribute('aria-label'),
              disabled: el.hasAttribute('disabled'), ariaDisabled: el.getAttribute('aria-disabled'),
              checkVisibility: el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
              display: s.display, visibility: s.visibility, opacity: s.opacity, pointerEvents: s.pointerEvents,
              bounds: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) },
              hitAtCenter: hit ? { tag: hit.tagName.toLowerCase(), role: hit.getAttribute('role'), ariaLabel: hit.getAttribute('aria-label') } : null,
              ancestors: (() => { const a=[]; let n=el.parentElement; for(let d=0;n&&d<7;d++,n=n.parentElement){ const q=getComputedStyle(n); a.push({depth:d+1,tag:n.tagName.toLowerCase(),role:n.getAttribute('role'),ariaHidden:n.getAttribute('aria-hidden'),ariaModal:n.getAttribute('aria-modal'),inert:n.hasAttribute('inert'),display:q.display,visibility:q.visibility,opacity:q.opacity}); } return a; })()
            };
          }));
          try { await candidate.click({ trial: true, timeout: 3000 }); item.signInCandidates[i].trial = 'actionable'; }
          catch (e) { item.signInCandidates[i].trial = String(e).slice(0, 2500); }
        }
        if (item.signInCount > 0) {
          const inputs = frame.locator('input,textarea,select');
          const count = await inputs.count().catch(() => 0);
          for(let i=0;i<Math.min(count,20);i++) {
            item.fieldMetadata.push(await inputs.nth(i).evaluate(el => ({
              tag:el.tagName.toLowerCase(),type:el.getAttribute('type'),role:el.getAttribute('role'),
              ariaLabel:el.getAttribute('aria-label'),placeholder:el.getAttribute('placeholder'),
              disabled:el.hasAttribute('disabled'),readonly:el.hasAttribute('readonly'),
              labels:Array.from(el.labels||[]).map(l=>(l.innerText||'').slice(0,100))
            })));
          }
        }
        results.push(item);
      }
    }
  }
  console.log(JSON.stringify(results,null,2));
} finally { await browser.close(); }
