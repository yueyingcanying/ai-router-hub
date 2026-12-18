import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanWebReply, webDisclaimer } from '../web-reply.js';

test('清除截图中紧贴工具调用或正文的网页文案', () => {
  const prefix = 'ChatGPT 说：ChatGPT';
  const footer = 'ChatGPT 可能会出错。请核查重要信息。 最新一条回复';
  for (const body of ['', '成功了！', '<tool_call>{"tool":"list_dir"}</tool_call>']) {
    assert.equal(cleanWebReply('gpt-web', prefix + body + footer), body);
  }
});

test('各网页模型共用一条提示，自动路由跟随最近的助手', () => {
  const messages = [];
  for (const [id, name] of Object.entries({
    'gpt-web': 'ChatGPT', 'claude-web': 'Claude', 'gemini-web': 'Gemini', 'grok-web': 'Grok'
  })) {
    messages.push({ role: 'assistant', providerId: id }, { role: 'user' });
    const notice = name + ' 可能会出错。请核查重要信息。';
    assert.equal(webDisclaimer('auto', messages), notice);
    assert.equal(webDisclaimer(id), notice);
    assert.equal(cleanWebReply(id, name + ' 说：' + name + '正文\n' + notice), '正文');
  }
  assert.equal(webDisclaimer('auto'), '');
  assert.equal(webDisclaimer('qwen-api', messages), '');
});

test('保留正常正文、其他模型引用和 API 消息', () => {
  const quote = 'ChatGPT 说：ChatGPT 可能会出错。请核查重要信息。';
  assert.equal(cleanWebReply('gpt-web', '引用 ' + quote + ' 结束'), '引用 ' + quote + ' 结束');
  assert.equal(cleanWebReply('gpt-web', 'ChatGPT 的最新一条回复'), 'ChatGPT 的最新一条回复');
  assert.equal(cleanWebReply('claude-web', quote), quote);
  assert.equal(cleanWebReply('deepseek-api', quote), quote);
  assert.equal(cleanWebReply('gpt-web', 'OK\nChatGPT can make mistakes. Check important info.'), 'OK');
});
