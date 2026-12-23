import { createPersistentRun, persistentPrompt } from './persistent.js';
import { prepareLog, appendLog } from './daily-log.js';
import { operation, appendOperation, importOperations, readOperations, renderOperations } from './operation-log.js';
import { projectPicker } from './project-picker.js';
import { projectList } from './notion-project.js';
import { notionTool, notionInstructions, logInstructions } from './notion.js';
let notionToken = '';
let notionVaultState = 'empty';
let notionTurns = new WeakMap();
let picker;

import { fileReference } from './file-references.js';
import { shellHtml } from './shell-highlight.js';
import { escapeHtml, renderMarkdownLite } from './markdown.js';
import { cleanWebReply, webDisclaimer } from './web-reply.js';
import {
  DEFAULT_ROUTE_RULES,
  PROVIDER_LABELS,
  selectBestProvider
} from './router.js';
import { streamOpenAICompatible } from './api-client.js';
import {
  AGENT_SYSTEM_PROMPT,
  PLAN_SYSTEM_PROMPT,
  WEB_TOOLS_PROMPT,
  callBridge,
  callNative,
  defangToolTags,
  executeBridgeTool,
  hasToolCallTag,
  isReadOnlyCommand,
  parseToolCalls
} from './bridge-client.js';
import {
  WEB_TOOLS,
  executeWebTool,
  looksLikeSecret
} from './web-tools.js';
import { buildToolFeedback, formatToolResultForModel } from './tool-feedback.js';
import { buildCombinedSystemPrompt } from './personas.js';

const TOOL_RESULT_STORE_CAP = 20000;
import { bindAttachments, checkBatch, readAttachment, restoreAttachments } from './attachments.js';
import { supportsVision, prepareAttachments } from './multimodal.js';

const DEFAULT_SETTINGS = {
  deepseek: {
    apiKey: '',
    baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
    model: 'deepseek-v4.1-flash-1214'
  },
  qwen: {
    apiKey: '',
    baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
    model: 'qwen4-max'
  },
  minimax: {
    apiKey: '',
    baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
    model: 'MiniMax/MiniMax-M4'
  },
  bridge: {
    mode: 'native',
    url: 'http://127.0.0.1:18765',
    token: ''
  },
  web: {
    sourceMode: 'auto',
    tavilyKey: ''
  },
  persona: 'default',
  customSystemPrompt: '',
  routeRules: { ...DEFAULT_ROUTE_RULES }
};

const narrowWindow = window.matchMedia('(max-width: 720px)');
const state = {
  settings: structuredClone(DEFAULT_SETTINGS),
  conversations: [],
  activeConvId: null,
  webStatuses: {},
  isGenerating: false,
  activeAbortController: null,
  pendingWebRequests: new Map(),
  projectCommands: [],
  attachedFiles: [],
  hubPort: null,
  currentWebProviderId: null,
  workspacePath: '',
  workspaces: [],
  workspaceRevision: 0,
  isToolRunning: false,
  showHiddenContext: false,
  stopRequested: false,
  persistentRuns: new WeakMap(),
  followBottom: true,
  hasNewBelow: false,
  toolPanelOpen: localStorage.getItem('hubToolPanelOpen') === '1',
  sidebarOpen: !narrowWindow.matches && localStorage.getItem('hubSidebarOpen') !== '0'
};

const els = {
  historyList: document.getElementById('historyList'),
  newChatBtn: document.getElementById('newChatBtn'),
  initTabsBtn: document.getElementById('initTabsBtn'),
  openSettingsBtn: document.getElementById('openSettingsBtn'),
  modelSelect: document.getElementById('modelSelect'),
  webDisclaimer: document.getElementById('webDisclaimer'),
  personaSelect: document.getElementById('personaSelect'),
  routeHint: document.getElementById('routeHint'),
  statusPills: document.getElementById('statusPills'),
  chatScroll: document.getElementById('chatScroll'),
  welcomeView: document.getElementById('welcomeView'),
  messagesContainer: document.getElementById('messagesContainer'),
  promptInput: document.getElementById('promptInput'),
  sendBtn: document.getElementById('sendBtn'),
  attachFileBtn: document.getElementById('attachFileBtn'),
  filePickerInput: document.getElementById('filePickerInput'),
  attachedFilesBar: document.getElementById('attachedFilesBar'),
  settingsModal: document.getElementById('settingsModal'),
  notionToggle: document.getElementById('notionToggle'),
  notionPages: document.getElementById('notionPages'),
  notionToken: document.getElementById('notionToken'),
  rememberNotion: document.getElementById('rememberNotion'),
  forgetNotion: document.getElementById('forgetNotion'),
  notionVaultStatus: document.getElementById('notionVaultStatus'),
  notionPreview: document.getElementById('notionPreview'),
  closeSettingsBtn: document.getElementById('closeSettingsBtn'),
  saveSettingsBtn: document.getElementById('saveSettingsBtn'),
  openAllTabsBtn: document.getElementById('openAllTabsBtn'),
  reloadAllTabsBtn: document.getElementById('reloadAllTabsBtn'),
  deepseekKey: document.getElementById('deepseekKey'),
  deepseekBase: document.getElementById('deepseekBase'),
  deepseekModel: document.getElementById('deepseekModel'),
  qwenKey: document.getElementById('qwenKey'),
  qwenBase: document.getElementById('qwenBase'),
  qwenModel: document.getElementById('qwenModel'),
  minimaxKey: document.getElementById('minimaxKey'),
  minimaxBase: document.getElementById('minimaxBase'),
  minimaxModel: document.getElementById('minimaxModel'),
  ruleCoding: document.getElementById('ruleCoding'),
  ruleReasoning: document.getElementById('ruleReasoning'),
  ruleLong: document.getElementById('ruleLong'),
  ruleChinese: document.getElementById('ruleChinese'),
  ruleGeneral: document.getElementById('ruleGeneral'),
  agentModeToggle: document.getElementById('agentModeToggle'),
  planModeToggle: document.getElementById('planModeToggle'),
  webModeToggle: document.getElementById('webModeToggle'),
  persistentModeToggle: document.getElementById('persistentModeToggle'),
  webSourceMode: document.getElementById('webSourceMode'),
  tavilyKey: document.getElementById('tavilyKey'),
  pickWorkspaceBtn: document.getElementById('pickWorkspaceBtn'),
  toggleToolPanelBtn: document.getElementById('toggleToolPanelBtn'),
  toolPanel: document.getElementById('toolPanel'),
  toolPanelList: document.getElementById('toolPanelList'),
  closeToolPanelBtn: document.getElementById('closeToolPanelBtn'),
  resizerLeft: document.getElementById('resizerLeft'),
  resizerRight: document.getElementById('resizerRight'),
  leftSidebar: document.getElementById('leftSidebar'),
  hideSidebarBtn: document.getElementById('hideSidebarBtn'),
  showSidebarBtn: document.getElementById('showSidebarBtn'),
  toolPanelPreview: document.getElementById('toolPanelPreview'),
  previewPath: document.getElementById('previewPath'),
  previewBody: document.getElementById('previewBody'),
  previewBackBtn: document.getElementById('previewBackBtn'),
  bridgeMode: document.getElementById('bridgeMode'),
  bridgeUrl: document.getElementById('bridgeUrl'),
  bridgeToken: document.getElementById('bridgeToken'),
  testBridgeBtn: document.getElementById('testBridgeBtn'),
  bridgeTestResult: document.getElementById('bridgeTestResult'),
  nativeInstallCmd: document.getElementById('nativeInstallCmd'),
  copyInstallCmdBtn: document.getElementById('copyInstallCmdBtn'),
  customSystemPrompt: document.getElementById('customSystemPrompt')
};

function connectHubPort() {
  try {
    state.hubPort?.disconnect();
  } catch {
    /* ignore */
  }
  const port = chrome.runtime.connect({ name: 'hub' });
  state.hubPort = port;
  port.onMessage.addListener(handleHubStream);
  port.onDisconnect.addListener(() => {
    state.hubPort = null;
    setTimeout(connectHubPort, 400);
  });
}

function handleHubStream(msg) {
  if (msg.type === 'STREAM_CHUNK') {
    const handler = state.pendingWebRequests.get(msg.requestId);
    if (!handler) return;
    if (!msg.done && msg.text === handler.lastText) return;
    handler.lastText = msg.text;
    handler.onChunk(msg.text, Boolean(msg.done), {
      partial: Boolean(msg.partial),
      threadUrl: msg.threadUrl || ''
    });
  } else if (msg.type === 'STREAM_ERROR') {
    const handler = state.pendingWebRequests.get(msg.requestId);
    if (handler) handler.onError(msg.message, Boolean(msg.needsUserAction));
  }
}

// 功能按钮图标（引用 app.html 里的 SVG sprite），text 经转义后拼入
function iconSvg(name) {
  return `<svg class="icon" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}
function setBtnContent(btn, iconName, text) {
  btn.innerHTML = `${iconSvg(iconName)}<span>${escapeHtml(text)}</span>`;
}

function setGenerating(on) {
  state.isGenerating = on;
  picker?.setBusy(on);
  els.pickWorkspaceBtn.disabled = on;
  document.getElementById('workspacePanel').inert = on;
  if (!on) {
    state.activeAbortController = null;
    state.currentWebProviderId = null;
    setBtnContent(els.sendBtn, 'arrow-up', '发送');
    els.sendBtn.disabled = false;
    els.sendBtn.classList.remove('stopping');
  } else {
    setBtnContent(els.sendBtn, 'square', '停止');
    els.sendBtn.disabled = false;
    els.sendBtn.classList.add('stopping');
  }
}

async function stopGeneration() {
  state.stopRequested = true;
  try {
    state.activeAbortController?.abort();
  } catch {
    /* ignore */
  }
  const webIds = [...state.pendingWebRequests.keys()];
  const providerId = state.currentWebProviderId;
  for (const requestId of webIds) {
    const handler = state.pendingWebRequests.get(requestId);
    if (handler?.cancel) handler.cancel();
    chrome.runtime.sendMessage({ type: 'STOP_WEB_WATCH', providerId, requestId, scope:handler?.scope });
  }
}

function initTheme() {
  const select = document.getElementById('themeSelect');
  function apply(value) {
    select.value = ['light', 'dark'].includes(value) ? value : 'system';
    document.documentElement.style.colorScheme = select.value === 'system' ? 'light dark' : select.value;
  }
  apply(localStorage.getItem('hubTheme'));
  select.addEventListener('change', () => {
    apply(select.value);
    localStorage.setItem('hubTheme', select.value);
  });
  window.addEventListener('storage', (event) => {
    if (event.key === 'hubTheme') apply(event.newValue);
  });
}

function matchProjectCommand(text) {
  const name = /^\s*\/(\S+)/.exec(text)?.[1];
  return name && state.projectCommands.find(command => command.name === name);
}

const mirror = document.getElementById('promptMirror');
function syncMirror() {
  const input = els.promptInput;
  mirror.style.width = input.clientWidth + 'px';
  mirror.scrollTop = input.scrollTop;
  mirror.scrollLeft = input.scrollLeft;
}

function updatePrompt() {
  const input = els.promptInput;
  const text = input.value;
  const command = matchProjectCommand(text);
  input.parentElement.classList.toggle('is-command', Boolean(command));
  mirror.replaceChildren();
  if (command) {
    const start = text.indexOf('/');
    const token = document.createElement('span');
    token.className = 'project-command';
    token.textContent = '/' + command.name;
    mirror.append(text.slice(0, start), token, text.slice(start + token.textContent.length), '\u200b');
  }
  const top = input.scrollTop;
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 200) + 'px';
  input.scrollTop = top;
  syncMirror();
}

function renderUserText(node, text) {
  const match = /^【项目命令 (\/[^\s]+)】\n/.exec(text);
  if (!match) {
    if(text?.length>24000){
      const parts=text.match(/[\s\S]{1,12000}/gu);
      const draw=()=>{
        node.replaceChildren();
        node.append(detailPage(parts,parts,node,draw,1)[0]);
      };
      draw();
    } else node.textContent = text;
    return;
  }
  const token = document.createElement('span');
  token.className = 'project-command';
  token.textContent = match[1];
  node.replaceChildren('【项目命令 ', token, '】\n', text.slice(match[0].length));
}

async function init() {
  initTheme();
  connectHubPort();
  await loadStorage();
  await restoreNotionToken();
  els.personaSelect.value = state.settings.persona || 'default';
  updateModelSelectLabels();
  renderHistory();
  renderMessages();
  bindEvents();
  await refreshStatuses();
  if (state.settings.bridge?.mode !== 'http') {
    await callNative('health')
      .then((res) => {
        updateWorkspaceButton(res);
        if (res.pendingLogImport) migrateOperationLog().catch(logWarning);
      })
      .catch(() => {});
  } else {
    // An HTTP-only installation may not have the optional local migration file.
    migrateOperationLog(true).catch(logWarning);
    await refreshWorkspaceList();
  }
  setInterval(refreshStatuses, 4000);
}

function updateModelSelectLabels() {
  const ds = els.modelSelect.querySelector('option[value="deepseek-api"]');
  const qw = els.modelSelect.querySelector('option[value="qwen-api"]');
  const mm = els.modelSelect.querySelector('option[value="minimax-api"]');
  if (ds) ds.textContent = `DeepSeek · ${state.settings.deepseek.model || 'deepseek'}`;
  if (qw) qw.textContent = `通义千问 · ${state.settings.qwen.model || 'qwen'}`;
  if (mm) mm.textContent = `MiniMax · ${state.settings.minimax.model || 'MiniMax-M4'}`;
}

function updateWorkspaceButton(info) {
  const roots = info.workspaces || (info.workspace ? [info.workspace] : []);
  if (JSON.stringify(state.workspaces) !== JSON.stringify(roots)) {
    state.workspaceRevision++;
    state.projectCommands = [];
    closeFilePreview();
  }
  state.workspaces = roots;
  state.workspacePath = roots[0] || '';
  const http = state.settings.bridge?.mode === 'http';
  const add = document.getElementById('addWorkspace');
  add.textContent = http ? '刷新授权目录' : '＋ 添加目录';
  const output = document.getElementById('workspaceList');
  output.replaceChildren();
  setBtnContent(els.pickWorkspaceBtn, 'folder', roots.length ? '目录 · ' + roots.length : '选择工作区');
  els.pickWorkspaceBtn.title = roots.join('\n') || '管理本地目录';
  document.getElementById('workspaceStatus').textContent = http ? 'HTTP 服务启动时可重复指定 --workspace' : '移除仅取消目录授权';
  roots.forEach((path,i)=>{
    const row = document.createElement('div');
    row.className = 'project-row';
    const label = document.createElement('span');
    label.textContent = 'W' + (i+1) + (i ? ' · ' : ' · 默认 · ') + path;
    row.append(label);
    function action(text, name) {
      const btn = document.createElement('button');
      btn.className = 'btn-secondary btn-sm';
      btn.type = 'button';
      btn.textContent = text;
      btn.onclick = ()=>changeWorkspace(name,path);
      row.append(btn);
    }
    if (!http) {
      if (i) action('设为默认','default_workspace');
      action('移除','remove_workspace');
    }
    output.append(row);
  });
}

async function refreshWorkspaceList() {
  try {
    updateWorkspaceButton(await callBridge(state.settings.bridge,'/health',null,'GET'));
  } catch (err) {
    updateWorkspaceButton({});
    document.getElementById('workspaceStatus').textContent = err.message;
  }
}

async function changeWorkspace(action,path) {
  if (state.isGenerating || state.changingWorkspace) return;
  state.changingWorkspace = true;
  try {
    if (state.settings.bridge?.mode === 'http') return await refreshWorkspaceList();
    const info = await callNative(action, path ? {path} : {});
    updateWorkspaceButton(info);
    if (info.covered) document.getElementById('workspaceStatus').textContent = '所选目录已包含在授权范围内';
    if (action === 'pick_workspace') {
      els.agentModeToggle.checked = true;
      await saveStorage();
    }
  } catch (err) {
    if (!/取消/.test(err.message)) document.getElementById('workspaceStatus').textContent = err.message;
  } finally {
    state.changingWorkspace = false;
  }
}

async function loadStorage() {
  const data = await chrome.storage.local.get(['settings', 'conversations', 'activeConvId', 'toggles']);
  if (data.toggles) {
    if (els.agentModeToggle) els.agentModeToggle.checked = Boolean(data.toggles.agent);
    if (els.planModeToggle) els.planModeToggle.checked = Boolean(data.toggles.plan);
    if (els.webModeToggle) els.webModeToggle.checked = Boolean(data.toggles.web);
    els.persistentModeToggle.checked = data.toggles.persistent === true && els.agentModeToggle.checked;
  }
  if (data.settings) {
    state.settings = {
      deepseek: { ...DEFAULT_SETTINGS.deepseek, ...data.settings.deepseek },
      qwen: { ...DEFAULT_SETTINGS.qwen, ...data.settings.qwen },
      minimax: { ...DEFAULT_SETTINGS.minimax, ...data.settings.minimax },
      bridge: { ...DEFAULT_SETTINGS.bridge, ...data.settings.bridge },
      web: { ...DEFAULT_SETTINGS.web, ...data.settings.web },
      persona: data.settings.persona || 'default',
      notionPages: data.settings.notionPages || '',
      customSystemPrompt: data.settings.customSystemPrompt || '',
      routeRules: { ...DEFAULT_ROUTE_RULES, ...data.settings.routeRules }
    };
    // 旧默认模型名迁移到 1214（用户手动改过的其他值不动）
    if (state.settings.deepseek.model === 'deepseek-v4.1-flash') {
      state.settings.deepseek.model = 'deepseek-v4.1-flash-1214';
    }
  }
  state.conversations = Array.isArray(data.conversations) ? data.conversations : [];
  for (const conv of state.conversations) {
    const last = conv.messages.at(-1);
    if (last?.streaming && conv.messages.at(-2)?.attachments?.length) {
      last.streaming = false;
      last.error = '上次发送中断，请核实远端状态后重试';
    }
  }
  state.activeConvId = data.activeConvId || (state.conversations[0]?.id ?? null);
}

async function saveStorage(settings = state.settings, sealed, attachmentBytes) {
  await chrome.storage.local.set({
    ...(attachmentBytes ? {attachmentBytes} : {}),
    ...(sealed ? {notionTokenDPAPI:sealed} : {}),
    settings,
    conversations: state.conversations,
    activeConvId: state.activeConvId,
    toggles: {
      agent: Boolean(els.agentModeToggle?.checked),
      plan: Boolean(els.planModeToggle?.checked),
      web: Boolean(els.webModeToggle?.checked),
      persistent: Boolean(els.persistentModeToggle?.checked)
    }
  }).catch(error => {
    if (/quota/i.test(error.message) && globalThis.document && !document.getElementById('hub-storage-warning')) {
      const warning = document.createElement('div');
      warning.id = 'hub-storage-warning';
      warning.className = 'error-box';
      warning.setAttribute('role', 'alert');
      warning.textContent = '本机本地存储空间不足，最新记录未保存。请先复制重要内容，暂勿刷新。';
      els.promptInput.parentElement.before(warning);
    }
    throw error;
  });
  globalThis.document?.getElementById('hub-storage-warning')?.remove();
}

function getActiveConv() {
  return state.conversations.find((c) => c.id === state.activeConvId) || null;
}

function createNewConversation(firstPrompt = '') {
  const conv = {
    id: `conv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: firstPrompt ? firstPrompt.slice(0, 24) : '新对话',
    updatedAt: Date.now(),
    messages: []
  };
  state.conversations.unshift(conv);
  state.activeConvId = conv.id;
  return conv;
}

