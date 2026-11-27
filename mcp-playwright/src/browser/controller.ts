import { chromium, type Browser, type BrowserContext, type Page, type Locator, type Frame } from 'playwright';
import { randomUUID } from 'node:crypto';
import { basename, resolve } from 'node:path';
import { stat } from 'node:fs/promises';
import { RefRegistry, type RefDescriptor } from './refs.js';
import { assertUploadAllowed } from './upload-policy.js';
import { withFontReadyWaitDisabled } from './screenshot.js';
import { sanitizeUrl, validateNavigateUrl, MAX_TEXT, MAX_TIMEOUT } from '../security.js';

const CDP_ENDPOINT = process.env.CDP_ENDPOINT ?? 'http://127.0.0.1:9222';
const ALLOW_DIR = resolve(process.env.BROWSER_UPLOAD_ALLOW_DIR ?? './fixtures');
type Tab = { id: string; page: Page };
type SnapshotRow = {role:string;name:string;tag:string;type:string;marker:string};
type DefaultSnapshotRows = {rows:SnapshotRow[];rawCandidateCount:number;eligibleCount:number;returnedCount:number;limit:number;truncated:boolean};
type ScopedSnapshotRow = {role:string;name:string;tag:string;type:string;marker:string;index:number;depth:number;parentIndex:number|null;parentTag:string;bounds:{x:number;y:number;width:number;height:number}};
type EditableNodeInfo = {tag:string;type:string;editable:boolean;disabled:boolean;readOnly:boolean};
type ScreenshotProof = {tabId:string;generation:number;width:number;height:number;capturedAt:number;url:string};

const extractSnapshotRows = (nodes: HTMLElement[], markerPrefix: string): DefaultSnapshotRows => {
  const limit=350,rawCandidateCount=nodes.length;
  const candidates:Array<{el:HTMLElement;role:string;name:string;tag:string;type:string;priority:number;sourceIndex:number}>=[];
  const clean=(value:string|null|undefined):string=>(value||'').trim().replace(/\s+/g,' ').slice(0,160);
  const nameFor=(el:HTMLElement,tag:string,type:string):string=>{
    const labelledBy=(el.getAttribute('aria-labelledby')||'').split(/\s+/).filter(Boolean).map(id=>clean(el.ownerDocument.getElementById(id)?.textContent)).filter(Boolean).join(' ');
    const safeSubmitValue=tag==='input'&&['submit','button','reset'].includes(type)?el.getAttribute('value')||'':'';
    const labels=(tag==='input'||tag==='textarea'||tag==='select')?[...((el as HTMLInputElement).labels||[])].map(label=>clean(label.textContent)).filter(Boolean).join(' '):'';
    const explicitFor=el.id?[...el.ownerDocument.querySelectorAll('label[for]')].find(label=>label.getAttribute('for')===el.id):undefined;
    const inheritedLabel=el.closest('[aria-label],[aria-labelledby]');
    const inherited=inheritedLabel&&inheritedLabel!==el?(inheritedLabel.getAttribute('aria-label')||((inheritedLabel.getAttribute('aria-labelledby')||'').split(/\s+/).filter(Boolean).map(id=>clean(el.ownerDocument.getElementById(id)?.textContent)).filter(Boolean).join(' '))):'';
    const placeholder=tag==='input'||tag==='textarea'?(el as HTMLInputElement).placeholder||'':'';
    const editable=(el as HTMLElement).isContentEditable||el.getAttribute('role')==='textbox'||tag==='input'||tag==='textarea';
    const visibleText=editable?'':clean(el.textContent);
    return clean(el.getAttribute('aria-label'))||clean(labelledBy)||clean(el.getAttribute('title'))||clean(safeSubmitValue)||clean(labels)||clean(explicitFor?.textContent)||clean(placeholder)||clean(inherited)||visibleText||( (el as HTMLElement).isContentEditable?'Editable field':'');
  };
  for(let index=0;index<nodes.length;index++){
    const el=nodes[index];if(!el)continue;
    const tag=el.tagName.toLowerCase(),type=(el.getAttribute('type')||'').toLowerCase();
    if(['script','style','template','noscript','meta','link'].includes(tag))continue;
    const role=el.getAttribute('role')||({button:'button',a:'link',input:type==='file'||type==='submit'||type==='button'||type==='reset'?'button':type==='checkbox'?'checkbox':type==='radio'?'radio':type==='search'?'searchbox':'textbox',textarea:'textbox',select:'combobox',option:'option',h1:'heading',h2:'heading',h3:'heading'} as Record<string,string>)[tag]||((el as HTMLElement).isContentEditable?'textbox':undefined);
    if(!role)continue;
    const name=nameFor(el,tag,type);if(!name)continue;
    let hidden=false;
    for(let current:Element|null=el;current;current=current.parentElement){
      const style=getComputedStyle(current);
      if(current.getAttribute('aria-hidden')==='true'||style.display==='none'||style.visibility==='hidden'||style.visibility==='collapse'){hidden=true;break;}
    }
    const rect=el.getBoundingClientRect(),inViewport=rect.width>0&&rect.height>0&&rect.bottom>0&&rect.right>0&&rect.top<window.innerHeight&&rect.left<window.innerWidth;
    const hiddenFile=tag==='input'&&type==='file';
    if(hidden&&!hiddenFile)continue;
    if(!hiddenFile&&(el.getClientRects().length===0||rect.width<=0||rect.height<=0))continue;
    const pane=el.closest('[role="dialog"],[aria-modal="true"],[role="tabpanel"],[role="main"],main,aside');
    const priority=inViewport?(pane?3:2):(pane?1:0);
    candidates.push({el,role,name,tag,type,priority,sourceIndex:index});
  }
  candidates.sort((a,b)=>b.priority-a.priority||a.sourceIndex-b.sourceIndex);
  const selected=candidates.slice(0,limit);
  const rows=selected.map((candidate,index)=>{
    const marker=`${markerPrefix}${index}`;candidate.el.setAttribute('data-power-automate-mcp-ref',marker);
    return {role:candidate.role,name:candidate.name,tag:candidate.tag,type:candidate.type,marker};
  });
  return {rows,rawCandidateCount,eligibleCount:candidates.length,returnedCount:rows.length,limit,truncated:candidates.length>limit};
};
const extractFrameRows = (frames: HTMLIFrameElement[], markerPrefix: string): Array<{name:string;marker:string}|null> => frames.slice(0,20).map((f,index)=>{
  const name=f.name||f.title;
  if(!name)return null;
  const marker=`${markerPrefix}${index}`;
  f.setAttribute('data-power-automate-mcp-ref',marker);
  return {name,marker};
});

