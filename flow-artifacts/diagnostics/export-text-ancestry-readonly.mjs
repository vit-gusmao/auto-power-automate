import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');
const safeUrl=v=>{try{const u=new URL(v);return `${u.origin}${u.pathname}`}catch{return '[unavailable]'}};
try {
 const out=[];
 for(const [pi,page] of browser.contexts()[0].pages().entries()) for(const [fi,frame] of page.frames().entries()) {
  const loc=frame.getByText('Export'); const count=await loc.count();
  if(count) for(let i=0;i<Math.min(count,10);i++) out.push({pi,fi,frameName:frame.name()||'',url:safeUrl(frame.url()),candidateIndex:i,count,candidate:await loc.nth(i).evaluate(el=>{
   const meta=n=>{const s=getComputedStyle(n),r=n.getBoundingClientRect();return {tag:n.tagName.toLowerCase(),role:n.getAttribute('role'),ariaLabel:n.getAttribute('aria-label'),title:n.getAttribute('title'),tabindex:n.getAttribute('tabindex'),text:(n.innerText||'').trim().slice(0,100),disabled:n.disabled===true||n.getAttribute('aria-disabled')==='true',display:s.display,visibility:s.visibility,opacity:s.opacity,pointerEvents:s.pointerEvents,bounds:{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}};};
   const ancestors=[];for(let n=el,d=0;n&&d<8;n=n.parentElement,d++)ancestors.push(meta(n));return {self:meta(el),ancestors};
  })});
 }
 console.log(JSON.stringify(out,null,2));
}finally{await browser.close()}
