import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { resolve } from 'node:path';
const compiledDir=process.env.MCP_BUILD_DIR??'dist';

test('real MCP stdio handshake lists exact tools and doctor responds without CDP', async()=>{
  const client=new Client({name:'protocol-test',version:'1.0.0'});
  const transport=new StdioClientTransport({command:process.execPath,args:[resolve(compiledDir,'src/index.js')],cwd:process.cwd(),stderr:'pipe',env:{...getDefaultEnvironment(),CDP_ENDPOINT:'http://127.0.0.1:61239'}});
  await client.connect(transport);
  try {
    const list=await client.listTools();
    assert.deepEqual(list.tools.map(t=>t.name),['browser_navigate','browser_snapshot','browser_click','browser_click_point','browser_type','browser_fill_form','browser_fill_secret','browser_file_upload','browser_select_option','browser_press_key','browser_wait_for','browser_tabs','browser_dialog','browser_take_screenshot','browser_evaluate','browser_run_code','browser_doctor']);
    const doctor=await client.callTool({name:'browser_doctor',arguments:{}});
    assert.equal(doctor.isError,undefined);
    const bad=await client.callTool({name:'browser_navigate',arguments:{url:'file:///x'}});
    assert.equal(bad.isError,true);
  } finally { await client.close(); }
});
