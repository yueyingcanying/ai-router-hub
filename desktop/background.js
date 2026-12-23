export default function register(chrome,callNativeHost,broadcastToHub){
const providerTabIds=new Map();
const startingRequests = new Map();
const WEB_PROVIDERS = {
  'gpt-web': {
    name: 'ChatGPT',
    url: 'https://chatgpt.com/',
    matchPattern: 'https://chatgpt.com/*'
  },
  'claude-web': {
    name: 'Claude',
    url: 'https://claude.ai/',
    matchPattern: 'https://claude.ai/*'
  },
  'gemini-web': {
    name: 'Gemini',
    url: 'https://gemini.google.com/',
    matchPattern: 'https://gemini.google.com/*'
  },
  'grok-web': {
    name: 'Grok',
    url: 'https://grok.com/',
    matchPattern: 'https://grok.com/*'
  }
};

async function findProviderTab(providerId) {
  const cfg = WEB_PROVIDERS[providerId];
  if (!cfg) return null;
  const tabs = await chrome.tabs.query({ url: cfg.matchPattern });
  if (tabs.length > 0) {
    providerTabIds.set(providerId, tabs[0].id);
    return tabs[0];
  }
  const knownId = providerTabIds.get(providerId);
  if (knownId) {
    const knownTab = await chrome.tabs.get(knownId).catch(() => null);
    if (knownTab) return knownTab;
    providerTabIds.delete(providerId);
  }
  return null;
}

// Keep project threads separate, including across service-worker restarts.
async function conversationTab(providerId, scope = '') {
  const cfg = WEB_PROVIDERS[providerId];
  if (!cfg) return null;
  const tabs = await chrome.tabs.query({url:cfg.matchPattern});
  const key = tab => 'projectTab:' + tab.id;
  const scopes = await chrome.storage.session.get(tabs.map(key));
  return tabs.find(tab => (scopes[key(tab)] || '') === scope);
}
chrome.tabs.onRemoved.addListener(id => chrome.storage.session.remove('projectTab:' + id));

// 工作台可能是独立小窗。网页端始终在同一浏览模式的普通窗口中打开。
async function createProviderTab(url,active){return chrome.tabs.create({url,active})}
async function pingTab(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: 'PING_STATUS' });
    return res || { ready: false, reason: '无响应' };
  } catch {
    return { ready: false, reason: '页面加载中或需刷新' };
  }
}

async function waitForTabReady(tabId, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) return { ready: false, reason: '标签页已关闭' };
    if (tab.discarded || tab.status === 'unloaded') {
      await chrome.tabs.reload(tabId).catch(() => {});
      await new Promise((r) => setTimeout(r, 800));
      continue;
    }
    if (tab.status === 'complete') {
      const ping = await pingTab(tabId);
      if (ping.ready) return ping;
      if (ping.needsUserAction) return ping;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  const last = await pingTab(tabId);
  return last.ready || last.needsUserAction
    ? last
    : { ready: false, reason: '等待页面就绪超时，请切到标签页查看' };
}

async function getAllWebStatuses() {
  const statuses = {};
  for (const id of Object.keys(WEB_PROVIDERS)) {
    const tab = await findProviderTab(id);
    if (!tab) {
      statuses[id] = { open: false, ready: false, reason: '未打开后台标签页' };
    } else {
      const ping = await pingTab(tab.id);
      statuses[id] = {
        open: true,
        tabId: tab.id,
        ready: Boolean(ping.ready),
        attachmentReady: Boolean(ping.attachmentReady),
        needsUserAction: Boolean(ping.needsUserAction),
        reason: ping.reason || (ping.ready ? '已就绪' : '未就绪')
      };
    }
  }
  return statuses;
}