let loadingFiles = false;
let attachmentError = '';
async function addAttachments(files, reuse = false) {
  if (loadingFiles) return;
  loadingFiles = true;
  attachmentError = '';
  renderAttachedFiles();
  try {
    checkBatch([...state.attachedFiles, ...files]);
    const batch = [];
    if (reuse) batch.push(...await restoreAttachments(files));
    else for (const file of files) batch.push(await readAttachment(file));
    state.attachedFiles.push(...batch);
  } catch (e) {
    attachmentError = '本批附件未添加。' + e.message;
  } finally {
    loadingFiles = false;
    renderAttachedFiles();
    els.promptInput.focus();
  }
}

function fileLabel(f) {
  return f.name + ' · ' + (f.size < 1024 ? f.size + ' B' : (f.size / 1024).toFixed(1) + ' KiB');
}

function renderAttachedFiles() {
  if (!state.attachedFiles.length && !loadingFiles && !attachmentError) {
    els.attachedFilesBar.classList.add('hidden');
    els.attachedFilesBar.innerHTML = '';
    return;
  }
  els.attachedFilesBar.classList.remove('hidden');
  els.attachedFilesBar.innerHTML = '';
  if (attachmentError || loadingFiles) {
    const notice = document.createElement('button');
    notice.className = 'action-link';
    notice.setAttribute('role','alert');
    notice.textContent = attachmentError ? attachmentError + ' × 关闭' : '正在校验附件…';
    notice.onclick = () => { attachmentError = ''; renderAttachedFiles(); };
    els.attachedFilesBar.append(notice);
  }
  state.attachedFiles.forEach((f, idx) => {
    const chip = document.createElement('span');
    chip.className = 'file-chip';
    if (f.type.startsWith('image/')) {
      const img = new Image(42,42);
      img.style.objectFit = 'contain';
      img.src = 'data:' + f.type + ';base64,' + f.base64;
      chip.append(img);
    }
    chip.append(fileLabel(f));
    chip.title = f.type + ' · SHA256 ' + f.sha256;
    const rm = document.createElement('button');
    rm.innerHTML = iconSvg('x');
    rm.title = '移除';
    rm.addEventListener('click', () => {
      state.attachedFiles.splice(idx, 1);
      renderAttachedFiles();
    });
    chip.appendChild(rm);
    els.attachedFilesBar.appendChild(chip);
  });
}

function getAvailabilityMap() {
  return {
    'deepseek-api': {
      ready: Boolean(state.settings.deepseek.apiKey),
      reason: state.settings.deepseek.apiKey ? 'API 已配置' : '未填 API Key'
    },
    'qwen-api': {
      ready: Boolean(state.settings.qwen.apiKey),
      reason: state.settings.qwen.apiKey ? 'API 已配置' : '未填 API Key'
    },
    'minimax-api': {
      ready: Boolean(state.settings.minimax.apiKey),
      reason: state.settings.minimax.apiKey ? 'API 已配置' : '未填 API Key'
    },
    'claude-web': state.webStatuses['claude-web'] || { ready: false, reason: '未打开窗口' },
    'gpt-web': state.webStatuses['gpt-web'] || { ready: false, reason: '未打开窗口' },
    'gemini-web': state.webStatuses['gemini-web'] || { ready: false, reason: '未打开窗口' },
    'grok-web': state.webStatuses['grok-web'] || { ready: false, reason: '未打开窗口' }
  };
}

async function refreshStatuses() {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'GET_WEB_STATUSES' });
    if (res) {
      state.webStatuses = res;
    }
  } catch {
    // 忽略扩展唤醒瞬间错误
  }
  renderStatusPills();
}

function renderStatusPills() {
  const map = getAvailabilityMap();
  const order = ['deepseek-api', 'qwen-api', 'minimax-api', 'claude-web', 'gpt-web', 'gemini-web', 'grok-web'];
  els.statusPills.innerHTML = '';

  for (const id of order) {
    const info = map[id];
    const pill = document.createElement('button');
    pill.className = 'status-pill';
    pill.title = `${PROVIDER_LABELS[id]}：${info.reason || ''}`;

    const dot = document.createElement('span');
    dot.className = `dot ${info.ready ? 'ok' : info.needsUserAction ? 'warn' : ''}`;

    const text = document.createElement('span');
    text.textContent = PROVIDER_LABELS[id].replace(' (网页)', '').replace(' (API)', '');

    pill.append(dot, text);
    pill.addEventListener('click', () => {
      if (id.endsWith('-api')) {
        openSettings();
      } else {
        chrome.runtime.sendMessage({ type: 'OPEN_PROVIDER_TAB', providerId: id, scope:getActiveConv()?.webScope, active: true });
      }
    });
    els.statusPills.appendChild(pill);
  }
}

function renderHistory() {
  els.historyList.innerHTML = '';
  for (const conv of state.conversations) {
    const item = document.createElement('div');
    item.className = `history-item ${conv.id === state.activeConvId ? 'active' : ''}`;

    const title = document.createElement('span');
    title.className = 'history-title';
    title.textContent = conv.title || '新对话';

    const del = document.createElement('button');
    del.className = 'history-del';
    del.innerHTML = iconSvg('x');
    del.title = '删除对话';
    del.addEventListener('click', async (e) => {
      e.stopPropagation();
      state.conversations = state.conversations.filter((c) => c.id !== conv.id);
      if (state.activeConvId === conv.id) {
        picker.close();
        state.activeConvId = state.conversations[0]?.id || null;
      }
      await saveStorage();
      renderHistory();
      renderMessages();
    });

    item.append(title, del);
    item.addEventListener('click', async () => {
      if (narrowWindow.matches) setSidebarOpen(false);
      finishSendAnim();
      setFollowBottom(true);
      if (state.activeConvId !== conv.id) picker.close();
      state.activeConvId = conv.id;
      await saveStorage();
      renderHistory();
      renderMessages();
      scrollChatToBottom(true);
    });

    els.historyList.appendChild(item);
  }
}

function extractThinkBlock(rawContent, existingReasoning) {
  let thinking = (existingReasoning || '').trim();
  let cleanContent = rawContent || '';

  const closedRegex = /<think>([\s\S]*?)<\/think>/gi;
  cleanContent = cleanContent.replace(closedRegex, (_, inner) => {
    if (inner.trim()) {
      thinking = thinking ? `${thinking}\n\n${inner.trim()}` : inner.trim();
    }
    return '';
  });

  const openIdx = cleanContent.indexOf('<think>');
  if (openIdx !== -1) {
    const partial = cleanContent.slice(openIdx + 7).trim();
    if (partial) {
      thinking = thinking ? `${thinking}\n\n${partial}` : partial;
    }
    cleanContent = cleanContent.slice(0, openIdx);
  }

  return { cleanContent: cleanContent.trim(), thinking };
}

// Only hide recognized calls when the UI already has their structured cards.
function assistantText(m) {
  // 旧记录也可能含有网页页眉和页脚，显示和复制时一并清理。
  const text = extractThinkBlock(cleanWebReply(m.providerId, m.content || ''), m.reasoning || '');
  if (m.toolCalls?.length) {
    text.cleanContent = text.cleanContent
      .replace(/<tool_call>[\s\S]*?<\/tool_call>|<\s*[|｜]\s*DSML\s*[|｜]\s*invoke\b[^>]*>[\s\S]*?<\s*\/\s*[|｜]\s*DSML\s*[|｜]\s*invoke\s*>/gi,
        block => parseToolCalls(block).length ? '' : block)
      .replace(/<\s*\/?\s*[|｜]\s*DSML\s*[|｜]\s*(?:calls|tool_calls)\s*>/gi, '')
      .replace(/^\x60{3}(?:json|xml)?[ \t]*\n\s*\x60{3}[ \t]*$/gm, '')
      .trim();
  }
  return text;
}

function fillAssistantBubble(wrap, m) {
  let thinkingBox = wrap.querySelector('.thinking-box');
  let bubble = wrap.querySelector('.msg-bubble');
  if (!bubble) {
    bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    wrap.appendChild(bubble);
  }

  const { cleanContent, thinking } = assistantText(m);
  if (thinking) {
    if (!thinkingBox) {
      thinkingBox = document.createElement('details');
      thinkingBox.className = 'thinking-box';
      const summary = document.createElement('summary');
      const body = document.createElement('div');
      body.className = 'thinking-content';
      thinkingBox.append(summary, body);
      wrap.insertBefore(thinkingBox, bubble);
    }
    thinkingBox.open = Boolean(m.streaming && !cleanContent);
    thinkingBox.querySelector('summary').textContent =
      m.streaming && !cleanContent ? '💭 正在思考...' : '💭 思考过程（点击展开/收起）';
    thinkingBox.querySelector('.thinking-content').textContent = thinking;
  } else if (thinkingBox) {
    thinkingBox.remove();
  }

  if (m.error) {
    bubble.textContent = '';
    const errBox = document.createElement('div');
    errBox.className = 'error-box';
    errBox.textContent = m.error;
    bubble.appendChild(errBox);
  } else {
    if (m.streaming) {
      bubble.style.whiteSpace='pre-wrap';
      bubble.textContent = (cleanContent.length>12000?'… 显示生成中的末尾部分 …\n':'') + (cleanContent.slice(-12000) || '正在生成回答...');
    } else if (cleanContent.length>24000) {
      bubble.replaceChildren();
      const chunks=cleanContent.match(/[\s\S]{1,12000}/gu);
      const draw=()=>{
        bubble.replaceChildren();
        const [part]=detailPage(chunks,m,bubble,draw,1);
        const pre=document.createElement('pre');
        pre.style.whiteSpace='pre-wrap';
        pre.textContent=part;
        bubble.append(pre);
      };
      draw();
    } else bubble.innerHTML = renderMarkdownLite(cleanContent);
  }
}

let streamTimer;
function patchStreamingMessage(m) {
  if(streamTimer)return;
  streamTimer=setTimeout(()=>{
    streamTimer=null;
    if(m.streaming && getActiveConv()?.messages.at(-1)===m) drawStream(m);
  },100);
}
function drawStream(m) {
  const wrap = els.messagesContainer.querySelector('.assistant-part[data-streaming="1"]');
  if (!wrap) {
    renderMessages();
    return;
  }
  fillAssistantBubble(wrap, m);
  scrollChatToBottom();
}

// 三栏自由拉伸：左栏/右栏宽度可拖，中间自适应，宽度持久化
function setupColumnResizers() {
  const rootStyle = document.documentElement.style;
  const savedLeft = Number(localStorage.getItem('hubSidebarW'));
  const savedRight = Number(localStorage.getItem('hubToolPanelW'));
  if (savedLeft >= 180 && savedLeft <= 480) rootStyle.setProperty('--sidebar-w', `${savedLeft}px`);
  if (savedRight >= 260 && savedRight <= 720) rootStyle.setProperty('--toolpanel-w', `${savedRight}px`);

  function drag(handle, onMove, onDone) {
    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      handle.classList.add('dragging');
      document.body.classList.add('col-dragging');
      const move = (ev) => onMove(ev.clientX);
      const up = () => {
        handle.classList.remove('dragging');
        document.body.classList.remove('col-dragging');
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        onDone();
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
    });
  }

  drag(els.resizerLeft,
    (x) => rootStyle.setProperty('--sidebar-w', `${Math.min(480, Math.max(180, x))}px`),
    () => localStorage.setItem('hubSidebarW',
      String(parseInt(getComputedStyle(document.documentElement).getPropertyValue('--sidebar-w'), 10) || 264)));

  drag(els.resizerRight,
    (x) => rootStyle.setProperty('--toolpanel-w',
      `${Math.min(720, Math.max(260, window.innerWidth - x))}px`),
    () => localStorage.setItem('hubToolPanelW',
      String(parseInt(getComputedStyle(document.documentElement).getPropertyValue('--toolpanel-w'), 10) || 380)));
}

function applySidebarOpen() {
  els.leftSidebar.classList.toggle('hidden', !state.sidebarOpen);
  els.resizerLeft.classList.toggle('hidden', !state.sidebarOpen);
  els.showSidebarBtn.classList.toggle('hidden', state.sidebarOpen);
}

function setSidebarOpen(open) {
  state.sidebarOpen = open;
  if (!narrowWindow.matches) localStorage.setItem('hubSidebarOpen', open ? '1' : '0');
  applySidebarOpen();
}

// 点工具卡片里的文件路径：右栏切到文件本身的当前内容预览
async function openFilePreview(path, workspace = state.workspacePath) {
  setToolPanelOpen(true);
  els.toolPanelList.classList.add('hidden');
  els.toolPanelPreview.classList.remove('hidden');
  els.previewPath.textContent = workspace ? workspace + ' / ' + path : path;
  els.previewBody.textContent = '读取中…';
  try {
    if (workspace && !state.workspaces.includes(workspace)) throw new Error('目录已移除');
    const res = await executeBridgeTool(state.settings.bridge, { tool: 'read_file', path }, {workspace});
    els.previewBody.textContent =
      typeof res?.content === 'string' ? res.content : JSON.stringify(res, null, 2);
  } catch (e) {
    els.previewBody.textContent = `读取失败：${e.message || e}`;
  }
}

function closeFilePreview() {
  els.toolPanelPreview.classList.add('hidden');
  els.toolPanelList.classList.remove('hidden');
}

function setToolPanelOpen(open) {
  state.toolPanelOpen = open;
  localStorage.setItem('hubToolPanelOpen', open ? '1' : '0');
  els.toolPanel.classList.toggle('hidden', !open);
  els.resizerRight.classList.toggle('hidden', !open);
  if (open) renderToolPanel(getActiveConv());
}

// =========================================================
// Diff 标注 + 发送动画 + 回到最新（2026-12-15 合并方案）
// =========================================================

// === PURE-CORE-BEGIN ===
// 纯函数区：diff 计算与滚动跟随判断，可抽出做 Node 单元测试
const DIFF_LCS_PRODUCT_CAP = 400000;
const DIFF_WORD_PRODUCT_CAP = 10000;
const FOLLOW_BOTTOM_THRESHOLD = 80;

function splitDiffLines(text) {
  const s = String(text ?? '');
  if (s === '') return [];
  const lines = s.split('\n');
  if (s.endsWith('\n')) lines.pop();
  return lines;
}

// 逐行 diff：先剥相同头尾，中段 LCS；中段规模超上限降级整段红删绿加
function computeLineDiff(beforeText, afterText) {
  const a = splitDiffLines(beforeText);
  const b = splitDiffLines(afterText);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  ) tail++;

  const rows = [];
  for (let i = 0; i < head; i++) rows.push({ type: 'ctx', text: a[i], oldNo: i + 1, newNo: i + 1 });

  const aMid = a.slice(head, a.length - tail);
  const bMid = b.slice(head, b.length - tail);
  let degraded = false;
  if (aMid.length * bMid.length > DIFF_LCS_PRODUCT_CAP) {
    degraded = true;
    aMid.forEach((t, i) => rows.push({ type: 'del', text: t, oldNo: head + i + 1, newNo: null }));
    bMid.forEach((t, i) => rows.push({ type: 'add', text: t, oldNo: null, newNo: head + i + 1 }));
  } else if (aMid.length || bMid.length) {
    // LCS DP（只存长度表，回溯生成行）
    const n = aMid.length;
    const m = bMid.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = aMid[i] === bMid[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (aMid[i] === bMid[j]) {
        rows.push({ type: 'ctx', text: aMid[i], oldNo: head + i + 1, newNo: head + j + 1 });
        i++; j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        rows.push({ type: 'del', text: aMid[i], oldNo: head + i + 1, newNo: null });
        i++;
      } else {
        rows.push({ type: 'add', text: bMid[j], oldNo: null, newNo: head + j + 1 });
        j++;
      }
    }
    while (i < n) { rows.push({ type: 'del', text: aMid[i], oldNo: head + i + 1, newNo: null }); i++; }
    while (j < m) { rows.push({ type: 'add', text: bMid[j], oldNo: null, newNo: head + j + 1 }); j++; }
  }

  for (let i = 0; i < tail; i++) {
    rows.push({
      type: 'ctx',
      text: a[a.length - tail + i],
      oldNo: a.length - tail + i + 1,
      newNo: b.length - tail + i + 1
    });
  }
  let add = 0;
  let del = 0;
  rows.forEach((r) => { if (r.type === 'add') add++; else if (r.type === 'del') del++; });
  return { rows, add, del, degraded };
}

// 上下文折叠：改动上下各保留 ctxLines 行，其余未改动段折叠为 fold 项
function collapseDiffContext(rows, ctxLines = 3) {
  const keep = new Array(rows.length).fill(false);
  rows.forEach((r, i) => {
    if (r.type !== 'ctx') {
      for (let k = Math.max(0, i - ctxLines); k <= Math.min(rows.length - 1, i + ctxLines); k++) keep[k] = true;
    }
  });
  const items = [];
  let foldCount = 0;
  const flushFold = () => {
    if (foldCount > 0) items.push({ type: 'fold', count: foldCount });
    foldCount = 0;
  };
  rows.forEach((r, i) => {
    if (keep[i]) { flushFold(); items.push(r); } else foldCount++;
  });
  flushFold();
  return items;
}

function tokenizeDiffLine(line) {
  return String(line).match(/[A-Za-z_$][\w$]*|\d+(?:\.\d+)?|\s+|./gu) || [];
}

