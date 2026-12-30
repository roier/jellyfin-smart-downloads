// Universal Storage Layer: OPFS (HTTPS) + IndexedDB Chunk Fallback (HTTP LAN)
export const DB_NAME = 'jf-smart-downloads-v1';
export const DB_VERSION = 2;
export const OPFS_ROOT_DIR = 'jf-smart-downloads';
export const DEFAULT_QUOTA_BYTES = 20 * 1024 * 1024 * 1024; // 20 GB
export const DEFAULT_CHUNK_BYTES = 6 * 1024 * 1024; // 6 MB

let dbPromise = null;

export function detectStorageCapabilities() {
  const ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
  const isSecure = typeof self !== 'undefined' && Boolean(self.isSecureContext);
  const hasOpfs = isSecure
    && typeof navigator !== 'undefined'
    && Boolean(navigator.storage)
    && typeof navigator.storage.getDirectory === 'function';
  const hasIdb = typeof indexedDB !== 'undefined';

  let browserName = 'Browser';
  if (/Edg\//.test(ua)) browserName = 'Edge';
  else if (/Chrome\//.test(ua) && !/Chromium\//.test(ua)) browserName = 'Chrome';
  else if (/Firefox\//.test(ua)) browserName = 'Firefox';
  else if (/Safari\//.test(ua)) browserName = 'Safari';

  const backend = hasOpfs ? 'opfs' : hasIdb ? 'idb' : 'none';
  return { browserName, isSecure, hasOpfs, hasIdb, backend };
}

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('downloads')) {
        const s = db.createObjectStore('downloads', { keyPath: 'id' });
        s.createIndex('seriesId', 'seriesId', { unique: false });
        s.createIndex('status', 'status', { unique: false });
      }
      if (!db.objectStoreNames.contains('rules')) {
        db.createObjectStore('rules', { keyPath: 'seriesId' });
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('pendingSync')) {
        db.createObjectStore('pendingSync', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('chunks')) {
        const c = db.createObjectStore('chunks', { keyPath: ['itemId', 'index'] });
        c.createIndex('byItem', 'itemId', { unique: false });
      }
      if (!db.objectStoreNames.contains('subFiles')) {
        const sf = db.createObjectStore('subFiles', { keyPath: ['itemId', 'fileName'] });
        sf.createIndex('byItem', 'itemId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function txStore(storeName, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = fn(store);
    let result;
    if (req && typeof req.onsuccess !== 'undefined') {
      req.onsuccess = () => {
        result = req.result;
      };
      req.onerror = () => reject(req.error);
    }
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// Downloads store
export const getAllDownloads = () => txStore('downloads', 'readonly', (s) => s.getAll());
export const getDownload = (id) => txStore('downloads', 'readonly', (s) => s.get(id));
export const putDownload = (rec) => txStore('downloads', 'readwrite', (s) => s.put(rec));
export const removeDownloadRecord = (id) => txStore('downloads', 'readwrite', (s) => s.delete(id));

// Smart Series rules store
export const getAllRules = () => txStore('rules', 'readonly', (s) => s.getAll());
export const getRule = (seriesId) => txStore('rules', 'readonly', (s) => s.get(seriesId));
export const putRule = (rule) => txStore('rules', 'readwrite', (s) => s.put(rule));
export const removeRule = (seriesId) => txStore('rules', 'readwrite', (s) => s.delete(seriesId));

// Settings store
export async function getSetting(key, fallback) {
  const row = await txStore('settings', 'readonly', (s) => s.get(key));
  return row && row.value !== undefined ? row.value : fallback;
}

export const setSetting = (key, value) =>
  txStore('settings', 'readwrite', (s) => s.put({ key, value }));

export async function getQuotaBytes(defaultBytes = DEFAULT_QUOTA_BYTES) {
  return getSetting('quotaBytes', defaultBytes);
}

// Pending offline sync
export const getPendingSyncs = () => txStore('pendingSync', 'readonly', (s) => s.getAll());
export const putPendingSync = (rec) => txStore('pendingSync', 'readwrite', (s) => s.put(rec));
export const removePendingSync = (id) => txStore('pendingSync', 'readwrite', (s) => s.delete(id));

// IndexedDB chunked video, audio & subtitle storage (HTTP LAN fallback)
export const putVideoChunk = (itemId, index, blob, size) =>
  txStore('chunks', 'readwrite', (s) => s.put({ itemId: String(itemId), index, blob, size }));

export const putSubtitleFileIdb = (itemId, fileName, text) =>
  txStore('subFiles', 'readwrite', (s) => s.put({ itemId: String(itemId), fileName, text }));

export const putCompatAudioIdb = (itemId, blob) =>
  txStore('subFiles', 'readwrite', (s) => s.put({ itemId: String(itemId), fileName: 'audio_compat.webm', blob }));

export async function getIdbChunkProgress(itemId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('chunks', 'readonly');
    const idx = tx.objectStore('chunks').index('byItem');
    const req = idx.openCursor(IDBKeyRange.only(String(itemId)));
    let nextIndex = 0;
    let totalBytes = 0;
    req.onsuccess = (e) => {
      const cursor = e.target.result;
      if (cursor) {
        const val = cursor.value;
        totalBytes += Number(val.size || (val.blob ? val.blob.size : 0));
        if (val.index >= nextIndex) nextIndex = val.index + 1;
        cursor.continue();
      } else {
        resolve({ nextIndex, totalBytes });
      }
    };
    req.onerror = () => reject(req.error);
  });
}

export async function deleteIdbItemFiles(itemId) {
  const db = await openDB();
  const id = String(itemId);
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['chunks', 'subFiles'], 'readwrite');
    tx.objectStore('chunks').delete(IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]));
    tx.objectStore('subFiles').delete(IDBKeyRange.bound([id, ''], [id, '\uffff']));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getIdbVideoBlob(itemId, mimeType) {
  const db = await openDB();
  const id = String(itemId);
  const rows = await new Promise((resolve, reject) => {
    const tx = db.transaction('chunks', 'readonly');
    const req = tx.objectStore('chunks').getAll(IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]));
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
  if (rows.length === 0) throw new Error('Local file not found in IndexedDB');
  rows.sort((a, b) => a.index - b.index);
  return new Blob(rows.map((r) => r.blob), { type: mimeType || 'video/mp4' });
}

export async function getIdbSubtitleText(itemId, fileName) {
  const row = await txStore('subFiles', 'readonly', (s) => s.get([String(itemId), fileName]));
  return row ? row.text : '';
}

// OPFS helpers (HTTPS)
export async function getOpfsBaseDir(create = true) {
  if (!navigator.storage || !navigator.storage.getDirectory) {
    throw new Error('OPFS unavailable in this browser context');
  }
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(OPFS_ROOT_DIR, { create });
}

export async function getItemOpfsDir(itemId, create = true) {
  const base = await getOpfsBaseDir(create);
  return base.getDirectoryHandle(String(itemId), { create });
}

export async function deleteItemFiles(itemId) {
  const caps = detectStorageCapabilities();
  if (caps.hasOpfs) {
    try {
      const base = await getOpfsBaseDir(false);
      await base.removeEntry(String(itemId), { recursive: true });
    } catch (err) {
      if (err && err.name !== 'NotFoundError') {
        console.warn('[SmartDownloads] Failed removing OPFS directory:', itemId, err);
      }
    }
  }
  if (caps.hasIdb) {
    try {
      await deleteIdbItemFiles(itemId);
    } catch (_) {}
  }
}

export async function getVideoBlob(rec) {
  const caps = detectStorageCapabilities();
  if (rec.storageBackend === 'idb' || !caps.hasOpfs) {
    return getIdbVideoBlob(rec.id, rec.mimeType);
  }
  const dir = await getItemOpfsDir(rec.id, false);
  const fh = await dir.getFileHandle('video', { create: false });
  const file = await fh.getFile();
  return rec.mimeType ? new Blob([file], { type: rec.mimeType }) : file;
}

export async function getSubtitleText(rec, fileName) {
  const caps = detectStorageCapabilities();
  if (rec.storageBackend === 'idb' || !caps.hasOpfs) {
    return getIdbSubtitleText(rec.id, fileName);
  }
  const dir = await getItemOpfsDir(rec.id, false);
  const fh = await dir.getFileHandle(fileName, { create: false });
  const file = await fh.getFile();
  return file.text();
}

export async function getCompatAudioBlob(rec) {
  const caps = detectStorageCapabilities();
  if (rec.storageBackend === 'idb' || !caps.hasOpfs) {
    const row = await txStore('subFiles', 'readonly', (s) => s.get([String(rec.id), 'audio_compat.webm']));
    return row && row.blob ? row.blob : null;
  }
  try {
    const dir = await getItemOpfsDir(rec.id, false);
    const fh = await dir.getFileHandle('audio_compat.webm', { create: false });
    const file = await fh.getFile();
    return new Blob([file], { type: 'audio/webm' });
  } catch (err) {
    if (err && err.name === 'NotFoundError') return null;
    throw err;
  }
}

export async function computeUsedBytes() {
  const caps = detectStorageCapabilities();
  let total = 0;

  if (caps.hasOpfs) {
    try {
      const base = await getOpfsBaseDir(false);
      for await (const [, entry] of base.entries()) {
        if (entry.kind === 'directory') {
          for await (const [, sub] of entry.entries()) {
            if (sub.kind === 'file') {
              const f = await sub.getFile();
              total += f.size;
            }
          }
        }
      }
    } catch (err) {
      if (err && err.name !== 'NotFoundError') {
        console.warn('[SmartDownloads] Could not compute OPFS size:', err);
      }
    }
  }

  if (caps.hasIdb) {
    try {
      const downloads = await getAllDownloads();
      for (const dl of downloads) {
        if (dl.storageBackend === 'idb' || !caps.hasOpfs) {
          total += Number(dl.downloadedBytes || 0);
        }
      }
    } catch (_) {}
  }

  return total;
}

export async function requestPersistentStorage() {
  try {
    if (navigator.storage && navigator.storage.persisted) {
      const already = await navigator.storage.persisted();
      if (already) return true;
      if (navigator.storage.persist) {
        return await navigator.storage.persist();
      }
    }
  } catch (_) {}
  return false;
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = n / 1024;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i += 1;
  }
  const decimals = val >= 100 ? 0 : val >= 10 ? 1 : 2;
  return `${val.toFixed(decimals)} ${units[i]}`;
}

export function formatSpeed(bps) {
  const n = Number(bps) || 0;
  if (n <= 0) return '';
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB/s`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB/s`;
}

export function formatEpCode(season, episode, lang = 'en') {
  const sPrefix = lang === 'es' ? 'T' : 'S';
  const s = season != null ? `${sPrefix}${season}` : '';
  const e = episode != null ? `E${String(episode).padStart(2, '0')}` : '';
  return [s, e].filter(Boolean).join(' ');
}

export function formatDurationTicks(ticks) {
  if (!ticks) return '';
  const totalMin = Math.round(ticks / 600000000);
  if (totalMin < 60) return `${totalMin} min`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}
