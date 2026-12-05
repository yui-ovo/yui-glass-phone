import { record, sameJson } from './contacts.js';

const bookName = '灰玻璃小手机·正文气泡世界书';
const oldNames = ['yui-inline-chat-worldbook', 'Yui · 灰玻璃小手机正文气泡'];
const marker = 'yui_glass_phone_inline';
// Fingerprints of the official paragraphs shipped in 0.18.0, 0.18.1 and 0.19.0.
const legacyHashes = new Set([297976068, 1688060584, 3105244732]);
function legacyPrefix(content) {
  const end = '每段最多60条。';
  const index = content.indexOf(end);
  if (index < 0) return;
  const prefix = content.slice(0, index + end.length);
  let hash = 2166136261;
  for (const char of prefix) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  if (legacyHashes.has(hash >>> 0)) return prefix;
}

function newer(a, b) {
  return a.localeCompare(b, 'en', {numeric:true}) > 0;
}

export function updateInlineBook(current, bundle, version) {
  const rules = bundle.entries;
  if (!record(rules) || !rules[0] || !Object.entries(rules).every(([key, rule]) =>
    Number.isSafeInteger(rule?.uid) && rule.uid >= 0 && String(rule.uid) === key && typeof rule.content === 'string'))
    throw Error('插件内的正文气泡规则格式不完整');
  const book = structuredClone(current ?? bundle);
  if (!record(book.entries) || (book.extensions !== undefined && !record(book.extensions)))
    throw Error('原世界书格式无法识别');
  const prior = book.extensions?.[marker];
  if (prior && (!record(prior.rules) || !record(prior.slots) || typeof prior.version !== 'string'))
    throw Error('世界书同步记录无法读取');
  if (prior && (newer(prior.version, version) || sameJson(prior.rules, rules))) return;
  const original = book.entries[0];
  if (current && !prior && (original?.comment !== '线上交流 · 灰玻璃气泡' ||
      (book.name !== bundle.name && !original.content?.includes('Yui私聊|'))))
    throw Error('发现同名的其他世界书，请先在酒馆中改名');
  const slots = {};
  const reserved = new Set(Object.values(prior?.slots ?? {}));
  let backup = false;
  function freeSlot() {
    let uid = 1;
    while (Object.hasOwn(book.entries,uid) || reserved.has(uid) || Object.hasOwn(rules,uid)) uid++;
    return uid;
  }
  function keepBackup(entry) {
    const uid = freeSlot();
    book.entries[uid] = {...structuredClone(entry), uid, disable:true, comment:'更新前的自定义气泡规则（备份）'};
    backup = true;
  }
  for (const [key, rule] of Object.entries(rules)) {
    const old = prior?.rules[key];
    const known = old || !current || (!prior && key === '0');
    const uid = known ? (prior?.slots[key] ?? rule.uid) :
      (Object.hasOwn(book.entries,rule.uid) || reserved.has(rule.uid) ? freeSlot() : rule.uid);
    slots[key] = uid;
    const entry = book.entries[uid];
    if (!known) { book.entries[uid] = {...structuredClone(rule), uid}; continue; }
    if (!entry) continue; // A locally removed rule stays removed.
    if (typeof entry.content !== 'string') throw Error('原条目内容无法读取');
    const oldContent = old?.content ?? legacyPrefix(entry.content);
    if (entry.content !== rule.content && oldContent !== rule.content) {
      if (oldContent && entry.content.startsWith(oldContent)) {
        entry.content = rule.content + entry.content.slice(oldContent.length);
      } else if (!entry.content.startsWith(rule.content)) {
        keepBackup(entry);
        entry.content = rule.content;
      }
    }
    for (const [field, value] of Object.entries(rule)) {
      if (['uid','content','disable'].includes(field)) continue;
      if (!Object.hasOwn(entry,field) || (old && sameJson(entry[field],old[field]))) entry[field] = structuredClone(value);
    }
    for (const field of Object.keys(old ?? {})) {
      if (!Object.hasOwn(rule,field) && sameJson(entry[field], old[field])) delete entry[field];
    }
  }
  for (const [key, old] of Object.entries(prior?.rules ?? {})) {
    if (Object.hasOwn(rules,key)) continue;
    const uid = prior.slots[key], entry = book.entries[uid];
    if (!entry) continue;
    if (Object.keys(old).some(field => field !== 'uid' && !sameJson(old[field],entry[field]))) keepBackup(entry);
    delete book.entries[uid];
  }
  book.extensions ??= {};
  book.extensions[marker] = {version, rules:structuredClone(rules), slots};
  return {book, backup};
}

export async function syncInlineBook(io, bundle, version) {
  const names = await io.list();
  if (!Array.isArray(names) || !names.every(name => typeof name === 'string')) throw Error('世界书目录读取失败');
  const existing = [bookName, ...oldNames].filter(name => names.includes(name));
  const targets = existing.length ? existing : [bookName];
  const notes = [];
  for (const name of targets) {
    const before = existing.includes(name) ? await io.read(name) : null;
    if (existing.includes(name) && !record(before?.entries)) throw Error('原世界书读取失败');
    const update = updateInlineBook(before, bundle, version);
    if (update) {
      await io.save(name, update.book, before);
      const saved = await io.read(name);
      if (!sameJson(saved?.entries,update.book.entries) || !sameJson(saved?.extensions?.[marker],update.book.extensions[marker]))
        throw Error('酒馆未确认保存，请重试');
    }
    notes.push(name + (update?.backup ? '（已保留自定义规则备份）' : ''));
  }
  await io.refresh();
  return notes.join('、');
}

export async function installInlineBook(win, version, signal) {
  const ctx = win.SillyTavern?.getContext();
  if (!ctx?.getRequestHeaders) throw Error('酒馆尚未就绪');
  const host = await import('/scripts/world-info.js');
  const url = new URL('../extras/灰玻璃小手机·正文气泡世界书.json', import.meta.url);
  const response = await win.fetch(url, {cache:'no-store',signal});
  if (!response.ok) throw Error('随插件安装的世界书读取失败');
  const bundle = await response.json();
  async function post(path, body) {
    const res = await win.fetch(path,{method:'POST',headers:ctx.getRequestHeaders(),body:JSON.stringify(body),cache:'no-store',signal});
    if (!res.ok) throw Error('酒馆读取失败（'+res.status+'）');
    return res.json();
  }
  const list = async () => (await post('/api/settings/get',{})).world_names;
  const read = name => post('/api/worldinfo/get',{name});
  async function save(name, book, before) {
    // Read from storage again before writing; the host cache may contain pending user edits.
    if (before ? !sameJson(before,await read(name)) : (await list()).includes(name))
      throw Error('世界书刚刚有变化，请重试');
    const cached = host.worldInfoCache?.get(name);
    if (cached && !sameJson(cached,before) && !sameJson(cached,book)) throw Error('世界书正在编辑，请保存后刷新酒馆');
    signal.throwIfAborted();
    await host.saveWorldInfo(name, book, true);
  }
  const run = () => syncInlineBook({list, read, save, refresh:() => host.updateWorldInfoList()},bundle,version);
  return win.navigator.locks ? win.navigator.locks.request('yui-phone-inline-worldbook',{signal},run) : run();
}