// 词级高亮：相邻 del/add 行配对，相似才做 token 对比；返回 null 表示不做
function wordDiffSegments(delText, addText) {
  if (delText.length > 500 || addText.length > 500) return null;
  const a = tokenizeDiffLine(delText);
  const b = tokenizeDiffLine(addText);
  if (!a.length || !b.length || a.length * b.length > DIFF_WORD_PRODUCT_CAP) return null;
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  // 相似度：公共 token 字符占比太低说明两行根本不是一回事，不做词级
  let commonChars = 0;
  const delSegs = [];
  const addSegs = [];
  const pushSeg = (segs, text, changed) => {
    const last = segs[segs.length - 1];
    if (last && last.changed === changed) last.text += text;
    else segs.push({ text, changed });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      commonChars += a[i].length;
      pushSeg(delSegs, a[i], false);
      pushSeg(addSegs, b[j], false);
      i++; j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      pushSeg(delSegs, a[i], true);
      i++;
    } else {
      pushSeg(addSegs, b[j], true);
      j++;
    }
  }
  while (i < n) { pushSeg(delSegs, a[i], true); i++; }
  while (j < m) { pushSeg(addSegs, b[j], true); j++; }
  const similarity = commonChars / Math.max(delText.length, addText.length, 1);
  if (similarity < 0.35) return null;
  return { delSegs, addSegs };
}

// 距底距离与跟随状态转换（纯函数）
function distanceFromBottom(scrollHeight, scrollTop, clientHeight) {
  return Math.max(0, scrollHeight - scrollTop - clientHeight);
}
function nextFollowState(following, distFromBottom, threshold = FOLLOW_BOTTOM_THRESHOLD) {
  return distFromBottom <= threshold ? true : false;
}
// === PURE-CORE-END ===

const FILE_MOD_TOOLS = new Set(['edit_file', 'write_file', 'delete_file']);
const DIFF_STORE_CAP = 20000;
const toolCardTab = new WeakMap(); // tc -> 'diff'|'result'|'params'
const diffLoadingSet = new Set(); // 正在预读原文件的 tc，避免重复触发
const animatingMessageIds = new Set(); // 发送 FLIP 中需隐藏真气泡的消息 id
const enteredAssistantIds = new Set(); // 已做过入场动画的助手消息 id
let activeSendAnim = null; // { id, convId, clone, finish }
let locateToolRef = null; // { tc, until }
let backToLatestBtn = null;

function ensureMsgId(m) {
  if (!m.id) m.id = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  return m.id;
}

function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

// ---------- 滚动跟随 / 回到最新 ----------
function shouldAutoScroll() {
  return state.followBottom && !activeSendAnim;
}

function scrollChatToBottom(force = false) {
  if (!force && !shouldAutoScroll()) {
    if (!state.followBottom) markNewBelow();
    return;
  }
  els.chatScroll.scrollTop = els.chatScroll.scrollHeight;
}

function markNewBelow() {
  if (state.followBottom || state.hasNewBelow) return;
  state.hasNewBelow = true;
  updateBackToLatestBtn();
}

function updateBackToLatestBtn() {
  if (!backToLatestBtn) return;
  const show = !state.followBottom;
  backToLatestBtn.classList.toggle('hidden', !show);
  if (show) {
    backToLatestBtn.textContent = state.hasNewBelow ? '↓ 有新回复' : '↓ 回到最新';
    backToLatestBtn.classList.toggle('has-new', Boolean(state.hasNewBelow));
    const composer = document.querySelector('.composer-wrap');
    const offset = (composer?.offsetHeight || 120) + 14;
    backToLatestBtn.style.bottom = `${offset}px`;
  }
}

function setFollowBottom(follow, { scroll = false, smooth = false } = {}) {
  state.followBottom = follow;
  if (follow) state.hasNewBelow = false;
  updateBackToLatestBtn();
  if (scroll) {
    if (smooth && !prefersReducedMotion()) {
      els.chatScroll.scrollTo({ top: els.chatScroll.scrollHeight, behavior: 'smooth' });
    } else {
      els.chatScroll.scrollTop = els.chatScroll.scrollHeight;
    }
  }
}

function setupBackToLatest() {
  const main = els.chatScroll.parentElement;
  if (!main || backToLatestBtn) return;
  backToLatestBtn = document.createElement('button');
  backToLatestBtn.type = 'button';
  backToLatestBtn.className = 'back-to-latest hidden';
  backToLatestBtn.textContent = '↓ 回到最新';
  backToLatestBtn.addEventListener('click', () => {
    setFollowBottom(true, { scroll: true, smooth: true });
  });
  main.appendChild(backToLatestBtn);

  els.chatScroll.addEventListener('scroll', () => {
    const dist = distanceFromBottom(
      els.chatScroll.scrollHeight, els.chatScroll.scrollTop, els.chatScroll.clientHeight
    );
    const next = nextFollowState(state.followBottom, dist);
    if (next !== state.followBottom) {
      state.followBottom = next;
      if (next) state.hasNewBelow = false;
      updateBackToLatestBtn();
    }
  }, { passive: true });

  // 用户主动滚动 / 窗口尺寸变化：立即收尾发送动画
  els.chatScroll.addEventListener('wheel', () => finishSendAnim(), { passive: true });
  els.chatScroll.addEventListener('touchmove', () => finishSendAnim(), { passive: true });
  window.addEventListener('resize', () => {
    finishSendAnim();
    updateBackToLatestBtn();
  });
}

// ---------- Diff 数据准备 ----------
function storeDiffSnapshot(tc, before, after, beforeState) {
  // 先用完整文本算统计，再截断存储；刷新后按截断文本重算并标注不完整
  const full = computeLineDiff(before, after);
  tc.diffAdd = full.add;
  tc.diffDel = full.del;
  tc.diffDegraded = full.degraded;
  tc.diffBeforeState = beforeState;
  tc.diffTruncated = before.length > DIFF_STORE_CAP || after.length > DIFF_STORE_CAP;
  tc.diffBefore = before.slice(0, DIFF_STORE_CAP);
  tc.diffAfter = after.slice(0, DIFF_STORE_CAP);
}

// write/delete 执行前（或待确认预览时）预读原文件；只读，不绕过审批
async function prepareDiffSnapshot(tc) {
  const tool = tc.call.tool;
  if (!FILE_MOD_TOOLS.has(tool)) return;
  if (tool === 'edit_file') {
    if (tc.diffBeforeState === undefined) {
      tc.diffLocal = true;
      storeDiffSnapshot(tc, tc.call.target || '', tc.call.replacement || '', 'ok');
    }
    return;
  }
  if (tc.diffBeforeState !== undefined || diffLoadingSet.has(tc)) return;
  diffLoadingSet.add(tc);
  try {
    const workspace = tc.workspace || state.workspacePath;
    if (workspace && !state.workspaces.includes(workspace)) throw new Error('目录已移除');
    const res = await executeBridgeTool(state.settings.bridge, { tool: 'read_file', path: tc.call.path }, {workspace});
    const content = typeof res?.content === 'string' ? res.content : '';
    const partial = content.includes('已截断至前 60000 字符');
    const after = tool === 'write_file' ? (tc.call.content || '') : '';
    storeDiffSnapshot(tc, content, after, partial ? 'partial' : 'ok');
    if (partial) tc.diffTruncated = true;
  } catch (err) {
    const msg = String(err?.message || err);
    const after = tool === 'write_file' ? (tc.call.content || '') : '';
    if (/文件不存在|not found|no such/i.test(msg)) {
      storeDiffSnapshot(tc, '', after, 'missing');
    } else {
      tc.diffBeforeState = 'error';
      tc.diffError = msg;
      tc.diffAfter = after.slice(0, DIFF_STORE_CAP);
    }
  } finally {
    diffLoadingSet.delete(tc);
  }
}

// ---------- Diff 视图渲染 ----------
function diffLineCodeEl(row, wordSegs) {
  const code = document.createElement('span');
  code.className = 'diff-code';
  const renderSegs = (segs) => {
    segs.forEach((s) => {
      if (s.changed) {
        const mark = document.createElement('span');
        mark.className = row.type === 'add' ? 'diff-word-add' : 'diff-word-del';
        mark.textContent = s.text;
        code.appendChild(mark);
      } else {
        code.appendChild(document.createTextNode(s.text));
      }
    });
  };
  if (wordSegs) {
    renderSegs(wordSegs);
  } else if (row.text.length > 500) {
    // 病态长行：折叠中段，保留首尾，可展开
    const head = row.text.slice(0, 200);
    const tail = row.text.slice(-120);
    code.appendChild(document.createTextNode(`${head} … `));
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'diff-expand-line';
    btn.textContent = `展开此行 · ${row.text.length} 字符`;
    btn.addEventListener('click', () => {
      code.textContent = row.text;
    });
    code.append(btn, document.createTextNode(` … ${tail}`));
  } else {
    code.textContent = row.text || ' ';
  }
  return code;
}

function buildDiffView(tc) {
  const wrap = document.createElement('div');
  wrap.className = 'diff-wrap';

  const head = document.createElement('div');
  head.className = 'diff-head';
  const title = document.createElement('span');
  title.className = 'diff-title';
  const stateLabel = tc.status === 'pending' ? '预计改动' : tc.status === 'done' ? '已执行改动' : '改动';
  const localLabel = tc.diffLocal ? ' · 局部改动（无文件行号）' : '';
  const newLabel = tc.diffBeforeState === 'missing' ? ' · 新文件' : '';
  title.textContent = `${stateLabel}${localLabel}${newLabel}`;
  head.appendChild(title);
  if (tc.diffAdd != null || tc.diffDel != null) {
    const stat = document.createElement('span');
    stat.className = 'diff-head-stat';
    stat.textContent = `+${tc.diffAdd || 0} −${tc.diffDel || 0}`;
    head.appendChild(stat);
  }
  wrap.appendChild(head);

  if (tc.diffBeforeState === 'error') {
    const note = document.createElement('div');
    note.className = 'diff-note';
    note.textContent = `无法获取原文件，改动预览不可用${tc.diffError ? `（${tc.diffError}）` : ''}`;
    wrap.appendChild(note);
    return wrap;
  }
  if (tc.diffBeforeState === undefined) {
    const note = document.createElement('div');
    note.className = 'diff-note';
    note.textContent = diffLoadingSet.has(tc) ? '正在读取原文件…' : '无改动快照（旧记录），预览不可用';
    wrap.appendChild(note);
    return wrap;
  }

  const before = tc.call.tool === 'edit_file' ? (tc.call.target || '') : (tc.diffBefore || '');
  const after = tc.call.tool === 'edit_file' ? (tc.call.replacement || '') : (tc.diffAfter || '');
  const { rows, degraded } = computeLineDiff(before, after);
  const items = collapseDiffContext(rows, 3);

  // 词级高亮配对：连续 del 块与紧随的 add 块按序配对
  const wordMap = new Map();
  for (let i = 0; i < items.length; i++) {
    if (items[i].type !== 'del') continue;
    let j = i;
    const dels = [];
    while (j < items.length && items[j].type === 'del') dels.push(items[j++]);
    const adds = [];
    while (j < items.length && items[j].type === 'add') adds.push(items[j++]);
    const pairs = Math.min(dels.length, adds.length);
    for (let k = 0; k < pairs; k++) {
      const seg = wordDiffSegments(dels[k].text, adds[k].text);
      if (seg) {
        wordMap.set(dels[k], seg.delSegs);
        wordMap.set(adds[k], seg.addSegs);
      }
    }
    i = j - 1;
  }

  const view = document.createElement('div');
  view.className = 'diff-view' + (tc.diffLocal ? ' diff-local' : '') +
    (tc.status === 'pending' ? ' diff-preview-pending' : '');

  const blockEls = [];
  let inBlock = false;
  items.forEach((item) => {
    if (item.type === 'fold') {
      inBlock = false;
      const fold = document.createElement('div');
      fold.className = 'diff-fold';
      fold.textContent = `··· ${item.count} 行未改动 ···`;
      view.appendChild(fold);
      return;
    }
    const rowEl = document.createElement('div');
    rowEl.className = `diff-row diff-row-${item.type}`;
    if (item.type !== 'ctx' && !inBlock) {
      rowEl.classList.add('diff-block-start');
      blockEls.push(rowEl);
      inBlock = true;
    } else if (item.type === 'ctx') {
      inBlock = false;
    }
    const lnOld = document.createElement('span');
    lnOld.className = 'diff-ln diff-ln-old';
    lnOld.textContent = item.oldNo ?? '';
    const lnNew = document.createElement('span');
    lnNew.className = 'diff-ln diff-ln-new';
    lnNew.textContent = item.newNo ?? '';
    const sign = document.createElement('span');
    sign.className = 'diff-sign';
    sign.textContent = item.type === 'add' ? '+' : item.type === 'del' ? '−' : '';
    rowEl.append(lnOld, lnNew, sign, diffLineCodeEl(item, wordMap.get(item)));
    view.appendChild(rowEl);
  });

  if (blockEls.length > 1) {
    const nav = document.createElement('span');
    nav.className = 'diff-nav';
    let cur = 0;
    const label = document.createElement('span');
    label.textContent = `改动 1 / ${blockEls.length}`;
    const mkBtn = (text, delta) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'diff-nav-btn';
      b.textContent = text;
      b.addEventListener('click', (e) => {
        e.preventDefault();
        cur = Math.min(blockEls.length - 1, Math.max(0, cur + delta));
        label.textContent = `改动 ${cur + 1} / ${blockEls.length}`;
        view.scrollTop = Math.max(0, blockEls[cur].offsetTop - view.offsetTop - 4);
      });
      return b;
    };
    nav.append(label, mkBtn('↑', -1), mkBtn('↓', 1));
    head.appendChild(nav);
  }

  wrap.appendChild(view);

  const notes = [];
  if (degraded || tc.diffDegraded) notes.push('改动规模过大，已降级为整段红删绿加显示');
  if (tc.diffTruncated) notes.push('快照已截断存储，刷新后预览可能不完整（统计为完整值）');
  if (tc.diffBeforeState === 'partial') notes.push('原文件过长，预读内容不完整');
  notes.forEach((t) => {
    const note = document.createElement('div');
    note.className = 'diff-note';
    note.textContent = t;
    wrap.appendChild(note);
  });
  return wrap;
}

function changeLabel(tc) {
  return tc.workspace ? tc.workspace + ' / ' + tc.call.path : tc.call.path;
}

function locateFileCard(path) {
  const conv = getActiveConv();
  if (!conv) return;
  let latestDone = null;
  let latestPending = null;
  (conv.messages || []).forEach((m) => {
    (m.toolCalls || []).forEach((tc) => {
      if (!FILE_MOD_TOOLS.has(tc.call.tool) || changeLabel(tc) !== path) return;
      if (tc.status === 'pending') latestPending = tc;
      else if (tc.status === 'done') latestDone = tc;
    });
  });
  const target = latestPending || latestDone;
  if (!target) return;
  locateToolCard(conv, target);
}

function locateToolCard(conv, target) {
  closeFilePreview();
  setToolPanelOpen(true);
  locateToolRef = { tc: target, until: Date.now() + 900 };
  renderToolPanel(conv);
  setTimeout(() => {
    if (locateToolRef?.tc === target) locateToolRef = null;
  }, 950);
}

// ---------- 发送气泡动画 ----------
function finishSendAnim() {
  if (!activeSendAnim) return;
  const anim = activeSendAnim;
  activeSendAnim = null;
  animatingMessageIds.delete(anim.id);
  anim.clone?.remove();
  const wrap = els.messagesContainer.querySelector(`.msg[data-msg-id="${anim.id}"]`);
  wrap?.querySelector('.msg-bubble')?.classList.remove('msg-bubble-anim-hidden');
}

function startSendAnimation({ msgId, convId, displayText, startRect, inputTextHeight, inputScrolled }) {
  finishSendAnim(); // 连续快速发送：上一条立即收尾
  if (prefersReducedMotion()) return;
  const wrap = els.messagesContainer.querySelector(`.msg[data-msg-id="${msgId}"]`);
  const bubble = wrap?.querySelector('.msg-bubble');
  if (!bubble) return;
  const target = bubble.getBoundingClientRect();
  const chatH = els.chatScroll.clientHeight;
  const longMessage =
    inputScrolled || target.height > chatH * 0.55 || target.height > inputTextHeight * 2;

  if (longMessage) {
    bubble.classList.add('msg-enter-long');
    setTimeout(() => bubble.classList.remove('msg-enter-long'), 300);
    return;
  }

  const cloneWrap = document.createElement('div');
  cloneWrap.className = 'msg user send-fly-clone';
  cloneWrap.setAttribute('aria-hidden', 'true');
  const cloneBubble = document.createElement('div');
  cloneBubble.className = 'msg-bubble';
  renderUserText(cloneBubble, displayText);
  cloneWrap.appendChild(cloneBubble);
  cloneWrap.style.left = `${target.left}px`;
  cloneWrap.style.top = `${target.top}px`;
  cloneWrap.style.width = `${target.width}px`;
  document.body.appendChild(cloneWrap);

  animatingMessageIds.add(msgId);
  bubble.classList.add('msg-bubble-anim-hidden');
  activeSendAnim = { id: msgId, convId, clone: cloneWrap };

  // 起点对齐输入文字区，水平位移限幅，避免小气泡横穿聊天区
  const startX = Math.max(startRect.left, target.left - 120);
  const dx = startX - target.left;
  const dy = startRect.top - target.top;
  const anim = cloneWrap.animate(
    [
      { transform: `translate(${dx}px, ${dy}px) scale(0.985)`, opacity: 0.92 },
      { transform: 'translate(0, 0) scale(1)', opacity: 1 }
    ],
    { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' }
  );
  anim.onfinish = () => finishSendAnim();
  setTimeout(() => {
    if (activeSendAnim?.id === msgId) finishSendAnim();
  }, 360);
}

// 右侧工具栏：列出当前会话全部工具调用，可隐藏/保持展开（状态持久化）
function storedToolResult(tool, res) {
  const suffix = '... [结果过长，界面仅保留前 20000 字符]';
  if (tool === 'run_command' && typeof res?.output === 'string') {
    // Clip the output before serialization so the exit code can always be read.
    return JSON.stringify({ exitCode: res.exitCode, output: clipText(res.output, TOOL_RESULT_STORE_CAP, suffix) });
  }
  return clipText(JSON.stringify(res, null, 2), TOOL_RESULT_STORE_CAP, suffix);
}

function renderTerminal(card, header, tc) {
  const command = String(tc.call.command ?? '');
  card.classList.add('terminal-card');
  header.innerHTML = '<span class="terminal-title"><b aria-hidden="true">&gt;_</b> 终端</span>';
  const preview = document.createElement('code');
  preview.className = 'terminal-preview';
  preview.innerHTML = shellHtml(command);
  header.append(preview);

  const box = document.createElement('div');
  box.className = 'terminal-box';
  const line = document.createElement('div');
  line.className = 'terminal-line';
  const code = preview.cloneNode(true);
  code.removeAttribute('class');
  const copy = document.createElement('button');
  copy.className = 'btn-icon';
  copy.title = '复制命令';
  copy.setAttribute('aria-label', copy.title);
  copy.innerHTML = iconSvg('copy');
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(command);
      copy.innerHTML = iconSvg('check');
      copy.title = '已复制';
    } catch {
      copy.title = '复制失败，请手动选择命令';
      copy.innerHTML = iconSvg('x');
    }
    setTimeout(() => {
      copy.innerHTML = iconSvg('copy');
      copy.title = '复制命令';
    }, 1600);
  });
  line.append(code, copy);
  box.append(line);

  let output = tc.result;
  let exitCode;
  if (tc.status === 'done' && output) {
    try {
      const result = JSON.parse(output);
      if (typeof result?.output === 'string') {
        output = result.output;
        exitCode = result.exitCode;
      }
    } catch { /* Older clipped results may contain incomplete JSON. Keep the original text. */ }
  }
  if (output) {
    const log = document.createElement('pre');
    log.className = 'terminal-output tool-card-body';
    // Closed terminal cards need no token spans until the user opens them.
    const populate = () => {
      if (!card.open) return;
      card.removeEventListener('toggle', populate);
      log.innerHTML = highlightFeedback(String(output), 'run_command');
    };
    if (card.open) populate();
    else card.addEventListener('toggle', populate);
    box.append(log);
  }
  const badge = document.createElement('span');
  const failed = tc.status === 'error' || (Number.isInteger(exitCode) && exitCode !== 0);
  const status = failed ? 'error' : tc.status === 'done' ? 'ok' : toolPhase(tc);
  badge.className = 'tool-status-badge ' + status;
  badge.textContent = ({queued:'排队中', pending:'待确认', ok:'已执行', rejected:'已拒绝', error:'执行失败'})[status] || '执行中';
  if (Number.isInteger(exitCode)) badge.textContent += ' · ' + exitCode;
  header.append(badge);
  card.append(header, box);
}

