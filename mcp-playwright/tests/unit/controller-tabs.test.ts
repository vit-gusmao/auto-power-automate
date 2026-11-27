import test from 'node:test';
import assert from 'node:assert/strict';
import { BrowserController } from '../../src/browser/controller.js';

function controllerWithPages(pages:Record<string,any>[]) {
  const controller=new BrowserController() as any;
  controller.browser={isConnected:()=>true,contexts:()=>[{pages:()=>pages.map(page=>page.value)}]};
  for(const page of pages)controller.tabMap.set(page.id,{id:page.id,page:page.value});
  controller.activeTab=pages[0]?.id;
  return controller;
}

test('selecting a tab brings that exact page to the foreground',async()=>{
  const calls:string[]=[];
  const first={isClosed:()=>false,url:()=> 'https://first.invalid',bringToFront:async()=>{calls.push('first');}};
  const second={isClosed:()=>false,url:()=> 'https://second.invalid',bringToFront:async()=>{calls.push('second');}};
  const controller=controllerWithPages([{id:'tab-first',value:first},{id:'tab-second',value:second}]);

  const result=await controller.tabs('select','tab-second');

  assert.deepEqual(calls,['second']);
  assert.equal(result.tabId,'tab-second');
  assert.equal(controller.activeTab,'tab-second');
});

test('a screenshot brings the requested page to the foreground before capture',async()=>{
  const calls:string[]=[];
  const first={isClosed:()=>false,url:()=> 'https://first.invalid',bringToFront:async()=>{calls.push('first');},evaluate:async()=>({width:800,height:600}),locator:()=>({}),screenshot:async()=>Buffer.from('fixture-png')};
  const second={isClosed:()=>false,url:()=> 'https://second.invalid',bringToFront:async()=>{calls.push('second');},evaluate:async()=>({width:800,height:600}),locator:()=>({}),screenshot:async()=>Buffer.from('fixture-png')};
  const controller=controllerWithPages([{id:'tab-first',value:first},{id:'tab-second',value:second}]);

  const result=await controller.screenshot('tab-second');

  assert.deepEqual(calls,['second']);
  assert.equal(result.tabId,'tab-second');
  assert.equal(controller.activeTab,'tab-second');
});
