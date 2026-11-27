import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const b=await chromium.connectOverCDP('http://127.0.0.1:9222');const out=[];
try{for(const [ci,c] of b.contexts().entries())for(const [pi,p] of c.pages().entries())for(const [fi,f] of p.frames().entries()){
const row={context:ci,page:pi,frame:fi,name:f.name()||''};
for(const [key,loc] of [['headings',f.locator('h1,h2,h3,[role=heading]')],['rawOutputs',f.getByText('Show raw outputs',{exact:true})],['outputsText',f.getByText('OUTPUTS',{exact:true})]]){const n=await loc.count().catch(()=>0);row[key]=[];for(let i=0;i<Math.min(n,10);i++)row[key].push(await loc.nth(i).evaluate(el=>{const s=getComputedStyle(el),r=el.getBoundingClientRect();return{tag:el.tagName.toLowerCase(),role:el.getAttribute('role'),text:(el.innerText||'').trim().slice(0,100),ariaLabel:el.getAttribute('aria-label'),display:s.display,visibility:s.visibility,bounds:{x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}}}).catch(()=>null));}
out.push(row);
}console.log(JSON.stringify(out,null,2));}finally{await b.close()}
