// MiniMax's built-in TT provider returns the generated audio response directly.
async function minimaxAudio(tts, speaker, line) {
  const settings = tts.MiniMax || {};
  const stored = settings.voiceMap;
  const voices = typeof stored === 'string'
    ? Object.fromEntries(stored.split(',').map(pair => pair.split(':').map(value => value.trim())).filter(pair => pair.length === 2))
    : stored || {};
  const key = tts.multi_voice_enabled ? speaker + ' ("Quotes")' : speaker;
  let voice = Object.hasOwn(voices, key) ? voices[key] : '[Default Voice]';
  if (voice === '[Default Voice]') voice = voices['[Default Voice]'];
  if (!voice || voice === 'disabled') throw Error('请先在 TT 的 TTS 面板为这个角色选择音色。');
  const { MiniMaxTtsProvider } = await import('/scripts/extensions/tts/minimax.js');
  const provider = new MiniMaxTtsProvider();
  // loadSettings also registers UI handlers and changes the host's controls.
  provider.settings = Object.fromEntries(Object.entries(provider.defaultSettings).map(([name, value]) =>
    [name, settings[name] ?? (value && typeof value === 'object' && 'default' in value ? value.default : value)]));
  if (provider.settings.format === 'pcm') throw Error('请在 TT 的 MiniMax 面板选择 MP3 或 WAV 以保存可播放的录音。');
  const id = voice === 'customVoice' ? voice : (await provider.getVoice(voice)).voice_id;
  const response = await provider.generateTts(line, id);
  if (!response.ok) throw Error('MiniMax 生成失败，请检查 TT 的语音设置。');
  const blob = await response.blob();
  if (!blob.size || !blob.type.startsWith('audio/')) throw Error('MiniMax 没有返回可保存的音频。');
  return { clips: [blob], hostPlayed: false };
}

// Other TT providers expose the actual playback bytes through their audio-ready event.
let capturing = false;
async function captureHostAudio(ctx, speaker, line) {
  const events = ctx.eventTypes, bus = ctx.eventSource, speak = ctx.SlashCommandParser?.commands?.speak;
  if (!events?.TTS_AUDIO_READY || !events.TTS_JOB_COMPLETE || !bus?.removeListener || !speak?.callback)
    throw Error('这个 TT 版本无法保存当前服务的录音。请更新 TT，或选择 MiniMax。');
  if (capturing) throw Error('上一句语音正在生成，请稍候。');
  capturing = true;
  const clips = [];
  let resolve, reject, timer;
  const done = new Promise((yes, no) => { resolve = yes; reject = no; });
  const matches = event => event.messageId == null && event.characterName === speaker;
  function ready(event) {
    if (!matches(event) || event.text.trim() !== line.trim()) return;
    if (!(event.audio instanceof Blob) || !event.audio.size) return reject(Error('当前语音服务没有返回可保存的音频文件。'));
    clips.push(event.audio);
  }
  function complete(event) { if (matches(event) && clips.length) resolve({ clips, hostPlayed: true }); }
  try {
    bus.on(events.TTS_AUDIO_READY, ready);
    bus.on(events.TTS_JOB_COMPLETE, complete);
    timer = setTimeout(() => reject(Error('未收到这句台词的录音，请查看 TT 的语音状态。')), 90000);
    return await Promise.race([done, Promise.resolve(speak.callback({voice:speaker}, line)).then(() => done)]);
  } finally {
    clearTimeout(timer);
    bus.removeListener(events.TTS_AUDIO_READY, ready);
    bus.removeListener(events.TTS_JOB_COMPLETE, complete);
    capturing = false;
  }
}

export async function generateQuote(win, speaker, line) {
  const ctx = win.SillyTavern?.getContext(), tts = ctx?.extensionSettings?.tts;
  if (!tts?.enabled) throw Error('请先在 TT 中启用 TTS 并配置角色音色。');
  if (tts.currentProvider === 'MiniMax') return minimaxAudio(tts, speaker, line);
  if (tts.currentProvider === 'System') throw Error('系统朗读没有可保存的音频文件，请在 TT 中选择 MiniMax 等语音服务。');
  return captureHostAudio(ctx, speaker, line);
}