const extractScopedSnapshotRows = (roots: Element[], markerPrefix: string): {rows:ScopedSnapshotRow[];truncated:boolean;rawCount:number} => {
  const limit=200;
  const root=roots[0];
  if(!root)return {rows:[],truncated:false,rawCount:0};
  const all=Array.from(root.querySelectorAll('*'));
  const truncated=all.length>limit;
  const candidates=all.slice(0,limit);
  const indexByNode=new Map<Element,number>(candidates.map((node,index)=>[node,index]));
  const visible=(el:Element):boolean=>{
    for(let current:Element|null=el;current;current=current.parentElement){
      if(current.getAttribute('aria-hidden')==='true')return false;
      const style=getComputedStyle(current);
      if(style.display==='none'||style.visibility==='hidden'||style.visibility==='collapse')return false;
      if(current===root)break;
    }
    const rect=el.getBoundingClientRect();
    return el.getClientRects().length>0&&rect.width>0&&rect.height>0;
  };
  const roleFor=(el:Element,tag:string,type:string):string=>el.getAttribute('role')||({button:'button',a:'link',input:type==='file'||type==='submit'||type==='button'||type==='reset'?'button':type==='checkbox'?'checkbox':type==='radio'?'radio':'textbox',textarea:'textbox',select:'combobox',option:'option',h1:'heading',h2:'heading',h3:'heading'} as Record<string,string>)[tag]||'generic';
  const safeName=(el:Element,tag:string,type:string):string=>{
    const safeSubmitValue=tag==='input'&&['submit','button','reset'].includes(type)?el.getAttribute('value')||'':'';
    const labels=tag==='input'||tag==='textarea'||tag==='select'?[...(el as HTMLInputElement).labels||[]].map(label=>label.innerText).join(' ').trim():'';
    const placeholder=tag==='input'||tag==='textarea'?(el as HTMLInputElement).placeholder||'':'';
    const visibleText=el instanceof HTMLElement?el.innerText:(el.textContent||'');
    return el.getAttribute('aria-label')||el.getAttribute('title')||safeSubmitValue||labels||placeholder||visibleText.trim().replace(/\s+/g,' ').slice(0,160)||(tag==='input'&&type==='file'?'File upload':`<${tag}>`);
  };
  const visibleCandidates=candidates.map((el,index)=>{
    const tag=el.tagName.toLowerCase(),type=(el.getAttribute('type')||'').toLowerCase();
    const hiddenFile=tag==='input'&&type==='file';
    if(['script','style','template','noscript','meta','link'].includes(tag)||(!hiddenFile&&!visible(el)))return null;
    const rect=el.getBoundingClientRect();
    let parent:Element|null=el.parentElement,parentIndex:number|null=null,depth=1;
    while(parent&&parent!==root){const candidateIndex=indexByNode.get(parent);if(candidateIndex!==undefined){parentIndex=candidateIndex;depth++;break;}depth++;parent=parent.parentElement;}
    const marker=`${markerPrefix}${index}`;
    el.setAttribute('data-power-automate-mcp-ref',marker);
    return {role:roleFor(el,tag,type),name:safeName(el,tag,type).slice(0,160),tag,type,marker,index,depth,parentIndex,parentTag:(el.parentElement||root).tagName.toLowerCase(),bounds:{x:Math.round(rect.x),y:Math.round(rect.y),width:Math.round(rect.width),height:Math.round(rect.height)}};
  }).filter(Boolean) as ScopedSnapshotRow[];
  return {rows:visibleCandidates,truncated,rawCount:all.length};
};
const clearScopedMarkers = (roots:Element[], prefixes:{oldPrefix:string;keepPrefix:string}):void => {
  const root=roots[0];if(!root)return;
  for(const el of [root,...Array.from(root.querySelectorAll('[data-power-automate-mcp-ref]'))]){
    const marker=el.getAttribute('data-power-automate-mcp-ref');
    if(marker?.startsWith(prefixes.oldPrefix)&&!marker.startsWith(prefixes.keepPrefix))el.removeAttribute('data-power-automate-mcp-ref');
  }
};
const inspectEditableNode = (el:Element):EditableNodeInfo => {
  const tag=el.tagName.toLowerCase(),type=(el.getAttribute('type')||'').toLowerCase();
  const native=tag==='input'||tag==='textarea';
  const disabled='disabled' in el&&(el as HTMLInputElement).disabled;
  const readOnly=('readOnly' in el&&(el as HTMLInputElement).readOnly)||el.getAttribute('aria-readonly')==='true';
  return {tag,type,editable:(native&&type!=='password'&&type!=='file'&&type!=='hidden')||(el instanceof HTMLElement&&el.isContentEditable),disabled,readOnly};
};

