import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');
try{for(const page of browser.contexts()[0].pages())for(const frame of page.frames())if(frame.url().includes('make.powerautomate.com/environments/')){
 const ds=await frame.getByRole('dialog').evaluateAll(es=>es.map(e=>({text:(e.innerText||'').slice(0,1200),controls:[...e.querySelectorAll('button,[role=button],input[type=radio],[role=radio]')].map(x=>({tag:x.tagName.toLowerCase(),role:x.getAttribute('role'),name:(x.getAttribute('aria-label')||x.innerText||'').trim().slice(0,120),checked:x.getAttribute('aria-checked'),disabled:x.disabled===true||x.getAttribute('aria-disabled')==='true'}))})));
 if(ds.length)console.log(JSON.stringify(ds,null,2));
 }}finally{await browser.close()}
