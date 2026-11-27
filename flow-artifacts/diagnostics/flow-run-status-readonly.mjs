import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');
try{for(const page of browser.contexts()[0].pages())for(const frame of page.frames())if(frame.url().includes('make.powerautomate.com/environments/')){
 const status=await frame.evaluate(()=>document.body.innerText.split(/\n+/).map(x=>x.trim()).filter(x=>/run|succeed|success|fail|error|test|started/i.test(x)).slice(0,40));
 const dlg=await frame.getByRole('dialog').count().catch(()=>-1);
 console.log(JSON.stringify({url:new URL(frame.url()).pathname,dialogCount:dlg,status}));
 }}finally{await browser.close()}
