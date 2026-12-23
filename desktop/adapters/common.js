(() => {
  // 旧实例 runtime 已失效（扩展重载）时允许新注入接管
  if (window.__AI_ROUTER_COMMON__?.isAlive?.()) return;

  let activeWatch = null;
  let uncertainUpload = false;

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

  // Never use an unrelated page-wide file input. Verify the bytes again in
  // the isolated provider preload before transferring them to the page.
  async function buildFileObjects(files) {
    const out = [];
    for (const f of files) {
      if (!f.name || !f.type || !f.base64 || !f.size) throw Error('缺少附件数据');
      const bytes = Uint8Array.fromBase64(f.base64);
      if (bytes.length !== f.size ||
          new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex() !== f.sha256) {
        throw Error('附件完整性校验失败');
      }
      out.push(new File([bytes], f.name, { type: f.type }));
    }
    return out;
  }

  function transferFiles(input, root, files) {
    const dt = new DataTransfer();
    for (const file of files) dt.items.add(file);
    const field = [...root.querySelectorAll('input[type="file"]:not([disabled])')].find(el =>
      (files.length === 1 || el.multiple) && (!el.accept || files.every(file =>
        el.accept.toLowerCase().split(',').some(part => {
          const s = part.trim();
          return s === '*/*' || s === file.type ||
            (s.startsWith('.') && file.name.toLowerCase().endsWith(s)) ||
            (s.endsWith('/*') && file.type.startsWith(s.slice(0, -1)));
        }))));
    if (field) {
      field.files = dt.files;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      input.focus();
      input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
    }
  }

  const visible = el => el.checkVisibility({ visibilityProperty: true, opacityProperty: true });

  function firstVisible(selectors, scope=document) {
    for (const sel of selectors || []) {
      try { for (const el of scope.querySelectorAll(sel)) if (visible(el)) return el; }
      catch { /* selector may be unsupported */ }
    }
    return null;
  }
  function sendButton(root, config, enabled=true) {
    if (!root?.isConnected) return null;
    for (const sel of config.sendButtonSelectors || []) {
      try {
        for (const el of root.querySelectorAll(sel)) {
          if (!visible(el) || el.closest('[hidden],[inert]') ||
              /feedback|stop|cancel|停止|取消|反馈/i.test(el.getAttribute('aria-label') || '')) continue;
          if (!enabled || (!el.disabled && !el.hasAttribute('disabled') && el.getAttribute('aria-disabled') !== 'true')) return el;
        }
      } catch { /* next selector */ }
    }
    return null;
  }
  function composerFor(input, config) {
    if (!input?.isConnected) return null;
    const candidates=[];
    for (let el=input.parentElement; el && el !== document.body; el=el.parentElement) {
      try { if (el.matches(config.composer) || el.matches('form')) candidates.push(el); } catch {}
    }
    return candidates.find(el=>sendButton(el,config,false)) || candidates[0] || null;
  }
  function inputText(input) {
    return normalizeForEcho(input?.value ?? input?.innerText ?? '');
  }
  function userNodes(config) {
    const nodes = config.userMessageSelector ? [...document.querySelectorAll(config.userMessageSelector)] : [];
    if (config.name === 'ChatGPT') {
      for (const h of document.querySelectorAll('main h4.sr-only')) {
        if (/^(?:你说|你說|You said)\s*[:：]?\s*$/i.test(h.innerText.trim()) && h.nextElementSibling) nodes.push(h.nextElementSibling);
      }
    }
    return [...new Set(nodes)];
  }
  function submitSnapshot(config) {
    const response=queryAllLast(config), users=userNodes(config);
    return { users:new Set(users), userCount:users.length,
      count:response.list.length, last:response.last ? replyMarkdown(response.last):'',
      generating:Boolean(firstVisible(config.generatingSelectors)) };
  }
  async function clickAndConfirm(input, root, button, config, prompt, pending, beginWatch) {
    if (activeWatch !== pending) return;
    if (inputText(input) !== normalizeForEcho(prompt) || sendButton(root,config) !== button) {
      throw Error('输入或发送按钮发生变化，请重新检查网页');
    }
    const before=submitSnapshot(config);
    uncertainUpload=true;
    if(typeof chrome.runtime.clickSend==='function'){
      button.scrollIntoView({block:'nearest',inline:'nearest'});
      const rect=button.getBoundingClientRect();
      const x=rect.left+rect.width/2,y=rect.top+rect.height/2;
      const hit=document.elementFromPoint(x,y);
      if(!hit||!(button===hit||button.contains(hit))||activeWatch!==pending||sendButton(root,config)!==button){
        throw Error('发送按钮被遮挡或请求失效，请检查网页');
      }
      await chrome.runtime.clickSend({requestId:pending.requestId,x,y});
    }else{
      button.click();
    }
    const deadline=Date.now()+10000;
    while(activeWatch===pending){
      const challenge=detectChallengeOrLogin(config.name);
      if(challenge)throw Error(challenge);
      const current=firstVisible(config.inputSelectors);
      const cleared=!current || inputText(current)==='';
      const nodes=userNodes(config);
      const newUser=nodes.length>before.userCount && nodes.some(el=>!before.users.has(el) &&
        normalizeForEcho(el.innerText || el.textContent || '')===normalizeForEcho(prompt));
      const response=queryAllLast(config);
      const responseChanged=response.list.length>before.count ||
        (response.last && replyMarkdown(response.last)!==before.last);
      const generating=!before.generating && Boolean(firstVisible(config.generatingSelectors));
      if(newUser || (cleared && (responseChanged || generating))){
        uncertainUpload=false;beginWatch();return;
      }
      if(Date.now()>=deadline)throw Error('已点击发送但未确认网页提交，禁止自动重发；请查看网页确认是否已发送');
      await new Promise(resolve=>setTimeout(resolve,150));
    }
  }
  async function sendText(input, config, prompt, pending, beginWatch) {
    if (!setInputText(input,prompt)) throw Error('无法写入提示词');
    const deadline=Date.now()+10000;
    while(activeWatch===pending){
      const challenge=detectChallengeOrLogin(config.name);
      if(challenge)throw Error(challenge);
      const current=firstVisible(config.inputSelectors);
      const root=composerFor(current,config);
      if(root && attachmentCards(root,config).length)throw Error('网页输入区仍有附件，请清空或刷新');
      const button=sendButton(root,config);
      if(button && inputText(current)===normalizeForEcho(prompt)){
        await clickAndConfirm(current,root,button,config,prompt,pending,beginWatch);return;
      }
      if(Date.now()>=deadline)throw Error('未发现当前输入区内可用发送按钮，未发送');
      await new Promise(resolve=>setTimeout(resolve,150));
    }
  }

  const busySelector = '[aria-busy="true"],progress,[role="progressbar"],mat-progress-bar,mat-spinner,' +
    '[data-state="uploading"],[data-upload-status="uploading"],[aria-label*="Uploading" i],[aria-label*="正在上传"]';
  const doneSelector = '[data-upload-status="complete"],[data-upload-status="uploaded"],' +
    '[data-upload-status="success"],[data-state="uploaded"],[data-state="complete"]';
  const errorSelector = '[data-state="error"],[data-state="failed"],[data-upload-status="error"],' +
    '[data-upload-status="failed"],[aria-invalid="true"],[data-testid*="upload-error"]';

  function attachmentCards(root, config) {
    const nodes = [...root.querySelectorAll(config.attachmentCards + ',[data-upload-status],[data-file-name]')].filter(visible);
    // A preview may contain several nested elements with matching attributes.
    return nodes.filter(node => !nodes.some(other => node !== other && other.contains(node)));
  }

  function cardNamed(card, name) {
    const labels = [card, ...card.querySelectorAll('[title],[aria-label],[alt],[data-file-name]')];
    return card.innerText.split('\n').some(line => line.trim() === name) ||
      labels.some(el => ['title', 'aria-label', 'alt', 'data-file-name'].some(attr => {
        const value = el.getAttribute(attr) || '';
        return value === name || value.endsWith(' ' + name);
      }));
  }

  function verifyPage(root, config) {
    const challenge = detectChallengeOrLogin(config.name);
    if (challenge) throw Error(challenge);
    if (!root?.isConnected) throw Error('无法定位网页附件区域');
    if ([...root.querySelectorAll(errorSelector)].some(visible) ||
        [...document.querySelectorAll('[role="alert"],[role="status"],[data-sonner-toast],.mat-mdc-snack-bar-container')]
          .some(el => visible(el) && /error|failed|unsupported|unable|too large|limit|cannot|couldn.t|失败|错误|无法|不支持|超出|限制|过大/i.test(el.innerText))) {
      throw Error('网页报告上传错误或文件不受支持');
    }
  }

  async function sendWithFiles(input, config, msg, pending, beginWatch) {
    const root = composerFor(input,config);
    const files = await buildFileObjects(msg.files);
    if (activeWatch !== pending) return;
    verifyPage(root, config);
    if (attachmentCards(root, config).length) throw Error('网页输入区已有附件');
    if (!setInputText(input, msg.prompt)) throw Error('无法写入提示词');
    uncertainUpload = true;
    transferFiles(input, root, files);
    const deadline = Date.now() + 60000;
    let stableSince = null;
    const uploading = new Set();
    while (activeWatch === pending) {
      if (Date.now() >= deadline) throw Error('上传超时，未能确认全部附件上传完成');
      verifyPage(root, config);
      const cards = attachmentCards(root, config);
      if (cards.length > files.length) throw Error('网页附件数量不符');
      const unused = [...cards];
      const confirmed = files.map((file, index) => {
        const pos = unused.findIndex(card => cardNamed(card, file.name));
        if (pos < 0) {
          uploading.delete(index);
          return false;
        }
        const [card] = unused.splice(pos, 1);
        if (/upload failed|failed to upload|上传失败|上传错误|无法上传/i.test(card.innerText)) throw Error('附件上传失败');
        if (card.matches(busySelector) || [...card.querySelectorAll(busySelector)].some(visible)) {
          uploading.add(index);
          return false;
        }
        // Either an explicit success marker or a per-file transition from
        // uploading to idle. A thumbnail and enabled button alone prove nothing.
        return uploading.has(index) || card.matches(doneSelector) || [...card.querySelectorAll(doneSelector)].some(visible);
      }).every(Boolean);
      const button = sendButton(root,config);
      const ready = confirmed && ![...root.querySelectorAll(busySelector)].some(visible) &&
        button && !button.disabled && button.getAttribute('aria-disabled') !== 'true';
      if (!ready) stableSince = null;
      else if (stableSince === null) stableSince = Date.now();
      else if (Date.now() - stableSince >= 800) {
        if (!input.isConnected || normalizeForEcho(input.value || input.innerText) !== normalizeForEcho(msg.prompt)) {
          throw Error('网页输入内容发生变化');
        }
        await clickAndConfirm(input,root,button,config,msg.prompt,pending,beginWatch);
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 150));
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
        const input = firstVisible(config.inputSelectors);
        if (!input) {
          sendResponse({
            ready: false,
            needsUserAction: true,
            reason: `${config.name} 未检测到输入框，请检查是否已登录`
          });
          return;
        }
        const composer = composerFor(input,config);
        const attachmentReady = Boolean(composer && !uncertainUpload && !activeWatch &&
          !attachmentCards(composer,config).length &&
          composer.querySelector('input[type="file"]:not([disabled]),button[aria-label*="attach" i],button[aria-label*="upload" i],button[aria-label*="附件"],button[aria-label*="上传"]'));
        sendResponse({ ready: true, attachmentReady, reason: '已就绪' });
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

        const input = firstVisible(config.inputSelectors);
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
        const promptToInsert = msg.prompt || '';
        const pending = activeWatch = { requestId: msg.requestId };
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

        // A late upload could otherwise get attached to the next text turn.
        if (uncertainUpload) {
          stopActiveWatch();
          emitError(msg.requestId, config.name + ' 上次上传或发送未确认，请先查看网页，刷新后再重试');
          return;
        }
        if (hasFiles) {
          sendWithFiles(input, config, msg, pending, beginWatch).catch(error => {
            if (activeWatch !== pending) return;
            stopActiveWatch();
            emitError(msg.requestId, config.name + ' ' + error.message + '。请查看网页状态，避免重复发送。');
          });
          return;
        }

        const composer = composerFor(input,config);
        if (composer && attachmentCards(composer, config).length) {
          stopActiveWatch();
          emitError(msg.requestId, config.name + ' 网页输入区仍有附件，请清空或刷新后重试');
          return;
        }
        sendText(input,config,promptToInsert,pending,beginWatch).catch(error=>{
          if(activeWatch!==pending)return;
          stopActiveWatch();
          emitError(msg.requestId,config.name+' '+error.message,true);
        });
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