// Keep full records for sending, copying and progress. Only mount one page of details.
const pageOffsets = new WeakMap();
function detailPage(items, owner, parent, redraw, size, target) {
  if (items.length <= size) return items;
  let offset = pageOffsets.get(owner) || 0;
  if (target >= 0) offset = Math.floor((items.length - 1 - target) / size) * size;
  if (offset >= items.length) offset = 0;
  pageOffsets.set(owner, offset);
  const end = items.length - offset;
  const start = Math.max(0, end - size);
  const nav = document.createElement('div');
  nav.className = 'msg-meta detail-pages';
  function link(label, next) {
    const button = document.createElement('button');
    button.className = 'action-link';
    button.textContent = label;
    button.onclick = () => {
      pageOffsets.set(owner, next);
      redraw();
    };
    nav.append(button);
  }
  if (start) link('上一页', offset + size);
  nav.append(`${start + 1}–${end} / ${items.length}`);
  if (offset) link('下一页', offset - size);
  if (offset > size) link('最新', 0);
  parent.append(nav);
  return items.slice(start, end);
}

function renderToolPanel(conv) {
  els.toolPanel.classList.toggle('hidden', !state.toolPanelOpen);
  els.resizerRight.classList.toggle('hidden', !state.toolPanelOpen);
  if (!state.toolPanelOpen) return;
  const list = els.toolPanelList;
  list.innerHTML = '';
  const items = [];
  (conv?.messages || []).forEach((m) => {
    (m.toolCalls || []).forEach((tc, tcIdx) => items.push({ m, tc, tcIdx }));
  });
  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'tool-panel-empty';
    empty.textContent = '当前会话还没有工具调用。开启本地 Agent 后，模型读写文件、执行命令的记录会出现在这里。';
    list.appendChild(empty);
    return;
  }
  let locateEl = null;
  const target = locateToolRef && Date.now() < locateToolRef.until
    ? items.findIndex(item => item.tc === locateToolRef.tc) : -1;
  const visible = detailPage(items, conv, list, () => renderToolPanel(conv), 20, target);
  visible.forEach(({ m, tc, tcIdx }) => {
    const isFileMod = FILE_MOD_TOOLS.has(tc.call.tool);
    // 待确认/已执行的 write/delete 若无快照，后台预读后重渲染（只读预览）
    if (isFileMod && tc.diffBeforeState === undefined && !diffLoadingSet.has(tc) &&
        (tc.status === 'pending')) {
      prepareDiffSnapshot(tc).then(() => {
        renderToolPanel(getActiveConv());
      }).catch(() => {});
    }
    if (isFileMod && tc.call.tool === 'edit_file' && tc.diffBeforeState === undefined) {
      prepareDiffSnapshot(tc);
    }

    const card = document.createElement('details');
    card.className = 'tool-card';
    const isLocate = locateToolRef && locateToolRef.tc === tc && Date.now() < locateToolRef.until;
    if (tc.status === 'pending' || tc.status === 'error' || isLocate) card.open = true;
    if (isLocate) {
      card.classList.add('tool-card-locate');
      locateEl = card;
    }
    const header = document.createElement('summary');
    header.className = 'tool-card-header';
    if (tc.call.tool === 'run_command') {
      renderTerminal(card, header, tc);
    } else {
      header.textContent = `🛠️ ${tc.call.tool} `;
      if (tc.call.path) {
        const link = document.createElement('span');
        link.className = 'tool-file-link';
        link.innerHTML = fileReference(tc.call.path) || escapeHtml(String(tc.call.path));
        link.title = '点击预览文件当前内容';
        link.addEventListener('click', (e) => { e.preventDefault(); openFilePreview(tc.call.path, tc.workspace); });
        header.appendChild(link);
      } else if (tc.call.page) {
        header.appendChild(document.createTextNode(tc.call.page));
      } else if (tc.call.query) {
        header.appendChild(document.createTextNode(tc.call.query));
      } else if (tc.call.url) {
        header.appendChild(document.createTextNode(tc.call.url));
      }
      const badge = document.createElement('span');
      badge.className = 'tool-status-badge';
      badge.textContent =
        toolPhase(tc) === 'running' ? '执行中' : toolPhase(tc) === 'queued' ? '排队中' :
        tc.status === 'done' ? '✅ 已执行' : tc.status === 'rejected' ? '⛔ 已拒绝' : tc.status === 'error' ? '❌ 失败' : '⏳ 待确认';
      header.appendChild(badge);
      card.appendChild(header);

      if (isFileMod) {
        // 改动 / 结果 / 参数 三页签
        let tab = toolCardTab.get(tc);
        if (!tab) tab = tc.status === 'error' ? 'result' : 'diff';
        const tabs = document.createElement('div');
        tabs.className = 'tool-tabs';
        const panes = {};
        [['diff', '改动'], ['result', '结果'], ['params', '参数']].forEach(([key, label]) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'tool-tab' + (tab === key ? ' active' : '');
          b.textContent = label;
          b.addEventListener('click', (e) => {
            e.preventDefault();
            toolCardTab.set(tc, key);
            tabs.querySelectorAll('.tool-tab').forEach((x) => x.classList.toggle('active', x === b));
            Object.entries(panes).forEach(([k, el]) => el.classList.toggle('hidden', k !== key));
          });
          tabs.appendChild(b);
        });
        card.appendChild(tabs);

        panes.diff = buildDiffView(tc);
        panes.diff.classList.toggle('hidden', tab !== 'diff');
        card.appendChild(panes.diff);

        panes.result = document.createElement('div');
        panes.result.className = 'tool-card-body';
        panes.result.textContent = tc.result || '（尚无结果）';
        panes.result.classList.toggle('hidden', tab !== 'result');
        card.appendChild(panes.result);

        panes.params = document.createElement('div');
        panes.params.className = 'tool-card-body';
        panes.params.textContent = JSON.stringify(tc.call, null, 2);
        panes.params.classList.toggle('hidden', tab !== 'params');
        card.appendChild(panes.params);
      } else {
        const body = document.createElement('div');
        body.className = 'tool-card-body';
        body.textContent = tc.result || JSON.stringify(tc.call, null, 2);
        card.appendChild(body);
      }
    }

    if (tc.workspace) {
      const location = document.createElement('div');
      location.className = 'hint-text';
      location.textContent = '目录 ' + tc.workspace;
      header.after(location);
    }
    if (tc.status === 'pending' && tc.confirmReason) {
      const warn = document.createElement('div');
      warn.className = 'tool-card-body';
      warn.textContent = `⚠️ ${tc.confirmReason}`;
      card.appendChild(warn);
    }
    if (toolPhase(tc) === 'pending' && m.toolCalls.find(t => t.status === 'pending') === tc) {
      const tcActions = document.createElement('div');
      tcActions.className = 'tool-card-actions tool-card-actions-pending';
      const approveBtn = document.createElement('button');
      const isDelete = tc.call.tool === 'delete_file';
      approveBtn.className = isDelete ? 'btn-reject btn-danger-solid' : 'btn-primary btn-sm';
      setBtnContent(approveBtn, 'check', isDelete ? '删除文件' : '允许执行');
      approveBtn.addEventListener('click', () => handleToolDecision(conv, m, tcIdx, true));
      const rejectBtn = document.createElement('button');
      rejectBtn.className = 'btn-secondary btn-sm';
      setBtnContent(rejectBtn, 'x', '拒绝');
      rejectBtn.addEventListener('click', () => handleToolDecision(conv, m, tcIdx, false));
      tcActions.append(approveBtn, rejectBtn);
      card.appendChild(tcActions);
    }
    list.appendChild(card);
  });
  if (locateEl) {
    requestAnimationFrame(() => locateEl.scrollIntoView({ block: 'center' }));
  } else {
    list.scrollTop = list.scrollHeight;
  }
}

// Group only across a tool response, never across a real user prompt.
function chatGroups(messages, start) {
  const groups = [];
  for (let i = start; i < messages.length; i++) {
    const m = messages[i];
    const last = groups.at(-1);
    const prev = last?.parts.at(-1);
    if (isToolFeedbackMsg(m) && prev?.message.role === 'assistant' && !prev.feedback &&
        (prev.message.toolCalls?.length || m.kind === 'tool_result')) {
      prev.feedback = m;
      continue;
    }
    const before = prev?.message;
    const continues = prev?.feedback && m.role === 'assistant' &&
      (before.providerId || before.modelDisplay) &&
      before.providerId === m.providerId && before.modelDisplay === m.modelDisplay;
    const group = continues ? last : { start: i, parts: [], usage: {} };
    if (!continues) groups.push(group);
    group.parts.push({ message: m, feedback: null });
    for (const key of ['prompt', 'cacheHit', 'completion']) {
      if (m.usage?.[key] != null) group.usage[key] = (group.usage[key] || 0) + Number(m.usage[key]);
    }
  }
  return groups;
}

// Only elapsed durations are persisted. A page reload must never resume an old timer.
const workStarts = new WeakMap();
const queuedTools = new WeakSet();
const progressClocks = new Set();
function startWork(item) {
  workStarts.set(item, performance.now());
}
function elapsedWork(item) {
  const start = workStarts.get(item);
  return start == null ? item.elapsedMs : Math.max(0, performance.now() - start);
}
function endWork(item) {
  item.elapsedMs = Math.round(elapsedWork(item));
  workStarts.delete(item);
}
function durationLabel(ms) {
  if (ms < 1000) return '<1s';
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return [minutes && minutes + 'm', seconds % 60 && seconds % 60 + 's'].filter(Boolean).join(' ');
}
function toolPhase(tc) {
  if (workStarts.has(tc)) return 'running';
  if (queuedTools.has(tc)) return 'queued';
  return tc.status;
}
setInterval(() => {
  for (const update of progressClocks) update();
}, 500);

function renderWorkProgress(row, group) {
  const messages = group.parts.map(part => part.message);
  const calls = messages.flatMap(message => message.toolCalls || []);
  const timed = [...messages, ...calls];
  const active = timed.some(item => workStarts.has(item));
  const known = messages.every(item => workStarts.has(item) || Number.isFinite(item.elapsedMs));
  if (!known && !calls.length) return;
  const bar = document.createElement(calls.length ? 'button' : 'div');
  bar.className = 'work-progress';
  const pending = calls.filter(tc => toolPhase(tc) === 'pending').length;
  if (known) {
    const clock = document.createElement('span');
    const update = () => {
      const sum = list => list.reduce((total, item) => total + (elapsedWork(item) || 0), 0);
      clock.textContent = '模型 ' + (sum(messages) / 1000).toFixed(1) + 's' +
        (calls.length ? ' · 工具累计 ' + (sum(calls) / 1000).toFixed(1) + 's' : '');
    };
    update();
    if (active) progressClocks.add(update);
    bar.append(clock);
  }
  bar.title = '模型响应及工具累计用时，含并行任务各自耗时，不含等待确认';
  if (calls.length) {
    bar.type = 'button';
    const finished = calls.filter(tc => ['done', 'error', 'rejected'].includes(tc.status)).length;
    const step = document.createElement('span');
    step.className = 'work-steps';
    step.style.setProperty('--complete', (finished / calls.length * 100) + '%');
    step.textContent = finished + '/' + calls.length + (calls.length === 1 ? ' step' : ' steps');
    const arrow = document.createElement('span');
    arrow.className = 'work-arrow';
    bar.append(arrow, step);
    const buttons = [...row.querySelectorAll('.feedback-toggle')];
    const sync = () => {
      const expanded = buttons.every(button => button.getAttribute('aria-expanded') === 'true');
      bar.setAttribute('aria-expanded', String(expanded));
      bar.title = (expanded ? '收起' : '展开') + '本轮全部步骤 · 已结束数 / 工具总数 · 耗时不含等待确认';
    };
    bar.setAttribute('aria-controls', buttons.map(b => b.getAttribute('aria-controls')).join(' '));
    buttons.forEach(button => button.addEventListener('click', sync));
    sync();
    bar.addEventListener('click', () => {
      const wasOpen = bar.getAttribute('aria-expanded');
      buttons.forEach(button => {
        if (button.getAttribute('aria-expanded') === wasOpen) button.click();
      });
    });
    if (pending) {
      const note = document.createElement('span');
      note.className = 'feedback-pending';
      note.textContent = pending + ' 项待确认';
      bar.append(note);
    }
    const failures = calls.filter(tc => tc.status === 'error' || tc.status === 'rejected' ||
      /^exitCode: -?[1-9]/.test(tc.modelResult || '')).length;
    if (failures) {
      const note = document.createElement('span');
      note.className = 'feedback-bad';
      note.textContent = failures + ' 项异常';
      bar.append(note);
    }
  }
  row.querySelector('.assistant-part .msg-meta').after(bar);
}

function updateWebDisclaimer(conv) {
  const notice = webDisclaimer(els.modelSelect.value, conv?.messages);
  els.webDisclaimer.textContent = notice;
  els.webDisclaimer.hidden = !notice;
}

