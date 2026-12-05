export function stripReasoning(content) {
  const tags = /<(\/?)(think|thinking|reasoning)\s*>/gi;
  const stack = [];
  let cursor = 0, visible = '';
  for (const match of content.matchAll(tags)) {
    if (!stack.length) visible += content.slice(cursor, match.index);
    const tag = match[2].toLowerCase();
    if (!match[1]) stack.push(tag);
    else if (!stack.length) visible = ''; // Some providers omit the opening tag.
    else if (stack.pop() !== tag) return '';
    cursor = match.index + match[0].length;
  }
  if (!cursor) return content;
  if (!stack.length) visible += content.slice(cursor);
  return visible.trim();
}
