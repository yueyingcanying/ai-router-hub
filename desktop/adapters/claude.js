window.__AI_ROUTER_COMMON__?.registerAdapter({
  name: 'Claude',
  composer: 'form, fieldset, [data-testid="chat-input"]',
  attachmentCards: '[data-testid^="file-thumbnail"],[data-testid^="attachment-"]:not([data-testid*="menu"]):not([data-testid*="button"]),[data-testid^="file-preview"],[data-file-id]',
  userMessageSelector: '[data-testid="user-message"],[data-is-user-message="true"]',
  inputSelectors: [
    'div[contenteditable="true"].ProseMirror',
    'fieldset div[contenteditable="true"]',
    'div[contenteditable="true"][role="textbox"]'
  ],
  sendButtonSelectors: [
    'button[aria-label="Send message"]',
    'button[aria-label="Send Message"]',
    'button[data-testid="send-button"]',
    'button[aria-label*="Send" i]',
    'button[aria-label*="发送"]'
  ],
  responseSelectors: [
    '[data-is-streaming] .standard-markdown',
    '[data-is-streaming] .font-claude-response',
    '.standard-markdown',
    '.font-claude-response',
    '.font-claude-message'
  ],
  generatingSelectors: [
    'button[aria-label*="Stop" i]',
    'button[aria-label*="停止"]',
    '[data-is-streaming="true"]'
  ],
  extractLastResponse(promptTrimmed) {
    const main = document.querySelector('main') || document.body;
    const streamingNodes = main.querySelectorAll('[data-is-streaming]');
    if (streamingNodes.length > 0) {
      const lastStream = streamingNodes[streamingNodes.length - 1];
      const md = lastStream.querySelector('.standard-markdown, .font-claude-response, .font-claude-message, .prose');
      const txt = window.__AI_ROUTER_COMMON__.replyMarkdown(md || lastStream);
      if (txt && txt !== promptTrimmed) return txt;
    }

    const candidates = Array.from(
      main.querySelectorAll('.standard-markdown, .font-claude-response, .font-claude-message')
    ).filter((el) => {
      if (el.closest('form, header, nav, aside, [data-testid="user-message"]')) return false;
      const txt = (el.innerText || '').trim();
      return txt.length > 0 && (!promptTrimmed || txt !== promptTrimmed);
    });
    if (candidates.length > 0) {
      return window.__AI_ROUTER_COMMON__.replyMarkdown(candidates.at(-1));
    }
    return '';
  }
});
