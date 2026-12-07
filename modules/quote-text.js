import { stripReasoning } from './reasoning.js';

export const quotes = /“([^”]+)”|「([^」]+)」|『([^』]+)』|"([^"\n]+)"|«([^»]+)»|＂([^＂]+)＂/g;
export const comparable = text => text.replace(/[’‘]/g,"'").replace(/[\s*_~\x60\\]/g,'');

export function storyText(raw) {
  const clean = stripReasoning(raw)
    .replace(/^\x60{3,}[^\n]*\n[\s\S]*?^\x60{3,}[ \t]*$/gm,'')
    .replace(/<!--[\s\S]*?(?:-->|$)/g,'')
    .replace(/<(yui_phone|yui_phone_reference_v1|options|status_board|script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,'');
  const parts = [...clean.matchAll(/<content\b[^>]*>([\s\S]*?)<\/content\s*>/gi)];
  return (parts.length ? parts.map(m=>m[1]).join('\n\n') : clean).replace(/<br\s*\/?\s*>/gi,'\n').replace(/<\/(?:p|div)>/gi,'\n\n').replace(/<[^>\n]+>/g,'')
    .replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&nbsp;/g,' ');
}

// Match the immediately following Chinese parenthetical, including preset Markdown italics.
export function translationsIn(text) {
  const found = new Map();
  for (const match of text.matchAll(quotes)) {
    const after = text.slice(match.index + match[0].length);
    const start = /^[ \t*_~]*(?:\r?\n[ \t*_~]*)?[(（]/.exec(after);
    if (!start) continue;
    let depth = 1, end = start[0].length;
    for (; end < after.length && depth; end++) {
      const ch = after[end];
      if (ch === '\n' && /^\n\s*\n/.test(after.slice(end))) break;
      if ('（('.includes(ch)) depth++;
      if ('）)'.includes(ch)) depth--;
    }
    const translation = after.slice(start[0].length - 1, end).replace(/[*_]/g,'').trim();
    if (depth || !/\p{Script=Han}/u.test(translation)) continue;
    const key = comparable(match.slice(1).find(Boolean));
    found.set(key, found.has(key) && found.get(key) !== translation ? null : translation);
  }
  return found;
}


export function missingTranslations(entries, chat) {
  const wanted = new Map(), updates = new Map();
  for (const entry of entries) {
    if (entry.translation) continue;
    if (!wanted.has(entry.speaker)) wanted.set(entry.speaker, new Map());
    const lines = wanted.get(entry.speaker), line = comparable(entry.line);
    if (!lines.has(line)) lines.set(line, []);
    lines.get(line).push(entry.key);
  }
  if (!wanted.size) return updates;
  for (const message of chat || []) {
    const lines = wanted.get(message?.name);
    if (!lines || message.is_user !== false || message.is_system || message.is_hidden || message.hidden || message.extra?.hidden || typeof message.mes !== 'string') continue;
    for (const [line, translation] of translationsIn(storyText(message.mes))) {
      for (const key of lines.get(line) || []) {
        updates.set(key, updates.has(key) && updates.get(key) !== translation ? null : translation);
      }
    }
  }
  for (const [key, value] of updates) if (!value) updates.delete(key);
  return updates;
}
