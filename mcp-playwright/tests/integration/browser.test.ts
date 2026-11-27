import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { createInterface } from 'node:readline';
import { inflateSync } from 'node:zlib';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { chromium } from 'playwright';

const chromePath = process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const compiledDir=process.env.MCP_BUILD_DIR??'dist';

function paeth(a:number,b:number,c:number):number{
  const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);
  return pa<=pb&&pa<=pc?a:pb<=pc?b:c;
}

function pngPixel(png:Buffer,x:number,y:number):number[]{
  assert.deepEqual(png.subarray(0,8),Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
  let offset=8,width=0,height=0,bitDepth=0,colorType=0,interlace=0;
  const idat:Buffer[]=[];
  while(offset<png.length){
    const length=png.readUInt32BE(offset),type=png.toString('ascii',offset+4,offset+8),data=png.subarray(offset+8,offset+8+length);
    if(type==='IHDR'){width=data.readUInt32BE(0);height=data.readUInt32BE(4);bitDepth=data[8]!;colorType=data[9]!;interlace=data[12]!;}
    if(type==='IDAT')idat.push(data);
    offset+=12+length;
    if(type==='IEND')break;
  }
  assert.equal(bitDepth,8,'fixture screenshot PNG must use eight-bit channels');
  assert.ok(colorType===2||colorType===6,`unsupported screenshot PNG color type ${colorType}`);
  assert.equal(interlace,0,'fixture screenshot PNG must be non-interlaced');
  assert.ok(x>=0&&x<width&&y>=0&&y<height,'pixel sample must lie in the PNG');
  const channels=colorType===6?4:3,stride=width*channels,raw=inflateSync(Buffer.concat(idat)),pixels=Buffer.alloc(height*stride);
  for(let rowIndex=0;rowIndex<height;rowIndex++){
    const source=rowIndex*(stride+1),filter=raw[source]!,target=rowIndex*stride,previous=target-stride;
    for(let col=0;col<stride;col++){
      const rawValue=raw[source+1+col]!,left=col>=channels?pixels[target+col-channels]!:0;
      const up=rowIndex>0?pixels[previous+col]!:0,upperLeft=rowIndex>0&&col>=channels?pixels[previous+col-channels]!:0;
      const predictor=filter===0?0:filter===1?left:filter===2?up:filter===3?Math.floor((left+up)/2):filter===4?paeth(left,up,upperLeft):undefined;
      assert.notEqual(predictor,undefined,`unsupported PNG filter ${filter}`);
      pixels[target+col]=(rawValue+predictor!)&255;
    }
  }
  const start=y*stride+x*channels;
  return channels===4?[pixels[start]!,pixels[start+1]!,pixels[start+2]!,pixels[start+3]!]:[pixels[start]!,pixels[start+1]!,pixels[start+2]!,255];
}

test('isolated Chrome CDP + MCP browser fixture covers tool actions and redaction', { timeout: 60000 }, async t => {
  const note=(stage:string)=>process.stderr.write(`[fixture-test] ${stage}\n`);
  note(`server build directory: ${compiledDir}`);
  const hangingFontResponses=new Set<any>();
  let resolveFontRequest!:()=>void;
  const fontRequestStarted=new Promise<void>(resolveStart=>{resolveFontRequest=resolveStart;});
  const fixture = createServer((req,res) => {
    if (req.url === '/frame') { res.setHeader('content-type','text/html'); res.end('<label for="frame-upload">Frame fixture file</label><input id="frame-upload" type="file"><input id="hidden-frame-upload" type="file" style="display:none"><button>Inside frame</button>'); return; }
    if (req.url === '/many-visible') { res.setHeader('content-type','text/html'); res.end(`<!doctype html><title>Many controls</title>${Array.from({length:360},(_,i)=>`<button aria-label="Visible ${i}">Visible ${i}</button>`).join('')}`); return; }
    if (req.url === '/priority') { res.setHeader('content-type','text/html'); res.end(`<!doctype html><title>Priority controls</title>${Array.from({length:360},(_,i)=>`<button style="position:absolute;top:2000px" aria-label="Offscreen ${i}">Offscreen ${i}</button>`).join('')}<section role="dialog" aria-label="Active parameter pane"><label for="priority-field">Priority field</label><input id="priority-field"></section>`); return; }
    if (req.url === '/font-hold.woff2') { res.writeHead(200,{'content-type':'font/woff2','cache-control':'no-store'});res.flushHeaders();hangingFontResponses.add(res);resolveFontRequest();res.on('close',()=>hangingFontResponses.delete(res));return; }
    if (req.url === '/favicon.ico') { res.statusCode=204; res.end(); return; }
    res.setHeader('content-type','text/html');
    res.end(`<!doctype html><title>Fixture Page</title><style>
      @font-face{font-family:NeverSettles;src:url('/font-hold.woff2') format('woff2')}
      html,body{font-family:NeverSettles,sans-serif}
      #password{position:fixed;left:45px;top:5px;width:120px;height:24px;z-index:100000;background:#00ff00}
      #sensitive-proof{position:fixed;left:5px;top:5px;width:25px;height:25px;z-index:100001;background:#00ff00;color:#00ff00;font-family:Arial}
    </style><h1>Local fixture</h1>
      <div id="sensitive-proof" data-sensitive="true">MASK_SENTINEL</div>
      <div style="display:none" aria-hidden="true">${Array.from({length:370},(_,i)=>`<button aria-label="Hidden noise ${i}">Hidden noise ${i}</button>`).join('')}</div>
      <canvas id="visual-export" width="320" height="100" style="position:fixed;top:0;left:0;z-index:9999"></canvas><script>const cv=document.getElementById('visual-export'),cx=cv.getContext('2d');cx.fillStyle='#1769aa';cx.fillRect(0,0,320,100);cx.fillStyle='white';cx.font='20px sans-serif';cx.fillText('Export visual action',24,60);cv.addEventListener('click',()=>document.getElementById('status').textContent='canvas-export-clicked');</script>
      <label for="name">Full name</label><input id="name" type="text">
      <label for="password">Password</label><input id="password" type="password" aria-label="Password">
      <label for="category">Category</label><select id="category"><option>Alpha</option><option>Beta</option></select>
      <label for="upload">Fixture file</label><input id="upload" type="file">
      <div role="textbox" aria-label="Request URI wrapper"><p>Enter request URI</p><div id="uri-editor" contenteditable="true"></div></div>
      <div role="textbox" aria-label="Read only URI shell"><span>read only value</span></div>
      <div role="textbox" aria-label="Multiple URI editors"><div contenteditable="true"></div><p contenteditable="true"></p></div>
      <div role="textbox" aria-label="Password shell"><input type="password" aria-label="Nested password" value="NESTED_PASSWORD_SENTINEL"></div>
      <input aria-label="Repeated field" oninput="document.getElementById('status').textContent='first:'+this.value">
      <input aria-label="Repeated field" oninput="document.getElementById('status').textContent='second:'+this.value">
      <a aria-label="Accessible link name" href="#" onclick="document.getElementById('status').textContent='anchor-activated';return false">Visible link text differs</a>
      <button id="save" onclick="document.getElementById('status').textContent='Saved'">Save</button>
      <div role="listitem" aria-label="Manual trigger option"><div id="manual-header">Manually trigger a flow</div><div id="manual-action" onclick="document.getElementById('status').textContent='manual-action-selected'"><span>Manually trigger a flow</span></div><input type="password" aria-label="Scoped password" value="SCOPED_SECRET_SENTINEL"></div>
      <section role="region" aria-label="Large scope">${Array.from({length:205},(_,i)=>`<span>visible item ${i}</span>`).join('')}</section>
      <button id="open" onclick="confirm('synthetic dialog')">Open dialog</button>
      <input type="submit" value="Fixture Next">
      <svg aria-label="Fixture vector" role="img" tabindex="0"><a role="link" aria-label="Vector link" href="#vector"><text>vector</text></a></svg>
      <button>Duplicate</button><button>Duplicate</button>
      <div id="status" role="status">Ready</div>
      <span id="late-label">Late accessible name</span><input id="late-input" aria-labelledby="late-label">
      <input id="late-search" type="search" aria-label="Late search">
      <label for="late-editor">Late editable</label><div id="late-editor" contenteditable="true"></div>
      <label for="hidden-upload">Hidden fixture file</label><input id="hidden-upload" type="file" style="display:none">
      <iframe name="fixture-frame" title="Fixture frame" src="/frame"></iframe>`);
  });
  await new Promise<void>(resolveListen => fixture.listen(0,'127.0.0.1',resolveListen));
  const fixturePort=(fixture.address() as any).port as number;
  const portServer=createNetServer(); await new Promise<void>(r=>portServer.listen(0,'127.0.0.1',r)); const cdpPort=(portServer.address() as any).port as number; await new Promise<void>(r=>portServer.close(()=>r()));
  const profile=await mkdtemp(join(tmpdir(),'playwright-mcp-fixture-'));
  const secret='TEST_SENTINEL_DO_NOT_LEAK_4f2a';
  process.env.POWER_AUTOMATE_LOGIN_PASSWORD=secret;
  const chrome=spawn(chromePath,['--headless=new','--no-sandbox','--disable-gpu','--disable-sync','--no-first-run','--no-default-browser-check',`--remote-debugging-address=127.0.0.1`,`--remote-debugging-port=${cdpPort}`,`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore',windowsHide:true});
  let client:Client|undefined;
  try {
    let browserReady=false;
    for(let i=0;i<80;i++){browserReady=await fetch(`http://127.0.0.1:${cdpPort}/json/version`).then(r=>r.ok).catch(()=>false);if(browserReady)break;await new Promise(r=>setTimeout(r,250));}
    assert.equal(browserReady,true,'fixture Chrome did not expose CDP');
    note('fixture Chrome ready');
    const directBrowser=await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    const directPage=directBrowser.contexts()[0]?.pages()[0]; assert.ok(directPage);
    await directPage.setContent('<button aria-label="Bound node">Visible text</button>');
    const directMarkers=await directPage.locator('body *').evaluateAll((nodes,markerBase)=>nodes.map((el,index)=>{const marker=`${markerBase}${index}`;el.setAttribute('data-power-automate-mcp-ref',marker);return marker;}),'fixture-arg-ok:');
    assert.equal(directMarkers[0],'fixture-arg-ok:0');
    await directBrowser.close();
    client=new Client({name:'browser-fixture-test',version:'1.0.0'});
    const transport=new StdioClientTransport({command:process.execPath,args:[resolve(compiledDir,'src/index.js')],cwd:process.cwd(),stderr:'inherit',env:{...getDefaultEnvironment(),CDP_ENDPOINT:`http://127.0.0.1:${cdpPort}`,POWER_AUTOMATE_LOGIN_PASSWORD:secret,MCP_DEBUG_SNAPSHOT:'1'}});
    note('MCP connect start');
    await client.connect(transport);
    note('MCP connected');
    const call=async(name:string,args:any={})=>{note(`${name} start`);const r=await client!.callTool({name,arguments:args},undefined,{timeout:7000});note(`${name} done`);assert.notEqual(r.isError,true,`${name} returned error: ${JSON.stringify(r.content)}`);const txt=(r.content as any[]).find(x=>x.type==='text')?.text;return txt?JSON.parse(txt):r.content;};
    const nav=await call('browser_navigate',{url:`http://127.0.0.1:${fixturePort}/`}); assert.match(nav.title,/Fixture Page/);
    note('navigated fixture');
    await Promise.race([fontRequestStarted,new Promise<void>((_,reject)=>setTimeout(()=>reject(new Error('FIXTURE_FONT_REQUEST_NOT_STARTED')),3000))]);
    const diagnosticBrowser=await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    try{
      const livePage=diagnosticBrowser.contexts()[0]?.pages().find(page=>page.url().startsWith(`http://127.0.0.1:${fixturePort}/`));
      assert.ok(livePage,'font diagnostic must inspect the fixture page');
      const previousFlag=process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY;delete process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY;
      try{await assert.rejects(livePage.screenshot({type:'png',timeout:500,fullPage:false,scale:'css'}),/Timeout/i,'unresolved document.fonts.ready should hit the short screenshot timeout');}
      finally{if(previousFlag===undefined)delete process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY;else process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY=previousFlag;}
    }finally{await diagnosticBrowser.close();}
    note('unresolved font reproduced in pinned Playwright');
    const snap=await call('browser_snapshot'); const ref=(role:string,name:string)=>{const found=snap.refs.filter((x:any)=>x.role===role&&x.name===name);assert.equal(found.length,1,`${role}/${name} should resolve once`);return found[0].ref;};
    note('snapshot generated');
    assert.ok(snap.refs.some((x:any)=>x.role==='textbox'&&x.name==='Late accessible name'),'aria-labelledby name on a late input must be resolved');
    assert.ok(snap.refs.some((x:any)=>x.role==='searchbox'&&x.name==='Late search'),'late search input must remain discoverable');
    assert.ok(snap.refs.some((x:any)=>x.role==='textbox'&&x.name==='Late editable'),'late contenteditable must inherit its safe label');
    assert.ok(snap.refs.some((x:any)=>x.role==='button'&&x.name==='Hidden fixture file'),'named hidden file input must remain available for upload');
    assert.ok(snap.rawCandidateCount>350&&snap.eligibleCount>=snap.returnedCount&&snap.returnedCount<=350);
    assert.equal(snap.truncated,false,'hidden early noise must not trigger a false truncation result');
    const lateEditor=snap.refs.find((x:any)=>x.role==='textbox'&&x.name==='Late editable'); assert.ok(lateEditor);
    await call('browser_type',{target:lateEditor.ref,text:'late-editable-works'});
    const afterLateType=await call('browser_snapshot');
    assert.ok(afterLateType.refs.some((x:any)=>x.role==='textbox'&&x.name==='Late editable'));
    assert.doesNotMatch(JSON.stringify(afterLateType),/late-editable-works/,'editable contents must not be copied into the snapshot');
    const afterLateEditor=afterLateType.refs.find((x:any)=>x.role==='textbox'&&x.name==='Late editable');
    assert.ok((await call('browser_evaluate',{operation:'visible_text',target:afterLateEditor.ref,maxChars:100})).text.includes('late-editable-works'),'the returned contenteditable ref must remain operable');
    const many=await call('browser_navigate',{url:`http://127.0.0.1:${fixturePort}/many-visible`}); assert.equal(many.title,'Many controls');
    const manySnap=await call('browser_snapshot'); assert.equal(manySnap.returnedCount,350); assert.equal(manySnap.eligibleCount,360); assert.equal(manySnap.truncated,true);
    const priority=await call('browser_navigate',{url:`http://127.0.0.1:${fixturePort}/priority`}); assert.equal(priority.title,'Priority controls');
    const prioritySnap=await call('browser_snapshot'); const priorityIndex=prioritySnap.refs.findIndex((x:any)=>x.name==='Priority field'),offscreenIndex=prioritySnap.refs.findIndex((x:any)=>String(x.name).startsWith('Offscreen ')); assert.ok(priorityIndex>=0&&priorityIndex<offscreenIndex,'active in-viewport dialog field must precede off-viewport controls'); assert.equal(prioritySnap.truncated,true);
    const returnFixture=await call('browser_navigate',{url:`http://127.0.0.1:${fixturePort}/`}); assert.match(returnFixture.title,/Fixture Page/);
    const initialSnap=await call('browser_snapshot');
    assert.ok(initialSnap.refs.some((x:any)=>x.role==='button'&&x.name==='Fixture Next'));
    assert.ok(initialSnap.refs.some((x:any)=>x.role==='link'&&x.name==='Vector link'));
    assert.doesNotMatch(initialSnap.snapshot,/sentinel|password\s*:/i);
    await call('browser_fill_form',{fields:[{target:initialSnap.refs.find((x:any)=>x.role==='textbox'&&x.name==='Full name').ref,value:'Synthetic User'}]});
    note('form fill complete');
    let s=await call('browser_snapshot');
    const uriWrapper=s.refs.find((x:any)=>x.role==='textbox'&&x.name==='Request URI wrapper'); assert.ok(uriWrapper);
    const uri='https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$top=50';
    const uriFill=await client!.callTool({name:'browser_type',arguments:{target:uriWrapper.ref,text:uri}},undefined,{timeout:7000}); assert.notEqual(uriFill.isError,true,JSON.stringify(uriFill.content));
    const uriFillInfo=JSON.parse((uriFill.content as any[])[0].text); assert.equal(uriFillInfo.resolved,'descendant'); assert.equal(uriFillInfo.tag,'div');
    s=await call('browser_snapshot');
    const uriWrapperAfter=s.refs.find((x:any)=>x.role==='textbox'&&x.name==='Request URI wrapper'); assert.ok(uriWrapperAfter);
    const uriText=await call('browser_evaluate',{operation:'visible_text',target:uriWrapperAfter.ref,maxChars:1000}); assert.ok(uriText.text.includes(uri),'full URI must be entered in the contenteditable descendant');
    const readOnly=s.refs.find((x:any)=>x.role==='textbox'&&x.name==='Read only URI shell'); assert.ok(readOnly);
    const readOnlyFill=await client!.callTool({name:'browser_type',arguments:{target:readOnly.ref,text:'must-not-type'}},undefined,{timeout:7000}); assert.equal(readOnlyFill.isError,true);
    s=await call('browser_snapshot');
    const multiple=s.refs.find((x:any)=>x.role==='textbox'&&x.name==='Multiple URI editors'); assert.ok(multiple);
    const multipleFill=await client!.callTool({name:'browser_type',arguments:{target:multiple.ref,text:'must-not-type'}},undefined,{timeout:7000}); assert.equal(multipleFill.isError,true);
    s=await call('browser_snapshot'); assert.doesNotMatch(JSON.stringify(s),/NESTED_PASSWORD_SENTINEL/);
    const passwordShell=s.refs.find((x:any)=>x.role==='textbox'&&x.name==='Password shell'); assert.ok(passwordShell);
    const passwordShellFill=await client!.callTool({name:'browser_type',arguments:{target:passwordShell.ref,text:'MUST_NOT_LEAK'}},undefined,{timeout:7000}); assert.equal(passwordShellFill.isError,true);
    s=await call('browser_snapshot');
    const repeated=s.refs.filter((x:any)=>x.role==='textbox'&&x.name==='Repeated field'); assert.equal(repeated.length,2); assert.notEqual(repeated[0].ref,repeated[1].ref);
    await call('browser_type',{target:repeated[0].ref,text:'only-first'});
    assert.equal((await call('browser_wait_for',{text:'first:only-first',timeoutMs:1000})).status,'matched');
    s=await call('browser_snapshot');
    const observedLink=s.refs.find((x:any)=>x.role==='link'&&x.name==='Accessible link name'); assert.ok(observedLink);
    await call('browser_click',{target:observedLink.ref});
    assert.equal((await call('browser_wait_for',{text:'anchor-activated',timeoutMs:1000})).status,'matched');
    s=await call('browser_snapshot');
    const manualRoot=s.refs.find((x:any)=>x.role==='listitem'&&x.name==='Manual trigger option'); assert.ok(manualRoot);
    const scoped=await call('browser_snapshot',{scopeRef:manualRoot.ref});
    const manualNodes=scoped.refs.filter((x:any)=>x.name==='Manually trigger a flow');
    assert.ok(manualNodes.length>=2,'scoped snapshot must expose header and nested action text as distinct refs');
    const actionNode=scoped.refs.find((x:any)=>x.tag==='div'&&x.depth===1&&x.name==='Manually trigger a flow'&&scoped.refs.some((child:any)=>child.parentRef===x.ref&&child.tag==='span')); assert.ok(actionNode,'roleless action DIV should be available with geometry and tree metadata');
    assert.equal(typeof actionNode.bounds?.x,'number'); assert.equal(actionNode.parentTag,'div');
    assert.doesNotMatch(JSON.stringify(scoped),/SCOPED_SECRET_SENTINEL/);
    await call('browser_click',{target:actionNode.ref});
    assert.equal((await call('browser_wait_for',{text:'manual-action-selected',timeoutMs:1000})).status,'matched');
    const staleScope=await client!.callTool({name:'browser_snapshot',arguments:{scopeRef:manualRoot.ref}},undefined,{timeout:7000}); assert.equal(staleScope.isError,true,'scope root ref must be stale after scoped snapshot generation advances');
    s=await call('browser_snapshot');
    const largeRoot=s.refs.find((x:any)=>x.role==='region'&&x.name==='Large scope'); assert.ok(largeRoot);
    const bounded=await call('browser_snapshot',{scopeRef:largeRoot.ref}); assert.equal(bounded.truncated,true); assert.deepEqual(bounded.scopeSummary,{rawDescendantCount:205,returnedNodeCount:200,limit:200});
    assert.equal(bounded.refs.length,200);
    s=await call('browser_snapshot');
    await call('browser_select_option',{target:s.refs.find((x:any)=>x.role==='combobox'&&x.name==='Category').ref,label:'Beta'});
    s=await call('browser_snapshot');
    await call('browser_file_upload',{target:s.refs.find((x:any)=>x.name==='Fixture file').ref,path:resolve('fixtures/sample.txt')});
    note('upload complete');
    s=await call('browser_snapshot');
    await call('browser_click',{target:s.refs.find((x:any)=>x.role==='button'&&x.name==='Save').ref});
    s=await call('browser_snapshot');
    assert.equal((await call('browser_wait_for',{text:'Saved',timeoutMs:1000})).status,'matched');
    s=await call('browser_snapshot');
    const heading=s.refs.find((x:any)=>x.role==='heading'&&x.name==='Local fixture'); assert.ok(heading);
    const text=await call('browser_evaluate',{operation:'visible_text',target:heading.ref,maxChars:40}); assert.equal(text.text,'Local fixture');
    const frame=s.refs.find((x:any)=>x.role==='frame'&&x.name==='fixture-frame'); assert.ok(frame);
    const dsl=await call('browser_run_code',{steps:[{op:'frameLocator',frameRef:frame.ref},{op:'getByRole',role:'button',name:'Inside frame'},{op:'click'}]}); assert.equal(dsl.ok,true);
    note('frame DSL complete');
    s=await call('browser_snapshot');
    const uploadFrame=s.refs.find((x:any)=>x.role==='frame'&&x.name==='fixture-frame'); assert.ok(uploadFrame);
    const frameSnapshot=await call('browser_snapshot',{scopeRef:uploadFrame.ref});
    const frameButton=frameSnapshot.refs.find((x:any)=>x.role==='button'&&x.name==='Inside frame'); assert.ok(frameButton);
    const markerBrowser=await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    try{
      const markerPage=markerBrowser.contexts()[0]?.pages().find(page=>page.url().startsWith(`http://127.0.0.1:${fixturePort}/`)); assert.ok(markerPage);
      const markerFrame=markerPage.frames().find(frame=>frame.url()===`http://127.0.0.1:${fixturePort}/frame`); assert.ok(markerFrame);
      const marker=await markerFrame.locator('button[aria-label="Inside frame"],button').getAttribute('data-power-automate-mcp-ref'); assert.ok(marker);
      await markerFrame.locator('button').evaluate(el=>el.removeAttribute('data-power-automate-mcp-ref'));
      const missingFrameRef=await client!.callTool({name:'browser_click',arguments:{target:frameButton.ref}},undefined,{timeout:7000});
      assert.equal(missingFrameRef.isError,true); assert.match((missingFrameRef.content as any[]).map((x:any)=>x.text||'').join(' '),/STALE_REF/);
      await markerFrame.locator('button').evaluate((el,value)=>el.setAttribute('data-power-automate-mcp-ref',value),marker);
      await markerPage.locator('#save').evaluate((el,value)=>el.setAttribute('data-power-automate-mcp-ref',value),marker);
      const duplicateFrameRef=await client!.callTool({name:'browser_click',arguments:{target:frameButton.ref}},undefined,{timeout:7000});
      assert.equal(duplicateFrameRef.isError,true); assert.match((duplicateFrameRef.content as any[]).map((x:any)=>x.text||'').join(' '),/AMBIGUOUS_REF/);
      await markerPage.locator('#save').evaluate(el=>el.removeAttribute('data-power-automate-mcp-ref'));
    }finally{await markerBrowser.close();}
    await call('browser_click',{target:frameButton.ref});
    s=await call('browser_snapshot');
    const freshUploadFrame=s.refs.find((x:any)=>x.role==='frame'&&x.name==='fixture-frame'); assert.ok(freshUploadFrame);
    const frameFileSnapshot=await call('browser_snapshot',{scopeRef:freshUploadFrame.ref});
    const frameFile=frameFileSnapshot.refs.find((x:any)=>x.role==='button'&&x.name==='File upload'&&x.tag==='input'); assert.ok(frameFile,JSON.stringify(frameFileSnapshot.refs.filter((x:any)=>x.tag==='input')));
    await call('browser_file_upload',{target:frameFile.ref,path:resolve('fixtures/sample.txt')});
    note('iframe ref click and upload complete');
    s=await call('browser_snapshot');
    const dup=s.refs.filter((x:any)=>x.role==='button'&&x.name==='Duplicate'); assert.equal(dup.length,2);
    const observedDuplicate=await client!.callTool({name:'browser_click',arguments:{target:dup[0].ref}},undefined,{timeout:7000}); assert.notEqual(observedDuplicate.isError,true);
    s=await call('browser_snapshot');
    const amb=await client!.callTool({name:'browser_run_code',arguments:{steps:[{op:'getByRole',role:'button',name:'Duplicate'},{op:'click'}]}},undefined,{timeout:7000}); assert.equal(amb.isError,true);
    const tabs=await call('browser_tabs',{action:'new'}); assert.ok(tabs.tabId); await call('browser_tabs',{action:'list'}); await call('browser_tabs',{action:'close',tabId:tabs.tabId});
    const shot=await client!.callTool({name:'browser_take_screenshot',arguments:{}},undefined,{timeout:7000}); assert.notEqual(shot.isError,true); assert.equal((shot.content as any[])[0].type,'image');
    const shotMeta=JSON.parse((shot.content as any[]).find((x:any)=>x.type==='text').text); assert.ok(shotMeta.screenshotId); assert.ok(shotMeta.tabId); assert.ok(shotMeta.generation>=0); assert.ok(shotMeta.viewport.width>0&&shotMeta.viewport.height>0);
    const png=Buffer.from((shot.content as any[]).find((x:any)=>x.type==='image').data,'base64'); assert.equal(png.readUInt32BE(16),shotMeta.viewport.width,'CSS-scale PNG width must equal CSS viewport width'); assert.equal(png.readUInt32BE(20),shotMeta.viewport.height,'CSS-scale PNG height must equal CSS viewport height');
    assert.deepEqual(pngPixel(png,10,10),[255,0,255,255],'data-sensitive controls remain covered by the magenta screenshot mask');
    assert.deepEqual(pngPixel(png,60,10),[255,0,255,255],'password controls remain covered by the magenta screenshot mask');
    const outsidePoint=await client!.callTool({name:'browser_click_point',arguments:{x:shotMeta.viewport.width,y:60,screenshotId:shotMeta.screenshotId,reason:'dom-unavailable'}},undefined,{timeout:7000}); assert.equal(outsidePoint.isError,true,'viewport edge is outside the accepted coordinate range');
    const visualPoint=await client!.callTool({name:'browser_click_point',arguments:{x:80,y:60,screenshotId:shotMeta.screenshotId,reason:'dom-unavailable'}},undefined,{timeout:7000}); assert.notEqual(visualPoint.isError,true,JSON.stringify(visualPoint.content));
    assert.equal((await call('browser_wait_for',{text:'canvas-export-clicked',timeoutMs:1000})).status,'matched','fresh screenshot point click should activate the DOM-less visual canvas target');
    const otherShot=await client!.callTool({name:'browser_take_screenshot',arguments:{}},undefined,{timeout:7000}); const otherMeta=JSON.parse((otherShot.content as any[]).find((x:any)=>x.type==='text').text);
    const otherTab=await call('browser_tabs',{action:'new'});
    const wrongTab=await client!.callTool({name:'browser_click_point',arguments:{x:80,y:60,screenshotId:otherMeta.screenshotId,reason:'dom-unavailable'}},undefined,{timeout:7000}); assert.equal(wrongTab.isError,true,'the screenshot token cannot click after the active tab changes');
    await call('browser_tabs',{action:'close',tabId:otherTab.tabId});
    const staleShot=await client!.callTool({name:'browser_take_screenshot',arguments:{}},undefined,{timeout:7000}); const staleMeta=JSON.parse((staleShot.content as any[]).find((x:any)=>x.type==='text').text);
    await call('browser_snapshot');
    const stalePoint=await client!.callTool({name:'browser_click_point',arguments:{x:80,y:60,screenshotId:staleMeta.screenshotId,reason:'dom-unavailable'}},undefined,{timeout:7000}); assert.equal(stalePoint.isError,true,'a snapshot generation change must invalidate the screenshot token');
    s=await call('browser_snapshot'); const passwordRef=s.refs.find((x:any)=>x.name==='Password')?.ref; assert.ok(passwordRef);
    const secretFill=await client!.callTool({name:'browser_fill_secret',arguments:{target:passwordRef,secretRef:'microsoft_login_password'},},undefined,{timeout:7000});
    assert.notEqual(secretFill.isError,true); assert.doesNotMatch(JSON.stringify(secretFill),new RegExp(secret));
    const pwdShot=await client!.callTool({name:'browser_take_screenshot',arguments:{}},undefined,{timeout:7000}); assert.doesNotMatch(JSON.stringify(pwdShot),new RegExp(secret));
    s=await call('browser_snapshot');
    const dl=s.refs.find((x:any)=>x.role==='button'&&x.name==='Open dialog')?.ref; assert.ok(dl);
    const clickDialog=await client!.callTool({name:'browser_click',arguments:{target:dl}},undefined,{timeout:7000}); assert.notEqual(clickDialog.isError,true,JSON.stringify(clickDialog.content));
    const dialog=await call('browser_dialog',{action:'dismiss'}); assert.equal(dialog.ok,true); assert.equal(dialog.message,'[REDACTED]');
    note('dialog complete');
    await client!.close(); client=undefined; delete process.env.POWER_AUTOMATE_LOGIN_PASSWORD;
    const inherited=getDefaultEnvironment();
    const cli=spawn(process.execPath,[resolve(compiledDir,'src/client.js'),'--secret-stdin'],{cwd:process.cwd(),env:{...inherited,CDP_ENDPOINT:`http://127.0.0.1:${cdpPort}`},stdio:['pipe','pipe','pipe'],windowsHide:true});
    let cliStderr=''; cli.stderr!.on('data',chunk=>cliStderr+=chunk.toString());
    const lines=createInterface({input:cli.stdout!,crlfDelay:Infinity}); const nextLine=()=>Promise.race([new Promise<string>(resolveLine=>lines.once('line',resolveLine)),new Promise<string>((_,reject)=>setTimeout(()=>reject(new Error('CLI_LINE_TIMEOUT')),8000))]);
    const send=async(request:any)=>{note(`CLI ${request.id} start`);cli.stdin!.write(JSON.stringify(request)+'\n');const response=JSON.parse(await nextLine());note(`CLI ${request.id} done`);return response;};
    cli.stdin!.write(secret+'\n');
    const readyLine=JSON.parse(await nextLine()); assert.equal(readyLine.ready,true);
    const listed=await send({id:'list',op:'list'}); assert.equal(listed.tools.length,17);
    await send({id:'navigate',tool:'browser_navigate',arguments:{url:`http://127.0.0.1:${fixturePort}/`}});
    const cliSnapshot=await send({id:'snapshot',tool:'browser_snapshot',arguments:{}}); assert.match(cliSnapshot.result.content[0].text,/Fixture Page/);
    const cliSnapshotData=JSON.parse(cliSnapshot.result.content[0].text);
    const cliPasswordRef=cliSnapshotData.refs.find((x:any)=>x.name==='Password')?.ref; assert.ok(cliPasswordRef);
    const cliSecret=await send({id:'secret',tool:'browser_fill_secret',arguments:{target:cliPasswordRef,secretRef:'microsoft_login_password'}});
    assert.equal(cliSecret.result.isError,false); assert.doesNotMatch(JSON.stringify(cliSecret),new RegExp(secret));
    const image=await send({id:'image',tool:'browser_take_screenshot',arguments:{}}); assert.equal(image.result.content[0].mimeType,'image/png'); assert.match(image.result.content[0].path,/\.runtime\\artifacts\\screenshot-.*\.png$/);
    note('persistent CLI screenshot complete');
    cli.stdin!.end(); await new Promise<void>(resolveClose=>cli.once('close',()=>resolveClose())); lines.close();
    assert.doesNotMatch(cliStderr,new RegExp(secret));
    assert.equal(await fetch(`http://127.0.0.1:${cdpPort}/json/version`).then(r=>r.ok),true,'disconnecting MCP client must preserve fixture Chrome');
  } finally {
    delete process.env.POWER_AUTOMATE_LOGIN_PASSWORD;
    if(client) await client.close().catch(()=>undefined);
    if(chrome.pid) {
      try { chrome.kill(); } catch {}
      for(let i=0;i<40;i++){const alive=await fetch(`http://127.0.0.1:${cdpPort}/json/version`).then(r=>r.ok).catch(()=>false);if(!alive)break;await new Promise(r=>setTimeout(r,100));}
    }
    for(const response of hangingFontResponses)response.destroy();
    await new Promise<void>(r=>fixture.close(()=>r()));
    if(profile.startsWith(tmpdir())&&profile.includes('playwright-mcp-fixture-')) await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200});
  }
});
