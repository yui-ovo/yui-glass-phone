import { generateQuote } from './quote-audio.js';

function database(win) {
  return new Promise((resolve, reject) => {
    const request = win.indexedDB.open('yui-glass-phone.quote-audio', 1);
    request.onupgradeneeded = () => {
      const entries = request.result.createObjectStore('entries', {keyPath:'key'});
      entries.createIndex('archive', 'archive');
      request.result.createObjectStore('recordings');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(Error('无法打开本机录音库，请检查存储权限。'));
  });
}

function transaction(db, stores, mode, action) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const result = action(tx);
    tx.oncomplete = () => resolve(result?.result);
    tx.onabort = tx.onerror = () => reject(tx.error || Error('录音库读写失败'));
  });
}

export function quoteKey(archive, speaker, line) {
  return JSON.stringify([archive, speaker, line]);
}

export function createQuoteLibrary(win) {
  let connection, player, primed = false, objectUrl, playback = 0, intent = 0, disposed = false;
  const jobs = new Map(), unsaved = new Map(), listeners = new Set();
  const db = () => connection ||= database(win).catch(error => {connection = undefined; throw error;});
  function stop() {
    playback++;
    if (player) {player.onended = player.onerror = null; player.pause(); player.removeAttribute('src');}
    if (objectUrl) {win.URL.revokeObjectURL(objectUrl); objectUrl = undefined;}
  }
  async function play(clips) {
    stop();
    const token = playback;
    player ||= new win.Audio();
    let next = 0;
    const advance = async () => {
      if (token !== playback) return;
      if (objectUrl) win.URL.revokeObjectURL(objectUrl);
      if (next === clips.length) {objectUrl = undefined; stop(); return;}
      objectUrl = win.URL.createObjectURL(clips[next++]);
      player.src = objectUrl;
      const speed = Number(win.SillyTavern?.getContext()?.extensionSettings?.tts?.playback_rate);
      if (speed > 0 && speed <= 4) player.playbackRate = speed;
      await player.play();
    };
    player.onended = () => {void advance().catch(stop);};
    player.onerror = stop;
    try {await advance();} catch {if (token === playback) stop(); throw Error('录音已保留，请再点播放。');}
  }
  async function save(database, entry, clips, replacing = false) {
    try {
      // WebKit can reject Blobs in IndexedDB. Store unchanged audio bytes and their MIME type.
      const parts = await Promise.all(clips.map(async blob => ({type:blob.type, bytes:await blob.arrayBuffer()})));
      await transaction(database, ['entries','recordings'], 'readwrite', tx => {
        const entries = tx.objectStore('entries');
        if (replacing && !entry.translation) {
          const read = entries.get(entry.key);
          read.onsuccess = () => entries.put({...entry, translation:read.result?.translation || ''});
        } else entries.put(entry);
        tx.objectStore('recordings').put(parts, entry.key);
      });
    } catch {
      if (replacing) throw Error('新录音未能保存，仍保留上一次的录音。');
      unsaved.set(entry.key, {entry, clips});
      throw Error('录音已生成，但设备未能保存。请释放空间后再点喇叭重试保存。');
    }
    unsaved.delete(entry.key);
    for (const notify of listeners) notify(entry);
  }
  async function getRecording(entry, options) {
    const database = await db();
    if (disposed || options.signal.aborted) throw Error('存档已切换');
    const pending = unsaved.get(entry.key);
    if (pending && !options.redo && !options.onlySaved) {
      await save(database, pending.entry, pending.clips);
      return {clips:pending.clips};
    }
    const cached = await transaction(database, ['recordings'], 'readonly', tx => tx.objectStore('recordings').get(entry.key));
    if (!options.redo && cached) return {clips:cached.map(part => new win.Blob([part.bytes], {type:part.type}))};
    if (options.onlySaved || (options.redo && !cached)) throw Error('找不到已保存的录音。');
    if (disposed || options.signal.aborted) throw Error('存档已切换');
    const result = await generateQuote(win, entry.speaker, entry.line);
    await save(database, {...entry, savedAt:Date.now()}, result.clips, options.redo);
    return result;
  }
  return {
    prime() {
      if (primed) return;
      player ||= new win.Audio();
      // Unlock this same media element within the iOS tap, before storage/network awaits.
      player.src = '/sounds/silence.mp3';
      primed = true;
      void player.play().catch(() => {primed = false;});
    },
    async list(archive) {
      return transaction(await db(), ['entries'], 'readonly', tx => tx.objectStore('entries').index('archive').getAll(archive));
    },
    async fillTranslations(updates) {
      if (!updates.size) return;
      await transaction(await db(), ['entries'], 'readwrite', tx => {
        const store = tx.objectStore('entries');
        for (const [key, translation] of updates) {
          const read = store.get(key);
          read.onsuccess = () => {
            if (read.result && !read.result.translation) store.put({...read.result, translation});
          };
        }
      });
    },
    subscribe(listener) {listeners.add(listener); return () => listeners.delete(listener);},
    async listen(archive, speaker, line, options) {
      const key = quoteKey(archive, speaker, line);
      if (jobs.has(key)) return jobs.get(key);
      const ticket = ++intent;
      if (objectUrl) stop();
      const operation = async () => {
        const {clips, hostPlayed} = await getRecording({key, archive, speaker, line, translation:options.translation || ''}, options);
        if (!disposed && !options.signal.aborted && ticket === intent && !hostPlayed) await play(clips);
      };
      const job = operation().finally(() => jobs.delete(key));
      jobs.set(key, job);
      return job;
    },
    stop() {intent++; stop();},
    dispose() {disposed = true; stop(); listeners.clear(); void connection?.then(database => database.close(), () => {});}
  };
}