function renderMessages() {
  progressClocks.clear();
  const conv = getActiveConv();
  updateWebDisclaimer(conv);
  if (!conv || conv.messages.length === 0) {
    els.welcomeView.classList.remove('hidden');
    els.messagesContainer.innerHTML = '';
    renderToolPanel(conv);
    return;
  }

  els.welcomeView.classList.add('hidden');
  els.messagesContainer.innerHTML = '';

  // 界面只显示最新一条用户消息和它的回复；之前的上下文默认隐藏
  // （发送给 API 两家时仍会带上全部上下文，只是界面不占屏）。
  const latestUserIdx = conv.messages.findLastIndex(m=>m.role==='user' && !isToolFeedbackMsg(m));
  if (latestUserIdx > 0) {
    const bar = document.createElement('div');
    bar.className = 'msg-meta';
    const btn = document.createElement('button');
    btn.className = 'action-link';
    btn.textContent = state.showHiddenContext
      ? `收起上下文（${latestUserIdx} 条）`
      : `上下文已隐藏（${latestUserIdx} 条，发给 API 时会带上）· 展开`;
    btn.addEventListener('click', () => {
      pageOffsets.delete(conv.messages); state.showHiddenContext = !state.showHiddenContext;
      renderMessages();
    });
    bar.appendChild(btn);
    els.messagesContainer.appendChild(bar);
  }

  const start = state.showHiddenContext ? 0 : Math.max(0, latestUserIdx);
  const groups=chatGroups(conv.messages,start);
  for (const group of detailPage(groups,conv.messages,els.messagesContainer,renderMessages,16)) {
    const row = document.createElement('div');
    const assistant = group.parts[0].message.role === 'assistant';
    row.className = 'msg ' + group.parts[0].message.role;
    let stepOffset = 0;
    const visible = detailPage(group.parts, group.parts[0].message, row, renderMessages, 12);
    for (let i = 0; group.parts[i] !== visible[0]; i++) {
      stepOffset += group.parts[i].message.toolCalls?.length || 0;
    }
    visible.forEach(({ message: m, feedback }, partIndex) => {
      const wrap = assistant ? document.createElement('div') : row;
      if (assistant) {
        wrap.className = 'assistant-part';
        row.append(wrap);
      }
      wrap.dataset.msgId = ensureMsgId(m);
      if (m.role === 'assistant' && m.streaming) wrap.dataset.streaming = '1';
      if (m.role === 'assistant') {
        if (m.streaming && !enteredAssistantIds.has(m.id)) {
          enteredAssistantIds.add(m.id);
          if (!prefersReducedMotion()) wrap.classList.add('msg-enter');
        } else if (!m.streaming) {
          enteredAssistantIds.add(m.id);
        }
      }

      if (assistant && partIndex === 0) {
        const meta = document.createElement('div');
        meta.className = 'msg-meta';
        const tag = document.createElement('span');
        tag.className = 'model-tag';
        tag.textContent = m.modelDisplay || PROVIDER_LABELS[m.providerId] || m.providerId;
        meta.appendChild(tag);

        if (m.routeReason) {
          const reason = document.createElement('span');
          reason.textContent = m.routeReason;
          meta.appendChild(reason);
        }
        if (Object.keys(group.usage).length) {
          const u = document.createElement('span');
          const parts = [];
          if (group.usage.prompt != null) parts.push(`输入 ${group.usage.prompt}`);
          if (group.usage.cacheHit != null) parts.push(`缓存命中 ${group.usage.cacheHit}`);
          if (group.usage.completion != null) parts.push(`输出 ${group.usage.completion}`);
          u.textContent = parts.join(' · ');
          meta.appendChild(u);
        }
        wrap.appendChild(meta);
      }

      const bubble = document.createElement('div');
      bubble.className = 'msg-bubble';
      if (animatingMessageIds.has(m.id)) bubble.classList.add('msg-bubble-anim-hidden');
      wrap.appendChild(bubble);

      if (m.error) {
        const errBox = document.createElement('div');
        errBox.className = 'error-box';
        const errSpan = document.createElement('span');
        errSpan.textContent = m.error;
        errBox.appendChild(errSpan);

        if (m.needsUserAction && m.providerId?.endsWith('-web')) {
          const jumpBtn = document.createElement('button');
          jumpBtn.className = 'btn-secondary btn-sm';
          jumpBtn.textContent = '前往窗口登录/验证';
          jumpBtn.addEventListener('click', () => {
            chrome.runtime.sendMessage({
              type: 'OPEN_PROVIDER_TAB',
              providerId: m.providerId, scope:conv.webScope,
              active: true
            });
          });
          errBox.appendChild(jumpBtn);
        }
        bubble.appendChild(errBox);
      } else if (isToolFeedbackMsg(m)) {
        renderToolFeedback(bubble, m, m, conv);
      } else if (m.role === 'user') {
        renderUserText(bubble, m.content);
        if (m.attachments?.length) {
          const reuse = document.createElement('button');
          reuse.className = 'action-link reuse-files';
          reuse.textContent = '重新附加 · ' + m.attachments.map(fileLabel).join('、');
          reuse.onclick = () => addAttachments(m.attachments, true);
          wrap.append(reuse);
        }
      } else {
        fillAssistantBubble(wrap, m);
      }

      if (assistant && (m.toolCalls?.length || feedback)) {
        const tools = document.createElement('div');
        const details = renderToolFeedback(tools, m, feedback, conv, stepOffset);
        stepOffset += m.toolCalls?.length || 0;
        wrap.append(tools);

        // 本轮每文件累计增删（各次操作累计，非净变化）；拒绝/失败不计，待确认单独标识
        const diffByFile = {};
        const countLines = (t) => (t ? String(t).split('\n').length : 0);
        (m.toolCalls || []).forEach((tc) => {
          if (!FILE_MOD_TOOLS.has(tc.call.tool) || !tc.call.path) return;
          const d = (diffByFile[changeLabel(tc)] ||= { add: 0, del: 0, times: 0, pending: 0 });
          if (tc.status === 'pending') { d.pending += 1; return; }
          if (tc.status !== 'done') return;
          d.times += 1;
          if (tc.diffAdd != null || tc.diffDel != null) {
            d.add += tc.diffAdd || 0;
            d.del += tc.diffDel || 0;
          } else if (tc.call.tool === 'edit_file') {
            d.del += countLines(tc.call.target);
            d.add += countLines(tc.call.replacement);
          } else if (tc.call.tool === 'write_file') {
            d.add += countLines(tc.call.content);
          } else if (tc.call.tool === 'delete_file') {
            d.del += 1;
          }
        });
        const diffEntries = Object.entries(diffByFile).filter(([, d]) => d.times > 0 || d.pending > 0);
        if (diffEntries.length > 0) {
          const diffLine = document.createElement('div');
          diffLine.className = 'diff-stat-line';
          diffLine.title = '本轮累计增删行数（各次操作累计，非最终净变化），点击查看改动';
          const prefix = document.createElement('span');
          prefix.className = 'diff-stat-prefix';
          prefix.textContent = '本轮累计 ';
          diffLine.appendChild(prefix);
          diffEntries.forEach(([path, d], i) => {
            if (i > 0) diffLine.appendChild(document.createTextNode(' · '));
            const fileBtn = document.createElement('button');
            fileBtn.type = 'button';
            fileBtn.className = 'diff-stat-file';
            fileBtn.title = `查看 ${path} 的改动（本轮累计增删）`;
            fileBtn.textContent = path + (d.times > 1 ? `（${d.times} 次修改）` : '');
            fileBtn.addEventListener('click', () => locateFileCard(path));
            diffLine.appendChild(fileBtn);
            if (d.times > 0) {
              const add = document.createElement('span');
              add.className = 'diff-add';
              add.textContent = `+${d.add}`;
              const del = document.createElement('span');
              del.className = 'diff-del';
              del.textContent = ` −${d.del}`;
              diffLine.append(add, del);
            }
            if (d.pending > 0) {
              const pend = document.createElement('span');
              pend.className = 'diff-pending';
              pend.textContent = ` ⏳ ${d.pending} 待确认`;
              diffLine.appendChild(pend);
            }
          });
          details.appendChild(diffLine);
        }
      }

      const allToolsDone = !m.toolCalls || m.toolCalls.every((t) => t.status !== 'pending');
      if (m.role === 'assistant' && !m.streaming && !m.error && m.isPlanTurn && !m.planApproved && allToolsDone) {
        const planBar = document.createElement('div');
        planBar.className = 'plan-bar';
        const titleSpan = document.createElement('span');
        titleSpan.className = 'plan-bar-title';
        titleSpan.textContent = '📋 Plan 模式：确认该计划后将自动切换为执行模式并开始修改文件';

        const btnWrap = document.createElement('div');
        btnWrap.className = 'plan-bar-actions';

        const approvePlanBtn = document.createElement('button');
        approvePlanBtn.className = 'btn-approve';
        setBtnContent(approvePlanBtn, 'check', '批准计划并开始执行');
        approvePlanBtn.addEventListener('click', async () => {
          m.planApproved = true;
          els.planModeToggle.checked = false;
          els.agentModeToggle.checked = true;
          await saveStorage();
          handleSend('计划已批准，请严格按照上述计划开始逐步执行修改并验证。', m.providerId);
        });

        const revisePlanBtn = document.createElement('button');
        revisePlanBtn.className = 'btn-secondary btn-sm';
        setBtnContent(revisePlanBtn, 'pen-line', '批注/调整计划');
        revisePlanBtn.addEventListener('click', () => {
          els.promptInput.value = '请调整上述计划：';
          updatePrompt();
          els.promptInput.focus();
        });

        btnWrap.append(approvePlanBtn, revisePlanBtn);
        planBar.append(titleSpan, btnWrap);
        wrap.appendChild(planBar);
      }

    });

    if (assistant) renderWorkProgress(row, group);
    if (assistant && !group.parts.at(-1).message.streaming) {
      const actions = document.createElement('div');
      actions.className = 'msg-actions';

      const copyBtn = document.createElement('button');
      copyBtn.className = 'action-link';
      setBtnContent(copyBtn, 'copy', '复制');
      copyBtn.addEventListener('click', async () => {
        const text = group.parts.map(({ message }) =>
          message.error || assistantText(message).cleanContent).filter(Boolean).join('\n\n');
        try {
          await navigator.clipboard.writeText(text);
          setBtnContent(copyBtn, 'check', '已复制');
        } catch {
          setBtnContent(copyBtn, 'x', '复制失败');
        }
        setTimeout(() => setBtnContent(copyBtn, 'copy', '复制'), 1200);
      });

      const retrySel = document.createElement('select');
      retrySel.className = 'retry-select';
      retrySel.innerHTML = `<option value="">换模型重答…</option>` +
        Object.entries(PROVIDER_LABELS)
          .map(([id, label]) => `<option value="${id}">${label}</option>`)
          .join('');
      retrySel.addEventListener('change', () => {
        if (!retrySel.value) return;
        const targetProvider = retrySel.value;
        retrySel.value = '';
        retryWithProvider(group.start, targetProvider);
      });

      actions.append(copyBtn, retrySel);
      row.appendChild(actions);
    }
    els.messagesContainer.appendChild(row);
  }

  if (activeSendAnim && activeSendAnim.convId !== conv.id) finishSendAnim();
  renderToolPanel(conv);
  scrollChatToBottom();
}

const feedbackLabels = {
  apply_patch: '多文件补丁', read_file: '读取文件', list_dir: '目录', run_command: '终端', write_file: '写入文件',
  edit_file: '编辑文件', delete_file: '删除文件', web_search: '搜索', fetch_url: '网页'
};

function feedbackParts(message) {
  const text = message.content;
  if (!message.partLengths?.length) {
    // Older conversations only stored the joined text.
    return text.split(/\n\n(?=\[TOOL_(?:RESULT|BLOCKED|ERROR) \w+(?: \(\w+\))?\])/);
  }
  const parts = [];
  let start = 0;
  for (const length of message.partLengths) {
    if (start >= text.length) break;
    const end = start + length;
    if (text.slice(end, end + 8) !== '\n\n[TOOL_') {
      parts.push(text.slice(start));
      break;
    }
    parts.push(text.slice(start, end));
    start = end + 2;
  }
  return parts;
}

function highlightFeedback(text, tool, path) {
  if (tool === 'list_dir') {
    return text.split('\n').map(line => line.endsWith('/')
      ? '<span class="shell-name">' + escapeHtml(line) + '</span>' : escapeHtml(line)).join('\n');
  }
  if (tool === 'read_file' && /\.(sh|bash|zsh|fish|ps1|psm1|cmd|bat)$/i.test(path)) {
    return shellHtml(text, path.split('.').pop());
  }
  // Escape unmatched text as well as highlighted tokens. Tool output is untrusted.
  if (tool === 'run_command') {
    return text.split('\n').map(line => {
      const stat = /^(.*\|\s+\d+\s+)(\+*)(-*)$/.exec(line);
      if (stat && (stat[2] || stat[3])) {
        return highlightTokens(stat[1]) + '<span class="feedback-add">' + stat[2] +
          '</span><span class="feedback-del">' + stat[3] + '</span>';
      }
      return highlightTokens(line);
    }).join('\n');
  }
  return highlightTokens(text);
}

