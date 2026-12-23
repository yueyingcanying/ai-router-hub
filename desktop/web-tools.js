// 联网工具：web_search / fetch_url
// 在扩展页面里直接 fetch（继承 Chrome 的代理设置），不走本地桥接。
// 安全边界（Opus 5.5 审查后定版）：
// - 所有请求 credentials:'omit' + referrerPolicy:'no-referrer'，不带 cookie
// - fetch_url 只许 https 公网 443，拦 localhost/私有 IP/.local，重定向后复查最终 URL
// - 流式读限字节、Content-Type 白名单、GBK 编码嗅探
// - 搜索源超时 8s + 熔断，fetch 12s；会话级缓存防重复抓取

export const WEB_TOOLS = new Set(['web_search', 'fetch_url']);

const SEARCH_TIMEOUT_MS = 8000;
const FETCH_TIMEOUT_MS = 12000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const FETCH_TEXT_CAP = 8000;
const SNIPPET_CAP = 300;
const CACHE_TTL_MS = 15 * 60 * 1000;
const BREAKER_FAILS = 2;
const BREAKER_COOLDOWN_MS = 5 * 60 * 1000;

const cache = new Map(); // key -> {at, value}
const breaker = new Map(); // source -> {fails, until}

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(key, value) {
  if (cache.size > 100) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), value });
}

function breakerOpen(source) {
  const b = breaker.get(source);
  return Boolean(b && b.until > Date.now());
}

function breakerFail(source) {
  const b = breaker.get(source) || { fails: 0, until: 0 };
  b.fails += 1;
  if (b.fails >= BREAKER_FAILS) {
    b.until = Date.now() + BREAKER_COOLDOWN_MS;
    b.fails = 0;
  }
  breaker.set(source, b);
}

function breakerOk(source) {
  breaker.delete(source);
}

// ---------- URL 安全校验 ----------

