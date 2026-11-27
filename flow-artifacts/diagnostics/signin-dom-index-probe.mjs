import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
const safeUrl = v => { try { const u = new URL(v); return `${u.origin}${u.pathname}`; } catch { return '[unavailable]'; } };
const out=[];
try {
 for(const [ci,c] of browser.contexts().entries()) for(const [pi,p] of c.pages().entries()) for(const [fi,f] of p.frames().entries()) {
  const buttons=f.locator('button,a,input,textarea,select,option,[role],[tabindex]');
  const n=await buttons.count().catch(()=>0); let signIndexes=[];
  for(let i=0;i<n;i++) { const m=await buttons.nth(i).evaluate(el=>({tag:el.tagName.toLowerCase(),role:el.getAttribute('role'),ariaLabel:el.getAttribute('aria-label'),text:(el.innerText||'').trim().slice(0,100)})).catch(()=>null); if(m&&(m.ariaLabel==='Sign in to connector'||(m.tag==='button'&&m.text==='Sign in'))) signIndexes.push({index:i,...m}); }
  const fieldLoc=f.locator('input,textarea,select'); const fc=await fieldLoc.count().catch(()=>0); const fields=[];
  for(let i=0;i<Math.min(fc,30);i++) fields.push(await fieldLoc.nth(i).evaluate(el=>({tag:el.tagName.toLowerCase(),type:el.getAttribute('type'),role:el.getAttribute('role'),ariaLabel:el.getAttribute('aria-label'),placeholder:el.getAttribute('placeholder'),required:el.hasAttribute('required'),empty:el.getAttribute('type')!=='password' && ('value' in el) ? String(el.value).length===0 : null,disabled:el.hasAttribute('disabled'),readonly:el.hasAttribute('readonly'),labels:Array.from(el.labels||[]).map(l=>(l.innerText||'').trim().slice(0,100))})).catch(()=>({error:'metadata unavailable'})));
  out.push({contextIndex:ci,pageIndex:pi,frameIndex:fi,frameName:f.name()||'',url:safeUrl(f.url()),defaultSelectorTotal:n,signInRawIndexes:signIndexes,fields});
 }
 console.log(JSON.stringify(out,null,2));
} finally { await browser.close(); }
