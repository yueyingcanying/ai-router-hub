window.__AI_ROUTER_COMMON__?.registerAdapter({
  name: 'ChatGPT',
  inputSelectors: [
    '#prompt-textarea',
    'div[contenteditable="true"][id="prompt-textarea"]',
    'textarea[data-id="root"]',
    'div[contenteditable="true"][role="textbox"]'
  ],
  sendButtonSelectors: [
    'button[data-testid="send-button"]',
    'button[aria-label*="Send message"]',
    'button[aria-label*="Send"]',
    'button[aria-label*="发送"]'
  ],
  responseSelectors: [
    '[data-message-author-role="assistant"] .markdown',
    '[data-message-author-role="assistant"]'
  ],
  generatingSelectors: [
    'button[data-testid="stop-button"]',
    'button[data-testid="composer-stop-button"]',
    'button[aria-label*="Stop"]',
    'button[aria-label*="停止"]'
  ],
  extractLastResponse(promptTrimmed) {
    // 只认 assistant 角色节点，避免把用户消息（含共享简报回声）当成回复抓走
    const nodes = document.querySelectorAll('[data-message-author-role="assistant"]');
    if (!nodes.length) return '';
    const last = nodes[nodes.length - 1];
    const md = last.querySelector('.markdown') || last;
    const txt = (md.innerText || '').trim();
    if (!txt || txt === promptTrimmed) return '';
    const bAt = txt.indexOf('[共享工作区简报'); const mAt = txt.indexOf('[Hub会话记忆');
    if (bAt !== -1 && bAt < 80 && txt.slice(bAt, bAt + 200).includes('工作区路径')) return '';
    if (mAt !== -1 && mAt < 80 && txt.length > 200) return '';
    return txt;
  }
});
