import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');
const safeUrl=v=>{try{const u=new URL(v);return `${u.origin}${u.pathname}`}catch{return '[unavailable]'}};
try{
 const out=[];
 for(const [pi,page] of browser.contexts()[0].pages().entries()) for(const [fi,frame] of page.frames().entries()){
  const item={pi,fi,frameName:frame.name()||'',url:safeUrl(frame.url()),exactTextboxCount:0,candidates:[]};
  try{item.exactTextboxCount=await frame.getByRole('textbox',{name:'Search for an action or connector',exact:true}).count()}catch{}
  try{
   item.candidates=await frame.locator('input,textarea,[role="textbox"],[contenteditable="true"]').evaluateAll(els=>els.map(el=>{
    const s=getComputedStyle(el),r=el.getBoundingClientRect();
    return {tag:el.tagName.toLowerCase(),role:el.getAttribute('role'),type:el.getAttribute('type'),ariaLabel:el.getAttribute('aria-label'),ariaLabelledBy:el.getAttribute('aria-labelledby'),placeholder:el.getAttribute('placeholder'),title:el.getAttribute('title'),disabled:el.disabled===true,readonly:el.readOnly===true,display:s.display,visibility:s.visibility,opacity:s.opacity,bounds:{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}};
   }).filter(x=>/action|connector|search/i.test([x.ariaLabel,x.ariaLabelledBy,x.placeholder,x.title].join(' '))));
  }catch{}
  if(item.exactTextboxCount||item.candidates.length)out.push(item);
 }
 console.log(JSON.stringify(out,null,2));
}finally{await browser.close()}
