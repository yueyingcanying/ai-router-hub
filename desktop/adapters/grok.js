window.__AI_ROUTER_COMMON__?.registerAdapter({
  name: 'Grok',
  composer: 'form, [data-testid="composer"]',
  attachmentCards: '[data-testid^="attachment-"]:not([data-testid*="menu"]):not([data-testid*="button"]),[data-testid^="file-preview"],[data-file-id],.file-preview',
  userMessageSelector: '[data-testid="user-message"],[data-message-author-role="user"]',
  inputSelectors: [
    'textarea[aria-label*="Ask"]',
    'textarea[placeholder*="Ask"]',
    'form textarea',
    'div[contenteditable="true"][role="textbox"]',
    'textarea'
  ],
  sendButtonSelectors: [
    'button[aria-label*="Submit"]',
    'button[aria-label*="Send"]',
    'button[aria-label*="发送"]',
    'form button[type="submit"]:not([disabled])'
  ],
  responseSelectors: [
    '.response-content-markdown',
    '[class*="response-content"]',
    '[data-testid="markdown-viewer"]',
    'article .markdown',
    '[class*="message-bubble"] .prose'
  ],
  generatingSelectors: [
    'button[aria-label*="Stop"]',
    'button[aria-label*="停止"]',
    'button[aria-label*="Cancel"]',
    '[aria-busy="true"]'
  ],
  extractLastResponse(promptTrimmed) {
    const main = document.querySelector('main') || document.body;
    const bubbles = Array.from(
      main.querySelectorAll('[class*="message"], [class*="Message"], article, [data-testid*="message"]')
    ).filter((el) => {
      if (el.closest('form') || el.closest('header') || el.closest('nav')) return false;
      if (el.querySelector('textarea, [contenteditable="true"]')) return false;
      const txt = (el.innerText || '').trim();
      return txt.length > 8;
    });

    const pickText = (el) => {
      const md = el.querySelector('.markdown, .prose, [class*="markdown"], [class*="response"]');
      return window.__AI_ROUTER_COMMON__.replyMarkdown(md || el);
    };

    for (let i = bubbles.length - 1; i >= 0; i--) {
      const txt = pickText(bubbles[i]);
      if (!txt) continue;
      if (promptTrimmed && (txt === promptTrimmed || promptTrimmed.startsWith(txt.slice(0, 80)))) continue;
      return txt;
    }

    const candidates = Array.from(main.querySelectorAll('div[dir="auto"], div[dir="ltr"]')).filter((el) => {
      if (el.closest('form') || el.closest('header') || el.closest('nav')) return false;
      return (el.innerText || '').trim().length > 0;
    });
    if (candidates.length === 0) return '';
    const lastEl = candidates[candidates.length - 1];
    const bubble = lastEl.closest('[class*="message"], [class*="response"], [class*="prose"]') || lastEl;
    const txt = window.__AI_ROUTER_COMMON__.replyMarkdown(bubble);
    if (promptTrimmed && txt === promptTrimmed) return '';
    return txt;
  }
});
