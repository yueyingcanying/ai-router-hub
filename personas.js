export const PERSONA_PRESETS = {
  default: {
    label: '默认风格（原生）',
    prompt: ''
  },
  'claude-desktop': {
    label: 'Claude 桌面端（深度协作）',
    prompt: `[风格] 先给结论再分点展开，指出关键边界与权衡，避免客套废话。`
  },
  'claude-code': {
    label: 'Claude Code 终端（极客工程）',
    prompt: `[风格] 极客工程风：直奔根因与文件路径，只引真实代码与输出，给可执行修改与命令，不写废话。`
  },
  concise: {
    label: '极简直给（只要答案）',
    prompt: `[风格] 极度精简，只给最终答案或核心代码。`
  }
};

export function buildCombinedSystemPrompt(personaId, customPrompt, agentPrompt = '') {
  const parts = [];
  const preset = PERSONA_PRESETS[personaId];
  if (preset && preset.prompt) {
    parts.push(preset.prompt);
  }
  if (customPrompt && customPrompt.trim()) {
    parts.push(customPrompt.trim());
  }
  if (agentPrompt && agentPrompt.trim()) {
    parts.push(agentPrompt.trim());
  }
  return parts.join('\n\n');
}
