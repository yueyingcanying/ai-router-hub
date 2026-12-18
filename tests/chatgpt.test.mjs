import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = name => readFileSync(new URL('../adapters/' + name + '.js', import.meta.url), 'utf8');
function body(text) {
  return { nodeType: 1, tagName: 'DIV', childElementCount: 0, matches: () => false,
    checkVisibility: () => true, childNodes: [{ nodeType: 3, nodeValue: text }] };
}
function fixture() {
  const headings = [], legacy = [], events = [];
  let now = 0, tick, config;
  const context = vm.createContext({
    window: {}, location: new URL('https://chatgpt.com/'),
    document: {
      querySelector: () => null,
      querySelectorAll: s => s === 'main h4.sr-only' ? headings :
        s === '[data-message-author-role="assistant"]' ? legacy : []
    },
    Date: { now: () => now },
    setInterval(fn) { tick = fn; return 1; }, clearInterval() { tick = null; },
    chrome: { runtime: { id: 'test', sendMessage: msg => events.push(msg) } }
  });
  vm.runInContext(source('common').replace('= { registerAdapter, replyMarkdown', '= { startWatchingResponse, registerAdapter, replyMarkdown'), context);
  const api = context.window.__AI_ROUTER_COMMON__;
  api.registerAdapter = value => { config = value; };
  vm.runInContext(source('chatgpt'), context);
  return { headings, legacy, events,
    watch(prevCount = 0, prevLastText = '') {
      api.startWatchingResponse({ config, requestId: 'r', prevCount, prevLastText, prevSelectorIndex: 0 });
    },
    advance(ms) { now += ms; tick?.(); }
  };
}

test('新版附件轮不回传用户工具结果，保留进度和后续正文并结束等待', () => {
  const f = fixture();
  const old = '<tool_call>{"tool":"read_file"}</tool_call>';
  f.headings.push({ innerText: 'ChatGPT 说：', nextElementSibling: body(old) });
  f.watch(1, old);
  f.headings.push({ innerText: '你说：', nextElementSibling: body('[TOOL_RESULT read_file] README.md') });
  f.advance(6000);
  assert.equal(f.events.length, 0);
  const reply = body('50% 已完成 3 / 6 项任务');
  f.headings.push({ innerText: 'ChatGPT 说：', nextElementSibling: reply },
    { innerText: '最新一条回复', nextElementSibling: body('Instant') });
  f.advance(400);
  reply.childNodes.push({ nodeType: 3, nodeValue: ' 本次仅进行了读取。' });
  f.advance(1000);
  f.advance(2600);
  assert.deepEqual(f.events.map(e => e.done), [false, false, true]);
  assert.equal(f.events.at(-1).text, '50% 已完成 3 / 6 项任务 本次仅进行了读取。');
});

test('旧版角色节点和英文标题均可读取', () => {
  for (const modern of [false, true]) {
    const f = fixture();
    f.watch();
    if (modern) f.headings.push({ innerText: 'ChatGPT said:', nextElementSibling: body('OK') });
    else f.legacy.push(body('OK'));
    f.advance(400);
    assert.equal(f.events[0].text, 'OK');
  }
});

test('读取异常只发一次错误并终止轮询', () => {
  const f = fixture();
  f.watch();
  f.legacy.push({ nodeType: 1 });
  f.advance(400);
  f.advance(400);
  assert.deepEqual(f.events.map(e => e.type), ['STREAM_ERROR']);
});
