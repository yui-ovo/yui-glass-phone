import { missingTranslations } from './quote-text.js';

export function quoteCollection({base, el, button, library, archive, signal, notify, chat}) {
  const {wrap, scroll} = base('台词收藏', 'me');
  const search = el('input');
  search.type = 'search';
  search.placeholder = '搜索台词或角色';
  search.setAttribute('aria-label', search.placeholder);
  const label = el('label', 'search');
  label.append(search);
  const list = el('div', 'quote-recordings'), status = el('p', 'directory-empty', '正在读取录音…');
  scroll.append(label, list, status);
  let active = true, entries = [];
  function render() {
    list.replaceChildren();
    const query = search.value.trim().toLowerCase();
    for (const entry of entries) {
      if (!([entry.speaker, entry.line, entry.translation].join('\n')).toLowerCase().includes(query)) continue;
      const row = el('article', 'quote-recording'), copy = el('div');
      copy.append(el('small', '', entry.speaker), el('p', '', entry.line));
      if (entry.translation) copy.append(el('p', 'quote-translation', entry.translation));
      const play = button('▶', async () => {
        library.prime();
        try {await library.listen(archive, entry.speaker, entry.line, {onlySaved:true, signal});}
        catch (error) {if (active) notify(error.message);}
      }, 'icon-button');
      play.setAttribute('aria-label', '播放：' + entry.line);
      row.append(copy, play);
      list.append(row);
    }
    status.hidden = !!list.childElementCount;
    status.textContent = entries.length ? '没有找到这句台词' : '当前存档还没有录音。点正文台词旁的小喇叭，就会保存到这里。';
  }
  search.oninput = render;
  let revision = 0;
  async function refresh() {
    const version = ++revision;
    try {
      const result = await library.list(archive);
      if (!active || version !== revision) return;
      if (signal.aborted) return;
      const updates = missingTranslations(result, chat);
      if (updates.size) {
        await library.fillTranslations(updates);
        if (!active || signal.aborted || version !== revision) return;
        for (const entry of result) if (updates.has(entry.key)) entry.translation = updates.get(entry.key);
      }
      entries = result.sort((a,b) => b.savedAt - a.savedAt);
      render();
    } catch (error) {if (active) {status.hidden = false; status.textContent = error.message;}}
  }
  const unsubscribe = library.subscribe(entry => {if (entry.archive === archive) void refresh();});
  void refresh();
  return {wrap, dispose() {active = false; unsubscribe();}};
}
