import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');const out=[];
try { for(const [ci,c] of browser.contexts().entries()) for(const [pi,p] of c.pages().entries()) for(const [fi,f] of p.frames().entries()) {
 const loc=f.getByRole('textbox');const count=await loc.count().catch(()=>0);const boxes=[];
 for(let i=0;i<count;i++) boxes.push({index:i,aria:await loc.nth(i).ariaSnapshot().catch(()=>''),meta:await loc.nth(i).evaluate(el=>({tag:el.tagName.toLowerCase(),role:el.getAttribute('role'),ariaLabel:el.getAttribute('aria-label'),labelledBy:el.getAttribute('aria-labelledby'),describedBy:el.getAttribute('aria-describedby'),contentEditable:el.getAttribute('contenteditable'),bounds:(()=>{let r=el.getBoundingClientRect();return{x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}})()})).catch(()=>null)});
 out.push({contextIndex:ci,pageIndex:pi,frameIndex:fi,frameName:f.name()||'',textboxCount:count,boxes});
} console.log(JSON.stringify(out,null,2)); } finally {await browser.close();}
