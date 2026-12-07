const settingsKey='yui-glass-phone.image-api.v1';
const defaults={mode:'host',endpoint:'',model:'',key:''};
export function imageSettings(win) {
  const raw=win.localStorage.getItem(settingsKey);
  if (!raw) return {...defaults};
  try { return {...defaults,...JSON.parse(raw)}; }
  catch { throw Error('生图配置无法读取，请重新保存生图接口。'); }
}
export function generationUrl(value) {
  let url;
  try {url=new URL(value.trim());}catch {throw Error('请填写生图服务的完整 HTTPS 地址。');}
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('请使用无查询参数的 HTTPS 服务地址。');
  const path=url.pathname.replace(/\/+$/,'');
  url.pathname=path.endsWith('/images/generations')?path:(path||'/v1')+'/images/generations';
  return url.href;
}
export function imageSettingsPage({win,base,el,button}) {
  const {wrap,scroll}=base('生图接口','settings');
  let saved;
  try {saved=imageSettings(win);}catch {saved={...defaults};}
  const mode=el('select'),fields=el('div'),status=el('p','profile-status');
  function field(parent,label,input) {
    const row=el('label','profile-label',label);
    input.setAttribute('aria-label',label);row.append(input);parent.append(row);
    return input;
  }
  for(const [value,label] of [['host','沿用酒馆图像生成'],['api','通用接口（OpenAI 兼容）']]){
    const option=el('option','',label);option.value=value;mode.append(option);
  }
  field(scroll,'生图方式',mode);mode.value=saved.mode;
  const address=field(fields,'服务地址',el('input')),model=field(fields,'生图模型',el('input')),key=field(fields,'接口密钥',el('input'));
  address.type='url';address.placeholder='https://example.com/v1';address.value=saved.endpoint;
  model.placeholder='填写服务商提供的模型名';model.value=saved.model;
  key.type='password';key.autocomplete='off';key.value=saved.key;
  scroll.append(fields,el('p','profile-help','点击生成时才发送画面描述。通用接口需支持 images/generations 并允许手机应用访问。'),status);
  mode.onchange=()=>{fields.hidden=mode.value!=='api';};mode.onchange();
  const value=()=>({mode:mode.value,endpoint:address.value.trim(),model:model.value.trim(),key:key.value.trim()});
  scroll.append(button('保存生图接口',()=>{
    try {
      const draft=value();
      if(draft.mode==='api'){generationUrl(draft.endpoint);if(!draft.model)throw Error('请填写生图模型名。');}
      win.localStorage.setItem(settingsKey,JSON.stringify(draft));saved=draft;status.textContent='已保存生图接口';
    }catch(error){status.textContent=error.message;}
  },'profile-action primary'));
  return {wrap,editor:{dirty:()=>JSON.stringify(value())!==JSON.stringify(saved),saving:()=>false,dispose(){}}};
}

async function imageData(win,blob) {
  if(!blob.size||blob.size>25*1024*1024)throw Error('图片为空或超过 25 MB');
  const bytes=new Uint8Array(await blob.slice(0,12).arrayBuffer());
  const sig=String.fromCharCode(...bytes);
  const type=bytes[0]===137&&sig.slice(1,4)==='PNG'?'png':bytes[0]===255&&bytes[1]===216?'jpeg':sig.startsWith('RIFF')&&sig.endsWith('WEBP')?'webp':sig.startsWith('GIF8')?'gif':'';
  if(!type)throw Error('接口返回的内容无法识别为图片。');
  return new Promise((resolve,reject)=>{
    const reader=new win.FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('图片读取失败'));
    reader.readAsDataURL(blob.slice(0,blob.size,'image/'+type));
  });
}
export async function requestImage(win,config,prompt,signal) {
  const headers={'Content-Type':'application/json'};
  if(config.key)headers.Authorization='Bearer '+config.key;
  const timed=new AbortController(),abort=()=>timed.abort();
  signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
  const timer=win.setTimeout(abort,180000);
  try {
    const response=await win.fetch(generationUrl(config.endpoint),{method:'POST',credentials:'omit',redirect:'error',signal:timed.signal,headers,body:JSON.stringify({model:config.model,prompt,n:1})});
    if(!response.ok)throw Error('生图请求失败（HTTP '+response.status+'），请核对服务地址、模型、额度与密钥。');
    const item=(await response.json()).data?.[0];
    if(typeof item?.b64_json==='string'&&item.b64_json.length<=35_000_000){
      const bytes=Uint8Array.from(win.atob(item.b64_json),c=>c.charCodeAt(0));
      return {data:await imageData(win,new Blob([bytes]))};
    }
    if(typeof item?.url!=='string')throw Error('接口需要返回 data[0].url 或 data[0].b64_json。');
    const url=new URL(item.url);if(url.protocol!=='https:'||url.username||url.password)throw Error('接口未返回有效的 HTTPS 图片地址。');
    let download;
    try {download=await win.fetch(url.href,{credentials:'omit',referrerPolicy:'no-referrer',signal:timed.signal});}
    catch(error){if(timed.signal.aborted)throw error;}
    if(!download?.ok)return {url:url.href,note:'图片链接由服务商提供，可能会过期。'};
    return {data:await imageData(win,await download.blob())};
  } finally {win.clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}

export async function cachedImage(win,key,data) {
  const db=await new Promise((resolve,reject)=>{
    const open=win.indexedDB.open('yui-glass-phone.generated-images.v1',1);
    open.onupgradeneeded=()=>open.result.createObjectStore('images');
    open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);
  });
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('images',data?'readwrite':'readonly'),images=tx.objectStore('images');
      const request=data?images.put(data,key):images.get(key);
      tx.oncomplete=()=>resolve(request.result);tx.onabort=tx.onerror=()=>reject(tx.error);
    });
  } finally {db.close();}
}
