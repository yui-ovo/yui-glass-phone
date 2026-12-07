import {syncPhoneChanges} from './sync-events.js';
import { PRESETS_KEY, readPresets, selectedPreset } from './presets.js';
import { assemblePhonePrompt } from './reply-prompt.js';
import { createMessageStore } from './message-host.js';
import { createMessage, createReply, createChange, conversationId, createDelivery, applyDelivery, changeFingerprint } from './messages.js';
import { kindOf, parseReply, stickerPayload, transferPayload, narrationPayload } from './rich-messages.js';
import { createStickerLibrary } from './stickers.js';
import { sameJson } from './contacts.js';
import { readConfig, replyContext, apiRequest } from './ai.js';
import { stampStoryTime } from './phone-clock.js';

// In-memory drafts are scoped to the active archive; only confirmed records enter history.
export function createMessenger(win, profiles, onReplyState = () => {}) {
  let lastRequest;
  let epoch = 0, store, history, error = '', reading = false, session, sessionSignal, job, change, library;
  const drafts = new Map(), listeners = new Set();
  const emit = event => { for (const fn of [...listeners]) fn(event); };
  const draft = id => { if (!drafts.has(id)) drafts.set(id, { text: '', edit: 0, operation: null, aiError: '', replyAfter: 0, quoteId: undefined, editing: undefined }); return drafts.get(id); };
  function cancelReply(id) {
    if (job && (!id || job.id === id)) { const cancelled = job; job = undefined; if (cancelled.log) cancelled.log.state = '已停止回复'; cancelled.controller.abort(); draft(cancelled.id).aiError = '已停止回复'; onReplyState(); emit(); }
  }
  async function refresh(rebase = false) {
    const ticket = epoch, captured = store; reading = true; emit();
    try {
      const value = await captured.read();
      if (ticket !== epoch) return;
      history = value; error = '';
      if (rebase) for (const state of drafts.values()) {
        const op = state.operation;
        if (op && !op.delivery && !op.busy && !value.messages.some(m => m.messageId === op.message.messageId)) {
          op.revision = value.revision; op.message.sequence = (value.messages.at(-1)?.sequence || 0) + 1;
        }
      }
    } catch (e) { if (ticket === epoch) { history = undefined; error = e.message || '消息读取失败，未覆盖历史'; } }
    finally { if (ticket === epoch) { reading = false; emit(); } }
  }
  async function execute(id) {
    const state = draft(id), op = state.operation;
    if (!op || op.busy) return;
    const ticket = epoch, captured = store; op.busy = true; op.error = ''; emit();
    try {
      const saved = op.delivery ? await captured.deliver(op.delivery) : await captured.send(op.message, op.revision);
      if (ticket !== epoch) return;
      history = saved;
      if (!op.delivery && op.message.source === 'phone-manual' && state.edit === op.edit) { state.text = ''; state.quoteId = undefined; state.edit++; }
      if (op.delivery ? !op.delivery.incoming : op.message.source === 'phone-manual') state.replyAfter = Date.now() + 800;
      if (op.clearAttachment && state.attachment && state.attachment.edit === op.clearAttachment.edit) { state.attachment.amount = ''; state.attachment.note = ''; state.attachment.edit++; }
      if(op.clearNarration && state.attachment?.narrationEdit===op.clearNarration.edit){state.attachment.narrationText='';state.attachment.narrationPersistent=false;state.attachment.narrationEdit++;}
      state.operation = null;
      const incoming = op.delivery ? op.delivery.incoming : op.message.source === 'ai-reply';
      if (incoming) emit({ personId: id, arrivals: op.delivery?.messages ?? [op.message] });
      await syncPhoneChanges(win);
    } catch (e) { if (ticket === epoch) op.error = `${e.message || '保存未确认'}。可核对并重试，消息可能已写入。`; }
    finally { if (ticket === epoch) { op.busy = false; emit(); } }
  }
  function ensureMutable() {
    if (!history || reading) throw Error('请等待消息读取完成');
    if (change || [...drafts.values()].some(d => d.operation)) throw Error('请先处理未确认保存的消息或修改');
  }
  async function executeChange() {
    const op = change; if (!op || op.busy) return;
    const ticket = epoch, captured = store; op.busy = true; op.error = ''; emit();
    try {
      const saved = await captured.change(op.value); if (ticket !== epoch || change !== op) return;
      history = saved; const state = draft(op.value.personId); state.editing = undefined; change = undefined;
      await syncPhoneChanges(win);
    } catch (e) { if (ticket === epoch && change === op) op.error = `${e.message || '保存未确认'}。修改可能已写入，可核对并重试。`; }
    finally { if (ticket === epoch) { op.busy = false; emit(); } }
  }
  function mutate(id, kind, ids, text, expectedRevision, persistent) {
    ensureMutable();
    const value = createChange(history, id, kind, ids, text, persistent); if (expectedRevision !== undefined) value.expectedRevision = expectedRevision;
    change = { value, busy: false, error: '' }; void executeChange();
  }
  async function requestReply(id) {
    const state = draft(id);
    if (!history || reading || job || state.text.trim() || Date.now() < state.replyAfter) return;
    if (change || state.editing || state.quoteId) { state.aiError = '请先保存或取消编辑，并处理输入框中的引用'; onReplyState(undefined,state.aiError); emit(); return; }
    if ([...drafts.values()].some(d => d.operation)) { state.aiError = '还有未确认保存的消息，请先回到对应会话核对并重试'; onReplyState(undefined,state.aiError); emit(); return; }
    const ticket = epoch, captured = session, signal = sessionSignal;
    const controller = new AbortController(), task = { id, controller }; job = task; state.aiError = ''; onReplyState(() => { if (job === task) cancelReply(id); }); emit();
    const abort = () => controller.abort(); signal.addEventListener('abort', abort, { once: true });
    const current = () => ticket === epoch && job === task && !controller.signal.aborted;
    try {
      profiles.assertSession(captured, signal);
      const config = readConfig(win), presetState = readPresets(win, config), preset = selectedPreset(presetState.library), fresh = await profiles.load(signal);
      if (!current()) return;
      if (fresh.book.id !== captured.book.id || fresh.account !== captured.account) throw Error('存档身份已变化');
      const person = fresh.book.people.find(p => p.id === id && p.relation.friend && !p.deletedAt);
      if (!person) throw Error('对方不在当前存档好友中');
      const context = replyContext(win, fresh.book, person), initial = await store.read();
      if (!current()) return;
      const catalog = win.indexedDB ? await library.available(captured.book.id, id) : [];
      if (!current()) return;
      const prompt = assemblePhonePrompt(context, initial, id, config, catalog, preset);
      profiles.assertSession(captured, signal);
      if (!sameJson(replyContext(win, fresh.book, person), context)) throw Error('参考资料已变化，请重新请求回复');
      const log = {person: person.remark || person.name, time: Date.now(), state: '等待接口回复'};
      task.log = log;
      const text = await apiRequest(win, config, 'reply', prompt, controller.signal, update => {
        if (!current()) return;
        if (update.body) lastRequest = log;
        if (lastRequest !== log) return;
        Object.assign(log, update); emit();
      });
      log.state = '接口已回复';
      if (!current()) return;
      if(win.localStorage.getItem(PRESETS_KEY)!==presetState.raw)throw Error('聊天预设已变化，本次回复未保存，请重新请求');
      const currentConfig=readConfig(win);if(presetState.raw===null&&(currentConfig.prompt!==config.prompt||currentConfig.frontPrompt!==config.frontPrompt))throw Error('原有提示词已变化，本次回复未保存');
      const parsed = parseReply(text, catalog);
      profiles.assertSession(captured, signal);
      const latest = await profiles.load(signal); if (!current()) return;
      const now = latest.book.people.find(p => p.id === id && p.relation.friend && !p.deletedAt);
      if (!now || latest.book.id !== captured.book.id || latest.account !== captured.account || !sameJson(replyContext(win, latest.book, now), context)) throw Error('人物资料或当前人设已变化，本次回复已取消');
      const latestHistory = await store.read(); if (!current()) return;
      if (!sameJson(initial, latestHistory)) throw Error('请求期间手机消息已变化，本次回复未保存，请重新读取后再请求');
      history = latestHistory;
      if (parsed.settlements.length || parsed.messages.some(m => m.kind !== 'text') || parsed.messages.length !== 1) {
        const currentAssets = win.indexedDB ? await library.available(captured.book.id, id) : []; if (!current()) return;
        for (const m of parsed.messages) if (m.kind === 'sticker' && !currentAssets.some(a => a.id === m.sticker.assetId && a.allowedAI && !a.hidden && a.description === m.sticker.description)) throw Error('表情包授权或描述已变化，本次回复未保存');
        const delivery = createDelivery(history, id, parsed.messages, parsed.settlements, true);
        delivery.messages.forEach(m=>stampStoryTime(win,fresh.book,m));
        // Validate before showing a pending operation. Invalid AI output cannot poison retries.
        applyDelivery(history, delivery, await changeFingerprint(delivery)); if (!current()) return;
        state.operation = { delivery, message: delivery.messages[0], busy: false, error: '' };
      } else state.operation = { message: stampStoryTime(win,fresh.book,createReply(history.archiveId, id, parsed.messages[0].text, (history.messages.at(-1)?.sequence || 0) + 1)), revision: history.revision, busy: false, error: '' };
      if(win.localStorage.getItem(PRESETS_KEY)!==presetState.raw){state.operation=null;throw Error('聊天预设已变化，本次回复未保存，请重新请求');}
      job = undefined; onReplyState();
      await execute(id); // Saving retries reuse this reply, never call AI again.
    } catch (e) { if (current()) { state.aiError = e.message || '回复失败，请重试'; if (task.log) task.log.state = state.aiError; } }
    finally { signal.removeEventListener('abort', abort); if (job === task) { job = undefined; onReplyState(undefined,state.aiError); } if (ticket === epoch) emit(); }
  }
  function deliver(id, payloads, settlements = [], clearAttachment) {
    ensureMutable(); if (job) throw Error('请先停止正在生成的回复');
    const state = draft(id); if (state.editing) throw Error('请先处理文字编辑');
    const delivery = createDelivery(history, id, payloads, settlements);
    delivery.messages.forEach(m=>stampStoryTime(win,session.book,m));
    state.operation = { delivery, message: delivery.messages[0], clearAttachment, busy: false, error: '' }; void execute(id);return state.operation;
  }
  return {
    async bind(value, signal) {
      cancelReply(); lastRequest = undefined; epoch++; drafts.clear(); change = undefined; history = undefined; error = ''; reading = false; session = value; sessionSignal = signal;
      store = createMessageStore(win, profiles, value, signal); library = createStickerLibrary(win, value.account); await refresh();
    },
    lastRequest: () => lastRequest,
    clearRequest() { lastRequest = undefined; emit(); },
    history: () => history,
    status: () => ({ error, reading, generating: job?.id, change }), draft,
    requestReply, cancelReply, syncStory:()=>syncPhoneChanges(win), library: () => library, sessionSignal: () => sessionSignal,
    async stickerPeople(){const captured=session,signal=sessionSignal;profiles.assertSession(captured,signal);const fresh=await profiles.load(signal);profiles.assertSession(captured,signal);if(fresh.book.id!==captured.book.id)throw Error('存档已变化');return {archiveId:fresh.book.id,people:fresh.book.people.filter(p=>!p.deletedAt).map(p=>({id:p.id,name:p.remark||p.name}))};},
    async sendSticker(id, assetId, signal) { const state = draft(id); if (state.sendingSticker) return; state.sendingSticker = true;
      try { const ticket = epoch, captured = library; const asset = await captured.get(assetId); if (ticket !== epoch || signal?.aborted) return; if (!asset || asset.hidden) throw Error('找不到可用的表情包'); deliver(id, [stickerPayload(asset)]); }
      finally { state.sendingSticker = false; } },
    sendImage(id, description) { deliver(id, [{kind:'image',mediaText:description.trim()}]); },
    sendTransfer(id, amount, note) { const state = draft(id); deliver(id, [transferPayload(amount, note)], [], {edit: state.attachment?.edit}); },
    addNarration(id,text,persistent){const state=draft(id),op=deliver(id,[narrationPayload(text,persistent)]);op.clearNarration={edit:state.attachment?.narrationEdit};},
    settleTransfer(id, messageId, action) { deliver(id, [], [{messageId, action}]); },
    beginEdit(id, messageId) { ensureMutable(); const m = history.messages.find(m => m.messageId === messageId && m.conversationId === conversationId(id)); if (!m) throw Error('找不到原消息'); if (!['text','narration'].includes(kindOf(m))) throw Error('只能编辑文字和旁白'); draft(id).editing = { messageId, text: m.text, revision: history.revision,...(m.narration?{persistent:m.narration.persistent}:{}) }; emit(); },
    editScene(id,persistent){const state=draft(id);if(state.editing&&typeof state.editing.persistent==='boolean'&&!change)state.editing.persistent=persistent;},
    editInput(id, text) { const state = draft(id); if (state.editing && !change) state.editing.text = text; },
    cancelEdit(id) { if (change) return; draft(id).editing = undefined; emit(); },
    saveEdit(id) { const value = draft(id).editing; if (value) mutate(id, 'edit', [value.messageId], value.text, value.revision,value.persistent); },
    deleteMessages: (id, ids) => mutate(id, 'delete', ids),
    quote(id, messageId) { const state = draft(id); if (messageId && !history?.messages.some(m => m.messageId === messageId && m.conversationId === conversationId(id))) throw Error('找不到引用消息'); state.quoteId = messageId; state.edit++; emit(); },
    retryChange: executeChange,
    async endChange() { if (!change || change.busy) return; const ticket = epoch, op = change; await refresh(); if (ticket === epoch && change === op && history) { draft(op.value.personId).editing = undefined; change = undefined; emit(); } },
    input(id, text) { const state = draft(id); state.text = text; state.edit++; },
    submit(id) {
      const state = draft(id); if (!history || reading || state.operation || job || change || state.editing) return;
      const message = stampStoryTime(win,session.book,createMessage(history.archiveId, id, state.text, (history.messages.at(-1)?.sequence || 0) + 1));
      if (state.quoteId) message.replyTo = state.quoteId;
      state.operation = { message, revision: history.revision, edit: state.edit, busy: false, error: '' };
      void execute(id);
    },
    retry: id => execute(id), refresh: () => refresh(true),
    async endSend(id) { const state = draft(id), op = state.operation, ticket = epoch; if (!op || op.busy) return; await refresh(); if (ticket === epoch && state.operation === op && history) { state.operation = null; emit(); } },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    dirty: () => !!job || !!change || [...drafts.values()].some(d => d.text.length || d.operation || d.editing || d.quoteId || d.sendingSticker || d.attachment && (d.attachment.busy || d.attachment.imageDraft || d.attachment.narrationText || d.attachment.amount || d.attachment.note || d.attachment.urls || d.attachment.description || d.attachment.files?.length || Object.keys(d.attachment.assetEdits || {}).length || Object.keys(d.attachment.groupDrafts || {}).length || d.attachment.fileDescriptions?.length || d.attachment.newCategory)),
    reset() { cancelReply(); lastRequest = undefined; onReplyState(); epoch++; drafts.clear(); change = undefined; store = undefined; history = undefined; reading = false; error = ''; listeners.clear(); },
  };
}