function highlightTokens(text) {
  const tokens = /(?<add>^\+[^\n]*)|(?<del>^-[^\n]*)|(?<comment>\/\/[^\n]*|^[ \t]*#[^\n]*)|(?<string>"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(?<keyword>\b(?:const|let|var|function|class|return|if|else|for|while|import|from|export|async|await|def|in|true|false|null|None|True|False)\b)|(?<number>\b\d+(?:\.\d+)?\b)|(?<warn>\b(?:warn|warning|deprecated|skipped)\b)|(?<bad>\b(?:error|failed|failure|fatal|exception|fail)\b)|(?<good>\b(?:ok|pass|passed|success|done)\b)/gim;
  let html = '', offset = 0;
  for (const match of text.matchAll(tokens)) {
    const kind = Object.keys(match.groups).find(key => match.groups[key] !== undefined);
    html += escapeHtml(text.slice(offset, match.index)) +
      '<span class="feedback-' + kind + '">' + escapeHtml(match[0]) + '</span>';
    offset = match.index + match[0].length;
  }
  return html + escapeHtml(text.slice(offset));
}

// Keep each disclosure independent across chat redraws, without saving UI state to history.
const expandedFeedback = new WeakSet();
const feedbackMarker = /^\[TOOL_(RESULT|ERROR|BLOCKED|PARSE_ERROR)(?: (\w+))?(?: \((\w+)\))?\](?:\n| )?/;

function toolRows(calls, feedback) {
  const parts = feedback ? feedbackParts(feedback) : [];
  // An attached file or a clipped web response may omit the full result.
  // Use the call's own result first, matching repeated commands by position.
  return Array.from({ length: Math.max(calls.length, parts.length) }, (_, index) => {
    const part = parts[index] || '';
    const marker = feedbackMarker.exec(part);
    const [, type, name, savedStatus] = marker || [];
    const tc = calls[index];
    const call = tc?.call;
    const tool = call?.tool || name;
    const status = tc ? toolPhase(tc) : savedStatus;
    const pending = status === 'pending';
    const rejected = type === 'BLOCKED' || status === 'rejected';
    let body = tc?.modelResult ?? (name === tool ? part.slice(marker?.[0].length || 0) : '');
    if (!body && tc?.result) {
      body = tc.result;
      if (status === 'done') {
        try {
          body = formatToolResultForModel(tool, JSON.parse(tc.result));
        } catch { /* Older results can be plain text or truncated JSON. */ }
      }
    }
    if (pending) body = tc?.confirmReason || '';
    const file = tool === 'read_file' && /^path: ([^\n]*)\n/.exec(body);
    const exit = tool === 'run_command' && /^exitCode: (-?\d+)(?:\n|$)/.exec(body);
    const path = file?.[1] || call?.path || call?.query || call?.url || '';
    if (file) body = body.slice(file[0].length);
    if (exit) body = body.slice(exit[0].length);
    const failed = type === 'ERROR' || type === 'PARSE_ERROR' || status === 'error' || (exit && exit[1] !== '0');
    const label = Object.hasOwn(feedbackLabels, tool) ? feedbackLabels[tool] : tool || '工具反馈';
    return { tc, call, tool, label, path, body, status, pending, rejected, failed, exitCode: exit?.[1] };
  });
}

function renderToolFeedback(bubble, owner, feedback, conv, offset = 0) {
  bubble.classList.add('feedback');
  const rows = toolRows(owner.toolCalls || [], feedback);
  const counts = new Map();
  for (const { label } of rows) counts.set(label, (counts.get(label) || 0) + 1);
  const issues = rows.filter(row => row.rejected || row.failed).length;
  const pending = rows.filter(row => row.pending).length;
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'feedback-toggle';
  setBtnContent(toggle, 'wrench', '工具调用与结果');
  const summary = document.createElement('span');
  summary.className = 'feedback-counts';
  summary.textContent = Array.from(counts, ([name, count]) => name + ' ×' + count).join(' · ');
  toggle.append(summary);
  if (pending) {
    const note = document.createElement('span');
    note.className = 'feedback-pending';
    note.textContent = pending + ' 项待确认';
    toggle.append(note);
  }
  if (issues) {
    const alert = document.createElement('span');
    alert.className = 'feedback-bad';
    alert.textContent = issues + ' 项异常';
    toggle.append(alert);
  }
  const content = document.createElement('div');
  content.id = 'feedback-' + ensureMsgId(owner);
  toggle.setAttribute('aria-controls', content.id);
  bubble.append(toggle, content);
  const cards = document.createElement('div');
  content.append(cards);
  function show(open) {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.title = open ? '收起工具调用与结果' : '展开工具调用与结果';
    content.hidden = !open;
    if (open && !cards.childElementCount) renderFeedbackCards(cards, rows, conv, offset);
  }
  show(expandedFeedback.has(owner));
  toggle.addEventListener('click', () => {
    const open = content.hidden;
    if (open) expandedFeedback.add(owner);
    else expandedFeedback.delete(owner);
    show(open);
  });
  return content;
}

function renderFeedbackCards(bubble, rows, conv, offset) {
  rows.forEach(({ tc, call, tool, label, path, body, status, pending, rejected, failed, exitCode }, index) => {
    const card = document.createElement('section');
    const head = document.createElement('div');
    head.className = 'feedback-head';
    const title = document.createElement('strong');
    title.textContent = tc ? (offset + index + 1) + '. ' + label : label;
    title.title = tool || label;
    head.append(title);
    if (path) {
      const filename = document.createElement('span');
      filename.className = 'feedback-path';
      const reference = call?.query || call?.url ? '' : fileReference(path);
      if (reference) filename.innerHTML = reference;
      else filename.textContent = path;
      head.append(filename);
    }
    if (Number.isFinite(tc?.elapsedMs)) {
      const elapsed = document.createElement('span');
      elapsed.className = 'step-duration';
      elapsed.textContent = durationLabel(tc.elapsedMs);
      head.append(elapsed);
    }
    const badge = document.createElement(pending && tc ? 'button' : 'span');
    badge.className = 'tool-status-badge ' + (pending ? 'pending' : failed || rejected ? 'error' : 'ok');
    badge.textContent = pending ? '去确认' : rejected ? '已拒绝' : failed ? '失败' : '已完成';
    if (status === 'running' || status === 'queued') {
      badge.className = 'tool-status-badge running';
      badge.textContent = status === 'running' ? '执行中' : '排队中';
    }
    if (exitCode != null) badge.textContent = '退出码 ' + exitCode;
    if (pending && tc) badge.addEventListener('click', () => locateToolCard(conv, tc));
    head.append(badge);
    card.append(head);
    if (tool === 'run_command' && call?.command) {
      const line = document.createElement('div');
      line.className = 'terminal-line';
      const command = document.createElement('span');
      command.innerHTML = shellHtml(call.command);
      line.append(command);
      card.append(line);
    }
    if (body) {
      const pre = document.createElement('pre');
      pre.innerHTML = highlightFeedback(body, tool, path);
      card.append(pre);
    }
    bubble.append(card);
  });
}

function isToolFeedbackMsg(m) {
  if (!m || m.role !== 'user') return false;
  if (m.attachments?.length) return false;
  if (m.kind === 'tool_result') return true;
  return /^\[TOOL_(RESULT|ERROR|BLOCKED|PARSE_ERROR)/.test(m.content || '');
}

function clipText(text, cap, note) {
  const s = String(text ?? '');
  return s.length > cap ? `${s.slice(0, cap)}\n${note}` : s;
}

function normalizeThreadUrl(url) {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return '';
  }
}

// 网页标签当前所在会话与本 Hub 会话上次记录的不一致（新建聊天/标签关闭/被别的 Hub 会话占用）
// 时视为“首次”，需要全量注入系统提示、交接记忆、简报。无记录（旧数据/旧脚本）时保持原行为。
async function detectWebThreadReset(conv, providerId) {
  const lastOwn = [...conv.messages.slice(0, -1)]
    .reverse()
    .find((m) => m.role === 'assistant' && !m.error && m.providerId === providerId && m.webThreadUrl);
  if (!lastOwn) return false;
  try {
    const res = await chrome.runtime.sendMessage({ type: 'GET_PROVIDER_TAB_URL', providerId, scope:conv.webScope ?? (conv.projectRoot ? conv.id : '') });
    const current = normalizeThreadUrl(res?.url);
    return !current || current !== lastOwn.webThreadUrl;
  } catch {
    return true;
  }
}

function compactMessageForMemory(msg) {
  let txt = (msg.content || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```[\s\S]*?```/g, '[代码片段]')
    .replace(/\s+/g, ' ')
    .trim();
  const limit = msg.role === 'user' ? 120 : 180;
  if (txt.length > limit) {
    txt = txt.slice(0, limit) + '…';
  }
  return txt;
}

function buildContextPromptForWeb(conv, targetProviderId, currentPrompt, forceFull = false) {
  const prior = conv.messages.slice(0, -1);
  const history = prior.filter((m) => !m.error && m.content);
  const previous = history.slice(0, -1);
  if (previous.length === 0) {
    return currentPrompt;
  }

  const lastAssistant = [...previous].reverse().find((m) => m.role === 'assistant' && !m.error);
  const sameProvider = !forceFull && lastAssistant && lastAssistant.providerId === targetProviderId;
  // 同一家 AI 连续聊：它的网页标签里已有完整上下文，再附会话记忆等于让它
  // 把前面的问答重读一遍，白烧 token。只有换 AI 接手时才发交接记忆。
  if (sameProvider) return currentPrompt;
  // 换回来的 AI：标签里有它自己那段上下文，只补它离开期间其他 AI 的进展，
  // 不重发它已经看过的问答。从未参与过的 AI 才给最近 6 条。
  let lastOwnIdx = -1;
  previous.forEach((m, i) => {
    if (m.role === 'assistant' && m.providerId === targetProviderId) lastOwnIdx = i;
  });
  const missed = !forceFull && lastOwnIdx >= 0 ? previous.slice(lastOwnIdx + 1) : null;
  if (missed && missed.length === 0) return currentPrompt;
  const pool = (missed || previous).filter((m) => !isToolFeedbackMsg(m));
  const recent = pool.slice(-6);
  const bullets = recent
    .map((m) => {
      const s = compactMessageForMemory(m);
      return s ? `${m.role === 'user' ? '问' : '答'}:${s}` : '';
    })
    .filter(Boolean);
  if (bullets.length === 0) return currentPrompt;

  const memoryLabel = missed
    ? '[你离开期间其他 AI 的进展，你自己的上下文在窗口里，不重复发]'
    : '[Hub会话记忆，网页标签可能没有这些上下文]';
  let memoryBlock = `${memoryLabel} ${bullets.join(' | ')}`;
  const cap = 720;
  if (memoryBlock.length > cap) {
    memoryBlock = memoryBlock.slice(0, cap) + '…';
  }

  return `${memoryBlock}\n\n${currentPrompt}`;
}


function logWarning(err) {
  document.getElementById('operationWarning').textContent = '操作日志处理失败：' + err.message;
}

async function migrateOperationLog(optional = false) {
  const storage = chrome.storage.local;
  if ((await storage.get('operationImportComplete')).operationImportComplete) return;
  const url = chrome.runtime.getURL('bridge/legacy-operations.local.json');
  const response = await fetch(url, {cache:'no-store'}).catch(()=>null);
  if (!response?.ok && optional) return;
  if (!response?.ok) throw new Error('旧日志暂存文件无法读取');
  const verified = await importOperations(await response.json());
  await callNative('finish_log_import', {verified});
  await storage.set({operationImportComplete:true});
}

async function logToolExecution(providerId, call, status, workspace) {
  try {
    await appendOperation(operation(providerId, call, status, workspace));
  } catch (err) {
    logWarning(err);
  }
}

async function showOperations() {
  const output = document.getElementById('operationList');
  try {
    output.textContent = renderOperations(await readOperations());
  } catch (err) {
    logWarning(err);
  }
}

async function buildAgentBlocks(conv, providerId, opts = {}) {
  const isPlan = Boolean(els.planModeToggle?.checked);
  const isAgent = Boolean(els.agentModeToggle?.checked) || isPlan;
  const agentBlocks = [];
  const isApiProvider = providerId?.endsWith('-api');
  if (isApiProvider && (isAgent || opts.notion || els.webModeToggle?.checked)) {
    agentBlocks.push('[Hub 工具调用] 以下工具由 AI Router Hub 执行。需要调用时，在可见回复中输出 <tool_call> 与 </tool_call> 包裹的 JSON，使用 tool 指定工具名。调用回复只允许完整调用块，不附加解释、引号或 Markdown 围栏；普通回答不要使用调用标签。等待 Hub 返回结果再继续。即使原生 API 没有登记函数，仍可用此格式调用。');
  }
  if (isApiProvider && !opts.notion) {
    agentBlocks.push('[Notion 状态] 当前请求未启用 Notion 项目。若用户要求查看 Notion，提示在 Hub 输入区开启 Notion 并选择项目。');
  }
  if (isAgent) {
    agentBlocks.push(AGENT_SYSTEM_PROMPT);
    if (state.workspaces?.length) {
      const roots = state.workspaces.map((path,i)=>'W' + (i+1) + ' ' + path).join('\n');
      agentBlocks.push('[当前授权目录，替代历史目录] 本地工具用 workspace 字段指定目录，例如 "workspace":"W2"。默认 W1。path 为相对路径。每个补丁只操作一个目录，跨目录请分次调用。\n' + defangToolTags(roots));
    }
  }
  if (isPlan) agentBlocks.push(PLAN_SYSTEM_PROMPT);
  else if (opts.persistent) agentBlocks.push(persistentPrompt);
  if (opts.notion) {
    agentBlocks.push(notionInstructions);
    agentBlocks.push('本轮项目列表替代先前列表。关联项目仅供查阅，所有工作日志只归入当前主项目。');
    if (!isPlan && opts.journal) {
      agentBlocks.push(logInstructions + (isApiProvider ? ' Hub 会自动追加日志。' : ' Hub 会等用户确认后追加日志。'));
    } else if (!isPlan) {
      agentBlocks.push('[日志状态] 所选项目没有可用的专用日志页，当前只能读取 Notion。');
    }
  }
  // 联网工具：显式开关开启时所有模型可用；Agent/Plan 模式下 API 模型默认可用，
  // 网页端模型默认不注入（用站点自带搜索，避免重复与解析不可靠）
  if (els.webModeToggle?.checked || (isAgent && isApiProvider)) {
    if (!isAgent && !opts.notion) agentBlocks.push('调用示例 <tool_call>{"tool":"web_search","query":"关键词"}</tool_call>');
    agentBlocks.push(WEB_TOOLS_PROMPT);
  }
  return {
    isPlan,
    isAgent,
    sysPrompt: buildCombinedSystemPrompt(
      els.personaSelect?.value || state.settings.persona,
      state.settings.customSystemPrompt,
      agentBlocks.join('\n\n')
    ),
    persona: els.personaSelect?.value || state.settings.persona,
    promptFingerprint:
      `notion-v6|${Boolean(opts.persistent)}|${JSON.stringify(state.workspaces)}|${Boolean(opts.journal)}|${Boolean(els.webModeToggle?.checked)}|${els.personaSelect?.value || ''}|${isAgent}|${isPlan}|${Boolean(opts.notion)}|` +
      `${state.settings.customSystemPrompt || ''}|${state.workspacePath || ''}`
  };
}

async function handleSend(overridePrompt = null, overrideProvider = null) {
  if (state.isUpdating) return;
  if (state.isGenerating) {
    await stopGeneration();
    return;
  }
  if (state.changingWorkspace || loadingFiles) return;
  if (attachmentError && overridePrompt === null) return alert('请先检查并关闭附件错误提示');
  if (els.notionToggle.checked && !picker.ready()) {
    revealComposerOptions();
    document.getElementById('projectSelect').focus();
    return;
  }
  state.stopRequested = false;
  let text = (overridePrompt ?? els.promptInput.value).trim();
  const pendingFiles = overridePrompt === null ? [...state.attachedFiles] : [];
  if (!text && pendingFiles.length === 0) return;
  if (!text && pendingFiles.length > 0) {
    text = '请查看附件文件。';
  }

  // Only resolve a local project command when the user requests it.
  const commandName = /^\/(\S+)/.exec(text)?.[1];
  if (commandName && state.settings.bridge?.mode !== 'http') {
    try {
      const res = await callNative('load_project_rules', {commandName});
      state.projectCommands = res.commands || [];
    } catch { state.projectCommands = []; }
    if (state.isGenerating || loadingFiles || (overridePrompt === null &&
        (els.promptInput.value.trim() !== text || pendingFiles.length !== state.attachedFiles.length ||
         pendingFiles.some((f,i) => f !== state.attachedFiles[i])))) return;
  }
  const matched = matchProjectCommand(text);
  if (matched) {
    const rest = text.split(/\s+/).slice(1);
    text = `【项目命令 /${matched.name}】\n${matched.content}${rest.length ? `\n\n【附加参数】\n${rest.join(' ')}` : ''}`;
  }

  const displayText = text;
  let target = overrideProvider || els.modelSelect.value;
  if (pendingFiles.length && target === 'auto') {
    const available = getAvailabilityMap();
    const images = pendingFiles.some(f => f.type.startsWith('image/'));
    for (const [id,item] of Object.entries(available)) {
      if (!id.endsWith('-web') || !item.attachmentReady || (images && !supportsVision(id))) available[id] = {ready:false};
    }
    const decision = selectBestProvider(text, state.settings.routeRules, available);
    if (decision.noReadyProvider) return alert('没有就绪的兼容网页渠道。请打开并登录支持附件的网页，或手动指定兼容 API。');
    target = decision.providerId;
    if (!confirm('发送 ' + pendingFiles.length + ' 个附件至 ' + PROVIDER_LABELS[target] + '？请确认网页中的模型支持这些文件。')) return;
  }

  let conv = getActiveConv();
  if (!conv) {
    conv = createNewConversation(text);
  } else if (conv.messages.length === 0) {
    conv.title = text.slice(0, 24);
  }

  if (els.notionToggle.checked) {
    conv.webScope ??= conv.projectRoot || !conv.messages.length ? conv.id : '';
    conv.projectRoots = picker.roots();
    conv.projectRoot = conv.projectRoots[0];
  }

  // 手动发送：记录输入文字区位置，恢复跟随底部（发送即回到底部意图）
  let sendAnimCtx = null;
  if (overridePrompt === null) {
    const ta = els.promptInput;
    const rect = ta.getBoundingClientRect();
    sendAnimCtx = {
      startRect: { left: rect.left + 4, top: rect.top + 3 },
      inputTextHeight: Math.min(ta.scrollHeight, ta.clientHeight) || rect.height,
      inputScrolled: ta.scrollHeight > ta.clientHeight + 2
    };
    setFollowBottom(true);
    els.promptInput.value = '';
    updatePrompt();
  }

  const userMsg = { role: 'user', content: displayText };
  if (pendingFiles.length) {
    userMsg.attachments = pendingFiles.map(({name,type,size,sha256}) => ({name,type,size,sha256}));
    state.attachedFiles.splice(0,pendingFiles.length);
    renderAttachedFiles();
  }
  ensureMsgId(userMsg);
  conv.messages.push(userMsg);
  conv.updatedAt = Date.now();

  if (sendAnimCtx) {
    renderMessages();
    scrollChatToBottom(true); // 立即滚到底，不用 smooth，与 FLIP 协调
    // executeAssistantTurn 同步段会先插入助手占位并渲染，之后再量真气泡位置
    const turnPromise = executeAssistantTurn(conv, text, target, pendingFiles);
    startSendAnimation({
      msgId: userMsg.id,
      convId: conv.id,
      displayText,
      ...sendAnimCtx
    });
    await turnPromise;
  } else {
    await executeAssistantTurn(conv, text, target, pendingFiles);
  }
}

async function retryWithProvider(assistantMsgIndex, providerId) {
  if (state.isUpdating) return;
  if (state.isGenerating || (els.notionToggle.checked && !picker.ready())) return;
  state.stopRequested = false;
  const conv = getActiveConv();
  if (!conv) return;

  let userText = '';
  let refs = [];
  for (let i = assistantMsgIndex - 1; i >= 0; i--) {
    if (conv.messages[i].role === 'user' && !isToolFeedbackMsg(conv.messages[i])) {
      userText = conv.messages[i].content;
      refs = conv.messages[i].attachments || [];
      break;
    }
  }
  if (!userText) return;

  let files = [];
  if (refs.length) {
    const cfg = state.settings[providerId.split('-')[0]];
    let destination = PROVIDER_LABELS[providerId];
    if (providerId.endsWith('-api')) {
      try { destination += ' · ' + cfg.model + ' · ' + new URL(cfg.baseUrl).origin; }
      catch { return alert('请先检查 API 地址'); }
    }
    if (!confirm('将原附件重新发送至 ' + destination + '？')) return;
    try { files = await restoreAttachments(refs); }
    catch (e) { return alert(e.message); }
    if (state.isGenerating || conv !== getActiveConv() || (cfg && cfg !== state.settings[providerId.split('-')[0]])) return;
  } else if (/\[已附带文件: .+\]$/.test(userText)) return alert('旧版本仅保存了文件名，请重新选择原文件');
  conv.messages = conv.messages.slice(0, assistantMsgIndex);
  await executeAssistantTurn(conv, userText, providerId, files);
}

async function executeAssistantTurn(conv, userText, selectedMode, attachedFiles = [], messageKind = 'user', run = null, parseRetries = 0) {
  if (messageKind === 'user' && els.persistentModeToggle?.checked && els.agentModeToggle.checked && !els.planModeToggle?.checked) {
    run = createPersistentRun();
  }
  const availability = getAvailabilityMap();
  let providerId = selectedMode;
  let routeReason = '手动指定';

  if (selectedMode === 'auto') {
    const decision = selectBestProvider(userText, state.settings.routeRules, availability);
    providerId = decision.providerId;
    routeReason = `Auto · ${decision.categoryLabel}` + (decision.fallbackNote ? ` (${decision.fallbackNote})` : '');
  }

  let modelDisplay = PROVIDER_LABELS[providerId] || providerId;
  if (providerId === 'deepseek-api') {
    modelDisplay = `DeepSeek · ${state.settings.deepseek.model}`;
  } else if (providerId === 'qwen-api') {
    modelDisplay = `Qwen · ${state.settings.qwen.model}`;
  } else if (providerId === 'minimax-api') {
    modelDisplay = `MiniMax · ${state.settings.minimax.model}`;
  }

  const assistantMsg = {
    id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    role: 'assistant',
    content: '',
    providerId,
    modelDisplay,
    routeReason,
    streaming: true
  };
  startWork(assistantMsg);
  if (run) state.persistentRuns.set(assistantMsg, run);
  conv.messages.push(assistantMsg);

  setGenerating(true);
  renderHistory();
  renderMessages();

  let continueTools = false;
  let wasAborted = false;
  try {
    if (attachedFiles.length) {
      try { await saveStorage(state.settings, undefined, attachedFiles); }
      catch (e) {
        state.attachedFiles = attachedFiles;
        renderAttachedFiles();
        throw Error('附件保存失败，本轮未发送。' + e.message);
      }
      if (state.stopRequested) throw new DOMException('已停止生成', 'AbortError');
    }
    const webThreadFresh = providerId?.endsWith('-web')
      ? await detectWebThreadReset(conv, providerId)
      : false;
    const resultsOnly = providerId.endsWith('-web') && messageKind === 'tool_result';
    let notion = '';
    if (els.notionToggle?.checked) {
      if (messageKind === 'user') {
        notionTurns.delete(conv);
        const index = await picker.forTurn(conv);
        if (!els.notionToggle.checked) throw new Error('Notion 分享已关闭，请重新发送。');
        notionTurns.set(conv, index);
        notion = index.text;
        conv.notionShared = true;
      } else if (!resultsOnly) {
        notion = notionTurns.get(conv)?.text || '';
      }
    }
    const agentMeta = await buildAgentBlocks(conv, providerId, { persistent: Boolean(run), notion, journal:notion && notionTurns.get(conv)?.journal });
    if (notion && !els.notionToggle.checked) throw new Error('Notion 分享已关闭，请重新发送。');
    if (state.stopRequested) throw new DOMException('已停止生成', 'AbortError');
    assistantMsg.toolRoots = state.workspaces?.slice();
    assistantMsg.logRoot = els.notionToggle?.checked ? conv.projectRoot : null;
    assistantMsg.workspaceRevision = state.workspaceRevision;
    assistantMsg.isPlanTurn = agentMeta.isPlan;
    assistantMsg.personaUsed = agentMeta.persona;
    assistantMsg.agentUsed = agentMeta.isAgent;
    assistantMsg.planUsed = agentMeta.isPlan;
    assistantMsg.promptFingerprint = agentMeta.promptFingerprint;

    if (providerId?.endsWith('-api')) {
      const cfg = { 'deepseek-api': state.settings.deepseek, 'qwen-api': state.settings.qwen, 'minimax-api': state.settings.minimax }[providerId];
      const apiMessages = conv.messages
        .slice(0, -1)
        .filter((m) => !m.error && m.content && (!m.notionData || (notion && notionTurns.get(conv)?.feedback?.has(m))))
        .map((m) => {
          const text =
            m.role === 'assistant'
              ? extractThinkBlock(m.content, '').cleanContent || m.content
              : m.content;
          return { role: m.role, content: text };
        });
      // 缓存友好：system 只放稳定的系统提示，历史前缀逐轮不变，可命中服务端上下文缓存；
      // 每轮变化的共享简报拼到最后一条 user 消息末尾，不破坏前缀。
      if (agentMeta.sysPrompt) {
        apiMessages.unshift({ role: 'system', content: agentMeta.sysPrompt });
      }
      if (notion) {
        const last = apiMessages.at(-1);
        if (last?.role === 'user') last.content = notion + '\n\n' + last.content;
      }
      state.activeAbortController = new AbortController();
      if (attachedFiles.length) {
        await prepareAttachments(apiMessages, attachedFiles, providerId, cfg, state.activeAbortController.signal);
        state.activeAbortController.signal.throwIfAborted();
      }
      await streamOpenAICompatible({
        baseUrl: cfg.baseUrl,
        apiKey: cfg.apiKey,
        model: cfg.model,
        messages: apiMessages,
        signal: state.activeAbortController.signal,
        onChunk: ({ content, reasoning, usage }) => {
          assistantMsg.content = content || '';
          assistantMsg.reasoning = reasoning || '';
          if (usage) assistantMsg.usage = usage;
          patchStreamingMessage(assistantMsg);
        }
      });
      assistantMsg.streaming = false;
    } else {
      if (attachedFiles.some(f => !f.type.startsWith('image/'))) {
        state.activeAbortController = new AbortController();
        const {signal} = state.activeAbortController;
        const {extractAttachment} = await import('./extract.js');
        for (const file of attachedFiles) {
          signal.throwIfAborted();
          if (!file.type.startsWith('image/')) await extractAttachment(file, signal);
        }
        signal.throwIfAborted();
      }
      let promptToSend = resultsOnly ? userText : buildContextPromptForWeb(conv, providerId, userText, webThreadFresh);
      const lastSameProvider = conv.messages.slice(0, -1)
        .reverse()
        .find((m) => m.role === 'assistant' && !m.error && m.providerId === providerId);
      if (resultsOnly) {
        // 保留实际发送过的提示版本，设置变化留到下一次正常提问再注入。
        assistantMsg.promptFingerprint = webThreadFresh ? undefined : lastSameProvider?.promptFingerprint;
      } else if (agentMeta.sysPrompt) {
        const needInject =
          webThreadFresh ||
          !lastSameProvider ||
          lastSameProvider.promptFingerprint !== agentMeta.promptFingerprint;
        if (needInject && !promptToSend.includes(agentMeta.sysPrompt)) {
          promptToSend = `${agentMeta.sysPrompt}\n\n${promptToSend}`;
        }
      }
      if (notion) {
        const version = notionTurns.get(conv)?.created;
        if (!version || webThreadFresh || lastSameProvider?.projectVersion !== version)
          promptToSend = notion + '\n\n' + promptToSend;
        assistantMsg.projectVersion = version;
      } else if (resultsOnly && !webThreadFresh) {
        assistantMsg.projectVersion = lastSameProvider?.projectVersion;
      }
      const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      state.currentWebProviderId = providerId;

      await new Promise((resolve, reject) => {
        let settled = false;
        const watchdog = attachedFiles.length && setTimeout(() => {
          finish(reject, new Error('网页长时间无响应，请检查上传和发送状态'));
          chrome.runtime.sendMessage({type:'STOP_WEB_WATCH',providerId,requestId,scope:conv.webScope});
        }, 660000);
        const finish = (fn, arg) => {
          if (settled) return;
          settled = true;
          if (watchdog) clearTimeout(watchdog);
          state.pendingWebRequests.delete(requestId);
          fn(arg);
        };
        state.pendingWebRequests.set(requestId, {
          scope:conv.webScope ?? (conv.projectRoot ? conv.id : ''),
          onChunk: (text, done, meta = {}) => {
            assistantMsg.content = cleanWebReply(providerId, text || '');
            if (done) {
              assistantMsg.streaming = false;
              const threadUrl = normalizeThreadUrl(meta.threadUrl);
              if (threadUrl) assistantMsg.webThreadUrl = threadUrl;
              if (meta.partial) {
                assistantMsg.partial = true;
                assistantMsg.routeReason = `${assistantMsg.routeReason || ''} · 等待超时，回复可能不完整，未解析工具调用`;
              }
              if (!assistantMsg.content.trim()) {
                finish(reject, Object.assign(new Error('网页端未抓到回复，请打开该窗口确认是否已发出'), { needsUserAction: true }));
                return;
              }
              finish(resolve);
            }
            patchStreamingMessage(assistantMsg);
          },
          onError: (errMsg, needsUserAction) => {
            const err = new Error(errMsg);
            err.needsUserAction = needsUserAction;
            finish(reject, err);
          },
          cancel: () => {
            assistantMsg.streaming = false;
            finish(resolve);
          }
        });

        chrome.runtime.sendMessage(
          {
            type: 'DISPATCH_WEB_PROMPT',
            scope: conv.webScope ?? (conv.projectRoot ? conv.id : ''),
            providerId,
            prompt: promptToSend,
            files: attachedFiles,
            requestId
          },
          (res) => {
            if (chrome.runtime.lastError) {
              finish(reject, new Error(chrome.runtime.lastError.message));
              return;
            }
            if (!res?.ok) {
              const err = new Error(res?.error || '调度网页端模型失败');
              err.needsUserAction = Boolean(res?.needsUserAction);
              finish(reject, err);
            }
          }
        );
      });
    }
  } catch (err) {
    assistantMsg.streaming = false;
    if (err.name === 'AbortError') {
      wasAborted = true;
      assistantMsg.content = assistantMsg.content || '';
      if (!assistantMsg.content) assistantMsg.error = '已停止生成';
    } else {
      assistantMsg.error = err.message || '生成失败';
      assistantMsg.needsUserAction = Boolean(err.needsUserAction);
    }
  } finally {
    endWork(assistantMsg);
    try {
      const wantTools =
        !wasAborted &&
        !state.stopRequested &&
        !assistantMsg.partial &&
        (els.agentModeToggle?.checked || els.planModeToggle?.checked || els.webModeToggle?.checked || els.notionToggle?.checked) &&
        !assistantMsg.error &&
        assistantMsg.content;
      const togglesOff =
        !els.agentModeToggle?.checked && !els.planModeToggle?.checked && !els.webModeToggle?.checked && !els.notionToggle?.checked;
      if (!wantTools && togglesOff && !assistantMsg.error && hasToolCallTag(assistantMsg.content || '')) {
        assistantMsg.content +=
          '\n\n⚠️ 检测到工具调用，但「联网」/「本地 Agent」开关未开启，未执行。打开开关后重发即可。';
      }
      if (wantTools) {
        run = state.persistentRuns?.get(assistantMsg);
        const calls = parseToolCalls(assistantMsg.content);
        if (calls.length > 0) {
          assistantMsg.toolCalls = calls.map(call => {
            const local = !WEB_TOOLS.has(call.tool) && !call.tool.startsWith('notion_');
            const position = call.workspace ? Number(call.workspace.slice(1)) - 1 : 0;
            return {call, workspace:local ? assistantMsg.toolRoots?.[position] : undefined, status:'pending', result:''};
          });
          assistantMsg.toolCalls.forEach(tc => queuedTools.add(tc));
          continueTools = true;
          await saveStorage();
          renderMessages();
          await processAutoTools(conv, assistantMsg);
        } else if (hasToolCallTag(assistantMsg.content)) {
          if (parseRetries >= 2) {
            assistantMsg.error = '工具调用格式连续失败，已停止自动重试（最多纠错 2 次）。本次无工具执行。请检查格式后手动重试。';
          } else {
          const raw = assistantMsg.content;
          const at = Math.max(0, raw.search(/<tool_call>|<\s*\/?\s*[|｜]\s*DSML\s*[|｜]/i));
          const snippet = defangToolTags(raw.slice(at, at + 600));
          const feedback =
            `[TOOL_PARSE_ERROR] 你上一条回复中的 tool_call 无法解析为合法 JSON，工具未执行。` +
            `请重新输出：整条回复只能包含完整工具调用块，不要附加说明、Markdown 围栏或示例。每块内只放一个 JSON 对象，键名和字符串一律用英文直引号 "，字符串内的换行写成 \\n。\n原片段：\n${snippet}`;
          continueTools = true;
          const parseError = { role: 'user', content: feedback, kind: 'tool_result' };
          conv.messages.push(parseError);
          await saveStorage();
          renderMessages();
          if (state.stopRequested) continueTools = false;
          else await executeAssistantTurn(conv, parseError.content, assistantMsg.providerId, [], parseError.kind, state.persistentRuns?.get(assistantMsg), parseRetries + 1);
          }
        } else if (run?.needsContinuation(assistantMsg.content)) {
          const next = buildToolFeedback(['请直接继续执行尚未完成的步骤。如果已经完成或需要用户提供信息，请明确说明并停止。']);
          conv.messages.push(next);
          continueTools = true;
          await executeAssistantTurn(conv, next.content, assistantMsg.providerId, [], next.kind, run);
        }
      }
    } catch (finalErr) {
      assistantMsg.toolCalls?.forEach(tc => queuedTools.delete(tc));
      console.error('[AI Router Hub] 工具处理或保存失败', finalErr);
      continueTools = false;
    }

    if (!continueTools) {
      globalThis.desktop?.finished();
      setGenerating(false);
      try {
        await saveStorage();
      } catch (saveErr) {
        console.error('[AI Router Hub] 保存失败（可能超出存储配额）', saveErr);
      }
      renderMessages();
    }
  }
}

// 联网工具在扩展里执行，文件工具走桥接
async function executeAnyTool(call, opts = {}) {
  if (WEB_TOOLS.has(call.tool)) {
    return executeWebTool(call, state.settings.web || {});
  }
  return executeBridgeTool(state.settings.bridge, call, opts);
}

// 工具成功后的会话标记：污点（摄入网页内容）、读过文件、搜索结果 URL 白名单
function markToolEffects(conv, call, res) {
  if (WEB_TOOLS.has(call.tool)) {
    conv.webTainted = true;
    if (call.tool === 'web_search' && Array.isArray(res?.results)) {
      conv.webResultUrls = [...new Set([...(conv.webResultUrls || []), ...res.results.map((r) => r.url)])].slice(-100);
    }
  }
  if (call.tool === 'read_file') conv.fileReadDone = true;
}

// 联网工具是否需要人工确认（返回原因，null 表示可自动执行）
function webConfirmReason(conv, call) {
  const payload = call.query || call.url || '';
  if (looksLikeSecret(payload)) {
    return 'query/URL 疑似包含密钥或长令牌，确认后才会外发。';
  }
  if (call.tool === 'fetch_url' && conv.fileReadDone) {
    const allowed = new Set(conv.webResultUrls || []);
    const userGave = (conv.messages || []).some(
      (m) => m.role === 'user' && !isToolFeedbackMsg(m) && String(m.content || '').includes(call.url)
    );
    if (!allowed.has(call.url) && !userGave) {
      return '本会话已读取本地文件，此 URL 不在搜索结果或你的消息里，确认后才抓取（防网页注入外泄）。';
    }
  }
  return null;
}

async function processAutoTools(conv, assistantMsg, decision = null) {
  const items = assistantMsg.toolCalls;
  assistantMsg.toolWorkspace ??= state.workspacePath || '';
  const localRead = tc => ['read_file', 'list_dir'].includes(tc.call.tool);
  const reject = (tc, reason) => {
    queuedTools.delete(tc);
    tc.status = 'rejected';
    tc.result = tc.modelResult = reason;
  };
  const run = async tc => {
    queuedTools.delete(tc);
    const call = tc.call;
    const web = WEB_TOOLS.has(call.tool);
    const agent = els.agentModeToggle?.checked || els.planModeToggle?.checked;
    const logging = call.tool === 'notion_log';
    if (call.tool === 'notion_progress') return reject(tc, '旧进度工具已停用。');
    const notion = call.tool === 'notion_read' || logging;
    const index = notion && els.notionToggle?.checked && notionTurns.get(conv);
    const page = index?.pages?.find(p => p.code === call.page);
    const read = web || localRead(tc) || call.tool === 'notion_read';
    if (decision?.tc === tc && !decision.approved) return reject(tc, '用户拒绝执行此操作。');
    if (notion && !index) return reject(tc, '请开启 Notion 并选定项目');
    if (logging && !index.journal) return reject(tc, '当前项目没有专用每日日志页');
    if (notion && !logging && !page) return reject(tc, '请使用当前项目目录中的 Notion 页码');
    if (!notion && (web ? !(els.webModeToggle?.checked || (agent && assistantMsg.providerId.endsWith('-api'))) : !agent))
      return reject(tc, '对应工具未开启');
    if (!read && (assistantMsg.isPlanTurn || els.planModeToggle?.checked)) return reject(tc, 'Plan 模式只允许读取');
    if (logging) {
      if (index.root !== conv.projectRoot || (assistantMsg.logRoot !== undefined && assistantMsg.logRoot !== index.root))
        return reject(tc,'主项目已切换，请为当前项目重新提交日志');
      try {
        if (!tc.logDraft) tc.logDraft = prepareLog(call,index,assistantMsg.providerId);
      } catch (err) { return reject(tc,err.message); }
    }
    if (!web && !notion) {
      const roots = assistantMsg.toolRoots || state.workspaces;
      if (assistantMsg.toolWorkspace !== (state.workspacePath || '') ||
          (assistantMsg.toolRoots && (assistantMsg.workspaceRevision !== state.workspaceRevision ||
           JSON.stringify(roots) !== JSON.stringify(state.workspaces)))) return reject(tc, '目录列表已更改，请重新发起操作');
      const position = call.workspace ? Number(call.workspace.slice(1)) - 1 : 0;
      if (roots && !roots.length) return reject(tc,'请先选择本地目录');
      if (call.workspace && !roots?.[position]) return reject(tc, '请使用当前授权目录的编号');
      tc.workspace ??= roots?.[position] || assistantMsg.toolWorkspace;
      if (tc.workspace && roots && !roots.includes(tc.workspace)) return reject(tc,'目录已移除');
    }
    const autoLog = logging && assistantMsg.providerId?.endsWith('-api');
    const autoCommand = call.tool === 'run_command' && !call.session && isReadOnlyCommand(call.command);
    const reason = logging ? '追加至「' + index.pages[0].title + ' / ' + index.journal.title + '」\n' + tc.logDraft.text : web && (conv.notionShared ? '本会话含 Notion 工作资料，请确认联网请求。' : webConfirmReason(conv, call));
    const persistent = !web && !notion && !read && state.persistentRuns?.has(assistantMsg);
    if (persistent && FILE_MOD_TOOLS.has(call.tool)) await prepareDiffSnapshot(tc);
    if (state.stopRequested) return reject(tc, '已停止');
    const approved = (decision?.tc === tc && decision.approved) ||
      (persistent && state.persistentRuns.has(assistantMsg) && els.persistentModeToggle?.checked && els.agentModeToggle.checked && !els.planModeToggle?.checked);
    if (!approved && !autoLog && !autoCommand && (!read || reason)) {
      tc.confirmReason = reason || (call.session ? '复用 CMD 会话：' + call.session : '');
      if (FILE_MOD_TOOLS.has(call.tool)) await prepareDiffSnapshot(tc);
      return;
    }
    startWork(tc);
    try {
      const res = logging ? await appendLog(tc.logDraft,index,notionToken,Boolean(approved || autoLog),{signal:index.signal})
        : notion ? await notionTool(call, index, notionToken, approved) : await executeAnyTool(call, { confirmed: Boolean(approved || autoCommand),
        conversationId: conv.id, workspace: tc.workspace });
      if (logging && res.ok) picker.afterLog();
      markToolEffects(conv, call, res);
      tc.status = call.tool === 'run_command' && Number(res.exitCode) !== 0 ? 'error' : 'done';
      tc.result = storedToolResult(call.tool, res);
      tc.modelResult = formatToolResultForModel(call.tool, res, call, items.length);
    } catch (err) {
      tc.status = 'error';
      tc.result = err.message;
      tc.modelResult = formatToolResultForModel(call.tool, { error: err.message }, call, items.length);
    } finally {
      endWork(tc);
    }
    if (!read && !notion) await logToolExecution(assistantMsg.providerId, call, tc.status, tc.workspace);
  };
  let waiting = false;
  for (let i = 0; i < items.length;) {
    const tc = items[i];
    if (tc.status === 'done') { i++; continue; }
    if (tc.status !== 'pending' || state.stopRequested) break;
    let end = i + 1;
    if (localRead(tc)) {
      while (end < items.length && end - i < 6 && items[end].status === 'pending' && localRead(items[end])) end++;
    }
    const group = items.slice(i, end);
    const work = group.map(run);
    renderMessages();
    await Promise.all(work);
    if (group.some(t => t.status === 'pending') && !state.stopRequested) { waiting = true; break; }
    if (group.some(t => t.status !== 'done')) break;
    i = end;
  }
  if (!waiting) {
    for (const tc of items) if (tc.status === 'pending') reject(tc, '已跳过，前序操作未成功或已停止');
  }
  await saveStorage();
  if (waiting) {
    closeFilePreview();
    setToolPanelOpen(true);
  }
  renderMessages();
  if (waiting || state.stopRequested) { setGenerating(false); return; }
  const feedback = buildToolFeedback(items.map(item => {
    const tag = decision ? 'RESULT' : ({error:'ERROR', rejected:'BLOCKED'})[item.status] || 'RESULT';
    const status = decision ? ' (' + item.status + ')' : '';
    const directory = item.call.workspace ? ' [' + item.call.workspace + ']' : '';
    return '[TOOL_' + tag + ' ' + item.call.tool + status + ']' + directory + '\n' + item.modelResult;
  }));
  if (items.some(t => t.call.tool === 'notion_read')) {
    feedback.notionData = true;
    const index = notionTurns.get(conv);
    if (index) (index.feedback ??= new WeakSet()).add(feedback);
  }
  conv.messages.push(feedback);
  const persistentRun = state.persistentRuns?.get(assistantMsg);
  const pause = persistentRun?.afterTools(items);
  if (pause) {
    assistantMsg.error = 'Persistent 已暂停，' + pause;
    setGenerating(false);
    renderMessages();
    await saveStorage();
    return;
  }
  await executeAssistantTurn(conv, feedback.content, assistantMsg.providerId, [], feedback.kind, persistentRun);
}

async function handleToolDecision(conv, assistantMsg, tcIdx, approved) {
  const tc = assistantMsg.toolCalls?.[tcIdx];
  if (!tc || tc.status !== 'pending' || state.isGenerating || state.isToolRunning ||
      assistantMsg.toolCalls.find(t => t.status === 'pending') !== tc) return;
  state.isToolRunning = true;
  state.stopRequested = false;
  setGenerating(true);
  try {
    await processAutoTools(conv, assistantMsg, { tc, approved });
  } finally {
    state.isToolRunning = false;
    setGenerating(false);
  }
}

async function restoreNotionToken() {
  try {
    const {notionTokenDPAPI:sealed} = await chrome.storage.local.get('notionTokenDPAPI');
    if (!sealed) return;
    const result = await callNative('restore_notion_token', {sealed});
    if (!result.token) throw new Error();
    notionToken = result.token;
    notionVaultState = 'saved';
  } catch {
    notionVaultState = 'locked';
  }
}

function showNotionVault() {
  const stored = ['saved','locked'].includes(notionVaultState);
  els.notionToken.value = '';
  els.notionToken.placeholder = stored ? '留空保留原令牌，输入新令牌可替换' : '粘贴 Notion 令牌';
  els.rememberNotion.checked = notionVaultState !== 'session';
  els.rememberNotion.disabled = stored;
  els.forgetNotion.classList.toggle('hidden', notionVaultState === 'empty');
  els.notionVaultStatus.textContent = {
    empty:'未保存令牌。取消勾选可仅在当前窗口使用。',
    session:'仅在当前窗口使用。勾选并保存可改为加密保存。',
    saved:'已加密保存。下次打开 Hub 会自动解锁。',
    locked:'无法解锁，密文已保留。请检查 Windows 账户及设置第 4 项的本地桥接，或输入新令牌。'
  }[notionVaultState];
}

async function forgetNotionToken() {
  if (!confirm('忘记此浏览器保存的 Notion 令牌并关闭当前项目？这不会撤销 Notion 端的令牌。')) return;
  els.forgetNotion.disabled = els.saveSettingsBtn.disabled = true;
  try {
    await chrome.storage.local.remove('notionTokenDPAPI');
    picker.close();
    notionToken = '';
    notionVaultState = 'empty';
    els.notionPreview.textContent = '';
    showNotionVault();
  } catch {
    els.notionVaultStatus.textContent = '清除失败，请重试。';
  } finally {
    els.forgetNotion.disabled = els.saveSettingsBtn.disabled = false;
  }
}

function openSettings() {
  if (document.getElementById('operationHistory').open) showOperations();
  const s = state.settings;
  els.notionPages.value = s.notionPages || '';
  showNotionVault();
  els.notionPreview.textContent = '';
  els.deepseekKey.value = s.deepseek.apiKey || '';
  els.deepseekBase.value = s.deepseek.baseUrl;
  els.deepseekModel.value = s.deepseek.model;

  els.qwenKey.value = s.qwen.apiKey || '';
  els.qwenBase.value = s.qwen.baseUrl;
  els.qwenModel.value = s.qwen.model;
  els.minimaxKey.value = s.minimax.apiKey || '';
  els.minimaxBase.value = s.minimax.baseUrl;
  els.minimaxModel.value = s.minimax.model;

  els.ruleCoding.value = (s.routeRules.coding || []).join(', ');
  els.ruleReasoning.value = (s.routeRules.reasoning || []).join(', ');
  els.ruleLong.value = (s.routeRules.long_context || []).join(', ');
  els.ruleChinese.value = (s.routeRules.chinese_writing || []).join(', ');
  els.ruleGeneral.value = (s.routeRules.general || []).join(', ');

  els.bridgeMode.value = s.bridge?.mode || 'native';
  els.bridgeUrl.value = s.bridge?.url || DEFAULT_SETTINGS.bridge.url;
  els.bridgeToken.value = s.bridge?.token || '';
  els.webSourceMode.value = s.web?.sourceMode || 'auto';
  els.tavilyKey.value = s.web?.tavilyKey || '';
  els.customSystemPrompt.value = s.customSystemPrompt || '';
  els.bridgeTestResult.textContent = '';



  els.settingsModal.classList.remove('hidden');
}

function parseRuleList(str, fallback) {
  const list = str
    .split(',')
    .map((x) => x.trim())
    .filter((x) => x in PROVIDER_LABELS);
  return list.length > 0 ? list : fallback;
}

async function saveSettings() {
  const controls = [els.saveSettingsBtn, els.closeSettingsBtn, els.forgetNotion, els.notionToken];
  controls.forEach(el=>el.disabled = true);
  try {
    await commitSettings();
  } catch {
    els.notionVaultStatus.textContent = '保存失败，原设置已保留。请检查本地桥接和本地存储空间。';
    els.notionVaultStatus.scrollIntoView({block:'center'});
  } finally {
    controls.forEach(el=>el.disabled = false);
  }
}

async function commitSettings() {
  const previousMode = state.settings.bridge?.mode;
  const notionPages = els.notionPages.value.trim();
  const nextToken = els.notionToken.value.trim() || notionToken;
  const remember = els.rememberNotion.checked;
  const nextSettings = {
    notionPages,
    deepseek: {
      apiKey: els.deepseekKey.value.trim(),
      baseUrl: els.deepseekBase.value.trim() || DEFAULT_SETTINGS.deepseek.baseUrl,
      model: els.deepseekModel.value.trim() || DEFAULT_SETTINGS.deepseek.model
    },
    qwen: {
      apiKey: els.qwenKey.value.trim(),
      baseUrl: els.qwenBase.value.trim() || DEFAULT_SETTINGS.qwen.baseUrl,
      model: els.qwenModel.value.trim() || DEFAULT_SETTINGS.qwen.model
    },
    minimax: {
      apiKey: els.minimaxKey.value.trim(),
      baseUrl: els.minimaxBase.value.trim() || DEFAULT_SETTINGS.minimax.baseUrl,
      model: els.minimaxModel.value.trim() || DEFAULT_SETTINGS.minimax.model
    },
    bridge: {
      mode: els.bridgeMode.value || 'native',
      url: els.bridgeUrl.value.trim() || DEFAULT_SETTINGS.bridge.url,
      token: els.bridgeToken.value.trim()
    },
    web: {
      sourceMode: els.webSourceMode.value || 'auto',
      tavilyKey: els.tavilyKey.value.trim()
    },
    persona: els.personaSelect?.value || state.settings.persona || 'default',
    customSystemPrompt: els.customSystemPrompt.value.trim(),
    routeRules: {
      coding: parseRuleList(els.ruleCoding.value, DEFAULT_ROUTE_RULES.coding),
      reasoning: parseRuleList(els.ruleReasoning.value, DEFAULT_ROUTE_RULES.reasoning),
      long_context: parseRuleList(els.ruleLong.value, DEFAULT_ROUTE_RULES.long_context),
      chinese_writing: parseRuleList(els.ruleChinese.value, DEFAULT_ROUTE_RULES.chinese_writing),
      general: parseRuleList(els.ruleGeneral.value, DEFAULT_ROUTE_RULES.general)
    }
  };
  let sealed;
  if (nextToken && remember && (nextToken !== notionToken || notionVaultState !== 'saved')) {
    const result = await callNative('protect_notion_token', {token:nextToken});
    if (!result.sealed) throw new Error('令牌加密失败');
    sealed = result.sealed;
  }
  await saveStorage(nextSettings, sealed);
  if (notionPages !== state.settings.notionPages || nextToken !== notionToken) picker.close();
  state.settings = nextSettings;
  notionToken = nextToken;
  if (sealed) notionVaultState = 'saved';
  else if (nextToken && !remember) notionVaultState = 'session';
  els.notionToken.value = '';
  if (state.settings.bridge?.mode !== previousMode || previousMode === 'http') await refreshWorkspaceList();
  updateModelSelectLabels();
  renderStatusPills();
  els.settingsModal.classList.add('hidden');
}

function bindWindowMode() {
  const button = document.getElementById('windowModeBtn');
  const fullscreen = document.getElementById('fullscreenBtn');
  button.classList.add('hidden');
  const syncFullscreen = () => {
    const active = Boolean(document.fullscreenElement);
    fullscreen.title = active ? '退出全屏（Esc）' : '进入全屏';
    fullscreen.setAttribute('aria-label', fullscreen.title);
    fullscreen.innerHTML = iconSvg(active ? 'exit-fullscreen' : 'fullscreen');
  };
  document.addEventListener('fullscreenchange', syncFullscreen);
  fullscreen.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch (error) {
      alert(`无法切换全屏：${error.message}`);
    }
  });
  if (!chrome.windows) return;
  const refresh = async () => {
    const current = await chrome.windows.getCurrent();
    const popup = current.type === 'popup';
    fullscreen.classList.toggle('hidden', !popup);
    syncFullscreen();
    setBtnContent(button, popup ? 'browser' : 'popup', popup ? '返回浏览器窗口' : '小窗打开');
    button.title = popup ? '将当前对话移到普通浏览器窗口' : '将当前对话移到独立小窗，隐藏浏览器地址栏和标签栏';
  };
  refresh().catch(console.warn);
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      // 移动现有窗口，保留未发送的内容、附件及正在生成的回复。
      const tab = await chrome.tabs.getCurrent();
      const current = await chrome.windows.get(tab.windowId);
      if (current.type === 'popup') {
        if (document.fullscreenElement) await document.exitFullscreen();
        await chrome.windows.create({ tabId: tab.id, type: 'normal', focused: true });
      } else {
        await chrome.windows.create({
          tabId: tab.id, type: 'popup', focused: true,
          width: Math.min(600, screen.availWidth),
          height: Math.min(780, screen.availHeight)
        });
      }
      if (narrowWindow.matches) setSidebarOpen(false);
      await refresh();
      els.promptInput.focus();
    } catch (error) {
      alert(`无法切换窗口：${error.message}`);
    } finally {
      button.disabled = false;
    }
  });
}

