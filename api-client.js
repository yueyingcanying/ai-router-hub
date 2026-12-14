import { callNative } from './bridge-client.js';

export function normalizeUsage(u) {
  if (!u || typeof u !== 'object') return null;
  const prompt = u.prompt_tokens ?? u.input_tokens ?? null;
  const completion = u.completion_tokens ?? u.output_tokens ?? null;
  const cacheHit =
    u.prompt_cache_hit_tokens ??
    u.prompt_tokens_details?.cached_tokens ??
    u.input_tokens_details?.cached_tokens ??
    null;
  const cacheMiss =
    u.prompt_cache_miss_tokens ??
    (prompt != null && cacheHit != null ? prompt - cacheHit : null);
  if (prompt == null && completion == null && cacheHit == null) return null;
  return { prompt, completion, cacheHit, cacheMiss };
}

function extractDeltaText(delta) {
  if (!delta || typeof delta !== 'object') return { content: '', reasoning: '' };
  let content = '';
  const raw = delta.content;
  if (typeof raw === 'string') content = raw;
  else if (Array.isArray(raw)) {
    content = raw
      .map((p) => (typeof p === 'string' ? p : p?.text || p?.content || ''))
      .join('');
  }
  const reasoning = delta.reasoning_content || delta.reasoning || '';
  return { content: content || '', reasoning: reasoning || '' };
}

/**
 * 调用兼容 OpenAI Chat Completions 格式的开放 API（流式 SSE，遇浏览器 CORS/网络拦截自动走 Native Host 转发）
 */
export async function streamOpenAICompatible({
  baseUrl,
  apiKey,
  model,
  messages,
  onChunk,
  signal
}) {
  if (!apiKey) {
    throw new Error(`未配置 ${model} 对应的 API Key，请先在右上角/左下角“设置”中填写。`);
  }

  const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages,
        stream: true,
        stream_options: { include_usage: true }
      }),
      signal
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    try {
      const nativePromise = callNative('http_chat', {
        endpoint,
        apiKey,
        model,
        messages
      });
      const nativeRes = signal
        ? await new Promise((resolve, reject) => {
            const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
            signal.addEventListener('abort', onAbort, { once: true });
            nativePromise.then(
              (val) => {
                signal.removeEventListener('abort', onAbort);
                resolve(val);
              },
              (e) => {
                signal.removeEventListener('abort', onAbort);
                reject(e);
              }
            );
          })
        : await nativePromise;
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const content = typeof nativeRes.content === 'string' ? nativeRes.content : '';
      const reasoning = typeof nativeRes.reasoning === 'string' ? nativeRes.reasoning : '';
      if (!content.trim() && !reasoning.trim()) {
        throw new Error('本地转发成功但模型返回空内容，请检查模型 ID 与网关。');
      }
      const usage = normalizeUsage(nativeRes.usage);
      onChunk({ content, reasoning, usage }, true);
      return { content, reasoning, usage };
    } catch (nativeErr) {
      if (nativeErr.name === 'AbortError') throw nativeErr;
      throw new Error(
        `直连失败 (${endpoint}): ${err.message}；本地转发也失败: ${nativeErr.message}`
      );
    }
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`API 请求失败 (${response.status}): ${errText.slice(0, 300)}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let contentText = '';
  let reasoningText = '';
  let sawDone = false;
  let usage = null;

  let pendingData = '';

  const consumeData = (dataStr) => {
    const combined = pendingData ? `${pendingData}${dataStr}` : dataStr;
    if (combined === '[DONE]') {
      pendingData = '';
      sawDone = true;
      return true;
    }
    try {
      const parsed = JSON.parse(combined);
      pendingData = '';
      if (parsed.usage) usage = normalizeUsage(parsed.usage) || usage;
      const choice = parsed.choices?.[0] || {};
      const delta = choice.delta || choice.message || {};
      const { content: cPiece, reasoning: rPiece } = extractDeltaText(delta);
      if (rPiece || cPiece) {
        reasoningText += rPiece;
        contentText += cPiece;
        onChunk({ content: contentText, reasoning: reasoningText }, false);
      }
    } catch {
      pendingData = combined.length < 131072 ? combined : '';
      return false;
    }
    return true;
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    buffer = buffer.replace(/\r\n/g, '\n');
    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';

    for (const event of parts) {
      const dataLines = event
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .filter(Boolean);
      if (dataLines.length === 0) continue;
      const dataStr = dataLines.join('');
      consumeData(dataStr);
      if (sawDone) {
        onChunk({ content: contentText, reasoning: reasoningText, usage }, true);
        if (!contentText.trim() && !reasoningText.trim()) {
          throw new Error('模型返回空内容。请检查 API Key、模型 ID 或网关是否支持该模型。');
        }
        return { content: contentText, reasoning: reasoningText, usage };
      }
    }
  }

  if (buffer.trim().startsWith('data:')) {
    consumeData(buffer.trim().slice(5).trim());
  }

  onChunk({ content: contentText, reasoning: reasoningText, usage }, true);
  if (!contentText.trim() && !reasoningText.trim()) {
    throw new Error('模型返回空内容。请检查 API Key、模型 ID 或网关是否支持该模型。');
  }
  return { content: contentText, reasoning: reasoningText, usage };
}