function isPrivateIpv4(host) {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isPrivateIpv6(host) {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (!h.includes(':')) return false;
  if (h === '::1' || h === '::') return true;
  if (/^f[cd]/.test(h)) return true; // fc00::/7
  if (/^fe[89ab]/.test(h)) return true; // fe80::/10
  const mapped = h.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIpv4(mapped[1]);
  // URL 规范化后 ::ffff:127.0.0.1 会变成 ::ffff:7f00:1
  const mappedHex = h.match(/::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return isPrivateIpv4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  return false;
}

// 校验并返回 URL 对象；不合规抛错。new URL 会先规范化 2130706433 / 0x7f.1 等变体。
export function assertPublicHttpsUrl(raw) {
  let u;
  try {
    u = new URL(String(raw || '').trim());
  } catch {
    throw new Error(`无效 URL: ${raw}`);
  }
  if (u.protocol !== 'https:') throw new Error('fetch_url 只允许 https 地址');
  if (u.username || u.password) throw new Error('URL 不允许带账号密码');
  if (u.port && u.port !== '443') throw new Error('fetch_url 只允许 443 端口');
  const host = u.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error(`禁止访问内网地址: ${host}`);
  }
  if (isPrivateIpv4(host) || isPrivateIpv6(host)) {
    throw new Error(`禁止访问私有 IP: ${host}`);
  }
  return u;
}

// query / URL 里疑似密钥：命中则由上层弹确认，不自动外发
export function looksLikeSecret(text) {
  const s = String(text || '');
  return (
    /\bsk-[A-Za-z0-9_-]{16,}/.test(s) ||
    /\btvly-[A-Za-z0-9_-]{10,}/.test(s) ||
    /\bAKIA[0-9A-Z]{16}\b/.test(s) ||
    /\bghp_[A-Za-z0-9]{20,}/.test(s) ||
    /[A-Za-z0-9+/=_-]{64,}/.test(s)
  );
}

// 网页内容是不可信数据：规范化后解除一切可能伪造工具协议的标记
export function defangWebContent(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/<(\/?)tool_call>/gi, '[$1tool_call]')
    .replace(/\[TOOL_(RESULT|ERROR|BLOCKED|PARSE_ERROR)\b/gi, '[TOOL_$1_已解除')
    .replace(/<<\/?(WEB_CONTENT|END)[^>]*>>/gi, '[边界标记已解除]');
}

export function webNonce() {
  return Math.random().toString(16).slice(2, 10);
}

// ---------- 基础 fetch ----------

async function fetchWithTimeout(url, opts, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...opts,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: ctrl.signal
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw new Error(`请求超时（${Math.round(timeoutMs / 1000)}s）`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function readBodyCapped(res, capBytes = MAX_BODY_BYTES) {
  if (!res.body?.getReader) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > capBytes) throw new Error('响应体过大，已中止');
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > capBytes) {
      await reader.cancel().catch(() => {});
      throw new Error('响应体过大，已中止');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function decodeBody(bytes, contentType) {
  let charset = '';
  const m = String(contentType || '').match(/charset=([\w-]+)/i);
  if (m) charset = m[1];
  if (!charset) {
    const head = new TextDecoder('latin1').decode(bytes.slice(0, 4096));
    const mm = head.match(/<meta[^>]+charset=["']?([\w-]+)/i);
    if (mm) charset = mm[1];
  }
  const label = /gb(k|2312|18030)/i.test(charset) ? 'gbk' : charset || 'utf-8';
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

// ---------- 搜索源 ----------

function clipSnippet(s) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > SNIPPET_CAP ? `${t.slice(0, SNIPPET_CAP)}…` : t;
}

async function searchTavily(query, count, apiKey) {
  const res = await fetchWithTimeout('https://api.tavily.com/search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      query,
      max_results: count,
      search_depth: 'basic',
      include_answer: false
    })
  }, SEARCH_TIMEOUT_MS);
  if (!res.ok) throw new Error(`Tavily HTTP ${res.status}`);
  const data = await res.json();
  const results = (data.results || []).map((r) => ({
    title: r.title || r.url,
    url: r.url,
    snippet: clipSnippet(r.content)
  })).filter((r) => r.url);
  if (!results.length) throw new Error('Tavily 无结果');
  return results;
}

export function decodeBingUrl(href) {
  try {
    const u = new URL(String(href).replace(/&amp;/g, '&'), 'https://www.bing.com');
    if (u.pathname.includes('/ck/a')) {
      const raw = u.searchParams.get('u') || '';
      const b64 = raw.replace(/^a1/, '').replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
      const decoded = decodeURIComponent(escape(atob(padded)));
      if (/^https?:\/\//.test(decoded)) return decoded;
    }
    return u.href;
  } catch {
    return href;
  }
}

function parseHtml(html) {
  if (typeof DOMParser !== 'undefined') {
    return new DOMParser().parseFromString(html, 'text/html');
  }
  return null;
}

export function parseBingResults(html, count = 5) {
  const doc = parseHtml(html);
  const results = [];
  if (doc) {
    for (const li of doc.querySelectorAll('li.b_algo')) {
      const a = li.querySelector('h2 a');
      if (!a) continue;
      const snippet = li.querySelector('.b_caption p, p')?.textContent || '';
      results.push({
        title: a.textContent.trim(),
        url: decodeBingUrl(a.getAttribute('href') || ''),
        snippet: clipSnippet(snippet)
      });
      if (results.length >= count) break;
    }
    return results;
  }
  const strip = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim();
  for (const chunk of html.split(/<li class="b_algo"/).slice(1)) {
    if (results.length >= count) break;
    const a = chunk.match(/<h2[^>]*><a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!a) continue;
    const p = chunk.match(/<p[^>]*>([\s\S]*?)<\/p>/);
    results.push({ title: strip(a[2]), url: decodeBingUrl(a[1]), snippet: clipSnippet(strip(p?.[1])) });
  }
  return results;
}

async function searchBing(query, count, mode) {
  const host = mode === 'direct' ? 'cn.bing.com' : 'www.bing.com';
  const url = `https://${host}/search?q=${encodeURIComponent(query)}&count=${count + 5}&setlang=zh-CN`;
  const res = await fetchWithTimeout(url, { headers: { Accept: 'text/html' } }, SEARCH_TIMEOUT_MS);
  if (!res.ok) throw new Error(`Bing HTTP ${res.status}`);
  const html = decodeBody(await readBodyCapped(res), res.headers.get('content-type'));
  if (/captcha|请完成验证|verify you are human/i.test(html.slice(0, 20000))) {
    throw new Error('Bing 返回验证码页');
  }
  const results = parseBingResults(html, count);
  if (!results.length) throw new Error('Bing 未解析到结果（可能被反爬或页面改版）');
  return results;
}

export function parseDdgResults(html, count = 5) {
  const doc = parseHtml(html);
  const results = [];
  const unwrap = (href) => {
    try {
      const u = new URL(href, 'https://lite.duckduckgo.com');
      const uddg = u.searchParams.get('uddg');
      return uddg ? decodeURIComponent(uddg) : u.href;
    } catch {
      return href;
    }
  };
  if (doc) {
    const links = doc.querySelectorAll('a.result-link');
    const snippets = doc.querySelectorAll('td.result-snippet');
    links.forEach((a, i) => {
      if (results.length >= count) return;
      results.push({
        title: a.textContent.trim(),
        url: unwrap(a.getAttribute('href') || ''),
        snippet: clipSnippet(snippets[i]?.textContent || '')
      });
    });
    return results;
  }
  const re = /<a[^>]+class="result-link"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(html)) && results.length < count) {
    results.push({
      title: m[2].replace(/<[^>]+>/g, '').trim(),
      url: unwrap(m[1]),
      snippet: ''
    });
  }
  return results;
}

async function searchDdg(query, count) {
  const url = `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`;
  const res = await fetchWithTimeout(url, { headers: { Accept: 'text/html' } }, SEARCH_TIMEOUT_MS);
  if (!res.ok) throw new Error(`DuckDuckGo HTTP ${res.status}`);
  const html = decodeBody(await readBodyCapped(res), res.headers.get('content-type'));
  if (/anomaly|bot|captcha/i.test(html.slice(0, 5000)) && !html.includes('result-link')) {
    throw new Error('DuckDuckGo 返回反爬页');
  }
  const results = parseDdgResults(html, count);
  if (!results.length) throw new Error('DuckDuckGo 未解析到结果');
  return results;
}

// 搜索源顺序由设置决定：
// auto   = Tavily(有Key) → Bing → DDG（没代理时 DDG 失败一次即熔断）
// proxy  = Tavily(有Key) → DDG → Bing
// direct = Bing → Tavily(有Key)，不用 DDG
function sourceOrder(mode, hasTavilyKey) {
  const tavily = hasTavilyKey ? ['tavily'] : [];
  if (mode === 'proxy') return [...tavily, 'ddg', 'bing'];
  if (mode === 'direct') return ['bing', ...tavily];
  return [...tavily, 'bing', 'ddg'];
}

async function webSearch(query, count, webCfg) {
  const cacheKey = `search:${webCfg.sourceMode}:${query}`;
  const cached = cacheGet(cacheKey);
  if (cached) return { ...cached, cached: true };
  const errors = [];
  for (const source of sourceOrder(webCfg.sourceMode, Boolean(webCfg.tavilyKey))) {
    if (breakerOpen(source)) {
      errors.push(`${source}: 熔断中，跳过`);
      continue;
    }
    try {
      const results =
        source === 'tavily' ? await searchTavily(query, count, webCfg.tavilyKey)
        : source === 'bing' ? await searchBing(query, count, webCfg.sourceMode)
        : await searchDdg(query, count);
      breakerOk(source);
      const out = { ok: true, tool: 'web_search', query, source, results };
      cacheSet(cacheKey, out);
      return out;
    } catch (err) {
      breakerFail(source);
      errors.push(`${source}: ${err.message}`);
    }
  }
  throw new Error(`联网搜索全部失败（${errors.join('；')}）。请如实告诉用户联网失败，不要凭记忆冒充检索结果。`);
}

// ---------- fetch_url ----------

function extractText(html) {
  const doc = parseHtml(html);
  if (!doc) {
    return {
      title: '',
      text: html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    };
  }
  doc.querySelectorAll(
    'script, style, noscript, template, iframe, nav, footer, header, aside, form, button, svg, [hidden], [aria-hidden="true"]'
  ).forEach((el) => el.remove());
  doc.querySelectorAll('[style]').forEach((el) => {
    const s = el.getAttribute('style') || '';
    if (/display\s*:\s*none|visibility\s*:\s*hidden/i.test(s)) el.remove();
  });
  const title = doc.title || '';
  const main =
    doc.querySelector('article') ||
    doc.querySelector('main') ||
    doc.querySelector('[role="main"]') ||
    doc.body;
  const text = (main?.textContent || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');
  return { title, text };
}

async function fetchUrl(rawUrl, start) {
  const u = assertPublicHttpsUrl(rawUrl);
  const cacheKey = `fetch:${u.href}`;
  let page = cacheGet(cacheKey);
  if (!page) {
    const res = await fetchWithTimeout(u.href, {
      headers: { Accept: 'text/html, text/plain, application/json' },
      redirect: 'follow'
    }, FETCH_TIMEOUT_MS);
    // 重定向后复查最终地址：https 跳 http/内网的，内容直接丢弃
    assertPublicHttpsUrl(res.url || u.href);
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText || ''}`.trim());
    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    if (!/text\/html|text\/plain|application\/json|application\/xhtml/.test(ctype)) {
      throw new Error(`不支持的内容类型: ${ctype || '未知'}（只抓网页文本）`);
    }
    const body = decodeBody(await readBodyCapped(res), ctype);
    if (ctype.includes('json') || ctype.includes('text/plain')) {
      page = { url: res.url || u.href, title: '', text: body.trim() };
    } else {
      const { title, text } = extractText(body);
      if (!text || text.length < 50) {
        throw new Error('无法提取正文（页面可能是 SPA 空壳、需登录或反爬拦截）');
      }
      page = { url: res.url || u.href, title, text };
    }
    cacheSet(cacheKey, page);
  }
  const from = Math.max(0, Number(start) || 0);
  const slice = page.text.slice(from, from + FETCH_TEXT_CAP);
  return {
    ok: true,
    tool: 'fetch_url',
    url: page.url,
    title: page.title,
    content: slice,
    start: from,
    totalChars: page.text.length,
    truncated: from + slice.length < page.text.length
  };
}

export async function executeWebTool(call, webCfg = {}) {
  const cfg = {
    sourceMode: webCfg.sourceMode || 'auto',
    tavilyKey: (webCfg.tavilyKey || '').trim()
  };
  if (call.tool === 'web_search') {
    const query = String(call.query || '').trim();
    if (!query) throw new Error('web_search 需要 query 参数');
    const count = Math.min(10, Math.max(1, Number(call.count) || 8));
    return webSearch(query, count, cfg);
  }
  if (call.tool === 'fetch_url') {
    return fetchUrl(call.url, call.start);
  }
  throw new Error(`未知联网工具: ${call.tool}`);
}
