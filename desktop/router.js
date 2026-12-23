export const DEFAULT_ROUTE_RULES = {
  coding: ['claude-web', 'deepseek-api', 'minimax-api', 'gpt-web', 'qwen-api', 'gemini-web', 'grok-web'],
  reasoning: ['gpt-web', 'deepseek-api', 'claude-web', 'grok-web', 'qwen-api', 'gemini-web'],
  long_context: ['gemini-web', 'minimax-api', 'qwen-api', 'claude-web', 'deepseek-api', 'gpt-web', 'grok-web'],
  chinese_writing: ['qwen-api', 'deepseek-api', 'claude-web', 'gpt-web', 'gemini-web', 'grok-web'],
  general: ['deepseek-api', 'grok-web', 'gemini-web', 'gpt-web', 'qwen-api', 'claude-web']
};

export const CATEGORY_LABELS = {
  coding: '代码与工程',
  reasoning: '深度推理与架构',
  long_context: '长文本与资料归纳',
  chinese_writing: '中文写作与润色',
  general: '日常通用'
};

export const PROVIDER_LABELS = {
  'claude-web': 'Claude (网页)',
  'gpt-web': 'ChatGPT (网页)',
  'gemini-web': 'Gemini (网页)',
  'grok-web': 'Grok (网页)',
  'deepseek-api': 'DeepSeek (API)',
  'qwen-api': 'Qwen (API)',
  'minimax-api': 'MiniMax (API)'
};

/**
 * 基于文本特征与关键词对用户问题进行快速本地分类
 */
export function classifyPrompt(text) {
  const src = (text || '').trim();
  const lower = src.toLowerCase();

  // 1. 长文本 / 资料总结优先判断
  const longKeywords = ['总结', '归纳', '提炼', '摘要', '长文', '全文翻译', 'summarize', 'summary', 'tldr'];
  if (src.length > 1400 || (src.length > 400 && longKeywords.some((k) => lower.includes(k)))) {
    return 'long_context';
  }

  // 2. 代码与工程
  const hasCodeFence = /```/.test(src);
  const codePatterns = [
    /\b(function|const|let|var|import|export|class|def|async|await|return|SELECT|INSERT|CREATE TABLE)\b/,
    /(报错|异常|报错信息|重构|脚本|接口|正则)/,
    /\b(bug|debug|stack trace|traceback|docker|kubernetes|git|sql|python|javascript|typescript|java|go|rust)\b/i
  ];
  if (hasCodeFence || codePatterns.some((re) => re.test(src))) {
    return 'coding';
  }

  // 3. 深度推理与方案架构
  const reasoningKeywords = [
    '对比', '架构', '原理', '推导', '证明', '为什么', '优缺点', '权衡', '评估',
    '设计方案', '并发', '一致性', '复杂度', '数学', '算法', 'trade-off', 'architecture'
  ];
  if (reasoningKeywords.some((k) => lower.includes(k))) {
    return 'reasoning';
  }

  // 4. 中文写作与润色
  const chineseChars = (src.match(/[\u4e00-\u9fa5]/g) || []).length;
  const writingKeywords = [
    '润色', '改写', '周报', '总结报告', '公文', '邮件', '文案', '标题', '演讲稿', '写一篇', '帮我写'
  ];
  if (chineseChars / Math.max(src.length, 1) > 0.3 && writingKeywords.some((k) => lower.includes(k))) {
    return 'chinese_writing';
  }

  return 'general';
}

/**
 * 结合问题分类、用户自定义权重与当前各渠道可用状态，选出最佳模型
 */
export function selectBestProvider(prompt, routeRules, availabilityMap) {
  const category = classifyPrompt(prompt);
  const candidates = routeRules[category] || DEFAULT_ROUTE_RULES[category] || DEFAULT_ROUTE_RULES.general;

  for (const id of candidates) {
    if (availabilityMap[id]?.ready) {
      return {
        providerId: id,
        category,
        categoryLabel: CATEGORY_LABELS[category]
      };
    }
  }

  // 若首选列表均未就绪，兜底选择任意已就绪的渠道
  const anyReady = Object.keys(PROVIDER_LABELS).find((id) => availabilityMap[id]?.ready);
  if (anyReady) {
    return {
      providerId: anyReady,
      category,
      categoryLabel: CATEGORY_LABELS[category],
      fallbackNote: '首选模型未就绪，已自动兜底'
    };
  }

  return {
    providerId: candidates[0],
    category,
    categoryLabel: CATEGORY_LABELS[category],
    noReadyProvider: true
  };
}
