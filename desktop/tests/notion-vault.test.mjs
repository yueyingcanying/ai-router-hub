import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../app.js',import.meta.url),'utf8');
function hub(data={}) {
  const noop=()=>{};
  const ctx=vm.createContext({
    els:new Proxy({}, {get:(o,k)=>o[k]??={checked:true,value:'',classList:{add:noop,toggle:noop}}}),
    state:{settings:{}},notionToken:'',notionVaultState:'empty',
    DEFAULT_SETTINGS:{deepseek:{},qwen:{},minimax:{},bridge:{}},DEFAULT_ROUTE_RULES:{},PROVIDER_LABELS:{},
    refreshWorkspaceList:noop,updateModelSelectLabels:noop, renderStatusPills:noop, confirm:()=>true,picker:{close:noop},
    chrome:{storage:{local:{get:async()=>data, set:async v=>Object.assign(data,v), remove:async k=>delete data[k]}}},
    callNative:async (action,p)=>{
      if(action==='protect_notion_token' && p.token==='test-plain')return {sealed:'test-sealed'};
      if(action==='restore_notion_token' && p.sealed==='test-sealed')return {token:'test-plain'};
      throw Error('unavailable');
    }
  });
  for(const name of ['restoreNotionToken','showNotionVault','forgetNotionToken','saveStorage','commitSettings','parseRuleList']) {
    const start=src.search(new RegExp('^(async )?function '+name+'\\(','m'));
    vm.runInContext(src.slice(start,src.indexOf('\n}',start)+2),ctx);
  }
  return ctx;
}
test('save only ciphertext, reopen, unrelated edits, failed replacement and forget',async()=>{
  const data={}, first=hub(data);
  first.els.notionToken.value='test-plain';
  await first.commitSettings();
  assert.equal(data.notionTokenDPAPI,'test-sealed');
  assert.ok(!JSON.stringify(data).includes('test-plain'));
  const next=hub(data);
  await next.restoreNotionToken();
  next.showNotionVault();
  assert.equal(next.notionToken,'test-plain');
  assert.equal(next.els.notionToken.value,'');
  await next.commitSettings();
  next.els.notionToken.value='bad';
  await assert.rejects(next.commitSettings());
  assert.equal(data.notionTokenDPAPI,'test-sealed');
  assert.equal(next.notionToken,'test-plain');
  await next.forgetNotionToken();
  assert.equal(data.notionTokenDPAPI,undefined);
  assert.equal(next.notionToken,'');
});
test('unavailable host keeps original ciphertext and never falls back to plaintext',async()=>{
  const data={notionTokenDPAPI:'unavailable'}, ctx=hub(data);
  await ctx.restoreNotionToken();
  assert.equal(ctx.notionVaultState,'locked');
  await ctx.commitSettings();
  assert.equal(data.notionTokenDPAPI,'unavailable');
});
test('session mode stays in memory',async()=>{
  const data={},ctx=hub(data);
  ctx.els.rememberNotion.checked=false;
  ctx.els.notionToken.value='test-plain';
  await ctx.commitSettings();
  assert.equal(ctx.notionToken,'test-plain');
  assert.ok(!JSON.stringify(data).includes('test-plain'));
  assert.equal(data.notionTokenDPAPI,undefined);
});
