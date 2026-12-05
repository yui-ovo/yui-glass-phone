export function stripReasoning(content, sections) {
  const tags = /<(\/?)(think|thinking|reasoning)\s*>/gi;
  const stack = [];
  let cursor = 0, visible = '';
  for (const match of content.matchAll(tags)) {
    const span = content.slice(cursor, match.index);
    if (stack.length) {
      if (sections) sections[sections.length - 1] += span;
    } else visible += span;
    const tag = match[2].toLowerCase();
    if (!match[1]) {
      if (!stack.length) sections?.push('');
      stack.push(tag);
    } else if (!stack.length) {
      sections?.push(visible); // Some providers omit the opening tag.
      visible = '';
    }
    else if (stack.pop() !== tag) return '';
    cursor = match.index + match[0].length;
  }
  if (!cursor) return content;
  if (!stack.length) visible += content.slice(cursor);
  else if (sections) sections[sections.length - 1] += content.slice(cursor);
  return visible.trim();
}

export function otherResponseFields(data, choice, apiKey) {
  const { choices, ...response } = data || {};
  const { message, ...completion } = choice || {};
  const { content, reasoning, reasoning_content, reasoning_details, ...fields } = message || {};
  if (typeof fields.thinking === 'string') delete fields.thinking;
  if (typeof fields.analysis === 'string') delete fields.analysis;
  if (content != null && typeof content !== 'string') fields.content = content;
  if (reasoning != null && typeof reasoning !== 'string') fields.reasoning = reasoning;
  if (reasoning_content != null && typeof reasoning_content !== 'string') fields.reasoning_content = reasoning_content;
  if (Array.isArray(reasoning_details)) {
    const unknown = reasoning_details.filter(item => !['reasoning.text', 'reasoning.summary', 'reasoning.encrypted'].includes(item?.type));
    if (unknown.length) fields.reasoning_details = unknown;
  } else if (reasoning_details != null) fields.reasoning_details = reasoning_details;
  if (Object.keys(fields).length) completion.message = fields;
  if (Object.keys(completion).length) response.completion = completion;
  if (!Object.keys(response).length) return '';
  // Only the chosen reply is inspected. Keep opaque credentials and signatures out of diagnostics.
  try {
    const json = JSON.stringify(response, (key, value) => {
      if (/signature|encrypt|redacted|authorization|api[_-]?key|access[_-]?token|secret/i.test(key)) return '[已省略]';
      if (typeof value?.type === 'string' && /encrypted|redacted/i.test(value.type)) return '[已省略]';
      return value;
    }, 2);
    return apiKey ? json.replaceAll(apiKey, '[已省略]') : json;
  } catch { return '附加字段嵌套过深，无法显示。'; }
}
export function reasoningReport(message, sections, usage) {
  const details = Array.isArray(message?.reasoning_details) ? message.reasoning_details : [];
  const texts = new Set();
  function add(value) { if (typeof value === 'string' && value.trim()) texts.add(value.trim()); }
  add(message?.reasoning_content);
  add(message?.reasoning);
  add(message?.thinking);
  add(message?.analysis);
  for (const detail of details) {
    if (detail?.type === 'reasoning.text') add(detail.text);
    if (detail?.type === 'reasoning.summary' && typeof detail.summary === 'string' && detail.summary.trim())
      add('思考摘要\n' + detail.summary.trim());
  }
  for (const section of sections) add(section);
  const tokens = usage?.completion_tokens_details?.reasoning_tokens;
  return {
    reasoning: [...texts].join('\n\n'),
    reasoningTokens: Number.isSafeInteger(tokens) && tokens >= 0 ? tokens : undefined,
    encryptedReasoning: details.some(item => item?.type === 'reasoning.encrypted'),
  };
}
