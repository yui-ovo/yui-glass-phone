import { speak } from './media.js';
import { stripReasoning } from './reasoning.js';

export const storyVoiceKey = 'yui-glass-phone.story-voice.v1';

export function spokenLines(doc, raw) {
  const visible = stripReasoning(raw).replace(/^`{3,}[^\n]*\n[\s\S]*?^`{3,}\s*$/gm,'')
    .replace(/<!--[^]*?(?:-->|$)/g,'')
    .replace(/<(yui_phone|yui_phone_reference_v1|options|status_board|script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,'');
  const content = [...visible.matchAll(/<content\b[^>]*>([\s\S]*?)<\/content\s*>/gi)];
  const text = (content.length ? content.map(m=>m[1]).join('\n') : visible).replace(/<[^>\n]+>/g,'');
  // Decode quote entities without parsing arbitrary HTML or fetching embedded media.
  const field = doc.createElement('textarea');
  field.innerHTML = text.replace(/</g,'&lt;');
  return [...field.value.matchAll(/“([^”]+)”|「([^」]+)」|『([^』]+)』|"([^"\n]+)"/g)]
    .map(m=>m.slice(1).find(Boolean).trim()).filter(Boolean);
}

export function installStoryVoice(doc) {
  const win=doc.defaultView;
  let frame;
  function refresh() {
    frame=undefined;
    if (win.localStorage.getItem(storyVoiceKey)!=='1') {
      doc.querySelectorAll('.yui-story-voice').forEach(node=>node.remove());
      return;
    }
    const ctx=win.SillyTavern?.getContext();
    for (const floor of doc.querySelectorAll('#chat .mes[mesid]')) {
      const content=floor.querySelector('.mes_text');
      if (!content) continue;
      const message=ctx?.chat?.[floor.getAttribute('mesid')], existing=floor.querySelector('.yui-story-voice');
      if (!message || message.is_user!==false || message.is_system || message.is_hidden || message.extra?.hidden || typeof message.mes!=='string' || !/["“「『]/.test(message.mes)) { existing?.remove(); continue; }
      if (existing) continue;
      const button=doc.createElement('button');
      button.type='button';button.className='yui-story-voice';button.textContent='▷ 听台词';
      button.style.cssText='font:inherit;font-size:.78em;padding:.15em .5em;margin:.2em 0;cursor:pointer;color:inherit;background:transparent;border:0';
      button.onclick=async()=>{
        const current=win.SillyTavern?.getContext()?.chat?.[floor.getAttribute('mesid')];
        if(!current || current.is_user!==false || current.is_system || current.is_hidden || current.extra?.hidden)return;
        const lines=spokenLines(doc,current.mes);
        if(!lines.length){button.textContent='这层没有可朗读的台词';return;}
        button.disabled=true;
        try {await speak(win,current.name,lines.join('\n'));button.textContent='▷ 听台词';}
        catch(error){button.textContent=error.message;}
        finally{button.disabled=false;}
      };
      content.after(button);
    }
  }
  function schedule(){if(frame===undefined)frame=win.requestAnimationFrame(refresh);}
  const observer=new win.MutationObserver(records=>{
    if(records.some(r=>r.target.closest?.('#chat') || [...r.addedNodes].some(n=>n.id==='chat'||n.querySelector?.('#chat'))))schedule();
  });
  observer.observe(doc.body,{childList:true,subtree:true});
  win.addEventListener('yui-story-voice-change',schedule);
  schedule();
  return ()=>{observer.disconnect();win.cancelAnimationFrame(frame);win.removeEventListener('yui-story-voice-change',schedule);doc.querySelectorAll('.yui-story-voice').forEach(node=>node.remove());};
}
