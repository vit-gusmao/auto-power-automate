import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const flowId='00000000-0000-0000-0000-000000000000';
const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');
const out=[];
try {
  for (const [ci,ctx] of browser.contexts().entries()) for (const [pi,page] of ctx.pages().entries()) {
    const url=new URL(page.url());
    if (!url.pathname.includes(`/flows/${flowId}/runs`)) continue;
    for (const [fi,frame] of page.frames().entries()) {
      const links=frame.locator('a[href]'); const n=await links.count().catch(()=>0); const rows=[];
      for(let i=0;i<Math.min(n,80);i++) {
        const a=links.nth(i);
        const item=await a.evaluate(el=>({href:el.href, text:(el.innerText||'').trim().slice(0,100), aria:el.getAttribute('aria-label'), role:el.getAttribute('role')})).catch(()=>null);
        if(!item) continue;
        try { const u=new URL(item.href); if(u.pathname.includes(`/flows/${flowId}/runs/`)) rows.push({path:u.pathname,text:item.text,aria:item.aria,role:item.role}); } catch {}
      }
      out.push({context:ci,page:pi,frame:fi,frameName:frame.name()||'',pathname:url.pathname,runLinks:rows});
    }
  }
  console.log(JSON.stringify(out,null,2));
} finally { await browser.close(); }
