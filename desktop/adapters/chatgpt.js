window.__AI_ROUTER_COMMON__?.registerAdapter({
  name: 'ChatGPT',
  composer: 'form, #thread-bottom-container, [data-testid="composer"]',
  attachmentCards: '[data-testid^="attachment-"]:not([data-testid*="menu"]):not([data-testid*="button"]),[data-testid="file-preview"],[data-testid^="file-thumbnail"],[data-file-id],.group:has(button[aria-label*="Remove file" i]),.group:has(button[aria-label*="移除文件"])',
  userMessageSelector: '[data-message-author-role="user"],[data-testid="user-message"]',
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
  // 新版用无障碍标题区分发言人，正文和进度卡片都在相邻容器内。
  responseNodes() {
    const headings = Array.from(document.querySelectorAll('main h4.sr-only'));
    const replies = headings.filter(h => /^ChatGPT\s*(?:说|說|said|says)\s*[:：]?$/i.test(h.innerText.trim()));
    if (replies.length) return replies.map(h => h.nextElementSibling).filter(Boolean);
    return document.querySelectorAll('[data-message-author-role="assistant"]');
  },
  allowMainDiff: false,
  generatingSelectors: [
    'button[data-testid="stop-button"]',
    'button[data-testid="composer-stop-button"]',
    'button[aria-label*="Stop"]',
    'button[aria-label*="停止"]'
  ]
});
