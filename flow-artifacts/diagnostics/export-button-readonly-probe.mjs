import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
const safeUrl = value => { try { const u = new URL(value); return `${u.origin}${u.pathname}`; } catch { return '[unavailable]'; } };
try {
  const result = [];
  for (const [ci, context] of browser.contexts().entries()) {
    for (const [pi, page] of context.pages().entries()) {
      for (const [fi, frame] of page.frames().entries()) {
        const item = {ci, pi, fi, frameName: frame.name() || '', url: safeUrl(frame.url()), exactRoleExportCount: 0, exportCandidates: []};
        try {
          const loc = frame.getByRole('button', {name:'Export', exact:true});
          item.exactRoleExportCount = await loc.count();
          for (let i=0;i<Math.min(item.exactRoleExportCount,10);i++) item.exportCandidates.push(await loc.nth(i).evaluate(el=>{
            const s=getComputedStyle(el), r=el.getBoundingClientRect();
            const ancestors=[]; let n=el.parentElement;
            for(let d=0;n&&d<5;d++,n=n.parentElement){const c=getComputedStyle(n);ancestors.push({tag:n.tagName.toLowerCase(),role:n.getAttribute('role'),ariaHidden:n.getAttribute('aria-hidden'),display:c.display,visibility:c.visibility,opacity:c.opacity});}
            return {tag:el.tagName.toLowerCase(),role:el.getAttribute('role'),ariaLabel:el.getAttribute('aria-label'),text:(el.innerText||'').slice(0,100),disabled:el.disabled===true||el.getAttribute('aria-disabled')==='true',display:s.display,visibility:s.visibility,opacity:s.opacity,pointerEvents:s.pointerEvents,bounds:{x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)},ancestors};
          }));
        } catch(e){item.error=String(e).slice(0,160);}
        result.push(item);
      }
    }
  }
  console.log(JSON.stringify(result,null,2));
} finally { await browser.close(); }
