import test from 'node:test';
import assert from 'node:assert/strict';
import { RefRegistry } from '../../src/browser/refs.js';
test('refs are bound to exact marker, generation and tab',()=>{const r=new RefRegistry();r.beginSnapshot('a');const ref=r.add('a',{kind:'element',marker:'instance:a:1:0',role:'button',name:'Save',tag:'button',type:''});assert.equal((r.get('a',ref) as {marker:string}).marker,'instance:a:1:0');assert.throws(()=>r.get('b',ref),/STALE_REF/);r.beginSnapshot('a');assert.throws(()=>r.get('a',ref),/STALE_REF/);});
test('refs cannot encode arbitrary selectors or marker kinds',()=>{const r=new RefRegistry();r.beginSnapshot('a');assert.throws(()=>r.add('a',{kind:'selector',selector:'input'} as never),/INVALID_REF_DESCRIPTOR/);assert.throws(()=>r.add('a',{kind:'element',marker:'',role:'button',name:'Save',tag:'button',type:''}),/INVALID_REF_DESCRIPTOR/);});
