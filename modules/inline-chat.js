import { mediaControl } from './media.js';

// Fenced text survives Markdown rendering and remains readable in saved floors.
// First line identifies the format even when the host strips the language class.
export function parseInlineChat(raw) {
  if (raw.length > 24000) return null;
  const [heading, ...lines] = raw.trim().split(/\r?\n/);
  const [format, right, left, ...rest] = heading.split('|').map(part => part.trim());
  if (format !== 'Yui私聊' || !right || !left || right === left || rest.length ||
      right.length > 80 || left.length > 80 || !lines.length || lines.length > 60) return null;
  const messages = [];
  for (const line of lines) {
    const [time, sender, type, ...values] = line.split('|').map(part => part.trim());
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) || !values.length || values.some(v => !v)) return null;
    if (sender === '系统' && type === '提示' && values.length === 1) {
      messages.push({ time, sender, type, values });
      continue;
    }
    if (sender !== right && sender !== left) return null;
    const counts = new Map([['文字',1],['引用',2],['图片',1],['表情',1],['语音',2],['红包',2],['转账',2],['定位',2]]);
    if (counts.get(type) !== values.length) return null;
    if (['转账','红包'].includes(type) && (!/^\d+(?:\.\d{1,2})?$/.test(values[0]) || Number(values[0]) <= 0)) return null;
    if (type === '红包' && Number(values[0]) > 200 || type === '语音' && !/^[1-9]\d*$/.test(values[0])) return null;
    messages.push({ time, sender, type, values });
  }
  return { right, left, messages };
}

