import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
const result=[];
try {
 for(const [ci,c] of browser.contexts().entries()) for(const [pi,p] of c.pages().entries()) for(const [fi,f] of p.frames().entries()) {
  const row={contextIndex:ci,pageIndex:pi,frameIndex:fi,frameName:f.name()||'',framePath:(()=>{try{const u=new URL(f.url());return u.origin+u.pathname}catch{return '[unavailable]'}})()};
  const labels=f.getByLabel('URI'); row.labelURIcount=await labels.count().catch(e=>{row.labelError=String(e).slice(0,200);return -1}); row.labelCandidates=[];
  for(let i=0;i<Math.min(row.labelURIcount,10);i++) row.labelCandidates.push(await labels.nth(i).evaluate(el=>{const s=getComputedStyle(el),r=el.getBoundingClientRect();return {tag:el.tagName.toLowerCase(),type:el.getAttribute('type'),role:el.getAttribute('role'),ariaLabel:el.getAttribute('aria-label'),placeholder:el.getAttribute('placeholder'),contentEditable:el.getAttribute('contenteditable'),readOnly:el.hasAttribute('readonly'),disabled:el.hasAttribute('disabled'),display:s.display,visibility:s.visibility,opacity:s.opacity,bounds:{x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)},labels:Array.from(el.labels||[]).map(x=>x.innerText.trim().slice(0,100))}}).catch(e=>({metadataError:String(e).slice(0,160)})));
  result.push(row);
 }
 console.log(JSON.stringify(result,null,2));
} finally { await browser.close(); }
