import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {parseToolCalls, isReadOnlyCommand} from '../bridge-client.js';
import {formatToolResultForModel, buildToolFeedback} from '../tool-feedback.js';

const src = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const batch = calls => parseToolCalls('<tool_call>' + JSON.stringify({tool:'batch_tools', calls}) + '</tool_call>');
test('parallel reads, patch approval, nonzero command stops the batch, one reply', async () => {
  const read = {tool:'read_file',path:'one'};
  assert.deepEqual(batch([read,{tool:'batch_tools',calls:[read]}]), []);
  assert.deepEqual(batch([read,{tool:'write_file',path:'a'}]), []);
  const calls = batch([read,{...read,path:'two'},
    {tool:'apply_patch',changes:[{path:'a',content:'new'}], confirmed:true},
    {tool:'run_command',command:'dir missing'}, {tool:'write_file',path:'never',content:'x'}]);
  assert.equal(calls[2].confirmed, undefined);
  const msg = {providerId:'gpt-web', toolCalls:calls.map(call => ({call,status:'pending'}))};
  const conv = {messages:[msg]};
  const ran = [], replies = [];
  let active = 0, peak = 0;
  const noop = () => {};
  const ctx = vm.createContext({
    state:{}, els:{agentModeToggle:{checked:true}}, WEB_TOOLS:new Set(), FILE_MOD_TOOLS:new Set(),
    queuedTools:new WeakSet(), renderMessages:noop, saveStorage:noop, startWork:noop, endWork:noop,
    setToolPanelOpen:noop, closeFilePreview:noop, setGenerating:noop, logToolExecution:noop,
    markToolEffects:noop, storedToolResult:noop, formatToolResultForModel, buildToolFeedback,
    isReadOnlyCommand:s=>isReadOnlyCommand(s,'Win32'), executeAssistantTurn:(_,s)=>replies.push(s),
    executeAnyTool:async (call,opts)=>{
      ran.push(call.tool);
      if (call.tool==='apply_patch') return {paths:['a']};
      if (call.tool==='run_command') return {exitCode:7,output:'failure'};
      peak=Math.max(peak,++active);
      await new Promise(resolve=>setTimeout(resolve,5));
      active--;
      return {content:'ok'};
    }
  });
  vm.runInContext(src.slice(src.indexOf('async function processAutoTools'),src.indexOf('function openSettings()')),ctx);
  await ctx.processAutoTools(conv,msg);
  assert.equal(peak,2);
  assert.equal(ran.length,2);
  assert.equal(replies.length,0);
  await ctx.handleToolDecision(conv,msg,2,true);
  assert.deepEqual(ran,['read_file','read_file','apply_patch','run_command']);
  assert.equal(replies.length,1);
  assert.match(replies[0],/exitCode: 7/);
  assert.match(replies[0],/已跳过/);
});

