import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const b=await chromium.connectOverCDP('http://127.0.0.1:9222');
try{const p=b.contexts()[0].pages()[1];const f=p.mainFrame();const l=f.getByText('statusCode',{exact:false});const d=await l.first().evaluate(el=>{let n=el;for(let i=0;i<5&&n.parentElement;i++)n=n.parentElement;const s=n.textContent||'';return{length:s.length,firstCodes:Array.from(s.slice(0,30)).map(ch=>ch.charCodeAt(0)),lastCodes:Array.from(s.slice(-20)).map(ch=>ch.charCodeAt(0))}});console.log(JSON.stringify(d))}finally{await b.close()}