function revealComposerOptions() {
  const button = document.getElementById('toggleOptionsBtn');
  if (button.getAttribute('aria-expanded') === 'false') button.click();
}

function bindComposerOptions() {
  const button = document.getElementById('toggleOptionsBtn');
  const options = document.getElementById('composerOptions');
  const key = 'hubComposerOptionsOpen';
  function showOptions(open) {
    options.classList.toggle('hidden', !open);
    button.setAttribute('aria-expanded', String(open));
    button.title = (open ? '收起' : '展开') + '模型、风格、本地目录和 Notion 项目';
    button.setAttribute('aria-label', button.title);
    if (shouldAutoScroll()) scrollChatToBottom();
    updateBackToLatestBtn();
  }
  showOptions(localStorage.getItem(key) !== '0');
  button.addEventListener('click', () => {
    const open = options.classList.contains('hidden');
    showOptions(open);
    localStorage.setItem(key, open ? '1' : '0');
  });
}

function bindEvents() {
  document.getElementById('operationHistory').addEventListener('toggle', event => {
    if (event.target.open) showOperations();
  });
  picker = projectPicker({
    toggle:els.notionToggle,
    settings:()=>({input:state.settings.notionPages || '',token:notionToken}),
    invalidate:()=>{ notionTurns = new WeakMap(); },
    activate(root,roots) {
      const conv = getActiveConv();
      if (!conv) return;
      conv.webScope ??= conv.projectRoot || !conv.messages.length ? conv.id : '';
      conv.projectRoot = root;
      conv.projectRoots = roots;
      saveStorage().catch(()=>{});
    }
  });
  bindComposerOptions();
  bindWindowMode();
  els.messagesContainer.addEventListener('click', event => {
    const ref = event.target.closest('button.file-ref');
    if (!ref) return;
    const path = ref.textContent.replace(/(?::\d+){1,2}$/, '');
    openFilePreview(path);
  });
  setupBackToLatest();
  chrome.runtime.onMessage.addListener((msg) => {
    handleHubStream(msg);
  });

  els.persistentModeToggle.addEventListener('change', () => {
    if (els.persistentModeToggle.checked) els.agentModeToggle.checked = true;
    else state.persistentRuns = new WeakMap();
  });
  els.agentModeToggle.addEventListener('change', () => {
    if (!els.agentModeToggle.checked) {
      els.persistentModeToggle.checked = false;
      state.persistentRuns = new WeakMap();
    }
  });
  els.planModeToggle.addEventListener('change', () => { state.persistentRuns = new WeakMap(); });
  [els.agentModeToggle, els.planModeToggle, els.webModeToggle, els.persistentModeToggle].forEach((el) => {
    el?.addEventListener('change', () => saveStorage().catch(() => {}));
  });

  els.newChatBtn.addEventListener('click', async () => {
    picker.close();
    if (narrowWindow.matches) setSidebarOpen(false);
    finishSendAnim();
    setFollowBottom(true);
    createNewConversation();
    await saveStorage();
    renderHistory();
    renderMessages();
    els.promptInput.focus();
  });

  els.initTabsBtn.addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'INIT_ALL_BACKGROUND_TABS' });
    setTimeout(refreshStatuses, 1500);
  });

  els.openSettingsBtn.addEventListener('click', openSettings);
  els.notionToggle.addEventListener('change', () => {
    if (!els.notionToggle.checked) return picker.close();
    if (!notionToken) {
      picker.close();
      openSettings();
      els.notionToken.focus();
    } else {
      revealComposerOptions();
      picker.open();
    }
  });
  document.getElementById('previewNotion').addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    els.notionPreview.textContent = '正在读取…';
    try {
      els.notionPreview.textContent = (await projectList(els.notionPages.value, els.notionToken.value.trim() || notionToken)).map(p=>p.title + ' · ' + p.id.slice(-8)).join('\n') || '没有可访问页面';
    } catch (err) {
      els.notionPreview.textContent = err.message;
    } finally {
      button.disabled = false;
    }
  });
  els.forgetNotion.addEventListener('click', forgetNotionToken);
  els.closeSettingsBtn.addEventListener('click', () => {
    els.notionToken.value = '';
    els.settingsModal.classList.add('hidden');
  });
  els.saveSettingsBtn.addEventListener('click', saveSettings);

  els.testBridgeBtn.addEventListener('click', async () => {
    els.bridgeTestResult.textContent = '连接中...';
    try {
      const cfg = {
        mode: els.bridgeMode.value || 'native',
        url: els.bridgeUrl.value.trim(),
        token: els.bridgeToken.value.trim()
      };
      const res = await callBridge(cfg, '/health', null, 'GET');
      const ws = res.workspace || '未选择（请点击顶栏“📂 选择工作区”）';
      els.bridgeTestResult.textContent = `✅ 已连接！工作区: ${ws}`;
    } catch (err) {
      els.bridgeTestResult.textContent = `❌ 连接失败: ${err.message}`;
    }
  });

  els.copyInstallCmdBtn.addEventListener('click', () => {
    navigator.clipboard.writeText(els.nativeInstallCmd.textContent || '');
    els.copyInstallCmdBtn.textContent = '已复制';
    setTimeout(() => (els.copyInstallCmdBtn.textContent = '复制安装命令'), 1200);
  });

  setupColumnResizers();
  applySidebarOpen();
  els.previewBackBtn.addEventListener('click', closeFilePreview);
  els.hideSidebarBtn.addEventListener('click', () => setSidebarOpen(false));
  narrowWindow.addEventListener('change', () => {
    state.sidebarOpen = !narrowWindow.matches && localStorage.getItem('hubSidebarOpen') !== '0';
    applySidebarOpen();
  });
  els.showSidebarBtn.addEventListener('click', () => setSidebarOpen(true));
  els.toggleToolPanelBtn.addEventListener('click', () => setToolPanelOpen(!state.toolPanelOpen));
  els.closeToolPanelBtn.addEventListener('click', () => setToolPanelOpen(false));
  els.pickWorkspaceBtn.addEventListener('click', () => {
    const panel = document.getElementById('workspacePanel');
    panel.classList.toggle('hidden');
    if (!panel.classList.contains('hidden') && !state.workspaces.length) changeWorkspace('pick_workspace');
  });
  document.getElementById('addWorkspace').onclick = () => changeWorkspace('pick_workspace');

  els.openAllTabsBtn.addEventListener('click', async () => {
    for (const id of ['gpt-web', 'claude-web', 'gemini-web', 'grok-web']) {
      await chrome.runtime.sendMessage({ type: 'OPEN_PROVIDER_TAB', providerId: id, active: false });
    }
    setTimeout(refreshStatuses, 1500);
  });

  els.personaSelect.addEventListener('change', async () => {
    state.settings.persona = els.personaSelect.value;
    await saveStorage();
  });

  els.reloadAllTabsBtn.addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'RELOAD_ALL_WEB_TABS' });
    setTimeout(refreshStatuses, 2000);
  });

  els.modelSelect.addEventListener('change', () => {
    updateWebDisclaimer(getActiveConv());
    const val = els.modelSelect.value;
    els.routeHint.textContent =
      val === 'auto'
        ? '将自动分析问题类型并分配最佳可用模型'
        : `已锁定：${PROVIDER_LABELS[val] || val}`;
  });

  els.sendBtn.addEventListener('click', () => handleSend());

  els.attachFileBtn.addEventListener('click', () => {
    els.filePickerInput.value = '';
    els.filePickerInput.click();
  });

  bindAttachments(els.promptInput, els.filePickerInput, addAttachments);

  els.promptInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      handleSend();
    }
  });

  els.promptInput.addEventListener('input', updatePrompt);
  els.promptInput.addEventListener('scroll', syncMirror);
  new ResizeObserver(syncMirror).observe(els.promptInput);

  document.querySelectorAll('.quick-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      els.promptInput.value = btn.dataset.prompt || '';
      updatePrompt();
      els.promptInput.focus();
    });
  });
}

