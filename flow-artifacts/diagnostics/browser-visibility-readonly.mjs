import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const b=await chromium.connectOverCDP('http://127.0.0.1:9222');
try{
 for(const [ci,c] of b.contexts().entries()) for(const [pi,p] of c.pages().entries()){
  let path='/'; try{path=new URL(p.url()).pathname;}catch{}
  let state=null; try{const s=await c.newCDPSession(p);const x=await s.send('Browser.getWindowForTarget');state={windowId:x.windowId,bounds:x.bounds};await s.detach();}catch{}
  const vis=await p.evaluate(()=>({visibilityState:document.visibilityState,hidden:document.hidden,hasFocus:document.hasFocus(),viewport:{width:innerWidth,height:innerHeight}})).catch(()=>null);
  console.log(JSON.stringify({context:ci,page:pi,path,vis,state}));
 }
} finally {await b.close();}
