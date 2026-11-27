import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
const safeUrl = value => { try { const u = new URL(value); return `${u.origin}${u.pathname}`; } catch { return '[unavailable]'; } };
try {
  const result=[];
  for(const [pi,page] of browser.contexts()[0].pages().entries()) for(const [fi,frame] of page.frames().entries()) {
    const item={pi,fi,frameName:frame.name()||'',url:safeUrl(frame.url()),count:0,candidates:[]};
    try {
      const loc=frame.getByText('Export',{exact:true}); item.count=await loc.count();
      for(let i=0;i<Math.min(item.count,20);i++) item.candidates.push(await loc.nth(i).evaluate(el=>{
        const s=getComputedStyle(el),r=el.getBoundingClientRect(); const a=[]; let n=el;
        for(let d=0;n&&d<6;d++,n=n.parentElement){const c=getComputedStyle(n);a.push({tag:n.tagName.toLowerCase(),role:n.getAttribute('role'),ariaLabel:n.getAttribute('aria-label'),tabindex:n.getAttribute('tabindex'),title:n.getAttribute('title'),text:(n.innerText||'').trim().slice(0,70),display:c.display,visibility:c.visibility,opacity:c.opacity,pointerEvents:c.pointerEvents,disabled:n.disabled===true||n.getAttribute('aria-disabled')==='true',bounds:(()=>{const b=n.getBoundingClientRect();return{x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}})()});}
        return {tag:el.tagName.toLowerCase(),role:el.getAttribute('role'),text:(el.innerText||'').trim().slice(0,70),display:s.display,visibility:s.visibility,opacity:s.opacity,pointerEvents:s.pointerEvents,bounds:{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)},ancestors:a};
      }));
    } catch(e){item.error=String(e).slice(0,160);}
    result.push(item);
  }
  console.log(JSON.stringify(result.filter(x=>x.count||x.error),null,2));
} finally { await browser.close(); }
