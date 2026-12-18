const providers = new Map([
  ['gpt-web', 'ChatGPT'],
  ['claude-web', 'Claude'],
  ['gemini-web', 'Gemini'],
  ['grok-web', 'Grok']
]);

export function webDisclaimer(mode, messages = []) {
  const id = mode === 'auto'
    ? messages.findLast(m => m.role === 'assistant')?.providerId
    : mode;
  const name = providers.get(id);
  return name ? name + ' 可能会出错。请核查重要信息。' : '';
}

// 网页回退抓取可能把无障碍标签、模型名和回复拼在一起，甚至没有换行。
const rules = new Map();
for (const [id, name] of providers) {
  const prefix = new RegExp('^\\s*' + name + '\\s*(?:说|said|says)\\s*[:：]\\s*(?:' + name + '\\s*)?', 'i');
  const footer = new RegExp(name + '\\s*(?:' + [
    '可能(?:会)?(?:出错|犯错|提供不准确的信息)[。，,！! ]\\s*请(?:务必|仔细|注意)?(?:核查|核实|检查|核对|验证)(?:重要信息|回答内容|回复内容)[。.!！]?',
    '是(?:一款)?\\s*(?:AI|人工智能)[，,]\\s*可能会出错[。.]\\s*请仔细检查回复[。.]?',
    'can make mistakes\\.\\s*(?:Check important info\\.?|Please double-check responses\\.)',
    'is AI and can make mistakes\\.\\s*Please double-check responses\\.',
    'can make mistakes, so double-check it\\.?'
  ].join('|') + ')\\s*$', 'i');
  rules.set(id, { prefix, footer });
}

export function cleanWebReply(id, text) {
  const rule = rules.get(id);
  if (!rule) return text;
  const withoutLabel = text.replace(/(?:最新一条回复|Latest response)\s*$/i, '');
  // 仅当导航标签紧跟免责声明时才一起删除。
  const body = rule.footer.test(withoutLabel) ? withoutLabel.replace(rule.footer, '').trimEnd() : text;
  return body.replace(rule.prefix, '');
}
