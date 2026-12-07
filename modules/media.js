import {cachedImage,imageSettings,requestImage} from './image-api.js';

// Call only the registered host action. Treat descriptions as literal data.
const imageJobs = new Map();
const cachePrefix = 'yui-glass-phone.image.v1:';

function hostAction(win, name) {
  const action = win.SillyTavern?.getContext()?.SlashCommandParser?.commands?.[name];
  if (typeof action?.callback !== 'function') {
    throw Error(name === 'speak' ? '请在 TT 扩展中启用 TTS，选择语音服务并给人物分配音色。' : '请在 TT 扩展中启用图像生成，并选择可用的生图服务。');
  }
  return action;
}

export async function speak(win, speaker, text) {
  if (win.SillyTavern?.getContext()?.extensionSettings?.tts?.enabled === false) throw Error('请先在酒馆扩展中开启 TTS 语音。');
  await hostAction(win,'speak').callback({voice:speaker},text);
}

function imageUrl(win, value) {
  if (typeof value !== 'string' || !value.trim()) throw Error('未收到图片，请检查酒馆的图像生成设置后重试。');
  const url = new URL(value, win.location.href);
  if (url.username || url.password || !(url.protocol === 'https:' || (url.protocol === win.location.protocol && url.host === win.location.host))) throw Error('生图服务返回的图片地址无效');
  return url.href;
}

export function mediaControl(doc, {kind, description, speaker, duration, cacheKey, signal, canTap}) {
  const win = doc.defaultView;
  const box = doc.createElement('div'), button = doc.createElement('button');
  const caption = doc.createElement('div'), status = doc.createElement('small');
  button.type = 'button';
  button.className = 'phone-media-button';
  caption.className = 'phone-media-caption';
  caption.textContent = description;
  status.setAttribute('role','status');
  box.append(button, caption, status);
  if (kind === 'voice') {
    button.textContent = duration ? '▷ '+duration+'″' : '▷ 播放语音';
    button.onclick = async event => {
      if (canTap && !canTap()) return;
      event.stopPropagation();
      if (signal?.aborted || button.disabled) return;
      button.disabled = true; status.textContent = '';
      try {
        await speak(win,speaker,description);
      } catch (error) { status.textContent = error.message; }
      finally { button.disabled = false; }
    };
    return box;
  }
  const key = cachePrefix + cacheKey;
  button.textContent = '生成图片';
  function show(url) {
    const image = doc.createElement('img');
    image.className = 'phone-generated-image'; image.alt = description;
    image.onerror = () => {
      image.remove(); button.hidden = false; button.disabled = false;
      status.textContent = '图片无法加载，可点按钮重新生成。';
    };
    image.src = url; button.hidden = true; box.prepend(image);
  }
  async function follow(job) {
    button.disabled = true; button.textContent = '生成中…'; status.textContent = '';
    try {
      const result = await job;
      if (!signal?.aborted) { show(result.url); status.textContent = result.note; }
    } catch (error) { status.textContent = error.message || '生成失败，请重试'; }
    finally { button.disabled = false; button.textContent = '生成图片'; }
  }
  async function generate() {
    const config=imageSettings(win);
    if(config.mode==='api'){
      const result=await requestImage(win,config,description,signal);
      if(result.data){
        try {
          await cachedImage(win,key,result.data);
          win.localStorage.setItem(key,'indexed');
          return {url:result.data,note:''};
        }catch{return {url:result.data,note:'图片已生成，本机缓存保存失败。'};}
      }
      try {win.localStorage.setItem(key,result.url);}catch{result.note='图片已生成，未能保存位置。';}
      return result;
    }
    const action = hostAction(win,'imagine');
    // A short prefix also prevents reserved host triggers such as "last" or "background".
    const result = await action.callback({quiet:'true',extend:'false',edit:'false',gallery:'true',_abortController:signal}, '画面：'+description);
    const url = imageUrl(win,result);
    let note = '';
    try { win.localStorage.setItem(key,url); }
    catch { note = '图片已生成，本机空间不足以保存图片位置。'; }
    return {url,note};
  }
  button.onclick = event => {
    if (canTap && !canTap()) return;
    event.stopPropagation();
    if (signal?.aborted || button.disabled) return;
    if (imageJobs.size && !imageJobs.has(key)) { status.textContent='另一张图片正在生成，请稍后再点。'; return; }
    if (!imageJobs.has(key)) imageJobs.set(key,generate().finally(()=>imageJobs.delete(key)));
    void follow(imageJobs.get(key));
  };
  if (imageJobs.has(key)) void follow(imageJobs.get(key));
  else {
    try { const saved=win.localStorage.getItem(key); if(saved==='indexed'){
      button.disabled=true;
      cachedImage(win,key).then(data=>{if(data)show(data);else status.textContent='本机图片缓存已清除，可重新生成。';}).catch(()=>{status.textContent='无法读取本机图片缓存。';}).finally(()=>{button.disabled=false;});
    }else if(saved)show(imageUrl(win,saved)); }
    catch { /* Reading a missing or obsolete cache entry still allows a new generation. */ }
  }
  return box;
}