async function sendToProviderTab(id,msg){return chrome.tabs.sendMessage(id,msg)}
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // 特权消息（本地工具、派发提示词等）只接受扩展自身页面，内容脚本只能回报流式片段
  const fromExtensionPage = (sender.url || '').startsWith(`chrome-extension://${chrome.runtime.id}/`);
  if (!fromExtensionPage && msg.type !== 'STREAM_CHUNK' && msg.type !== 'STREAM_ERROR') {
    sendResponse?.({ ok: false, error: '未授权的调用来源' });
    return false;
  }

  if (msg.type === 'STREAM_CHUNK' || msg.type === 'STREAM_ERROR') {
    broadcastToHub(msg);
    sendResponse?.({ ok: true });
    return false;
  }

  if (msg.type === 'NATIVE_CALL') {
    callNativeHost(msg.payload || {})
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message || '未安装 Native Host' }));
    return true;
  }

  if (msg.type === 'GET_PROVIDER_TAB_URL') {
    (async () => {
      const tab = await conversationTab(msg.providerId, msg.scope);
      sendResponse({ ok: Boolean(tab), url: tab?.url || '' });
    })();
    return true;
  }

  if (msg.type === 'GET_WEB_STATUSES') {
    getAllWebStatuses().then(sendResponse);
    return true;
  }

  if (msg.type === 'OPEN_PROVIDER_TAB') {
    (async () => {
      const cfg = WEB_PROVIDERS[msg.providerId];
      if (!cfg) return sendResponse({ ok: false, error: '未知站点' });
      let tab = (msg.scope && await conversationTab(msg.providerId,msg.scope)) || await findProviderTab(msg.providerId);
      if (tab) {
        await chrome.tabs.update(tab.id, { active: msg.active !== false });
        if (msg.active !== false && tab.windowId) {
          await chrome.windows.update(tab.windowId, { focused: true });
        }
      } else {
        tab = await createProviderTab(cfg.url, msg.active !== false, sender.tab);
      }
      providerTabIds.set(msg.providerId, tab.id);
      sendResponse({ ok: true, tabId: tab.id });
    })().catch(err => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'INIT_ALL_BACKGROUND_TABS') {
    (async () => {
      for (const [id, cfg] of Object.entries(WEB_PROVIDERS)) {
        const tab = await findProviderTab(id);
        if (!tab) {
          await createProviderTab(cfg.url, false, sender.tab);
        }
      }
      sendResponse({ ok: true });
    })().catch(err => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'RELOAD_ALL_WEB_TABS') {
    (async () => {
      for (const id of Object.keys(WEB_PROVIDERS)) {
        const tab = await findProviderTab(id);
        if (tab) {
          await chrome.tabs.reload(tab.id);
        }
      }
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg.type === 'STOP_WEB_WATCH') {
    startingRequests.delete(msg.requestId);
    (async () => {
      const tab = await conversationTab(msg.providerId, msg.scope);
      if (tab) {
        try {
          await sendToProviderTab(tab.id, { type: 'STOP_WATCH', requestId: msg.requestId });
        } catch {
          /* ignore */
        }
      }
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (msg.type === 'DISPATCH_WEB_PROMPT') {
    const pending = {};
    startingRequests.set(msg.requestId, pending);
    (async () => {
      const { providerId, prompt, requestId } = msg;
      const cfg = WEB_PROVIDERS[providerId];
      if (!cfg) {
        return sendResponse({ ok: false, error: '不支持的网页模型' });
      }

      let tab = await conversationTab(providerId, msg.scope);
      if (!tab) {
        tab = await createProviderTab(cfg.url, false, sender.tab);
        if (msg.scope) await chrome.storage.session.set({['projectTab:' + tab.id]:msg.scope});
      }
      providerTabIds.set(providerId, tab.id);
      chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});

      const waitRes = await waitForTabReady(tab.id);
      // STOP may arrive while the window is opening or waiting for login.
      if (startingRequests.get(requestId) !== pending) return sendResponse({ ok: false, error: '已取消' });
      if (!waitRes.ready) {
        return sendResponse({
          ok: false,
          needsUserAction: Boolean(waitRes.needsUserAction),
          tabId: tab.id,
          error: waitRes.reason || `${cfg.name} 需要登录或完成验证`
        });
      }

      try {
        const ack = await sendToProviderTab(tab.id, {
          type: 'SEND_PROMPT',
          prompt,
          files: Array.isArray(msg.files) ? msg.files : [],
          requestId
        });
        if (ack && ack.ok === false) {
          return sendResponse({
            ok: false,
            needsUserAction: Boolean(ack.needsUserAction),
            tabId: tab.id,
            error: ack.error || `无法向 ${cfg.name} 发送`
          });
        }
        sendResponse({ ok: true, tabId: tab.id });
      } catch (err) {
        sendResponse({
          ok: false,
          needsUserAction: true,
          tabId: tab.id,
          error: `无法连接到 ${cfg.name} 页面，请刷新该标签页后重试 (${err.message})`
        });
      }
    })().catch(err => sendResponse({ ok: false, error: err.message }))
      .finally(() => {
        if (startingRequests.get(msg.requestId) === pending) startingRequests.delete(msg.requestId);
      });
    return true;
  }
});

}