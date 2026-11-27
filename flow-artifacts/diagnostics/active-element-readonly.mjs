import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');
try{for(const page of browser.contexts()[0].pages())for(const frame of page.frames())if(frame.url().includes('make.powerautomate.com/environments/')){
 const active=await frame.evaluate(()=>{const e=document.activeElement;if(!e)return null;const r=e.getBoundingClientRect();return{tag:e.tagName.toLowerCase(),role:e.getAttribute('role'),type:e.getAttribute('type'),ariaLabel:e.getAttribute('aria-label'),text:(e.innerText||'').trim().slice(0,120),disabled:e.disabled===true||e.getAttribute('aria-disabled')==='true',bounds:{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)},insideDialog:!!e.closest('[role=dialog]'),dialogText:(e.closest('[role=dialog]')?.innerText||'').slice(0,250)}});
 console.log(JSON.stringify(active));
 }}finally{await browser.close()}
