// Counts are estimates: the endpoint belongs to the tavern, while replies may
// use a different provider with its own tokenizer and chat formatting.
export async function countTokens(win, messages, model, signal) {
  if (!messages.length) return {count:0, rough:false};
  const context = win.SillyTavern?.getContext();
  if (context?.getRequestHeaders) {
    try {
      const url = '/api/tokenizers/openai/count?model='+encodeURIComponent(model || 'gpt-4o');
      const response = await win.fetch(url, {method:'POST', headers:context.getRequestHeaders(),
        credentials:'same-origin', redirect:'error', body:JSON.stringify(messages), signal});
      if (response.ok) {
        const {token_count:count} = await response.json();
        if (Number.isSafeInteger(count) && count > 0) return {count,rough:false};
      }
    } catch (error) { if (signal.aborted) throw error; }
  }
  let count = 0;
  for (const {content} of messages) {
    const ascii = content.match(/[\x00-\x7f]+/g)?.reduce((n,s)=>n+s.length,0) ?? 0;
    count += Math.ceil(ascii/4 + (new TextEncoder().encode(content).length-ascii)/3) + 4;
  }
  return {count,rough:true};
}

export function tokenLabel({count, rough}) {
  return (rough ? '粗估 ' : '约 ') + count.toLocaleString('zh-CN') + ' tokens';
}