export class BrowserController {
  private browser: Browser | undefined;
  private tabMap = new Map<string, Tab>();
  private activeTab: string | undefined;
  private refs = new RefRegistry();
  private readonly refNamespace = randomUUID();
  private pendingDialog: { dialog: any; message: string } | undefined;
  private pendingClick: Promise<void> | undefined;
  private screenshotProofs = new Map<string,ScreenshotProof>();
  async connect(): Promise<void> {
    const endpoint = new URL(CDP_ENDPOINT);
    if (endpoint.protocol !== 'http:' || !['127.0.0.1','localhost','[::1]'].includes(endpoint.hostname)) throw new Error('CDP_MUST_BE_LOOPBACK');
    if (!this.browser?.isConnected()) this.browser = await chromium.connectOverCDP(endpoint.toString(), { timeout: 5000 });
    const context = this.browser.contexts()[0];
    if (!context) throw new Error('NO_BROWSER_CONTEXT');
    this.syncTabs(context);
  }
  private syncTabs(context: BrowserContext): void {
    for (const page of context.pages()) {
      if (![...this.tabMap.values()].some(t => t.page === page)) this.addPage(page);
    }
  }
  private addPage(page: Page): string {
    const id = `tab-${randomUUID().slice(0,8)}`;
    this.tabMap.set(id, { id, page }); this.activeTab = id;
    page.on('dialog', d => { this.pendingDialog = { dialog: d, message: d.message() }; });
    page.on('close', () => { this.tabMap.delete(id); this.refs.clearTab(id); if (this.activeTab === id) this.activeTab = this.tabMap.keys().next().value; });
    return id;
  }
  private getTab(id?: string): Tab {
    const tab = this.tabMap.get(id ?? this.activeTab ?? '');
    if (!tab || tab.page.isClosed()) throw new Error('NO_ACTIVE_TAB');
    this.activeTab = tab.id; return tab;
  }
  private markerPrefix(tabId:string):string { return `${this.refNamespace}:${tabId}:`; }
  private markerSelector(marker:string):string {
    if (!marker.startsWith(this.refNamespace + ':')) throw new Error('STALE_REF');
    return `[data-power-automate-mcp-ref="${marker}"]`;
  }
  private async targetInFrame(page:Page,tabId:string,ref:string):Promise<{locator:Locator;frame:Frame}>{
    const d = this.refs.get(tabId, ref);
    if (d.kind !== 'element') throw new Error('FRAME_IS_NOT_ELEMENT');
    const selector=this.markerSelector(d.marker),matches:Array<{locator:Locator;frame:Frame}>=[];
    for(const frame of page.frames()){
      const frameLocator=frame.locator(selector),frameCount=await frameLocator.count();
      if(frameCount>1)throw new Error('AMBIGUOUS_REF');
      if(frameCount===1)matches.push({locator:frameLocator,frame});
    }
    if(matches.length!==1)throw new Error(matches.length===0?'STALE_REF':'AMBIGUOUS_REF');
    return matches[0]!;
  }
  private async target(page:Page,tabId:string,ref:string):Promise<Locator>{return (await this.targetInFrame(page,tabId,ref)).locator;}
  private async resolveEditable(root:Locator):Promise<{locator:Locator;resolved:'self'|'descendant';tag:string}>{
    const rootInfo=await root.evaluate(inspectEditableNode);
    const containsPassword=await root.evaluate(el=>el.tagName.toLowerCase()==='input'&&(el.getAttribute('type')||'').toLowerCase()==='password'||Array.from(el.querySelectorAll('input')).some(child=>(child.getAttribute('type')||'').toLowerCase()==='password'));
    if(containsPassword)throw new Error('SECRET_FIELD_REQUIRES_SECRET_TOOL');
    if(rootInfo.editable&&!rootInfo.disabled&&!rootInfo.readOnly&&await root.isVisible()&&await root.isEnabled()&&await root.isEditable())return {locator:root,resolved:'self',tag:rootInfo.tag};
    const candidates=root.locator('input,textarea,[contenteditable="true"],[contenteditable=""],[contenteditable="plaintext-only"]');
    const matches:Array<{locator:Locator;tag:string}>=[];
    for(let i=0,count=await candidates.count();i<count;i++){
      const candidate=candidates.nth(i),info=await candidate.evaluate(inspectEditableNode);
      if(info.type==='password')throw new Error('SECRET_FIELD_REQUIRES_SECRET_TOOL');
      if(info.editable&&!info.disabled&&!info.readOnly&&await candidate.isVisible()&&await candidate.isEnabled()&&await candidate.isEditable())matches.push({locator:candidate,tag:info.tag});
    }
    if(matches.length===0)throw new Error('TARGET_NOT_EDITABLE');
    if(matches.length!==1)throw new Error('AMBIGUOUS_EDITABLE_DESCENDANT');
    const selected=matches[0];if(!selected)throw new Error('TARGET_NOT_EDITABLE');
    return {locator:selected.locator,resolved:'descendant',tag:selected.tag};
  }
  async navigate(url: string): Promise<unknown> {
    const safeUrl = validateNavigateUrl(url); await this.connect(); const tab = this.getTab();
    await tab.page.goto(safeUrl, { waitUntil: 'domcontentloaded', timeout: MAX_TIMEOUT }); this.refs.invalidate(tab.id);
    return { tabId: tab.id, url: sanitizeUrl(tab.page.url()), title: await tab.page.title() };
  }
  async snapshot(tabId?: string, scopeRef?:string): Promise<{ tabId: string; generation: number; snapshot: string; refs: Array<Record<string,unknown>>; truncated: boolean; rawCandidateCount?:number;eligibleCount?:number;returnedCount?:number;limit?:number;scoped?:boolean; scopeRef?:string; scopeSummary?:{rawDescendantCount:number;returnedNodeCount:number;limit:number} }> {
    await this.connect(); const tab=this.getTab(tabId),prefix=this.markerPrefix(tab.id);
    let scopeDescriptor:RefDescriptor|undefined,scopeLocator:Locator|undefined,scopeFrame:Frame|undefined,frameElement:Locator|undefined;
    if(scopeRef){
      // Validate and resolve the old-generation root before beginSnapshot invalidates its ref.
      scopeDescriptor=this.refs.get(tab.id,scopeRef);
      if(scopeDescriptor.kind==='element'){
        scopeLocator=tab.page.locator(this.markerSelector(scopeDescriptor.marker));
        const count=await scopeLocator.count();if(count!==1)throw new Error(count===0?'STALE_REF':'AMBIGUOUS_REF');
      }else{
        frameElement=tab.page.locator(this.markerSelector(scopeDescriptor.marker));
        const count=await frameElement.count();if(count!==1)throw new Error(count===0?'STALE_REF':'AMBIGUOUS_REF');
        const handle=await frameElement.elementHandle();scopeFrame=await handle?.contentFrame()??undefined;
        if(!scopeFrame)throw new Error('STALE_REF');
      }
    }
    const generation=this.refs.beginSnapshot(tab.id),markerBase=`${prefix}${generation}:${scopeRef?'scope:':''}`;
    if(!scopeRef){
      await tab.page.locator(`[data-power-automate-mcp-ref^="${prefix}"]`).evaluateAll(nodes=>nodes.forEach(el=>el.removeAttribute('data-power-automate-mcp-ref')));
      const extraction=await tab.page.locator('body').locator('*').evaluateAll(extractSnapshotRows,markerBase);
      const rows=extraction.rows;
      const refs:Array<Record<string,unknown>>=[],lines:string[]=[];
      for(const row of rows){const ref=this.refs.add(tab.id,{kind:'element',marker:row.marker,role:row.role,name:row.name,tag:row.tag,type:row.type});refs.push({ref,role:row.role,name:row.name});lines.push(`${row.role}: ${row.name} [${ref}]`);}
      const frameRows=(await tab.page.locator('iframe').evaluateAll(extractFrameRows,`${markerBase}frame:`)).filter(Boolean) as Array<{name:string;marker:string}>;
      for(const f of frameRows){const ref=this.refs.add(tab.id,{kind:'frame',name:f.name,marker:f.marker});refs.push({ref,role:'frame',name:f.name});lines.push(`frame: ${f.name} [${ref}]`);}
      const content=[`# ${(await tab.page.title()).slice(0,160)}`,`URL: ${sanitizeUrl(tab.page.url())}`,...lines].join('\n');
      const textTruncated=content.length>MAX_TEXT;
      return {tabId:tab.id,generation,snapshot:content.slice(0,MAX_TEXT),refs:refs.slice(0,350),truncated:extraction.truncated||textTruncated,rawCandidateCount:extraction.rawCandidateCount,eligibleCount:extraction.eligibleCount,returnedCount:extraction.returnedCount,limit:extraction.limit};
    }
    const root=scopeLocator??scopeFrame!.locator('body');
    const result=await root.evaluateAll(extractScopedSnapshotRows,markerBase);
    await root.evaluateAll(clearScopedMarkers,{oldPrefix:prefix,keepPrefix:markerBase});
    if(frameElement)await frameElement.evaluate(el=>el.removeAttribute('data-power-automate-mcp-ref'));
    const refs:Array<Record<string,unknown>>=[],lines:string[]=[],refByIndex=new Map<number,string>();
    for(const row of result.rows){const ref=this.refs.add(tab.id,{kind:'element',marker:row.marker,role:row.role,name:row.name,tag:row.tag,type:row.type});refByIndex.set(row.index,ref);}
    for(const row of result.rows){
      const ref=refByIndex.get(row.index)!;
      const parentRef=row.parentIndex===null?undefined:refByIndex.get(row.parentIndex);
      refs.push({ref,role:row.role,name:row.name,tag:row.tag,depth:row.depth,...(parentRef?{parentRef}:{}),parentTag:row.parentTag,bounds:row.bounds});
      lines.push(`${'  '.repeat(Math.min(row.depth,12))}${row.role} <${row.tag}>: ${row.name} [${ref}] @ ${row.bounds.x},${row.bounds.y} ${row.bounds.width}x${row.bounds.height}`);
    }
    const content=[`# Scoped DOM (${scopeDescriptor!.kind})`,`URL: ${sanitizeUrl(tab.page.url())}`,...lines].join('\n');
    return {tabId:tab.id,generation,snapshot:content.slice(0,MAX_TEXT),refs,truncated:result.truncated||content.length>MAX_TEXT,scoped:true,scopeRef,scopeSummary:{rawDescendantCount:result.rawCount,returnedNodeCount:result.rows.length,limit:200}};
  }
  async click(target: string, tabId?: string): Promise<unknown> {
    await this.connect(); const t=this.getTab(tabId); const l=await this.target(t.page,t.id,target);
    const action=l.click({timeout:MAX_TIMEOUT}); action.catch(()=>undefined);
    for(let i=0;i<50;i++){
      if(this.pendingDialog){this.pendingClick=action;this.refs.invalidate(t.id);return{ok:true,tabId:t.id,dialogPending:true};}
      const settled=await Promise.race([action.then(()=>true,()=>true),new Promise<boolean>(r=>setTimeout(()=>r(false),40))]);
      if(settled){await action;this.refs.invalidate(t.id);return{ok:true,tabId:t.id,url:sanitizeUrl(t.page.url()),title:(await t.page.title()).slice(0,160)};}
    }
    await action;this.refs.invalidate(t.id);return{ok:true,tabId:t.id,url:sanitizeUrl(t.page.url()),title:(await t.page.title()).slice(0,160)};
  }
  async type(target:string,text:string,pressEnter=false,tabId?:string):Promise<unknown>{
    await this.connect();const t=this.getTab(tabId),root=await this.target(t.page,t.id,target),editable=await this.resolveEditable(root);
    try{await editable.locator.fill(text,{timeout:MAX_TIMEOUT});if(pressEnter)await editable.locator.press('Enter',{timeout:MAX_TIMEOUT});}
    catch{this.refs.invalidate(t.id);throw new Error('TYPE_FAILED');}
    this.refs.invalidate(t.id);return{ok:true,tabId:t.id,resolved:editable.resolved,tag:editable.tag};
  }
  async fillForm(fields:Array<{target:string;value:string}>,tabId?:string):Promise<unknown>{await this.connect();const t=this.getTab(tabId);for(const f of fields){const l=await this.target(t.page,t.id,f.target),type=await l.getAttribute('type'),name=((await l.getAttribute('name'))+' '+(await l.getAttribute('id'))).toLowerCase();if(type==='password'||type==='file'||type==='hidden'||/password|passwd|token|secret|auth|credential/.test(name))throw new Error('SENSITIVE_FIELD_BLOCKED');}for(const f of fields){const l=await this.target(t.page,t.id,f.target);await l.fill(f.value,{timeout:MAX_TIMEOUT});}this.refs.invalidate(t.id);return{ok:true,count:fields.length,tabId:t.id};}
  async fillSecret(target:string,secret:string,tabId?:string):Promise<unknown>{await this.connect();const t=this.getTab(tabId);try{const resolved=await this.targetInFrame(t.page,t.id,target),pageOrigin=new URL(t.page.url()).origin,frameOrigin=new URL(resolved.frame.url()).origin;if(frameOrigin!==pageOrigin)throw new Error('SECRET_CROSS_ORIGIN_BLOCKED');if(await resolved.locator.getAttribute('type')!=='password')throw new Error('NOT_PASSWORD_FIELD');await resolved.locator.fill(secret,{timeout:MAX_TIMEOUT});this.refs.invalidate(t.id);return{ok:true,tabId:t.id};}catch{throw new Error('SECRET_FILL_FAILED');}}
  async upload(target:string,path:string,tabId?:string):Promise<unknown>{await this.connect();const full=resolve(path),s=await stat(full);assertUploadAllowed(full,s.size,s.isFile(),ALLOW_DIR);const t=this.getTab(tabId),l=await this.target(t.page,t.id,target);if(await l.getAttribute('type')!=='file')throw new Error('NOT_FILE_INPUT');await l.setInputFiles(full);this.refs.invalidate(t.id);return{ok:true,file:basename(full),size:s.size};}
  async select(target:string,label:string,tabId?:string):Promise<unknown>{await this.connect();const t=this.getTab(tabId),l=await this.target(t.page,t.id,target);await l.selectOption({label},{timeout:MAX_TIMEOUT});this.refs.invalidate(t.id);return{ok:true,tabId:t.id};}
  async press(key:string,target?:string,tabId?:string):Promise<unknown>{await this.connect();const t=this.getTab(tabId);if(target){const l=await this.target(t.page,t.id,target);await l.press(key,{timeout:MAX_TIMEOUT});}else await t.page.keyboard.press(key);this.refs.invalidate(t.id);return{ok:true};}
  async waitFor(args:any):Promise<unknown>{await this.connect();const t=this.getTab(args.tabId);try{if(args.text)await t.page.getByText(args.text,{exact:false}).first().waitFor({state:'visible',timeout:args.timeoutMs});else if(args.url)await t.page.waitForURL(args.url,{timeout:args.timeoutMs});else {const l=await this.target(t.page,t.id,args.target);await l.waitFor({state:'visible',timeout:args.timeoutMs});}return{status:'matched',url:sanitizeUrl(t.page.url())};}catch{return{status:'timeout'};}}
  async tabs(action:string,tabId?:string):Promise<unknown>{await this.connect();if(action==='list')return [...this.tabMap.values()].map(t=>({tabId:t.id,url:sanitizeUrl(t.page.url()),title:t.page.title()}));if(action==='new'){const ctx=this.browser!.contexts()[0]!;const page=await ctx.newPage();return{tabId:this.addPage(page),url:'about:blank'};}const t=this.getTab(tabId);if(action==='select'){await t.page.bringToFront();this.screenshotProofs.clear();this.activeTab=t.id;return{tabId:t.id,selected:true};}if(action==='close'){if(this.tabMap.size<=1)throw new Error('CANNOT_CLOSE_LAST_TAB');this.screenshotProofs.clear();await t.page.close();return{closed:true};}throw new Error('INVALID_TAB_ACTION');}
  async dialog(action:string):Promise<unknown>{const d=this.pendingDialog;if(!d)throw new Error('NO_DIALOG');this.pendingDialog=undefined;try{if(action==='accept')await d.dialog.accept();else await d.dialog.dismiss();await this.pendingClick?.catch(()=>undefined);}catch{throw new Error('DIALOG_ACTION_FAILED');}finally{this.pendingClick=undefined;}return{ok:true,message:'[REDACTED]'};}
  async screenshot(tabId?:string):Promise<{imageBase64:string;screenshotId:string;tabId:string;generation:number;viewport:{width:number;height:number};capturedAt:string;url:string}>{
    await this.connect();const t=this.getTab(tabId);await t.page.bringToFront();const viewport=await t.page.evaluate(()=>({width:window.innerWidth,height:window.innerHeight}));
    const bytes=await withFontReadyWaitDisabled(()=>t.page.screenshot({type:'png',timeout:MAX_TIMEOUT,animations:'disabled',fullPage:false,scale:'css',mask:[t.page.locator('input[type=password],input[autocomplete*=password i],[data-sensitive=true],[aria-label*=password i],[aria-label*=senha i]')]}));
    const screenshotId=`shot-${randomUUID()}`,capturedAt=Date.now(),url=t.page.url(),generation=this.refs.currentGeneration(t.id);
    for(const [id,proof] of this.screenshotProofs)if(proof.tabId===t.id||capturedAt-proof.capturedAt>120000)this.screenshotProofs.delete(id);
    this.screenshotProofs.set(screenshotId,{tabId:t.id,generation,width:viewport.width,height:viewport.height,capturedAt,url});
    return{imageBase64:bytes.toString('base64'),screenshotId,tabId:t.id,generation,viewport,capturedAt:new Date(capturedAt).toISOString(),url:sanitizeUrl(url)};
  }
  async clickPoint(x:number,y:number,screenshotId:string,reason:string):Promise<unknown>{
    await this.connect();if(reason!=='dom-unavailable')throw new Error('POINT_CLICK_REASON_REQUIRED');
    const proof=this.screenshotProofs.get(screenshotId);if(!proof)throw new Error('STALE_SCREENSHOT');
    const t=this.getTab();if(this.activeTab!==proof.tabId||t.id!==proof.tabId)throw new Error('SCREENSHOT_TAB_MISMATCH');
    const age=Date.now()-proof.capturedAt;if(age<0||age>120000)throw new Error('STALE_SCREENSHOT');
    if(this.refs.currentGeneration(t.id)!==proof.generation||t.page.url()!==proof.url)throw new Error('STALE_SCREENSHOT');
    const viewport=await t.page.evaluate(()=>({width:window.innerWidth,height:window.innerHeight}));
    if(viewport.width!==proof.width||viewport.height!==proof.height)throw new Error('STALE_SCREENSHOT');
    if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>=viewport.width||y>=viewport.height)throw new Error('POINT_OUT_OF_VIEWPORT');
    this.screenshotProofs.delete(screenshotId);
    await t.page.mouse.click(x,y);
    this.refs.invalidate(t.id);
    return{ok:true,tabId:t.id,x,y};
  }
  async evaluate(args:any):Promise<unknown>{await this.connect();const t=this.getTab(args.tabId);if(args.operation==='document_title')return{title:(await t.page.title()).slice(0,160)};if(args.operation==='page_url')return{url:sanitizeUrl(t.page.url())};const l=await this.target(t.page,t.id,args.target);if(args.operation==='visible_text')return{text:(await l.innerText({timeout:MAX_TIMEOUT})).slice(0,args.maxChars)};return{value:(await l.getAttribute(args.attribute))?.slice(0,500)??null};}
  async runCode(steps:any[],tabId?:string):Promise<unknown>{
    await this.connect(); const t=this.getTab(tabId); let scope:any=t.page; let locator:Locator|undefined; let last:unknown;
    for(const step of steps){
      if(step.op==='frameLocator'){const descriptor=this.refs.get(t.id,step.frameRef);if(descriptor.kind!=='frame')throw new Error('NOT_FRAME_REF');const frameElement=t.page.locator(this.markerSelector(descriptor.marker));const count=await frameElement.count();if(count!==1)throw new Error(count===0?'STALE_REF':'AMBIGUOUS_REF');scope=t.page.frameLocator(this.markerSelector(descriptor.marker));locator=undefined;continue;}
      if(step.op==='getByRole'){locator=scope.getByRole(step.role,{name:step.name,exact:true});continue;}
      if(step.op==='getByLabel'){locator=scope.getByLabel(step.name,{exact:true});continue;}
      if(step.op==='getByText'){locator=scope.getByText(step.text,{exact:true});continue;}
      if(step.op==='getByTestId'){locator=scope.getByTestId(step.id);continue;}
      if(step.op==='snapshot'){last=await this.snapshot(t.id);continue;}
      if(step.op==='screenshot'){const shot=await this.screenshot(t.id);last={screenshotId:shot.screenshotId,tabId:shot.tabId,generation:shot.generation,viewport:shot.viewport,capturedAt:shot.capturedAt,url:shot.url};continue;}
      if(!locator)throw new Error('DSL_LOCATOR_REQUIRED');
      if(await locator.count()!==1)throw new Error('AMBIGUOUS_TARGET');
      if(step.op==='click'){await locator.click({timeout:MAX_TIMEOUT});last={ok:true};}
      else if(step.op==='fillText'){if(await locator.getAttribute('type')==='password')throw new Error('SECRET_FIELD_REQUIRES_SECRET_TOOL');await locator.fill(step.text,{timeout:MAX_TIMEOUT});last={ok:true};}
      else if(step.op==='selectOption'){await locator.selectOption({label:step.label},{timeout:MAX_TIMEOUT});last={ok:true};}
      else if(step.op==='pressKey'){await locator.press(step.key,{timeout:MAX_TIMEOUT});last={ok:true};}
      else if(step.op==='waitFor'){try{await locator.waitFor({state:'visible',timeout:step.timeoutMs});last={status:'matched'};}catch{last={status:'timeout'};}}
      this.refs.invalidate(t.id); locator=undefined; scope=t.page;
    }
    return last;
  }
  async doctor():Promise<unknown>{let state='disconnected',version='unavailable',tabs=0;try{await this.connect();state='connected';version=this.browser?.version()??'unavailable';tabs=this.tabMap.size;}catch{}return{runtime:process.version,nodeMajor:Number(process.versions.node.split('.')[0]),sdk:'1.32.2',playwright:'1.65.1',chromeState:state,chromeVersion:version,tabs,cdpHost:'127.0.0.1'};}
  async close():Promise<void>{this.tabMap.clear();this.screenshotProofs.clear();this.refs=new RefRegistry();if(this.browser?.isConnected())await this.browser.close();this.browser=undefined;}
}
