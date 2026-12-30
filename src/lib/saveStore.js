// Saves live in IndexedDB under a database unique to the game. localStorage is
// shared by every game on the same web address and fills up, so it is only read
// to move old saves over, and written only when the database fails.
import { setDefaultSaveStorage } from './saves.js';

const STORE = 'saves';
const withTimeout = (promise, ms) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('Save database did not answer')), ms))]);
const asPromise = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
const savedAt = raw => { try { return Date.parse(JSON.parse(raw).savedAt) || 0; } catch { return 0; } };

function openDb(idb, name) {
  const request = idb.open(name, 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE);
  return asPromise(request);
}

export async function openSaveStore(projectId, { idb = globalThis.indexedDB, local = safeLocal(), timeoutMs = 3000, onStatus = () => {} } = {}) {
  const prefix = `scemq-save:${projectId}:`;
  const cache = new Map();
  const name = `scemq-saves-${projectId}`;
  let db = null;
  const write = async (key, value) => {
    const attempt = async () => {
      if (!db) db = await openDb(idb, name);
      const tx = db.transaction(STORE, 'readwrite');
      const done = new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = tx.onerror = () => reject(tx.error); });
      if (value === null) tx.objectStore(STORE).delete(key); else tx.objectStore(STORE).put(value, key);
      await done;
    };
    try { await withTimeout(attempt(), timeoutMs); }
    catch { db = null; await withTimeout(attempt(), timeoutMs); }
  };
  try {
    db = await withTimeout(openDb(idb, name), timeoutMs);
    const store = db.transaction(STORE, 'readonly').objectStore(STORE);
    const [keys, values] = await withTimeout(Promise.all([asPromise(store.getAllKeys()), asPromise(store.getAll())]), timeoutMs);
    keys.forEach((key, i) => cache.set(key, values[i]));
  } catch { db = null; }
  const oldKeys = [];
  try { for (let i = 0; i < (local?.length || 0); i++) { const key = local.key(i); if (key?.startsWith(prefix)) oldKeys.push(key); } } catch { /* storage blocked */ }
  for (const key of oldKeys) {
    const raw = local.getItem(key);
    const newer = !cache.has(key) || savedAt(raw) > savedAt(cache.get(key));
    if (newer) cache.set(key, raw);
    if (!db) continue;
    // Drop the old copy only once the database has confirmed the write.
    try { if (newer) await write(key, raw); local.removeItem(key); } catch { /* keep the old copy */ }
  }
  let queue = Promise.resolve();
  const persist = (key, value) => {
    queue = queue.then(() => write(key, value)).then(() => { try { local?.removeItem(key); } catch { /* fine */ } onStatus(true); }).catch(() => {
      try { if (value === null) local.removeItem(key); else local.setItem(key, value); onStatus(true); } catch { onStatus(false); }
    });
    return queue;
  };
  const storage = {
    getItem: key => cache.get(key) ?? null,
    setItem: (key, value) => { cache.set(key, value); persist(key, value); },
    removeItem: key => { cache.delete(key); persist(key, null); },
    settled: () => queue
  };
  setDefaultSaveStorage(storage);
  return storage;
}

function safeLocal() { try { return globalThis.localStorage; } catch { return null; } }
