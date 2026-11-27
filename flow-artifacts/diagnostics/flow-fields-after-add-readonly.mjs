import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');
const safe=v=>{try{const u=new URL(v);return `${u.origin}${u.pathname}`}catch{return '[unavailable]'}};
try{const out=[];for(const [pi,page] of browser.contexts()[0].pages().entries())for(const [fi,frame] of page.frames().entries()){
 if(!safe(frame.url()).includes('make.powerautomate.com'))continue;
 const controls=await frame.locator('input,textarea,[role="textbox"],[role="searchbox"],[contenteditable="true"]').evaluateAll(els=>els.map(el=>{const s=getComputedStyle(el),r=el.getBoundingClientRect();return{tag:el.tagName.toLowerCase(),role:el.getAttribute('role'),type:el.getAttribute('type'),ariaLabel:el.getAttribute('aria-label'),ariaLabelledBy:el.getAttribute('aria-labelledby'),placeholder:el.getAttribute('placeholder'),title:el.getAttribute('title'),disabled:el.disabled===true,readOnly:el.readOnly===true,display:s.display,visibility:s.visibility,opacity:s.opacity,bounds:{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}}}).filter(x=>x.bounds.w>0&&x.bounds.h>0));
 out.push({pi,fi,url:safe(frame.url()),controls});
}console.log(JSON.stringify(out,null,2))}finally{await browser.close()}
