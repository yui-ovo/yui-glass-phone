// The identifier in a saved floor survives edits to every public profile field.
function token(book, person) {
  return person === book.self ? '@self' : '@' + person.id;
}

export function resolveParticipant(book, sender, personaName) {
  const people = [book.self, ...book.people.filter(person => !person.deletedAt)];
  if (sender.startsWith('@')) return people.find(person => token(book, person) === sender);
  const accounts = people.filter(person => person.account?.toLowerCase() === sender.toLowerCase());
  if (accounts.length) return accounts.length === 1 ? accounts[0] : undefined;
  const matches = people.filter(person => person.name === sender || person.nickname === sender ||
    (person === book.self && sender === personaName));
  if (matches.length === 1) return matches[0];
}

export function inlineView(book, thread, personaName) {
  const people = new Map([thread.right, thread.left].map(key =>
    [key, resolveParticipant(book, key, personaName)]));
  const own = [...people.values()].includes(book.self);
  const right = people.get(thread.left) === book.self ? thread.left : thread.right;
  function label(key) {
    const person = people.get(key);
    if (!person) return key.startsWith('@') ? '未知联系人' : key;
    return (own && person !== book.self && person.remark) || person.nickname || person.account || person.name;
  }
  return {right, label};
}

export function inlineIdentityPrompt(book, personaName) {
  if (!book.self.shareInlineProfiles) return '';
  const entry = person => ({标识:token(book,person), 剧情名:person.name,
    微信昵称:person.nickname || '', 微信号:person.account});
  const profiles = {用户:{...entry(book.self), 酒馆人设名:personaName}, 人物:book.people.filter(p => !p.deletedAt).map(entry)};
  return '当前存档的手机名片，仅供作者识别身份。剧情实际出现 Yui私聊 时，首行、发送者及引用署名使用下方标识。标识只写在格式字段中。名片对应关系和账号仅在剧情确实告知后才是人物所知。不要据此安排聊天或透露身份。\n' + JSON.stringify(profiles);
}
