import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');
try{for(const page of browser.contexts()[0].pages())for(const frame of page.frames())if(frame.url().includes('make.powerautomate.com/environments/')){
 const data=await frame.getByRole('dialog').evaluateAll(ds=>ds.map(d=>({text:(d.innerText||'').slice(0,1000),buttons:[...d.querySelectorAll('button')].map(b=>({name:(b.getAttribute('aria-label')||b.innerText||'').trim().slice(0,120),disabled:b.disabled||b.getAttribute('aria-disabled')==='true'}))})));
 if(data.length)console.log(JSON.stringify(data,null,2));
 }}finally{await browser.close()}
