import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');
try{for(const page of browser.contexts()[0].pages())for(const frame of page.frames())if(frame.url().includes('make.powerautomate.com/environments/')){
 const dialogs=await frame.getByRole('dialog').evaluateAll(ds=>ds.map(d=>({radios:[...d.querySelectorAll('input[type=radio]')].map(x=>({label:x.getAttribute('aria-label'),checked:x.checked,disabled:x.disabled})),buttons:[...d.querySelectorAll('button')].map(x=>({name:(x.getAttribute('aria-label')||x.innerText||'').trim(),disabled:x.disabled||x.getAttribute('aria-disabled')==='true'}))})));
 console.log(JSON.stringify(dialogs,null,2));
 }}finally{await browser.close()}
