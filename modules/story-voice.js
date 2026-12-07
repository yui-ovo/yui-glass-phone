import { quoteKey } from './quote-library.js';
import { stripReasoning } from './reasoning.js';

const quotes = /“([^”]+)”|「([^」]+)」|『([^』]+)』|"([^"\n]+)"|«([^»]+)»|＂([^＂]+)＂/g;
const skip = 'pre,code,a,button,input,textarea,select,[contenteditable=true],[hidden],[aria-hidden=true],.mes_reasoning,.yui-inline-thread,.yui-supplement,think,thinking,reasoning,options,status_board,yui_phone,yui_phone_reference_v1,script,style';
const marks = new Map([['“','”'],['「','」'],['『','』'],['«','»'],['"','"'],['＂','＂']]);
const comparable = text => text.replace(/[\s*_~\x60\\]/g,'');

function allowedText(raw) {
  const clean = stripReasoning(raw)
    .replace(/^\x60{3,}[^\n]*\n[\s\S]*?^\x60{3,}[ \t]*$/gm,'')
    .replace(/<!--[\s\S]*?(?:-->|$)/g,'')
    .replace(/<(yui_phone|yui_phone_reference_v1|options|status_board|script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,'');
  const parts = [...clean.matchAll(/<content\b[^>]*>([\s\S]*?)<\/content\s*>/gi)];
  return comparable((parts.length ? parts.map(m=>m[1]).join('\n') : clean).replace(/<[^>\n]+>/g,'')
    .replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>'));
}

export function installStoryVoice(doc, {recordings, quoteScope}) {
  const win=doc.defaultView, pending=new Set(), bindings=new WeakMap();
  const style=doc.createElement('style');
  style.textContent='.mes_text button.yui-quote-speaker{display:inline-flex;align-items:center;justify-content:center;vertical-align:-.12em;width:1.55em;height:1.45em;margin:0 .1em;padding:0;border:0;border-radius:.35em;background:transparent;color:inherit;opacity:.7;font:inherit;cursor:pointer;touch-action:manipulation}.yui-quote-speaker:focus-visible{outline:1px solid currentColor}.yui-quote-speaker svg{width:.94em;height:.94em;pointer-events:none}';
  doc.head.append(style);
  let frame, archive, scopeRequest, stopped = false;
  const saved = new Set();
  const replayButtons = new WeakMap();
  function repaint() { collect(doc); if (pending.size && frame === undefined) frame = win.requestAnimationFrame(refresh); }
  function readSaved() {
    if (scopeRequest) return;
    const request = quoteScope();
    scopeRequest = request;
    void request.then(async scope => {
      const entries = await recordings.list(scope.archive);
      if (stopped || scope.signal.aborted || scopeRequest !== request) return;
      archive = scope.archive;
      for (const entry of entries) saved.add(entry.key);
      repaint();
    }).catch(() => {if (scopeRequest === request) scopeRequest = undefined;});
  }
  function archiveChanged() {scopeRequest = undefined; archive = undefined; saved.clear(); repaint();}
  win.addEventListener('yui-phone-profiles-changed', archiveChanged);
  const unsubscribe = recordings.subscribe(entry => {
    if (entry.archive === archive) {saved.add(entry.key); repaint();}
  });
  function messageFor(floor) {
    const m=win.SillyTavern?.getContext()?.chat?.[floor.getAttribute('mesid')];
    return m?.is_user===false && !m.is_system && !m.is_hidden && !m.hidden && !m.extra?.hidden && typeof m.mes==='string' ? m : null;
  }
  function decorate(floor) {
    const area=floor.querySelector('.mes_text');
    if(!area)return;
    const message=messageFor(floor);
    const remaining=new Set(area.querySelectorAll('.yui-quote-speaker'));
    if(message && !floor.querySelector('.edit_textarea')){
      const source=allowedText(message.mes);
      function place(anchor,line) {
        if(!line.trim() || !source.includes(comparable(line)))return;
        readSaved();
        let button=anchor.nextSibling;
        if(bindings.has(button))remaining.delete(button);
        else {
          button=doc.createElement('button');button.type='button';button.className='yui-quote-speaker';
          button.title='朗读这句台词';button.setAttribute('aria-label','朗读这句台词');
          button.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9h4l5-4v14l-5-4H3zM16 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/></svg>';
          anchor.after(button);
          button.onclick = event => listen(event, false);
        }
        bindings.set(button,{raw:message.mes,line});
        let redo = replayButtons.get(button);
        if (saved.has(quoteKey(archive, message.name, line))) {
          if (!redo) {
            redo = doc.createElement('button');
            redo.type = 'button'; redo.className = 'yui-quote-speaker yui-quote-redo';
            redo.title = '重新生成并替换录音（使用语音额度）';
            redo.setAttribute('aria-label', redo.title); redo.textContent = '↻';
            redo.onclick = event => listen(event, true);
            replayButtons.set(button, redo);
          }
          if (button.nextSibling !== redo) button.after(redo);
          remaining.delete(redo);
        }
        async function listen(event, replace) {
          event.stopPropagation();
          const data = bindings.get(button), current = messageFor(floor);
          if (!current || current.mes !== data.raw || !button.isConnected || button.disabled) return;
          recordings.prime();
          button.disabled = true;
          const refreshButton = replayButtons.get(button);
          if (refreshButton) refreshButton.disabled = true;
          try {
            const scope = await quoteScope();
            if (scope.signal.aborted || messageFor(floor) !== current) return;
            await recordings.listen(scope.archive, current.name, data.line, {redo:replace, signal:scope.signal});
          } catch (error) {
            if (win.toastr?.warning) win.toastr.warning(error.message); else win.alert(error.message);
          } finally {
            button.disabled = false;
            if (refreshButton) refreshButton.disabled = false;
          }
        }
      }
      // TT wraps its formatted dialogue in q, even when Markdown splits it across inline nodes.
      for(const q of area.querySelectorAll('q')){
        if(q.closest(skip)||q.parentElement.closest('q'))continue;
        const text=q.textContent.trim(), line=marks.get(text[0])===text.at(-1)?text.slice(1,-1):text;
        place(q,line);
      }
      // Themes may leave literal quotation marks as plain text instead.
      const walker=doc.createTreeWalker(area,win.NodeFilter.SHOW_TEXT),nodes=[];
      while(walker.nextNode())if(!walker.currentNode.parentElement.closest('q,'+skip))nodes.push(walker.currentNode);
      for(const node of nodes){
        for(const match of [...node.data.matchAll(quotes)].reverse()){
          const line=match.slice(1).find(Boolean);
          if(!source.includes(comparable(line)))continue;
          const end=match.index+match[0].length;
          if(end<node.length)node.splitText(end);
          place(node,line);
        }
      }
    }
    for(const obsolete of remaining)obsolete.remove();
  }
  function refresh() {
    frame=undefined;
    for(const floor of pending)if(floor.isConnected)decorate(floor);
    pending.clear();
    observer.takeRecords(); // Only our own synchronous insertions are pending here.
  }
  function collect(element) {
    const floor=element?.closest?.('#chat .mes[mesid]');
    if(floor)pending.add(floor);
    else element?.querySelectorAll?.('#chat .mes[mesid]').forEach(m=>pending.add(m));
  }
  const observer=new win.MutationObserver(records=>{
    for(const r of records){
      const parent=r.target.nodeType===1?r.target:r.target.parentElement;
      const floor=parent?.closest('#chat .mes[mesid]');
      if(floor)pending.add(floor);
      else for(const node of r.addedNodes)collect(node);
    }
    if(pending.size && frame===undefined)frame=win.requestAnimationFrame(refresh);
  });
  observer.observe(doc.body,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['mesid','hidden','aria-hidden']});
  collect(doc);refresh();
  return ()=>{stopped = true; unsubscribe(); win.removeEventListener('yui-phone-profiles-changed', archiveChanged); observer.disconnect();win.cancelAnimationFrame(frame);style.remove();doc.querySelectorAll('.yui-quote-speaker').forEach(b=>b.remove());};
}
