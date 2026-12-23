import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { isReadOnlyCommand, parseToolCalls } from '../bridge-client.js';
import { createPersistentRun, persistentPrompt } from '../persistent.js';
import { buildToolFeedback, formatToolResultForModel } from '../tool-feedback.js';

test('only simple Windows command queries are automatic', () => {
  for (const cmd of ['dir', 'DIR /b /s src\\*.js', 'type "项目 文档\\README.md"', 'echo ok', 'cd', 'ver', 'date /T', 'time /t']) {
    assert.equal(isReadOnlyCommand(cmd, 'Win32'), true, cmd);
    assert.equal(isReadOnlyCommand(cmd, 'Linux x86_64'), false, cmd);
  }
  for (const cmd of ['echo test>>.gitignore', 'dir & del x', 'type a | more', 'dir\ncopy x y',
    'echo %VAR%', 'echo !VAR!', 'echo ^>x', 'type ..\\secret', 'type C:\\file', 'dir \\\\server\\share',
    'type "a" "b"', 'type nul', 'del a', 'powershell -File a.ps1', 'cmd /c dir', 'npm test', 'git clean', '', null]) {
    assert.equal(isReadOnlyCommand(cmd, 'Win32'), false, String(cmd));
  }
});

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const noop = () => {};
const cases = [
  ['run_command', 'approve', 'exitCode: 0\nok', 'echo test >> .gitignore'],
  ['run_command', 'auto', 'exitCode: 0\nok', 'dir /b'],
  ['write_file', 'approve', 'ok'],
  ['delete_file', 'reject', '用户拒绝执行此操作。'],
  ['edit_file', 'approve', 'ok'],
  ['list_dir', 'auto', 'ok'],
  ['read_file', 'auto', 'path: a.txt\nfile contents'],
  ['web_search', 'auto', 'ok'],
  ['fetch_url', 'auto', 'ok'],
  ['list_dir', 'error', 'failed']
];
for (const [tool, mode, body, command] of cases) for (const fresh of [false, true]) {
  test(`web feedback only: ${tool} ${mode}, fresh thread = ${fresh}`, async () => {
    const prompts = [];
    const files = [];
    const executions = [];
    let reads = 0;
    const state = { settings: { bridge: { autoApproveWrites: true } }, pendingWebRequests: new Map() };
    const ctx = vm.createContext({
      state, els: { agentModeToggle: { checked: true }, webModeToggle: { checked: true } },
      AGENT_SYSTEM_PROMPT: 'agent', PROVIDER_LABELS: {}, WEB_TOOLS: new Set(['web_search', 'fetch_url']),
      buildToolFeedback, WEB_TOOLS_PROMPT: 'web', queuedTools: new Set(),
      FILE_MOD_TOOLS: new Set(['edit_file', 'write_file', 'delete_file']),
      closeFilePreview: noop, setToolPanelOpen: noop, webConfirmReason: noop,
      isReadOnlyCommand: cmd => isReadOnlyCommand(cmd, 'Win32'),
      startWork: noop, endWork: noop, renderMessages: noop, renderHistory: noop, saveStorage: noop,
      setGenerating: noop, prepareDiffSnapshot: noop, markToolEffects: noop, logToolExecution: noop,
      getAvailabilityMap: noop, parseToolCalls: () => [], hasToolCallTag: () => false,
      detectWebThreadReset: () => fresh, buildCombinedSystemPrompt: () => 'system',
      buildContextPromptForWeb: () => 'history', getWorkspaceBrief: () => { reads++; return 'brief'; },
      briefHash: () => 'hash', defangToolTags: s => s, cleanWebReply: (_, s) => s,
      executeAnyTool: (call, opts) => {
        executions.push(opts?.confirmed);
        if (mode === 'error') throw new Error('failed');
        return { exitCode: 0, output: 'ok', content: 'file contents' };
      }, storedToolResult: noop,
      formatToolResultForModel: (name, res, call) => res.error || ['run_command', 'read_file'].includes(name)
        ? formatToolResultForModel(name, res, call) : res.output,
      chrome: { runtime: { sendMessage(msg) {
        prompts.push(msg.prompt);
        files.push(...msg.files);
        state.pendingWebRequests.get(msg.requestId).onChunk('reply', true);
      } } }
    });
    for (const name of ['normalizeThreadUrl', 'buildAgentBlocks',
      'executeAssistantTurn', 'handleToolDecision', 'processAutoTools']) {
      const start = source.search(new RegExp('^(async )?function ' + name + '\\(', 'm'));
      vm.runInContext(source.slice(start, source.indexOf('\n}', start) + 2), ctx);
    }
    const msg = { role: 'assistant', providerId: 'claude-web', promptFingerprint: 'old',
      toolCalls: [{ call: { tool, command, path: 'a.txt' }, status: 'pending' }] };
    const conv = { messages: [msg] };
    const manual = mode === 'approve' || mode === 'reject';
    await ctx.processAutoTools(conv, msg);
    if (manual) {
      assert.equal(msg.toolCalls[0].status, 'pending');
      assert.deepEqual(executions, []);
      assert.deepEqual(prompts, []);
      await ctx.handleToolDecision(conv, msg, 0, mode === 'approve');
    }
    if (tool === 'run_command') assert.deepEqual(executions, [true]);
    const status = manual ? (mode === 'approve' ? ' (done)' : ' (rejected)') : '';
    const tag = mode === 'error' ? 'TOOL_ERROR' : 'TOOL_RESULT';
    assert.deepEqual(prompts, [`[${tag} ${tool}${status}]\n${body}`]);
    assert.deepEqual(files, []);
    assert.equal(reads, 0);
    assert.equal(conv.lastBriefHashByProvider, undefined);
    assert.equal(conv.messages.at(-1).promptFingerprint, fresh ? undefined : 'old');
    conv.messages.push({ role: 'user', content: 'next' });
    await ctx.executeAssistantTurn(conv, 'next', msg.providerId);
    assert.equal(reads, 0);
    assert.equal(prompts[1], 'system\n\nhistory');

    if (tool === 'list_dir' && mode === 'auto' && fresh) {
      let loads = 0;
      ctx.els.notionToggle = {checked:true};
      Object.assign(ctx, {
        notionTurns: new WeakMap(), notionToken:'key', notionInstructions:'notion rules',
        logInstructions:'write rules', picker:{ forTurn: () => ({text:'task-' + ++loads,journal:{}}) }, AbortController,
        buildCombinedSystemPrompt: (_, __, rules) => rules,
        extractThinkBlock: content => ({cleanContent:content}),
        streamOpenAICompatible: ({messages}) => prompts.push(messages)
      });
      state.settings.deepseek = {model:'test'};
      await ctx.executeAssistantTurn(conv, 'web', msg.providerId);
      assert.match(prompts.at(-1), /task-1[\s\S]*notion rules[\s\S]*write rules/);
      await ctx.executeAssistantTurn(conv, 'feedback', msg.providerId, [], 'tool_result');
      assert.equal(prompts.at(-1), 'feedback');
      conv.messages.push({role:'user',content:'api'});
      await ctx.executeAssistantTurn(conv, 'api', 'deepseek-api');
      assert.match(prompts.at(-1)[0].content, /Hub 工具调用[\s\S]*notion rules[\s\S]*write rules[\s\S]*自动追加/);
      const apiCalls = [];
      ctx.parseToolCalls = parseToolCalls;
      ctx.notionTool = async call => {
        apiCalls.push(call);
        return {output:'Notion page read'};
      };
      ctx.picker.forTurn = () => ({
        text:'Project 12345678',journal:{},pages:[{code:'12345678'}]
      });
      ctx.streamOpenAICompatible = ({messages,onChunk}) => {
        if (!messages.at(-1).content.includes('[TOOL_RESULT')) {
          onChunk({content:'<tool_call>{"tool":"notion_read","page":"12345678"}</tool_call>'});
        } else {
          assert.match(messages.at(-1).content,/Notion page read/);
          onChunk({content:'已读取'});
        }
      };
      ctx.patchStreamingMessage = noop;
      conv.messages.push({role:'user',content:'read Notion'});
      await ctx.executeAssistantTurn(conv,'read Notion','deepseek-api');
      assert.equal(apiCalls.length,1);
      assert.equal(apiCalls[0].tool,'notion_read');
      assert.equal(conv.messages.at(-1).content,'已读取');
      ctx.els.planModeToggle = {checked:true};
      ctx.PLAN_SYSTEM_PROMPT = 'plan only';
      const plan = await ctx.buildAgentBlocks(conv,msg.providerId,{notion:'project',journal:{}});
      assert.doesNotMatch(plan.sysPrompt,/write rules/);
      ctx.els.planModeToggle.checked=false;
      const missing = await ctx.buildAgentBlocks(conv,msg.providerId,{notion:'project'});
      assert.doesNotMatch(missing.sysPrompt,/write rules/);
      assert.match(prompts.at(-1).at(-1).content, /task-2\n\napi/);
      assert.equal(loads, 2);
      const count = prompts.length;
      ctx.picker.forTurn = () => { throw new Error('Notion unavailable'); };
      await ctx.executeAssistantTurn(conv, 'retry', msg.providerId);
      assert.equal(prompts.length, count);
      assert.equal(conv.messages.at(-1).error, 'Notion unavailable');
    }

    if (tool === 'run_command' && mode === 'approve' && fresh) {
      Object.assign(ctx, { createPersistentRun, persistentPrompt, parseToolCalls, patchStreamingMessage: noop });
      state.persistentRuns = new WeakMap();
      ctx.els.persistentModeToggle = {checked:true};
      const commandTag = '<tool_call>{"tool":"run_command","command":"npm test","session":"build"}</tool_call>';
      const replies = ['接下来我将执行测试。', commandTag,
        '<tool_call>{"tool":"write_file","path":"a.txt","content":"ok"}</tool_call>', '已完成'];
      ctx.chrome.runtime.sendMessage = ({requestId}) => state.pendingWebRequests.get(requestId).onChunk(replies.shift(), true);
      executions.length = 0;
      await ctx.executeAssistantTurn(conv, 'build', msg.providerId);
      assert.equal(conv.messages.at(-1).content, '已完成');
      assert.deepEqual(executions, [true, true]);
      replies.push(...Array(60).fill(commandTag), '长任务完成');
      await ctx.executeAssistantTurn(conv, 'long task', msg.providerId);
      assert.equal(conv.messages.at(-1).content, '长任务完成');
      assert.equal(executions.length, 62);
      replies.push(...Array(5).fill(commandTag));
      ctx.executeAnyTool = () => ({exitCode:1,output:'failed'});
      await ctx.executeAssistantTurn(conv, 'retry', msg.providerId);
      assert.equal(replies.length, 0);
      assert.match(conv.messages.at(-2).error, /连续失败 5 次/);
      replies.push(commandTag);
      ctx.parseToolCalls = text => {
        state.persistentRuns = new WeakMap();
        ctx.els.persistentModeToggle.checked = false;
        return parseToolCalls(text);
      };
      await ctx.executeAssistantTurn(conv, 'disable', msg.providerId);
      assert.equal(conv.messages.at(-1).toolCalls[0].status, 'pending');
    }

    if (tool === 'list_dir' && mode === 'auto' && !fresh) {
      // Successful tools keep running; malformed outputs have their own bounded correction budget.
      conv.agentRound = 20;
      let turns = 0;
      ctx.parseToolCalls = () => ++turns <= 25 ? [{ tool: 'list_dir' }] : [];
      ctx.hasToolCallTag = () => turns <= 50;
      await ctx.executeAssistantTurn(conv, 'continue', msg.providerId);
      assert.equal(turns, 28);
      assert.equal(executions.length, 26);
      assert.equal(prompts.filter(p => p.startsWith('[TOOL_PARSE_ERROR]')).length, 2);
      assert.match(conv.messages.at(-1).error, /最多纠错 2 次/);
      ctx.parseToolCalls = () => [{ tool: 'list_dir' }];
      ctx.executeAnyTool = () => { state.stopRequested = true; return { output: 'stopped' }; };
      const before = prompts.length;
      await ctx.executeAssistantTurn(conv, 'stop', msg.providerId);
      assert.equal(prompts.length, before + 1);
    }
  });
}

test('Persistent resets text-only followups after tool execution', () => {
  const run = createPersistentRun();
  assert.equal(run.needsContinuation('已验证完成。'), false);
  for (const expected of [true,true,false]) assert.equal(run.needsContinuation('[CONTINUE]'), expected);
  run.afterTools([{status:'done'}]);
  assert.equal(run.needsContinuation('[CONTINUE]'), true);
});
