import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const browser=await chromium.connectOverCDP('http://127.0.0.1:9222');
const clean=v=>{try{const u=new URL(v);return `${u.origin}${u.pathname}`}catch{return '[unavailable]'}};
try{const out=[];for(const [pi,page] of browser.contexts()[0].pages().entries())for(const [fi,frame] of page.frames().entries()){
 const x={pi,fi,frameName:frame.name()||'',url:clean(frame.url()),exactTextCount:0,exactButtonCount:0,candidates:[]};
 try{x.exactTextCount=await frame.getByText('Get file content using path',{exact:true}).count()}catch{}
 try{x.exactButtonCount=await frame.getByRole('button',{name:'Get file content using path',exact:true}).count()}catch{}
 try{const loc=frame.getByText('Get file content using path',{exact:true});for(let i=0;i<Math.min(await loc.count(),10);i++)x.candidates.push(await loc.nth(i).evaluate(el=>{const s=getComputedStyle(el),r=el.getBoundingClientRect(),a=[];for(let n=el,d=0;n&&d<5;n=n.parentElement,d++)a.push({tag:n.tagName.toLowerCase(),role:n.getAttribute('role'),ariaLabel:n.getAttribute('aria-label'),title:n.getAttribute('title'),text:(n.innerText||'').trim().slice(0,80),display:getComputedStyle(n).display,visibility:getComputedStyle(n).visibility,bounds:(()=>{const b=n.getBoundingClientRect();return{x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}})()});return{tag:el.tagName.toLowerCase(),role:el.getAttribute('role'),ariaLabel:el.getAttribute('aria-label'),text:(el.innerText||'').trim(),display:s.display,visibility:s.visibility,opacity:s.opacity,bounds:{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)},ancestors:a}}))}catch{}
 if(x.exactTextCount||x.exactButtonCount||x.candidates.length)out.push(x);
}console.log(JSON.stringify(out,null,2))}finally{await browser.close()}
