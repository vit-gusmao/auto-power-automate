import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');
const clean=u=>{try{const x=new URL(u);return `${x.origin}${x.pathname}`}catch{return '[unavailable]'}};
try{for(const page of browser.contexts()[0].pages())for(const frame of page.frames())if(clean(frame.url()).includes('make.powerautomate.com/environments/')){
 const dialogs=await frame.getByRole('dialog').count().catch(()=>-1);
 const headings=await frame.locator('h1,h2,h3,[role=heading]').evaluateAll(es=>es.filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility==='visible'}).map(e=>(e.innerText||'').trim().slice(0,100)));
 const buttons=await frame.locator('button,[role=button]').evaluateAll(es=>es.filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility==='visible'}).map(e=>({name:(e.getAttribute('aria-label')||e.innerText||'').trim().slice(0,100),disabled:e.disabled===true||e.getAttribute('aria-disabled')==='true'})).filter(x=>/test|run|cancel|manual/i.test(x.name)));
 console.log(JSON.stringify({url:clean(frame.url()),dialogs,headings,buttons},null,2));
 }}finally{await browser.close()}
