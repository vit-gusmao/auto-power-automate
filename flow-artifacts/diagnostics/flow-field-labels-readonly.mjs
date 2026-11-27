import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');
try {for(const page of browser.contexts()[0].pages())for(const frame of page.frames())if(new URL(frame.url()).hostname==='make.powerautomate.com'){
 const items=await frame.locator('[role="textbox"],input,textarea').evaluateAll(els=>els.map(el=>{const r=el.getBoundingClientRect();return{tag:el.tagName.toLowerCase(),role:el.getAttribute('role'),ariaLabel:el.getAttribute('aria-label'),ariaLabelledBy:el.getAttribute('aria-labelledby'),title:el.getAttribute('title'),placeholder:el.getAttribute('placeholder'),labels:[...(el.labels||[])].map(x=>x.innerText.trim()),parentText:(el.parentElement?.innerText||'').trim().slice(0,160),grandparentText:(el.parentElement?.parentElement?.innerText||'').trim().slice(0,200),bounds:{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}}}));
 console.log(JSON.stringify(items,null,2));
 }} finally {await browser.close()}
