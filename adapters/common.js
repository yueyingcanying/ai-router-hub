(() => {
  // 旧实例 runtime 已失效（扩展重载）时允许新注入接管
  if (window.__AI_ROUTER_COMMON__?.isAlive?.()) return;

  let activeWatch = null;

  function queryFirst(selectors) {
    for (const sel of selectors) {
      try {
        const el = document.querySelector(sel);
        if (el) return el;
      } catch {
        /* invalid selector */
      }
    }
    return null;
  }

  function queryAllLast(config) {
    if (config.responseNodes) {
      const list = config.responseNodes();
      return { list, last: list[list.length - 1] || null, selectorIndex: 0 };
    }
    const selectors = config.responseSelectors;
    for (let i = 0; i < selectors.length; i++) {
      const sel = selectors[i];
      try {
        const list = document.querySelectorAll(sel);
        if (list && list.length > 0) {
          return { list, last: list[list.length - 1], selectorIndex: i };
        }
      } catch {
        /* invalid selector */
      }
    }
    return { list: [], last: null, selectorIndex: -1 };
  }

  // 只传递文本和 Markdown 结构，不把第三方页面的 HTML 注入扩展。
  function replyMarkdown(root) {
    const block = s => s ? '\n' + s + '\n' : '';
    const skip = el => el.matches('form,nav,aside,textarea,script,style,button,svg,[role="dialog"],[hidden],.sr-only,[aria-hidden="true"]') ||
      !el.checkVisibility({ visibilityProperty: true }) && getComputedStyle(el).display !== 'contents';
    const children = el => Array.from(el.childNodes, visit).join('');

    // 部分网页用带图标的平铺行绘制目录，层级只体现在图标的横坐标上。
    function fileTree(el) {
      if (el.childElementCount < 2 || !el.firstElementChild.querySelector('svg')) return '';
      const rows = [];
      const offsets = [];
      for (const row of el.children) {
        if (skip(row)) continue;
        const icon = row.querySelector('svg');
        if (!icon || !row.innerText) return '';
        const label = row.innerText.trim();
        if (!label || /[\r\n<>]/.test(label)) return '';
        if (!rows.length && !/^(?:[A-Za-z]:[\\/]|\/)|[\\/]$/.test(label)) return '';
        const x = icon.getBoundingClientRect().left;
        while (offsets.length && x < offsets.at(-1) - 6) offsets.pop();
        if (!offsets.length || x > offsets.at(-1) + 6) offsets.push(x);
        rows.push('  '.repeat(offsets.length - 1) + '- ' + label);
      }
      return rows.some(row => row.startsWith('  ')) ? block(rows.join('\n')) : '';
    }

    function table(el) {
      const rows = Array.from(el.rows).filter(row => !skip(row)).map(row =>
        Array.from(row.cells).filter(cell => !skip(cell)).map(cell =>
          children(cell).trim().replace(/\n+/g, ' ').replaceAll('|', '\\|')));
      if (!rows.length) return '';
      const width = Math.max(...rows.map(row => row.length));
      rows.splice(1, 0, Array(width).fill('---'));
      return block(rows.map(row => '| ' + row.join(' | ') + ' |').join('\n'));
    }

    function list(el) {
      const items = Array.from(el.children).filter(item => item.matches('li,[role="treeitem"]') && !skip(item));
      if (!items.length) return block(children(el).trim());
      return block(items.map((item, i) => {
        const marker = el.tagName === 'OL' ? (el.start + i) + '. ' : '- ';
        return marker + children(item).trim().replace(/\n(?:[ \t]*\n)*/g, '\n  ');
      }).join('\n'));
    }

    function visit(el) {
      if (el.nodeType === 3) {
        const text = el.nodeValue;
        return text.includes('\n') && !text.trim() && !el.parentElement.closest('pre') ? '' : text;
      }
      if (el.nodeType !== 1 || skip(el)) return '';
      const tag = el.tagName;
      if (tag === 'BR') return '\n';
      if (tag === 'DIV') {
        const tree = fileTree(el);
        if (tree) return tree;
      }
      if (tag === 'TABLE') return table(el);
      if (el.matches('ol,ul,[role="tree"],[role="group"]')) return list(el);
      if (tag === 'PRE') {
        const code = el.querySelector('code') || el;
        const lang = /language-(\w+)/.exec(code.className)?.[1] || '';
        const source = code === el && el.querySelector('button') ? children(el) : code.innerText;
        return block('\x60\x60\x60' + lang + '\n' + source.trimEnd() + '\n\x60\x60\x60');
      }
      const value = children(el);
      if (/^H[1-6]$/.test(tag)) return block('#'.repeat(Number(tag[1])) + ' ' + value.trim());
      if (tag === 'STRONG' || tag === 'B') return '**' + value + '**';
      if (tag === 'CODE') return '\x60' + value + '\x60';
      if (/^(P|DIV|SECTION|ARTICLE|BLOCKQUOTE|LI|HEADER)$/.test(tag)) return block(value.trim());
      return value;
    }
    return visit(root).trim();
  }

  function getCleanMainText() {
    const root = document.querySelector('main') || document.body;
    if (!root) return '';
    return replyMarkdown(root);
  }

  function normalizeForEcho(text) {
    return (text || '').replace(/\s+/g, ' ').trim();
  }

  // 抓到的文本若基本就是刚发出的提示词（或其一部分），那是页面回声，不是模型回复。
  // 长提示词带共享简报时回声排版与原文不同，必须按内容包含关系判，不能只比相等。
  function isPromptEcho(text, promptTrimmed) {
    const t = normalizeForEcho(text);
    if (!t) return true;
    const briefAt = t.indexOf('[共享工作区简报');
    const memAt = t.indexOf('[Hub会话记忆');
    // 真回声带简报结构（标记后紧跟工作区路径）；仅引用标记字样的真回答不误杀
    if (briefAt !== -1 && briefAt < 80 && t.slice(briefAt, briefAt + 200).includes('工作区路径')) return true;
    if (memAt !== -1 && memAt < 80 && t.length > 200) return true;
    const p = normalizeForEcho(promptTrimmed);
    if (!p) return false;
    if (t === p) return true;
    // 短回复（如示例里的 list_dir 工具调用）即使被提示词包含也不是回声
    if (t.length >= 120 && !t.includes('<tool_call>') && p.includes(t)) return true;
    if (p.length >= 30 && t.includes(p)) return true;
    // 回声常只截到提示词前半段：与提示词开头大段重合也算回声
    const head = p.slice(0, 120);
    if (head.length >= 60 && t.startsWith(head.slice(0, 60))) return true;
    return false;
  }

  function extractAddedReply(prevMainText, currMainText, promptTrimmed) {
    if (!currMainText || currMainText === prevMainText) return '';
    let added = '';
    if (prevMainText && currMainText.startsWith(prevMainText)) {
      added = currMainText.slice(prevMainText.length).trim();
    } else {
      const prevLines = prevMainText ? prevMainText.split('\n') : [];
      const currLines = currMainText.split('\n');
      let common = 0;
      while (common < prevLines.length && common < currLines.length && prevLines[common] === currLines[common]) {
        common++;
      }
      added = currLines.slice(common).join('\n').trim();
    }

    if (!added) return '';

    if (promptTrimmed) {
      if (added === promptTrimmed) return '';
      if (added.startsWith(promptTrimmed)) {
        added = added.slice(promptTrimmed.length).trim();
      } else {
        const lines = added.split('\n');
        const idx = lines.findIndex((l) => l.trim() === promptTrimmed);
        if (idx !== -1 && idx < 4) {
          added = lines.slice(idx + 1).join('\n').trim();
        }
      }
      // 长提示词（共享简报+会话记忆+问题）在页面里的回声排版与原文不一致，
      // 上面的精确匹配会失效。只要新增文本里还带着简报/记忆标记，
      // 就切掉提示词最后一行（真正的用户问题）之前的所有内容。
      if (added.includes('[共享工作区简报') || added.includes('[Hub会话记忆')) {
        const promptLines = promptTrimmed.split('\n').map((l) => l.trim()).filter(Boolean);
        const lastLine = promptLines[promptLines.length - 1] || '';
        const pos = lastLine ? added.indexOf(lastLine) : -1;
        if (pos !== -1) {
          added = added.slice(pos + lastLine.length).trim();
        }
        const leftover = normalizeForEcho(added);
        const bAt = leftover.indexOf('[共享工作区简报');
        const mAt = leftover.indexOf('[Hub会话记忆');
        if ((bAt !== -1 && bAt < 80) || (mAt !== -1 && mAt < 80)) {
          return '';
        }
      }
      if (isPromptEcho(added, promptTrimmed)) return '';
    }
    return added;
  }

  // 输入框里若同一份文本被重复插入（粘贴事件+insertText 叠加、或新旧脚本各写一遍），
  // 识别出来并只保留一份，避免提示词成倍发送、白烧 token。
  function dedupeInsertedText(current, text) {
    const cur = (current || '').trim();
    const want = (text || '').trim();
    if (!cur || !want || cur === want) return cur;
    if (cur.startsWith(want)) {
      const rest = cur.slice(want.length).trim();
      if (rest.startsWith(want.slice(0, Math.min(80, want.length)))) return want;
    }
    const first = cur.indexOf(want);
    if (first !== -1 && cur.indexOf(want, first + want.length) !== -1) return want;
    return cur;
  }

  function resetInputToSingle(el, text) {
    try {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand('delete', false, null);
      document.execCommand('insertText', false, text);
    } catch {
      /* fall through */
    }
    if (dedupeInsertedText(el.innerText || '', text) !== (el.innerText || '').trim()) {
      el.textContent = text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    }
  }

  function setInputText(el, text) {
    if (!el) return false;
    el.focus();

    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) {
        setter.call(el, text);
      } else {
        el.value = text;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }

    try {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand('delete', false, null);
    } catch {
      el.textContent = '';
    }

    // 只用一种写入方式：先 insertText，确认没写进去才走粘贴事件。
    // 两条路径叠加会让同一份提示词在输入框里出现两三遍。
    let inserted = false;
    try {
      inserted = document.execCommand('insertText', false, text) &&
        (el.innerText || '').trim().length > 0;
    } catch {
      inserted = false;
    }
    if (!inserted) {
      try {
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        el.dispatchEvent(new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dt
        }));
        inserted = (el.innerText || '').trim().length > 0;
      } catch {
        inserted = false;
      }
    }
    if (!inserted) {
      el.textContent = text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    }
    // 发送前最后一道闸：内容若是同一份文本重复多遍，重置成一份
    const current = (el.innerText || '').trim();
    if (dedupeInsertedText(current, text) !== current) {
      resetInputToSingle(el, text);
    }
    return (el.innerText || el.value || '').trim().length > 0;
  }

  function buildFileObjects(filesPayload) {
    const out = [];
    for (const f of filesPayload || []) {
      if (!f || !f.name) continue;
      const mime = f.type || 'text/plain';
      if (f.base64) {
        const bin = atob(f.base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        out.push(new File([bytes], f.name, { type: mime }));
      } else {
        out.push(new File([f.text || ''], f.name, { type: mime }));
      }
    }
    return out;
  }

  function attachFilesToPage(input, config, filesPayload) {
    const fileObjs = buildFileObjects(filesPayload);
    if (fileObjs.length === 0) return false;

    const dt = new DataTransfer();
    for (const file of fileObjs) dt.items.add(file);

    const fileInput =
      queryFirst(config.fileInputSelectors || []) ||
      input.closest('form')?.querySelector('input[type="file"]') ||
      document.querySelector('input[type="file"]');

    if (fileInput) {
      try {
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
        fileInput.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      } catch {
        /* fall through to paste/drop */
      }
    }

    try {
      input.focus();
      const pasteEv = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt
      });
      input.dispatchEvent(pasteEv);
      return true;
    } catch {
      /* fall through to drop */
    }

    try {
      const dropTarget = input.closest('form') || input;
      dropTarget.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dropTarget.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      dropTarget.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      return true;
    } catch {
      return false;
    }
  }

  function detectChallengeOrLogin(siteName) {
    const bodyText = (document.body?.innerText || '').slice(0, 1500).toLowerCase();
    if (
      document.querySelector('iframe[src*="challenges.cloudflare.com"]') ||
      document.querySelector('#cf-turnstile') ||
      bodyText.includes('verify you are human')
    ) {
      return `${siteName} 触发了人机验证，请切到该标签页手动完成`;
    }
    if (
      location.pathname.includes('/login') ||
      location.pathname.includes('/auth') ||
      location.hostname.includes('accounts.google.com')
    ) {
      return `${siteName} 尚未登录，请切到该标签页完成登录`;
    }
    return null;
  }

  function stopActiveWatch() {
    if (activeWatch?.timer) {
      clearInterval(activeWatch.timer);
    }
    if (activeWatch?.observer) {
      activeWatch.observer.disconnect();
    }
    activeWatch = null;
  }

  function safeSend(payload) {
    if (!chrome.runtime?.id) { stopActiveWatch(); return; }
    try {
      const p = chrome.runtime.sendMessage(payload);
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      stopActiveWatch();
    }
  }

  function emitChunk(requestId, text, done, partial = false) {
    safeSend({ type: 'STREAM_CHUNK', requestId, text, done, partial, threadUrl: location.href });
  }

  function emitError(requestId, message, needsUserAction = true) {
    safeSend({ type: 'STREAM_ERROR', requestId, needsUserAction, message });
  }

  let adapterRegistered = false;
  function registerAdapter(config) {
    if (adapterRegistered) return; // 同一实例重复注入适配器时不叠加监听
    adapterRegistered = true;
    const handle = (msg, sender, sendResponse) => {
      if (msg.type === 'PING_STATUS') {
        const challenge = detectChallengeOrLogin(config.name);
        if (challenge) {
          sendResponse({ ready: false, needsUserAction: true, reason: challenge });
          return;
        }
        const input = queryFirst(config.inputSelectors);
        if (!input) {
          sendResponse({
            ready: false,
            needsUserAction: true,
            reason: `${config.name} 未检测到输入框，请检查是否已登录`
          });
          return;
        }
        sendResponse({ ready: true, reason: '已就绪' });
        return;
      }

      if (msg.type === 'STOP_WATCH') {
        if (!msg.requestId || !activeWatch || activeWatch.requestId === msg.requestId) {
          stopActiveWatch();
        }
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === 'SEND_PROMPT') {
        const seenKey = `${msg.requestId || ''}`;
        const rootEl = document.documentElement;
        if (seenKey && rootEl.dataset.aiRouterLastRequest === seenKey) {
          sendResponse({ ok: true, duplicate: true });
          return;
        }
        const challenge = detectChallengeOrLogin(config.name);
        if (challenge) {
          sendResponse({ ok: false, needsUserAction: true, error: challenge });
          return;
        }

        const input = queryFirst(config.inputSelectors);
        if (!input) {
          sendResponse({
            ok: false,
            needsUserAction: true,
            error: `${config.name} 未找到输入框，请确认页面已登录`
          });
          return;
        }

        if (seenKey) rootEl.dataset.aiRouterLastRequest = seenKey;
        if (activeWatch && activeWatch.requestId !== msg.requestId) {
          const old = activeWatch;
          stopActiveWatch();
          if (old.lastEmitted) emitChunk(old.requestId, old.lastEmitted, true, true);
          else emitError(old.requestId, `${config.name} 的上一条请求被新请求打断`, false);
        }
        stopActiveWatch();
        sendResponse({ ok: true });

        const r = queryAllLast(config);
        const prevCount = r.list.length;
        const prevSelectorIndex = r.selectorIndex;
        const prevLastText = r.last ? replyMarkdown(r.last) : '';
        const prevExtracted = typeof config.extractLastResponse === 'function'
          ? (config.extractLastResponse(msg.prompt?.trim() || '') || '').trim()
          : '';
        const prevMainText = config.allowMainDiff === false ? '' : getCleanMainText();

        const hasFiles = Array.isArray(msg.files) && msg.files.length > 0;
        let promptToInsert = msg.prompt || '';
        let attachedOk = false;
        if (hasFiles) {
          attachedOk = attachFilesToPage(input, config, msg.files);
          if (!attachedOk) {
            const fallbackText = msg.files
              .filter((f) => f.text)
              .map((f) => `【附加文件: ${f.name}】\n\`\`\`\n${f.text}\n\`\`\``)
              .join('\n\n');
            if (fallbackText) {
              promptToInsert = promptToInsert ? `${promptToInsert}\n\n${fallbackText}` : fallbackText;
            }
          }
        }

        const didInsert = setInputText(input, promptToInsert);
        if (!didInsert && !attachedOk) {
          emitError(msg.requestId, `${config.name} 未能写入输入框，请切到该标签页检查`, true);
          return;
        }

        const beginWatch = () => {
          startWatchingResponse({
            config,
            requestId: msg.requestId,
            prompt: promptToInsert,
            prevCount,
            prevSelectorIndex,
            prevLastText,
            prevExtracted,
            prevMainText
          });
        };

        const maxAttempts = attachedOk ? 16 : 8;
        const retryDelay = attachedOk ? 300 : 250;
        const initialDelay = attachedOk ? 900 : 350;

        const tryClickSend = (attempt = 0) => {
          // 等待点击期间已有更新的请求接管本页：放弃，避免误点发送或顶掉新请求的监听
          if (seenKey && rootEl.dataset.aiRouterLastRequest !== seenKey) {
            emitError(msg.requestId, `${config.name} 的请求被新请求打断`, false);
            return;
          }
          const sendBtn = queryFirst(config.sendButtonSelectors);
          const looksLikeSend =
            sendBtn &&
            !sendBtn.disabled &&
            sendBtn.getAttribute('aria-disabled') !== 'true' &&
            !sendBtn.hasAttribute('disabled');
          if (looksLikeSend) {
            sendBtn.click();
            beginWatch();
            return;
          }
          if (attempt < maxAttempts) {
            setTimeout(() => tryClickSend(attempt + 1), retryDelay);
            return;
          }
          input.focus();
          input.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true })
          );
          beginWatch();
        };

        setTimeout(() => tryClickSend(0), initialDelay);
      }
    };
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      try {
        return handle(msg, sender, sendResponse);
      } catch (err) {
        if (msg?.type === 'SEND_PROMPT' && msg.requestId) {
          emitError(msg.requestId, `${config.name} 处理请求异常: ${err?.message || err}`, true);
        }
        try { sendResponse({ ok: false, error: String(err?.message || err) }); } catch { /* 已回复 */ }
      }
    });
  }

  function readCurrentText(config, promptTrimmed, prevCount, prevSelectorIndex, prevLastText, prevExtracted, prevMainText, useMainDiff) {
    if (typeof config.extractLastResponse === 'function') {
      try {
        const extracted = (config.extractLastResponse(promptTrimmed) || '').trim();
        const nodeCount = queryAllLast(config).list.length;
        if (extracted && (extracted !== prevExtracted || nodeCount > prevCount) && !isPromptEcho(extracted, promptTrimmed)) {
          return { text: extracted, useMainDiff };
        }
      } catch {
        /* fall through */
      }
    }

    if (!useMainDiff) {
      const r = queryAllLast(config);
      if (r.last) {
        const selText = replyMarkdown(r.last);
        const isNewNode = r.selectorIndex !== prevSelectorIndex || r.list.length > prevCount;
        const isEcho = isPromptEcho(selText, promptTrimmed);
        if (!isEcho && (isNewNode ? selText.length > 0 : selText !== prevLastText && selText.length > 0)) {
          return { text: selText, useMainDiff: false };
        }
      }
      return { text: '', useMainDiff: false };
    }

    return {
      text: extractAddedReply(prevMainText, getCleanMainText(), promptTrimmed),
      useMainDiff: true
    };
  }

  function startWatchingResponse({ config, requestId, prompt, prevCount, prevSelectorIndex, prevLastText, prevExtracted, prevMainText }) {
    stopActiveWatch();
    const startedAt = Date.now();
    const promptTrimmed = (prompt || '').trim();
    let lastEmitted = '';
    let lastChangeAt = Date.now();
    let hasSeenNewOutput = false;
    let useMainDiff = false;

    const poll = () => {
      if (!activeWatch || activeWatch.requestId !== requestId) {
        return;
      }

      const challenge = detectChallengeOrLogin(config.name);
      if (challenge) {
        stopActiveWatch();
        emitError(requestId, challenge, true);
        return;
      }

      let currentText = '';
      const read = readCurrentText(
        config,
        promptTrimmed,
        prevCount,
        prevSelectorIndex,
        prevLastText,
        prevExtracted,
        prevMainText,
        useMainDiff
      );
      currentText = read.text;
      if (read.useMainDiff) useMainDiff = true;

      if (config.allowMainDiff !== false && !currentText && !useMainDiff && Date.now() - startedAt > 5000) {
        const diffText = extractAddedReply(prevMainText, getCleanMainText(), promptTrimmed);
        if (diffText) {
          useMainDiff = true;
          currentText = diffText;
        }
      }

      if (currentText && isPromptEcho(currentText, promptTrimmed)) currentText = '';
      if (currentText) hasSeenNewOutput = true;

      if (hasSeenNewOutput && currentText && currentText !== lastEmitted) {
        lastEmitted = currentText;
        if (activeWatch) activeWatch.lastEmitted = lastEmitted;
        lastChangeAt = Date.now();
        emitChunk(requestId, currentText, false);
      }

      const stillGenerating = Boolean(queryFirst(config.generatingSelectors));
      if (hasSeenNewOutput && lastEmitted && !stillGenerating && Date.now() - lastChangeAt >= 2500) {
        stopActiveWatch();
        emitChunk(requestId, lastEmitted, true);
        return;
      }

      if (Date.now() - startedAt > 600000) {
        stopActiveWatch();
        if (lastEmitted) {
          emitChunk(requestId, lastEmitted, true, true);
        } else {
          emitError(requestId, `${config.name} 响应超时，请切到该标签页检查状态`, true);
        }
      }
    };

    const tick = () => {
      try {
        poll();
      } catch (err) {
        if (activeWatch?.requestId !== requestId) return;
        stopActiveWatch();
        emitError(requestId, config.name + ' 读取回复失败：' + err.message, true);
      }
    };
    const timer = setInterval(tick, 400);
    let observer = null;
    try {
      const target = document.querySelector('main') || document.body;
      if (target) {
        let mutPending = false;
        observer = new MutationObserver(() => {
          if (mutPending) return;
          mutPending = true;
          setTimeout(() => {
            mutPending = false;
            tick();
          }, 120);
        });
        observer.observe(target, { childList: true, subtree: true, characterData: true });
      }
    } catch {
      /* ignore observer errors */
    }

    activeWatch = { timer, observer, requestId };
  }

  window.__AI_ROUTER_COMMON__ = { registerAdapter, replyMarkdown, isAlive: () => Boolean(chrome.runtime?.id) };
})();
