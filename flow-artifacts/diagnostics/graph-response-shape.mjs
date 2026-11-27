import { chromium } from '../../mcp-playwright/node_modules/playwright/index.mjs';
const b=await chromium.connectOverCDP('http://127.0.0.1:9222');
const summaries=[];
try {
 for(const [ci,c] of b.contexts().entries()) for(const [pi,p] of c.pages().entries()) for(const [fi,f] of p.frames().entries()) {
  const candidates=await f.locator('pre,code,textarea,[role="code"]').evaluateAll(els=>els.map((el,index)=>({index,tag:el.tagName.toLowerCase(),role:el.getAttribute('role'),text:el.innerText||el.value||''})).filter(x=>x.text.includes('"statusCode"')&&x.text.includes('"headers"')));
  for(const cnd of candidates) {
   let obj; try{obj=JSON.parse(cnd.text)}catch{continue}
   const body=obj.body;
   const result={context:ci,page:pi,frame:fi,frameName:f.name()||'',candidateIndex:cnd.index,candidateTag:cnd.tag,statusCode:obj.statusCode??null,topKeys:Object.keys(obj),headerKeys:obj.headers&&typeof obj.headers==='object'?Object.keys(obj.headers):[],immutableIdPreferenceApplied:Object.entries(obj.headers||{}).some(([k,v])=>k.toLowerCase()==='preference-applied'&&String(v).includes('IdType=ImmutableId'))};
   if(body&&typeof body==='object'){result.bodyKeys=Object.keys(body);if(Array.isArray(body.value)){result.valueCount=body.value.length;result.firstValueKeys=body.value[0]&&typeof body.value[0]==='object'?Object.keys(body.value[0]):[];result.firstValueIdType=body.value[0]?.id===undefined?'absent':typeof body.value[0].id;result.firstValueIdLength=typeof body.value[0]?.id==='string'?body.value[0].id.length:null;}else result.bodyValueType=Array.isArray(body.value)?'array':typeof body.value;}
   summaries.push(result);
  }
 }
 console.log(JSON.stringify(summaries,null,2));
} finally{await b.close()}