function renderThread(host, thread, stylesheet, assets) {
  const doc = host.ownerDocument;
  const view = assets?.view?.(thread);
  const right = view?.right ?? (thread.left === '@self' ? thread.left : thread.right);
  const left = right === thread.right ? thread.left : thread.right;
  const label = key => view?.label(key) ?? (key.startsWith('@') ? '未知联系人' : key);
  const node = (tag, cls, text) => {
    const element = doc.createElement(tag);
    element.className = cls;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const shadow = host.attachShadow({mode:'open'});
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.href = stylesheet;
  const layout = doc.createElement('style');
  layout.textContent = ':host { all:initial; display:block; position:static; pointer-events:auto; color-scheme:dark; font:12px/1.5 -apple-system,BlinkMacSystemFont,"Microsoft YaHei",sans-serif; color:#eeeaf3; margin:10px 0; } .thread { box-sizing:border-box; width:100%; margin:0; padding:0; } .thread .side-toggle { display:inline-flex; flex:none; appearance:none; background:transparent; border:0; padding:0; margin:0; border-radius:50%; cursor:pointer; } .thread .sp-message-cv2 { margin:8px 0; } .thread .avatar img { position:absolute; inset:0; object-fit:cover; width:100%; height:100%; } .thread .transfer-bubble { cursor:default; min-width:0; } .thread .sp-message-bubble-cv2 { overflow-wrap:anywhere; user-select:text; }';
  const section = node('section','thread page-chat real-messages');
  section.setAttribute('aria-label',label(right)+'与'+label(left)+'的私聊');
  for (const [index,{time,sender,type,values:[first,second]}] of thread.messages.entries()) {
    if (type === '提示') {
      const line = node('div','sp-system-row-cv2');
      line.append(node('span','sp-system-pill-cv2',time+' · '+first));
      section.append(line);
      continue;
    }
    const outgoing = sender === right, side = outgoing ? ' self' : '';
    const row = node('div','sp-message-cv2'+side);
    const main = node('div','sp-message-main-cv2'+side);
    const bubble = node('div','sp-message-bubble-cv2'+side);
    const name = label(sender);
    const avatar = assets?.avatar?.(sender, name) || node('span','avatar sage',name.slice(0,1));
    avatar.title = name;
    if (type === '转账' || type === '红包') {
      bubble.classList.add('transfer-bubble');
      bubble.append(node('span','transfer-caption',type),node('strong','transfer-amount','¥'+first),node('span','transfer-note',second));
    } else if ((type === '语音' || type === '图片') && assets?.media) {
      const options=assets.media(sender,host,index,thread);
      bubble.append(mediaControl(doc,{...options,kind:type==='语音'?'voice':'image',description:type==='语音'?second:first,duration:type==='语音'?first:undefined}));
    } else if (type === '语音') {
      bubble.append(node('span','sp-voice-duration-cv2',first+'″'),node('div','sp-voice-text-cv2',second));
    } else if (type === '定位') {
      bubble.append(node('strong','','定位 · '+first),node('div','',second));
    } else bubble.textContent = type === '图片' || type === '表情' ? '［'+type+'］'+first : first;
    if (type === '表情') {
      bubble.dataset.sticker = first;
      bubble.dataset.sender = sender;
    }
    main.append(bubble);
    if (type === '引用') {
      const key = [right,left].find(id => second.startsWith(id+'：') || second.startsWith(id+':'));
      main.append(node('div','message-quote',key ? label(key)+second.slice(key.length) : second));
    }
    main.append(node('time','message-saved-time',time));
    let portrait = avatar;
    if (view?.swap) {
      portrait = node('button','side-toggle');
      portrait.type = 'button';
      portrait.title = name + ' · 切换这段私聊的左右位置';
      portrait.setAttribute('aria-label', portrait.title);
      portrait.addEventListener('click', view.swap);
      portrait.append(avatar);
    }
    row.setAttribute('aria-label',name+'，'+time);
    if (outgoing) row.append(main,portrait); else row.append(portrait,main);
    section.append(row);
  }
  shadow.append(link,layout,section);
  if (assets?.sticker) for (const bubble of shadow.querySelectorAll('[data-sticker]'))
    void showInlineSticker(bubble, assets).catch(() => {});
}

async function showInlineSticker(bubble, assets) {
  const asset = await assets.sticker(bubble.dataset.sender, bubble.dataset.sticker);
  if (!asset || !bubble.isConnected) return;
  const image = bubble.ownerDocument.createElement('img');
  image.className = 'message-sticker';
  image.alt = asset.description;
  image.onload = () => {
    if (!bubble.isConnected) return;
    bubble.classList.add('sticker-bubble');
    bubble.replaceChildren(image);
  };
  image.src = asset.data;
}

export function installInlineChat(doc, stylesheet, loadAssets) {
  const replacements = new Map();
  const win = doc.defaultView;
  let frame;
  function refresh() {
    frame = undefined;
    let assets;
    for (const host of replacements.keys()) if (!host.isConnected) replacements.delete(host);
    for (const pre of doc.querySelectorAll('#chat .mes_text pre')) {
      const code = pre.querySelector('code');
      if (!code) continue;
      const thread = parseInlineChat(code.textContent);
      if (!thread) continue;
      const host = doc.createElement('div');
      host.className = 'yui-inline-thread';
      pre.replaceWith(host);
      replacements.set(host,pre);
      if (!loadAssets) renderThread(host,thread,stylesheet);
      else {
        assets ||= Promise.resolve().then(loadAssets).catch(() => undefined);
        assets.then(resolver => {
          if (host.isConnected) renderThread(host,thread,stylesheet,resolver);
        });
      }
    }
  }
  const observer = new win.MutationObserver(records => {
    if (frame !== undefined || !records.some(r => r.target.parentElement?.closest('#chat') ||
        r.target.id === 'chat' || [...r.addedNodes].some(n => n.nodeType === 1 && (n.id === 'chat' || n.querySelector('#chat'))))) return;
    frame = win.requestAnimationFrame(refresh);
  });
  observer.observe(doc.body,{subtree:true,childList:true,characterData:true});
  function restoreFloors() {
    for (const [host,pre] of replacements) if (host.isConnected) host.replaceWith(pre);
    replacements.clear();
  }
  win.addEventListener('yui-phone-profiles-changed', restoreFloors);
  refresh();
  return () => {
    observer.disconnect(); win.cancelAnimationFrame(frame);
    win.removeEventListener('yui-phone-profiles-changed', restoreFloors);
    restoreFloors();
  };
}
