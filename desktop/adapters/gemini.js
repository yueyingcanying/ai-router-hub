window.__AI_ROUTER_COMMON__?.registerAdapter({
  name: 'Gemini',
  composer: 'input-area-v2, input-area, .input-area-container, form',
  attachmentCards: 'file-preview, image-preview, .file-preview, .image-preview, .file-chip, mat-chip, [data-test-id="file-preview"]',
  userMessageSelector: 'user-query,[data-testid="user-query"]',
  inputSelectors: [
    'rich-textarea div[contenteditable="true"]',
    '.ql-editor[contenteditable="true"]',
    'div[contenteditable="true"][role="textbox"]'
  ],
  sendButtonSelectors: [
    'button.send-button',
    'button[aria-label*="Send"]',
    'button[aria-label*="发送"]'
  ],
  responseSelectors: [
    'model-response .markdown',
    'model-response message-content',
    '.model-response-text',
    'message-content'
  ],
  generatingSelectors: [
    'button[aria-label*="Stop"]',
    'button.stop-button',
    'mat-progress-bar'
  ]
});