const updateBtn=document.getElementById('checkUpdate');
updateBtn.onclick=async()=>{
 if(state.isGenerating||state.isToolRunning||state.isUpdating)return alert('请先结束当前任务，再检查更新。');
 state.isUpdating=true;updateBtn.disabled=true;updateBtn.textContent='检查/下载中…';
 try {
   await saveStorage();
   const result=await desktop.checkUpdate();
   if(result?.status==='busy')alert('已下载，请结束当前任务后从下载文件夹安装。');
 }catch(e){alert('更新未完成：'+e.message)}
 finally{state.isUpdating=false;updateBtn.disabled=false;updateBtn.textContent='检查更新'}
};
document.getElementById('backup').onclick=async()=>{
 if(!confirm('备份将包含加密的会话与配置（含密钥），附件仅保留索引。请妥善保管备份及原文件。继续吗？'))return;
 try {await saveStorage();await desktop.archive('save')}catch(e){alert(e.message)}
};
document.getElementById('restore').onclick=async()=>{
 if(state.isGenerating || state.isToolRunning)return alert('请先停止生成');
 if(!confirm('仅导入自己的可信备份，导入将替换当前会话和配置，并清理未被引用的附件。备份不含附件原件，请自行保留原文件。'))return;
 try{if(await desktop.archive('restore'))location.reload()}catch(e){alert(e.message)}
};
init();
if(desktop.testing) window.runStress=async()=>{
 createNewConversation('stress')
 const c=getActiveConv()
 c.messages=Array.from({length:10000},(_,i)=>({role:i%2?'assistant':'user',content:'内容 '+i+' 测试'.repeat(100),providerId:'gpt-web'}))
 c.messages.at(-1).content='测试'.repeat(50000)
 state.showHiddenContext=true
 const start=performance.now()
 renderMessages()
 const count=els.messagesContainer.querySelectorAll('.msg').length
 const ms=performance.now()-start
 els.messagesContainer.querySelector('.detail-pages button').click()
 const prev=els.messagesContainer.textContent.includes('9983')
 await saveStorage()
 const data=await chrome.storage.local.get('conversations')
 if(count!==16||!prev||data.conversations[0].messages.length!==10000)throw Error(JSON.stringify({count,prev}))
 return {count,prev,ms,total:data.conversations[0].messages.length}
}
