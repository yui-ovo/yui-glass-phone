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

// Only retain readable fields from the selected completion. Opaque signatures
// and encrypted reasoning are never text to display or replay.
export function reasoningReport(message, sections, usage) {
  const details = Array.isArray(message?.reasoning_details) ? message.reasoning_details : [];
  const texts = new Set();
  function add(value) { if (typeof value === 'string' && value.trim()) texts.add(value.trim()); }
  add(message?.reasoning_content);
  add(message?.reasoning);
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