test('Notion alone supports reading, Plan blocks writes, normal mode waits for approval', async () => {
  const noop = () => {};
  const conv = {messages:[]};
  const index = {root:'a',journal:{title:'10｜AI 每日工作日志'},pages:[{code:'12345678',title:'Sprint'}]};
  conv.projectRoot='a';
  const planModeToggle = {checked:false};
  const actions = [];
  const ctx = vm.createContext({
    state:{}, els:{notionToggle:{checked:true},planModeToggle},
    WEB_TOOLS:new Set(), FILE_MOD_TOOLS:new Set(), queuedTools:new WeakSet(),
    renderMessages:noop,saveStorage:noop,startWork:noop,endWork:noop,setToolPanelOpen:noop,
    closeFilePreview:noop,setGenerating:noop,markToolEffects:noop,storedToolResult:noop,
    formatToolResultForModel,buildToolFeedback,executeAssistantTurn:noop,
    prepareLog:call=>({text:call.text}), picker:{afterLog:noop},
    appendLog:async (draft,index,token,confirmed)=>{
      assert.equal(confirmed,true);
      actions.push('notion_log');
      return {ok:true};
    },
    notionTurns:new WeakMap([[conv,index]]),notionToken:'test',
    notionTool:async (call,pages,token,approved)=>{
      actions.push(call.tool);
      if (call.tool === 'notion_read') {
        pages.pages[0].read = true;
        return {content:'AET-001',start:0,path:call.page};
      }
      assert.equal(approved,true);
      return {ok:true};
    }
  });
  vm.runInContext(src.slice(src.indexOf('async function processAutoTools'),src.indexOf('function openSettings()')),ctx);
  const msg = tool => ({toolCalls:[{status:'pending',call:{tool,page:'12345678',text:'verified'}}]});
  await ctx.processAutoTools(conv,msg('notion_read'));
  assert.match(conv.messages[0].content,/AET-001/);
  assert.ok(index.feedback.has(conv.messages[0]));
  planModeToggle.checked = true;
  const blocked = msg('notion_log');
  await ctx.processAutoTools(conv,blocked);
  assert.equal(blocked.toolCalls[0].status,'rejected');
  planModeToggle.checked = false;
  const proposal = msg('notion_log');
  await ctx.processAutoTools(conv,proposal);
  assert.match(proposal.toolCalls[0].confirmReason,/Sprint[\s\S]*verified/);
  assert.deepEqual(actions,['notion_read']);
  await ctx.handleToolDecision(conv,proposal,0,true);
  assert.deepEqual(actions,['notion_read','notion_log']);

  const apiLog = {...msg('notion_log'),providerId:'deepseek-api'};
  await ctx.processAutoTools(conv,apiLog);
  assert.equal(apiLog.toolCalls[0].status,'done');
  assert.deepEqual(actions,['notion_read','notion_log','notion_log']);

  const stale = {...msg('notion_log'),providerId:'deepseek-api',logRoot:'previous-project'};
  await ctx.processAutoTools(conv,stale);
  assert.equal(stale.toolCalls[0].status,'rejected');

  const apiPlan = {...msg('notion_log'),providerId:'deepseek-api',isPlanTurn:true};
  await ctx.processAutoTools(conv,apiPlan);
  assert.equal(apiPlan.toolCalls[0].status,'rejected');

  ctx.els.agentModeToggle={checked:true};
  ctx.isReadOnlyCommand=()=>false;
  for (const tool of ['write_file','edit_file','delete_file','apply_patch','run_command']) {
    const mutation = {...msg(tool),providerId:'deepseek-api'};
    await ctx.processAutoTools(conv,mutation);
    assert.equal(mutation.toolCalls[0].status,'pending',tool);
  }
  assert.deepEqual(actions,['notion_read','notion_log','notion_log']);
});

test('batch routes individual workspace aliases and rejects stale roots', async()=>{
  const noop=()=>{};
  const dirs=['D:/one','D:/two'];
  const state={workspaces:dirs,workspacePath:dirs[0],workspaceRevision:1};
  const ran=[];
  const ctx=vm.createContext({
    state, els:{agentModeToggle:{checked:true}}, WEB_TOOLS:new Set(), FILE_MOD_TOOLS:new Set(),
    queuedTools:new WeakSet(), renderMessages:noop,saveStorage:noop,startWork:noop,endWork:noop,
    setToolPanelOpen:noop,closeFilePreview:noop,setGenerating:noop,markToolEffects:noop,
    storedToolResult:noop,formatToolResultForModel,buildToolFeedback,executeAssistantTurn:noop,
    executeAnyTool:async(call,opts)=>{ran.push(opts.workspace);return {content:'ok'};}
  });
  vm.runInContext(src.slice(src.indexOf('async function processAutoTools'),src.indexOf('function openSettings()')),ctx);
  const calls=parseToolCalls('<tool_call>{"tool":"batch_tools","calls":[{"tool":"read_file","path":"a","workspace":"W2"},{"tool":"read_file","path":"a","workspace":"W1"}]}</tool_call>');
  const msg=()=>({toolRoots:dirs.slice(),workspaceRevision:1,toolCalls:calls.map(call=>({call,status:'pending'}))});
  await ctx.processAutoTools({messages:[]},msg());
  assert.deepEqual(ran,[dirs[1],dirs[0]]);
  state.workspaceRevision++;
  const stale=msg();
  await ctx.processAutoTools({messages:[]},stale);
  assert.equal(stale.toolCalls[0].status,'rejected');
  assert.equal(ran.length,2);
});
