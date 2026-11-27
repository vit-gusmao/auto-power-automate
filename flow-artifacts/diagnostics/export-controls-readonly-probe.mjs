import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');
const safeUrl=v=>{try{const u=new URL(v);return `${u.origin}${u.pathname}`}catch{return '[unavailable]'}};
try {
 const out=[];
 for(const [pi,page] of browser.contexts()[0].pages().entries()) for(const [fi,frame] of page.frames().entries()) {
  const e={pi,fi,frameName:frame.name()||'',url:safeUrl(frame.url()),textExportCount:0,controls:[]};
  try{e.textExportCount=await frame.getByText('Export').count()}catch{}
  try{
   e.controls=await frame.locator('button,a,[role],[tabindex],pa-button').evaluateAll(els=>els.map(el=>{
    const s=getComputedStyle(el),r=el.getBoundingClientRect();
    return {tag:el.tagName.toLowerCase(),role:el.getAttribute('role'),ariaLabel:el.getAttribute('aria-label'),title:el.getAttribute('title'),text:(el.innerText||'').trim().slice(0,90),disabled:el.disabled===true||el.getAttribute('aria-disabled')==='true',display:s.display,visibility:s.visibility,opacity:s.opacity,pointerEvents:s.pointerEvents,bounds:{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}};
   }).filter(x=>/export/i.test([x.text,x.ariaLabel,x.title].join(' '))));
  }catch(err){e.error=String(err).slice(0,120)}
  if(e.textExportCount||e.controls.length||e.error){e.controls=e.controls.slice(0,30);out.push(e)}
 }
 console.log(JSON.stringify(out,null,2));
}finally{await browser.close()}
