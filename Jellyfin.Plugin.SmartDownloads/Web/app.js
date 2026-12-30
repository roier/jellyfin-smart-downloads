// Jellyfin Smart Downloads — Agnostic Web Module (EN/ES i18n + OPFS/IDB + Smart Rules + Cinema OSD)
import {
  DEFAULT_CHUNK_BYTES,
  DEFAULT_QUOTA_BYTES,
  detectStorageCapabilities,
  getAllDownloads,
  putDownload,
  removeDownloadRecord,
  getAllRules,
  putRule,
  removeRule,
  getQuotaBytes,
  setSetting,
  getPendingSyncs,
  putPendingSync,
  removePendingSync,
  deleteItemFiles,
  getVideoBlob,
  getSubtitleText,
  getCompatAudioBlob,
  computeUsedBytes,
  requestPersistentStorage,
  formatBytes,
  formatSpeed,
  formatEpCode,
  formatDurationTicks
} from './db.js';
import { detectLanguage, getLang, t, formatEtaLocalized } from './i18n.js';

const MODULE_URL = new URL(import.meta.url);
const BASE_ASSETS_URL = new URL('./', MODULE_URL);
const PLUGIN_ROOT_URL = new URL('../', BASE_ASSETS_URL);
const WORKER_URL = new URL('./download-worker.js', BASE_ASSETS_URL).href;
const SW_URL = new URL('./sw.js', BASE_ASSETS_URL).href;
const SW_SCOPE = PLUGIN_ROOT_URL.pathname;
const RECONCILE_INTERVAL_MS = 15 * 60 * 1000;
const RADIAL_R = 17;
const RADIAL_CIRC = 2 * Math.PI * RADIAL_R;
const BROWSER_AUDIO_CODECS = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac', 'mp4a', 'pcm_s16le', 'pcm_f32le']);

const ICONS = {
  play: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
  pause: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>',
  trash: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>',
  close: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
  check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
  refresh: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>',
  bell: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>'
};

const caps = detectStorageCapabilities();

const state = {
  initialized: false,
  caps,
  serverConfig: {
    version: '1.0.0',
    defaultQuotaGb: 20,
    chunkSizeMb: 6,
    enableCompatAudio: true,
    defaultLanguage: 'auto'
  },
  downloads: new Map(),
  rules: new Map(),
  liveProgress: new Map(),
  itemCache: new Map(),
  activeDownloadId: null,
  scheduling: false,
  drawerOpen: false,
  quotaBytes: DEFAULT_QUOTA_BYTES,
  usedBytes: 0,
  isPersisted: false,
  reconciling: false,
  worker: null,
  swReg: null,
  currentDetailItem: null,
  smartPanelCollapsedIds: new Set(),
  player: {
    open: false,
    itemId: null,
    objectUrls: [],
    progressTimer: null,
    localSaveTimer: null,
    audioSyncTimer: null,
    idleTimer: null,
    hasCompatAudio: false,
    fetchingAudioId: null,
    volume: 1,
    muted: false,
    draggingScrub: false,
    markedWatched: false
  }
};

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function getApiInfo() {
  const client = window.ApiClient;
  if (!client) return null;
  const token = typeof client.accessToken === 'function' ? client.accessToken() : null;
  const userId = typeof client.getCurrentUserId === 'function' ? client.getCurrentUserId() : null;
  if (!token || !userId) return null;
  const serverBase = typeof client.serverAddress === 'function'
    ? client.serverAddress().replace(/\/$/, '')
    : window.location.origin.replace(/\/$/, '');
  const baseUrl = serverBase.startsWith(window.location.origin) ? serverBase : window.location.origin.replace(/\/$/, '');
  return { token, userId, baseUrl };
}

async function jfFetchJson(path, options = {}) {
  const api = getApiInfo();
  if (!api) throw new Error('Jellyfin session unavailable');
  const headers = Object.assign(
    { 'X-Emby-Token': api.token, 'Accept': 'application/json' },
    options.headers || {}
  );
  const res = await fetch(`${api.baseUrl}${path}`, Object.assign({}, options, { headers }));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (res.status === 204) return null;
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) return res.json();
  return null;
}

async function fetchItemDetails(itemId, force = false) {
  const cached = state.itemCache.get(itemId);
  if (!force && cached && Date.now() - cached.ts < 30000) return cached.data;
  const api = getApiInfo();
  if (!api) return null;
  const data = await jfFetchJson(`/Users/${encodeURIComponent(api.userId)}/Items/${encodeURIComponent(itemId)}`);
  state.itemCache.set(itemId, { data, ts: Date.now() });
  return data;
}

function extractSubtitleSpecs(item) {
  const ms = item && Array.isArray(item.MediaSources) ? item.MediaSources[0] : null;
  if (!ms || !Array.isArray(ms.MediaStreams)) return [];
  const textCodecs = new Set(['subrip', 'srt', 'ass', 'ssa', 'vtt', 'webvtt', 'mov_text', 'tx3g']);
  const candidates = ms.MediaStreams.filter((s) => {
    if (s.Type !== 'Subtitle') return false;
    if (s.IsTextSubtitleStream) return true;
    return textCodecs.has(String(s.Codec || '').toLowerCase());
  });
  const prefLang = getLang();
  const score = (s) => {
    const lang = String(s.Language || '').toLowerCase();
    const title = String(s.DisplayTitle || '').toLowerCase();
    let pts = 0;
    const isEs = lang.startsWith('es') || lang === 'spa' || title.includes('español') || title.includes('spanish');
    const isEn = lang.startsWith('en') || lang === 'eng' || title.includes('english') || title.includes('inglés');
    if (prefLang === 'es') {
      if (isEs) pts += 100;
      else if (isEn) pts += 70;
    } else {
      if (isEn) pts += 100;
      else if (isEs) pts += 70;
    }
    if (s.IsDefault) pts += 15;
    if (s.IsForced) pts -= 20;
    return pts;
  };
  candidates.sort((a, b) => score(b) - score(a));
  return candidates.slice(0, 6).map((s) => ({
    index: s.Index,
    language: s.Language || 'und',
    displayTitle: s.DisplayTitle || s.Language || `Track ${s.Index}`,
    isDefault: Boolean(s.IsDefault)
  }));
}

function extractPrimaryAudioSpec(item) {
  const ms = item && Array.isArray(item.MediaSources) ? item.MediaSources[0] : null;
  if (!ms || !Array.isArray(ms.MediaStreams)) {
    return { audioCodec: '', audioStreamIndex: 1, needsCompatAudio: false };
  }
  const audios = ms.MediaStreams.filter((s) => s.Type === 'Audio');
  if (audios.length === 0) {
    return { audioCodec: '', audioStreamIndex: 1, needsCompatAudio: false };
  }
  const primary = audios.find((s) => s.IsDefault) || audios[0];
  const codec = String(primary.Codec || '').toLowerCase();
  const needsCompat = Boolean(codec) && !BROWSER_AUDIO_CODECS.has(codec);
  return {
    audioCodec: codec,
    audioStreamIndex: primary.Index != null ? primary.Index : 1,
    needsCompatAudio: needsCompat
  };
}

function getPreferredMime(container) {
  const c = String(container || '').toLowerCase();
  if (c === 'mp4' || c === 'm4v' || c === 'mov') return 'video/mp4';
  if (c === 'webm') return 'video/webm';
  if (c === 'mkv' || c === 'matroska') return 'video/x-matroska';
  return 'video/mp4';
}

function displayLabelForDownload(rec) {
  if (rec.type === 'Episode') {
    const code = formatEpCode(rec.seasonNumber, rec.episodeNumber, getLang());
    const series = rec.seriesName ? `${rec.seriesName} ` : '';
    return `${series}${code}`.trim() || rec.name;
  }
  return rec.name;
}

// =========================================================================
// Toasts & System Notifications
// =========================================================================
function ensureToastStack() {
  let el = document.getElementById('jfsd-toast-stack');
  if (!el) {
    el = document.createElement('div');
    el.id = 'jfsd-toast-stack';
    el.className = 'jfsd-toast-stack';
    document.body.appendChild(el);
  }
  return el;
}

function showToast(message, variant = 'info') {
  const stack = ensureToastStack();
  const toast = document.createElement('div');
  toast.className = `jfsd-toast ${variant === 'warn' ? 'is-warn' : variant === 'success' ? 'is-success' : ''}`;
  toast.textContent = message;
  stack.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 180ms ease';
    setTimeout(() => toast.remove(), 200);
  }, 4200);
}

async function sendSystemNotification(title, body) {
  if (!state.caps.isSecure || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    if (state.swReg && state.swReg.showNotification) {
      await state.swReg.showNotification(title, { body, tag: 'jfsd-notification' });
    } else {
      new Notification(title, { body });
    }
  } catch (_) {}
}

// =========================================================================
// Service Worker & Web Worker Setup
// =========================================================================
async function registerScopedServiceWorker() {
  if (!state.caps.isSecure || !('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE });
    state.swReg = reg;
    if ('periodicSync' in reg) {
      try {
        const perm = await navigator.permissions.query({ name: 'periodic-background-sync' });
        if (perm.state === 'granted') {
          await reg.periodicSync.register('jfsd-reconcile', { minInterval: 60 * 60 * 1000 });
        }
      } catch (_) {}
    }
    navigator.serviceWorker.addEventListener('message', (event) => {
      const msg = event.data || {};
      if (msg.type === 'JFSD_OPEN_DRAWER') openDrawer();
      if (msg.type === 'JFSD_RECONCILE') reconcileSmartRules();
    });
  } catch (_) {}
}

function initDownloadWorker() {
  if (state.worker) return;
  const worker = new Worker(WORKER_URL, { type: 'module' });
  worker.onmessage = handleWorkerMessage;
  worker.onerror = (err) => console.error('[SmartDownloads] Worker error:', err);
  state.worker = worker;
}

async function handleWorkerMessage(e) {
  const msg = e.data || {};
  const rec = state.downloads.get(msg.itemId);
  if (!rec) return;

  if (msg.storageBackend) rec.storageBackend = msg.storageBackend;

  if (msg.type === 'PROGRESS') {
    const prevStatus = rec.status;
    rec.status = 'downloading';
    rec.downloadedBytes = msg.downloadedBytes;
    if (msg.totalBytes > 0) rec.totalBytes = msg.totalBytes;
    rec.updatedAt = Date.now();
    state.liveProgress.set(rec.id, {
      chunkIndex: msg.chunkIndex,
      totalChunks: msg.totalChunks,
      speedBps: msg.speedBps
    });
    if (!rec._lastDbSave || Date.now() - rec._lastDbSave > 3500) {
      rec._lastDbSave = Date.now();
      await saveDownloadRecord(rec);
    }
    if (prevStatus !== 'downloading') refreshAllUI();
    else refreshLiveProgressUI();
  } else if (msg.type === 'PAUSED') {
    rec.status = 'paused';
    rec.pausedReason = msg.reason || 'user';
    rec.downloadedBytes = msg.downloadedBytes;
    if (msg.totalBytes > 0) rec.totalBytes = msg.totalBytes;
    rec.updatedAt = Date.now();
    state.liveProgress.delete(rec.id);
    if (state.activeDownloadId === rec.id) state.activeDownloadId = null;
    await saveDownloadRecord(rec);
    await refreshStorageUsage();
    refreshAllUI();
    if (msg.reason === 'offline') {
      showToast(t('pausedOfflineToast', { label: displayLabelForDownload(rec) }), 'warn');
    } else {
      scheduleNextDownload();
    }
  } else if (msg.type === 'CANCELLED') {
    state.downloads.delete(rec.id);
    state.liveProgress.delete(rec.id);
    if (state.activeDownloadId === rec.id) state.activeDownloadId = null;
    await removeDownloadRecord(rec.id);
    await refreshStorageUsage();
    refreshAllUI();
    scheduleNextDownload();
  } else if (msg.type === 'AUDIO_PROGRESS') {
    const live = state.liveProgress.get(rec.id) || {};
    live.audioBytes = msg.bytes;
    state.liveProgress.set(rec.id, live);
    if (state.player.open && state.player.itemId === rec.id) {
      updatePlayerBanner(t('generatingAudio', { size: formatBytes(msg.bytes) }), false);
    }
    refreshLiveProgressUI();
  } else if (msg.type === 'AUDIO_READY') {
    rec.compatAudio = msg.compatAudio;
    rec.updatedAt = Date.now();
    await saveDownloadRecord(rec);
    await refreshStorageUsage();
    if (state.player.fetchingAudioId === rec.id) state.player.fetchingAudioId = null;
    if (state.player.open && state.player.itemId === rec.id) {
      await attachCompatAudioToOpenPlayer(rec);
      showToast(t('audioSyncedToast'), 'success');
    }
    refreshAllUI();
  } else if (msg.type === 'AUDIO_ERROR') {
    if (state.player.fetchingAudioId === rec.id) state.player.fetchingAudioId = null;
    if (state.player.open && state.player.itemId === rec.id) {
      updatePlayerBanner(t('audioFailedBanner', { error: msg.message || 'error' }), true);
    }
  } else if (msg.type === 'COMPLETED') {
    rec.status = 'completed';
    rec.downloadedBytes = msg.totalBytes;
    rec.totalBytes = msg.totalBytes;
    rec.subtitles = msg.subtitles || [];
    if (msg.compatAudio) rec.compatAudio = msg.compatAudio;
    rec.error = null;
    rec.pausedReason = null;
    rec.completedAt = Date.now();
    rec.updatedAt = Date.now();
    state.liveProgress.delete(rec.id);
    if (state.activeDownloadId === rec.id) state.activeDownloadId = null;
    await saveDownloadRecord(rec);
    await refreshStorageUsage();
    refreshAllUI();
    const label = displayLabelForDownload(rec);
    showToast(t('readyOfflineToast', { label }), 'success');
    sendSystemNotification(t('readyOfflineNotifTitle'), t('readyOfflineNotifBody', { label }));
    scheduleNextDownload();
  } else if (msg.type === 'ERROR') {
    rec.status = 'error';
    rec.downloadedBytes = msg.downloadedBytes;
    if (msg.totalBytes > 0) rec.totalBytes = msg.totalBytes;
    rec.error = msg.message || t('error');
    rec.updatedAt = Date.now();
    state.liveProgress.delete(rec.id);
    if (state.activeDownloadId === rec.id) state.activeDownloadId = null;
    await saveDownloadRecord(rec);
    await refreshStorageUsage();
    refreshAllUI();
    showToast(t('downloadErrorToast', { label: displayLabelForDownload(rec), error: rec.error }), 'warn');
    scheduleNextDownload();
  }
}

async function saveDownloadRecord(rec) {
  const clean = Object.assign({}, rec);
  delete clean._lastDbSave;
  await putDownload(clean);
}

// =========================================================================
// Queue & Storage Quota Management
// =========================================================================
async function refreshStorageUsage() {
  const serverDefaultBytes = (state.serverConfig.defaultQuotaGb || 20) * 1024 * 1024 * 1024;
  state.quotaBytes = await getQuotaBytes(serverDefaultBytes);
  state.usedBytes = await computeUsedBytes();
}

async function ensureQuotaForItem(item) {
  await refreshStorageUsage();
  const remaining = Math.max(0, (item.totalBytes || 0) - (item.downloadedBytes || 0));
  if (state.usedBytes + remaining <= state.quotaBytes) return true;

  const watchedCompleted = Array.from(state.downloads.values())
    .filter((d) => d.status === 'completed' && d.watched && d.id !== item.id)
    .sort((a, b) => (a.completedAt || 0) - (b.completedAt || 0));

  for (const old of watchedCompleted) {
    await deleteDownloadNow(old.id, true);
    await refreshStorageUsage();
    if (state.usedBytes + remaining <= state.quotaBytes) return true;
  }
  return false;
}

async function enqueueItem(itemData, source = 'manual') {
  if (state.caps.backend === 'none') {
    showToast(t('storageBlockedToast'), 'warn');
    return null;
  }
  if (!itemData || !itemData.Id) return null;
  const existing = state.downloads.get(itemData.Id);
  if (existing) {
    if (existing.status === 'paused' || existing.status === 'error') {
      return resumeDownload(existing.id);
    }
    return existing;
  }

  const ms = Array.isArray(itemData.MediaSources) ? itemData.MediaSources[0] : null;
  if (!ms) {
    showToast(t('noDownloadableFile'), 'warn');
    return null;
  }

  const audioSpec = extractPrimaryAudioSpec(itemData);
  const chunkSizeBytes = (state.serverConfig.chunkSizeMb || 6) * 1024 * 1024;
  const rec = {
    id: itemData.Id,
    type: itemData.Type === 'Episode' ? 'Episode' : 'Movie',
    name: itemData.Name || 'Untitled',
    seriesId: itemData.SeriesId || null,
    seriesName: itemData.SeriesName || null,
    seasonNumber: itemData.ParentIndexNumber != null ? itemData.ParentIndexNumber : null,
    episodeNumber: itemData.IndexNumber != null ? itemData.IndexNumber : null,
    runTimeTicks: itemData.RunTimeTicks || 0,
    mediaSourceId: ms.Id || itemData.Id,
    container: ms.Container || 'mp4',
    mimeType: getPreferredMime(ms.Container),
    audioCodec: audioSpec.audioCodec,
    audioStreamIndex: audioSpec.audioStreamIndex,
    needsCompatAudio: audioSpec.needsCompatAudio,
    compatAudio: null,
    storageBackend: state.caps.backend,
    status: 'queued',
    error: null,
    pausedReason: null,
    downloadedBytes: 0,
    totalBytes: Number(ms.Size) || 0,
    chunkSize: chunkSizeBytes || DEFAULT_CHUNK_BYTES,
    subtitleSpecs: extractSubtitleSpecs(itemData),
    subtitles: [],
    playbackPositionSec: itemData.UserData && itemData.UserData.PlaybackPositionTicks
      ? Math.floor(itemData.UserData.PlaybackPositionTicks / 10000000)
      : 0,
    addedAt: Date.now(),
    updatedAt: Date.now(),
    completedAt: null,
    source,
    watched: Boolean(itemData.UserData && itemData.UserData.Played)
  };

  state.downloads.set(rec.id, rec);
  await saveDownloadRecord(rec);
  refreshAllUI();
  scheduleNextDownload();
  return rec;
}

async function scheduleNextDownload() {
  if (state.caps.backend === 'none') return;
  if (state.activeDownloadId || state.scheduling) return;
  if (navigator.onLine === false) return;

  const api = getApiInfo();
  if (!api) return;

  state.scheduling = true;
  try {
    const queued = Array.from(state.downloads.values())
      .filter((d) => d.status === 'queued')
      .sort((a, b) => {
        if (a.source !== b.source) return a.source === 'manual' ? -1 : 1;
        return (a.addedAt || 0) - (b.addedAt || 0);
      });

    if (queued.length === 0) return;
    const next = queued[0];

    const hasSpace = await ensureQuotaForItem(next);
    if (!hasSpace) {
      const lim = formatBytes(state.quotaBytes);
      next.status = 'paused';
      next.pausedReason = 'quota';
      next.error = t('quotaReachedErr', { limit: lim });
      await saveDownloadRecord(next);
      refreshAllUI();
      showToast(t('quotaReachedToast', { limit: lim }), 'warn');
      return;
    }

    if (state.activeDownloadId) return;
    state.activeDownloadId = next.id;
    next.status = 'downloading';
    next.storageBackend = state.caps.backend;
    next.error = null;
    next.pausedReason = null;
    next.updatedAt = Date.now();
    await saveDownloadRecord(next);
    refreshAllUI();

    initDownloadWorker();
    state.worker.postMessage({
      type: 'START',
      payload: {
        item: next,
        baseUrl: api.baseUrl,
        token: api.token,
        chunkSize: next.chunkSize || DEFAULT_CHUNK_BYTES,
        enableCompatAudio: state.serverConfig.enableCompatAudio !== false
      }
    });
  } finally {
    state.scheduling = false;
  }
}

async function pauseDownload(itemId) {
  const rec = state.downloads.get(itemId);
  if (!rec) return;
  if (state.activeDownloadId === itemId && state.worker) {
    state.worker.postMessage({ type: 'PAUSE', itemId });
  } else if (rec.status === 'queued') {
    rec.status = 'paused';
    rec.pausedReason = 'user';
    await saveDownloadRecord(rec);
    refreshAllUI();
  }
}

async function resumeDownload(itemId) {
  const rec = state.downloads.get(itemId);
  if (!rec) return;
  rec.status = 'queued';
  rec.error = null;
  rec.pausedReason = null;
  rec.updatedAt = Date.now();
  await saveDownloadRecord(rec);
  refreshAllUI();
  scheduleNextDownload();
}

async function cancelDownload(itemId) {
  const rec = state.downloads.get(itemId);
  if (!rec) return;
  if (state.activeDownloadId === itemId && state.worker) {
    state.worker.postMessage({ type: 'CANCEL', itemId });
    return;
  }
  await deleteDownloadNow(itemId, false);
}

async function deleteDownloadNow(itemId, silent = false) {
  if (state.activeDownloadId === itemId && state.worker) {
    state.worker.postMessage({ type: 'CANCEL', itemId });
    return;
  }
  const rec = state.downloads.get(itemId);
  state.downloads.delete(itemId);
  state.liveProgress.delete(itemId);
  await deleteItemFiles(itemId);
  await removeDownloadRecord(itemId);
  await refreshStorageUsage();
  refreshAllUI();
  if (!silent && rec) {
    showToast(t('removedFromDevice', { label: displayLabelForDownload(rec) }));
  }
}

function animateAndDeleteDownload(itemId, wrapEl) {
  if (wrapEl) {
    wrapEl.classList.add('is-removing');
    setTimeout(() => deleteDownloadNow(itemId, false), 190);
  } else {
    deleteDownloadNow(itemId, false);
  }
}

// =========================================================================
// Smart Series Rules & Auto-Reconciler
// =========================================================================
async function saveSeriesRule(seriesId, seriesName, updates) {
  const existing = state.rules.get(seriesId) || {
    seriesId,
    seriesName: seriesName || 'Series',
    mediaType: 'Series',
    enabled: true,
    keepAhead: 2,
    deleteAfterWatched: true,
    autoDownloadNew: true,
    lastCheckedAt: 0,
    knownEpisodeIds: [],
    updatedAt: Date.now()
  };
  const next = Object.assign({}, existing, updates, {
    seriesId,
    seriesName: seriesName || existing.seriesName,
    mediaType: existing.mediaType || 'Series',
    updatedAt: Date.now()
  });
  state.rules.set(seriesId, next);
  state.smartPanelCollapsedIds.delete(seriesId);
  await putRule(next);
  refreshAllUI();
  if (next.enabled) {
    reconcileSmartRules({ singleSeriesId: seriesId });
  }
  return next;
}

async function disableSeriesRule(seriesId) {
  state.rules.delete(seriesId);
  state.smartPanelCollapsedIds.delete(seriesId);
  await removeRule(seriesId);
  refreshAllUI();
  showToast(t('smartDisabled'));
}

async function flushPendingSyncs() {
  if (navigator.onLine === false) return;
  const api = getApiInfo();
  if (!api) return;
  const pending = await getPendingSyncs();
  for (const job of pending) {
    try {
      if (job.kind === 'played') {
        await jfFetchJson(
          `/Users/${encodeURIComponent(api.userId)}/PlayedItems/${encodeURIComponent(job.itemId)}`,
          { method: 'POST' }
        );
      } else if (job.kind === 'progress') {
        await jfFetchJson('/Sessions/Playing/Progress', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(job.payload)
        });
      }
      await removePendingSync(job.id);
    } catch (_) {}
  }
}

async function reconcileSmartRules(opts = {}) {
  if (state.reconciling || navigator.onLine === false) return;
  const api = getApiInfo();
  if (!api) return;

  const targetRules = Array.from(state.rules.values()).filter((r) => {
    if (!r.enabled) return false;
    if (opts.singleSeriesId && r.seriesId !== opts.singleSeriesId) return false;
    return true;
  });

  if (targetRules.length === 0) return;
  state.reconciling = true;
  let queuedCount = 0;
  let cleanedCount = 0;
  let newEpisodesFound = 0;

  try {
    await flushPendingSyncs();

    for (const rule of targetRules) {
      let data;
      try {
        data = await jfFetchJson(
          `/Shows/${encodeURIComponent(rule.seriesId)}/Episodes?UserId=${encodeURIComponent(api.userId)}&Fields=MediaSources,UserData&IsMissing=false`
        );
      } catch (_) {
        continue;
      }

      const episodes = (data && Array.isArray(data.Items) ? data.Items : [])
        .filter((ep) => ep.LocationType !== 'Virtual' && Array.isArray(ep.MediaSources) && ep.MediaSources.length > 0)
        .sort((a, b) => {
          const sa = a.ParentIndexNumber != null ? a.ParentIndexNumber : 0;
          const sb = b.ParentIndexNumber != null ? b.ParentIndexNumber : 0;
          if (sa !== sb) return sa - sb;
          const ea = a.IndexNumber != null ? a.IndexNumber : 0;
          const eb = b.IndexNumber != null ? b.IndexNumber : 0;
          return ea - eb;
        });

      const epIds = episodes.map((ep) => ep.Id);
      const prevKnown = new Set(Array.isArray(rule.knownEpisodeIds) ? rule.knownEpisodeIds : []);
      const brandNew = prevKnown.size > 0
        ? episodes.filter((ep) => !prevKnown.has(ep.Id) && !(ep.UserData && ep.UserData.Played))
        : [];

      if (rule.deleteAfterWatched) {
        const epMap = new Map(episodes.map((ep) => [ep.Id, ep]));
        for (const dl of Array.from(state.downloads.values())) {
          if (dl.seriesId !== rule.seriesId || dl.status !== 'completed') continue;
          const remoteEp = epMap.get(dl.id);
          const isPlayed = dl.watched || (remoteEp && remoteEp.UserData && remoteEp.UserData.Played);
          if (isPlayed) {
            await deleteDownloadNow(dl.id, true);
            cleanedCount += 1;
          }
        }
      }

      let lastWatchedIdx = -1;
      episodes.forEach((ep, idx) => {
        const localDl = state.downloads.get(ep.Id);
        const isWatched = (ep.UserData && ep.UserData.Played) || (localDl && localDl.watched);
        if (isWatched) lastWatchedIdx = idx;
      });

      const upcomingUnwatched = [];
      for (let i = lastWatchedIdx + 1; i < episodes.length; i += 1) {
        const ep = episodes[i];
        const localDl = state.downloads.get(ep.Id);
        const isWatched = (ep.UserData && ep.UserData.Played) || (localDl && localDl.watched);
        if (!isWatched) upcomingUnwatched.push(ep);
        if (upcomingUnwatched.length >= (rule.keepAhead || 2)) break;
      }

      if (upcomingUnwatched.length === 0 && lastWatchedIdx === -1) {
        for (const ep of episodes) {
          upcomingUnwatched.push(ep);
          if (upcomingUnwatched.length >= (rule.keepAhead || 2)) break;
        }
      }

      const toQueue = new Map();
      for (const ep of upcomingUnwatched) toQueue.set(ep.Id, ep);

      if (rule.autoDownloadNew && brandNew.length > 0) {
        for (const ep of brandNew) {
          if (toQueue.size < (rule.keepAhead || 2) + 1) {
            toQueue.set(ep.Id, ep);
            newEpisodesFound += 1;
          }
        }
      }

      for (const ep of toQueue.values()) {
        const existing = state.downloads.get(ep.Id);
        if (!existing) {
          await enqueueItem(ep, 'smart');
          queuedCount += 1;
        } else if (existing.status === 'paused' && existing.pausedReason === 'offline') {
          await resumeDownload(ep.Id);
        }
      }

      rule.knownEpisodeIds = epIds;
      rule.lastCheckedAt = Date.now();
      await putRule(rule);
    }

    if (cleanedCount > 0 || queuedCount > 0 || newEpisodesFound > 0) {
      const parts = [];
      if (cleanedCount > 0) parts.push(cleanedCount === 1 ? t('watchedCleanedOne') : t('watchedCleanedMany', { count: cleanedCount }));
      if (queuedCount > 0) parts.push(queuedCount === 1 ? t('episodesQueuedOne') : t('episodesQueuedMany', { count: queuedCount }));
      showToast(t('smartUpdated', { summary: parts.join(', ') }), 'success');
      if (newEpisodesFound > 0) {
        sendSystemNotification(t('newEpNotifTitle'), t('newEpNotifBody'));
      }
    } else if (opts.manual) {
      showToast(t('smartUpToDate'));
    }
  } finally {
    state.reconciling = false;
    refreshAllUI();
  }
}

// =========================================================================
// Offline Cinema Player Overlay — Unified OSD + Integrated Volume
// =========================================================================
function formatClockTime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function applyPlayerVolume() {
  const overlay = document.getElementById('jfsd-player-overlay');
  if (!overlay) return;
  const video = overlay.querySelector('#jfsd-player-video');
  const audio = overlay.querySelector('#jfsd-player-audio');
  const slider = overlay.querySelector('#jfsd-vol-slider');
  const volIcon = overlay.querySelector('#jfsd-vol-icon');

  const vol = Math.max(0, Math.min(1, Number(state.player.volume)));
  const muted = Boolean(state.player.muted) || vol === 0;

  if (state.player.hasCompatAudio) {
    if (video) video.muted = true;
    if (audio) {
      audio.volume = vol;
      audio.muted = muted;
    }
  } else {
    if (audio) audio.muted = true;
    if (video) {
      video.volume = vol;
      video.muted = muted;
    }
  }

  const pct = muted ? 0 : Math.round(vol * 100);
  if (slider) {
    slider.value = String(muted ? 0 : vol);
    slider.style.setProperty('--vol-pct', `${pct}%`);
  }
  if (volIcon) {
    volIcon.className = `material-icons ${muted ? 'volume_off' : vol < 0.5 ? 'volume_down' : 'volume_up'}`;
  }
}

function showOsdFeedback(iconName) {
  const fb = document.getElementById('jfsd-player-feedback');
  const icon = document.getElementById('jfsd-player-feedback-icon');
  if (!fb || !icon) return;
  icon.className = `material-icons ${iconName}`;
  fb.classList.remove('is-pop');
  void fb.offsetWidth;
  fb.classList.add('is-pop');
}

function resetPlayerIdleTimer() {
  const overlay = document.getElementById('jfsd-player-overlay');
  const video = document.getElementById('jfsd-player-video');
  if (!overlay) return;
  overlay.classList.remove('is-idle');
  clearTimeout(state.player.idleTimer);
  if (!state.player.open) return;
  state.player.idleTimer = setTimeout(() => {
    const subSelect = document.getElementById('jfsd-player-subs');
    const subFocused = subSelect && document.activeElement === subSelect;
    const dockHover = overlay.querySelector('.jfsd-osd-dock:hover, .jfsd-player-top:hover');
    if (video && !video.paused && !state.player.draggingScrub && !subFocused && !dockHover) {
      overlay.classList.add('is-idle');
    }
  }, 2800);
}

function updatePlayerOsdTime() {
  const video = document.getElementById('jfsd-player-video');
  if (!video) return;
  const curEl = document.getElementById('jfsd-time-cur');
  const durEl = document.getElementById('jfsd-time-dur');
  const fill = document.getElementById('jfsd-scrub-fill');
  const thumb = document.getElementById('jfsd-scrub-thumb');
  const playIcon = document.getElementById('jfsd-osd-play-icon');
  const fsIcon = document.getElementById('jfsd-osd-fs-icon');

  const cur = video.currentTime || 0;
  const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
  const pct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;

  if (curEl) curEl.textContent = formatClockTime(cur);
  if (durEl) durEl.textContent = formatClockTime(dur);
  if (fill) fill.style.width = `${pct.toFixed(2)}%`;
  if (thumb) thumb.style.left = `${pct.toFixed(2)}%`;
  if (playIcon) playIcon.className = `material-icons ${video.paused ? 'play_arrow' : 'pause'}`;
  if (fsIcon) fsIcon.className = `material-icons ${document.fullscreenElement ? 'fullscreen_exit' : 'fullscreen'}`;
}

function togglePlayerPlayPause() {
  const video = document.getElementById('jfsd-player-video');
  if (!video) return;
  if (video.paused) {
    video.play().catch(() => {});
    showOsdFeedback('play_arrow');
  } else {
    video.pause();
    showOsdFeedback('pause');
  }
  resetPlayerIdleTimer();
}

function seekPlayerBy(deltaSec) {
  const video = document.getElementById('jfsd-player-video');
  if (!video || !Number.isFinite(video.duration)) return;
  video.currentTime = Math.max(0, Math.min(video.duration, (video.currentTime || 0) + deltaSec));
  showOsdFeedback(deltaSec < 0 ? 'replay_10' : 'forward_10');
  updatePlayerOsdTime();
  resetPlayerIdleTimer();
}

function togglePlayerFullscreen() {
  const overlay = document.getElementById('jfsd-player-overlay');
  if (!overlay) return;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else if (overlay.requestFullscreen) overlay.requestFullscreen().catch(() => {});
}

function ensurePlayerDOM() {
  let overlay = document.getElementById('jfsd-player-overlay');
  if (overlay) return overlay;

  overlay = document.createElement('div');
  overlay.id = 'jfsd-player-overlay';
  overlay.className = 'jfsd-player-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.innerHTML = `
    <div class="jfsd-player-stage" id="jfsd-player-stage">
      <video id="jfsd-player-video" class="jfsd-player-video" playsinline></video>
      <audio id="jfsd-player-audio" preload="auto"></audio>

      <div class="jfsd-player-feedback" id="jfsd-player-feedback" aria-hidden="true">
        <span class="material-icons play_arrow" id="jfsd-player-feedback-icon"></span>
      </div>

      <div class="jfsd-player-top">
        <div class="jfsd-player-left">
          <button type="button" class="jfsd-osd-btn" id="jfsd-player-back" title="${escapeHtml(t('back'))}" aria-label="${escapeHtml(t('back'))}">
            <span class="material-icons arrow_back" aria-hidden="true"></span>
          </button>
          <div class="jfsd-player-title" id="jfsd-player-title"></div>
          <span class="jfsd-pill jfsd-pill-ready" id="jfsd-player-badge">Local</span>
        </div>
        <div class="jfsd-player-right">
          <button type="button" class="jfsd-btn is-primary" id="jfsd-player-finish">
            <span class="jfsd-btn-content">${ICONS.check}<span>${escapeHtml(t('markWatchedExit'))}</span></span>
          </button>
        </div>
      </div>

      <div class="jfsd-player-banner" id="jfsd-player-banner">
        <span id="jfsd-player-banner-text"></span>
        <button type="button" class="jfsd-btn" id="jfsd-player-open-jf">${escapeHtml(t('openInJellyfin'))}</button>
      </div>

      <div class="jfsd-osd-bottom">
        <div class="jfsd-osd-dock">
          <div class="jfsd-scrub-row">
            <span class="jfsd-time-text jfsd-tabular" id="jfsd-time-cur">0:00</span>
            <div class="jfsd-scrub-wrap" id="jfsd-scrub-wrap" role="slider" aria-label="${escapeHtml(t('playbackProgress'))}" tabindex="0">
              <div class="jfsd-scrub-track">
                <div class="jfsd-scrub-fill" id="jfsd-scrub-fill"></div>
                <div class="jfsd-scrub-thumb" id="jfsd-scrub-thumb"></div>
              </div>
              <div class="jfsd-scrub-tip jfsd-tabular" id="jfsd-scrub-tip">0:00</div>
            </div>
            <span class="jfsd-time-text jfsd-tabular" id="jfsd-time-dur">0:00</span>
          </div>
          <div class="jfsd-osd-row">
            <div class="jfsd-osd-group">
              <button type="button" class="jfsd-osd-btn is-play" id="jfsd-osd-play" title="${escapeHtml(t('playOrPause'))}" aria-label="${escapeHtml(t('playOrPause'))}">
                <span class="material-icons play_arrow" id="jfsd-osd-play-icon" aria-hidden="true"></span>
              </button>
              <button type="button" class="jfsd-osd-btn" id="jfsd-osd-rew" title="${escapeHtml(t('rewind10'))}" aria-label="${escapeHtml(t('rewind10'))}">
                <span class="material-icons replay_10" aria-hidden="true"></span>
              </button>
              <button type="button" class="jfsd-osd-btn" id="jfsd-osd-fwd" title="${escapeHtml(t('forward10'))}" aria-label="${escapeHtml(t('forward10'))}">
                <span class="material-icons forward_10" aria-hidden="true"></span>
              </button>
              <div class="jfsd-vol-group">
                <button type="button" class="jfsd-osd-btn" id="jfsd-vol-btn" title="${escapeHtml(t('mute'))}" aria-label="${escapeHtml(t('mute'))}">
                  <span class="material-icons volume_up" id="jfsd-vol-icon" aria-hidden="true"></span>
                </button>
                <input type="range" class="jfsd-vol-slider" id="jfsd-vol-slider" min="0" max="1" step="0.02" value="1" aria-label="${escapeHtml(t('volume'))}" />
              </div>
            </div>
            <div class="jfsd-osd-group">
              <select id="jfsd-player-subs" name="subtitles" class="jfsd-sub-select" aria-label="${escapeHtml(t('subtitlesLabel'))}"></select>
              <button type="button" class="jfsd-osd-rate-btn jfsd-tabular" id="jfsd-osd-rate" title="${escapeHtml(t('playbackSpeed'))}" aria-label="${escapeHtml(t('playbackSpeed'))}">1x</button>
              <button type="button" class="jfsd-osd-btn" id="jfsd-osd-fs" title="${escapeHtml(t('fullscreen'))}" aria-label="${escapeHtml(t('fullscreen'))}">
                <span class="material-icons fullscreen" id="jfsd-osd-fs-icon" aria-hidden="true"></span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const video = overlay.querySelector('#jfsd-player-video');
  const audio = overlay.querySelector('#jfsd-player-audio');
  const subSelect = overlay.querySelector('#jfsd-player-subs');
  const volBtn = overlay.querySelector('#jfsd-vol-btn');
  const volSlider = overlay.querySelector('#jfsd-vol-slider');
  const scrubWrap = overlay.querySelector('#jfsd-scrub-wrap');
  const scrubTip = overlay.querySelector('#jfsd-scrub-tip');
  const rateBtn = overlay.querySelector('#jfsd-osd-rate');

  const rawVol = localStorage.getItem('jfsd_vol');
  if (rawVol !== null && rawVol !== '') {
    const savedVol = Number(rawVol);
    if (!Number.isNaN(savedVol) && savedVol >= 0 && savedVol <= 1) state.player.volume = savedVol;
  }

  overlay.addEventListener('mousemove', resetPlayerIdleTimer);
  overlay.addEventListener('pointerdown', resetPlayerIdleTimer);

  overlay.querySelector('#jfsd-player-back').addEventListener('click', () => closeOfflinePlayer(false));
  overlay.querySelector('#jfsd-player-finish').addEventListener('click', () => closeOfflinePlayer(true));
  overlay.querySelector('#jfsd-player-open-jf').addEventListener('click', () => {
    const id = state.player.itemId;
    closeOfflinePlayer(false);
    if (id) window.location.hash = `#/details?id=${encodeURIComponent(id)}`;
  });

  overlay.querySelector('#jfsd-osd-play').addEventListener('click', togglePlayerPlayPause);
  overlay.querySelector('#jfsd-osd-rew').addEventListener('click', () => seekPlayerBy(-10));
  overlay.querySelector('#jfsd-osd-fwd').addEventListener('click', () => seekPlayerBy(10));
  overlay.querySelector('#jfsd-osd-fs').addEventListener('click', togglePlayerFullscreen);

  const rates = [1, 1.25, 1.5, 2];
  rateBtn.addEventListener('click', () => {
    const idx = rates.indexOf(video.playbackRate);
    const next = rates[(idx + 1) % rates.length];
    video.playbackRate = next;
    if (state.player.hasCompatAudio) audio.playbackRate = next;
    rateBtn.textContent = `${next}x`;
  });

  video.addEventListener('click', togglePlayerPlayPause);
  video.addEventListener('dblclick', (e) => {
    e.preventDefault();
    togglePlayerFullscreen();
  });

  volSlider.addEventListener('input', () => {
    const v = Number(volSlider.value);
    state.player.volume = v;
    state.player.muted = v === 0;
    try { localStorage.setItem('jfsd_vol', String(v)); } catch (_) {}
    applyPlayerVolume();
  });

  volBtn.addEventListener('click', () => {
    if (state.player.muted || state.player.volume === 0) {
      state.player.muted = false;
      if (state.player.volume === 0) state.player.volume = 0.8;
    } else {
      state.player.muted = true;
    }
    applyPlayerVolume();
  });

  const calcScrubPos = (clientX) => {
    const rect = scrubWrap.getBoundingClientRect();
    const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    return { ratio, sec: ratio * dur };
  };

  scrubWrap.addEventListener('pointermove', (e) => {
    const { ratio, sec } = calcScrubPos(e.clientX);
    if (scrubTip) {
      scrubTip.style.left = `${(ratio * 100).toFixed(2)}%`;
      scrubTip.textContent = formatClockTime(sec);
    }
    if (state.player.draggingScrub && Number.isFinite(video.duration)) {
      video.currentTime = sec;
      updatePlayerOsdTime();
    }
  });

  scrubWrap.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    state.player.draggingScrub = true;
    scrubWrap.classList.add('is-dragging');
    scrubWrap.setPointerCapture(e.pointerId);
    const { sec } = calcScrubPos(e.clientX);
    if (Number.isFinite(video.duration)) {
      video.currentTime = sec;
      updatePlayerOsdTime();
    }
  });

  const endScrub = () => {
    if (!state.player.draggingScrub) return;
    state.player.draggingScrub = false;
    scrubWrap.classList.remove('is-dragging');
    resetPlayerIdleTimer();
  };
  scrubWrap.addEventListener('pointerup', endScrub);
  scrubWrap.addEventListener('pointercancel', endScrub);

  const syncAudioTime = () => {
    if (!state.player.hasCompatAudio || !audio.src) return;
    if (Math.abs(audio.currentTime - video.currentTime) > 0.16) {
      try { audio.currentTime = video.currentTime; } catch (_) {}
    }
  };

  video.addEventListener('timeupdate', updatePlayerOsdTime);
  video.addEventListener('loadedmetadata', updatePlayerOsdTime);
  video.addEventListener('play', () => {
    updatePlayerOsdTime();
    resetPlayerIdleTimer();
    if (!state.player.hasCompatAudio || !audio.src) return;
    syncAudioTime();
    audio.playbackRate = video.playbackRate || 1;
    audio.play().catch(() => {});
  });
  video.addEventListener('playing', () => {
    updatePlayerOsdTime();
    if (!state.player.hasCompatAudio || !audio.src) return;
    syncAudioTime();
    audio.playbackRate = video.playbackRate || 1;
    audio.play().catch(() => {});
  });
  video.addEventListener('pause', () => {
    updatePlayerOsdTime();
    overlay.classList.remove('is-idle');
    if (state.player.hasCompatAudio) audio.pause();
  });
  video.addEventListener('waiting', () => {
    if (state.player.hasCompatAudio) audio.pause();
  });
  video.addEventListener('seeking', () => {
    if (!state.player.hasCompatAudio || !audio.src) return;
    audio.pause();
    try { audio.currentTime = video.currentTime; } catch (_) {}
  });
  video.addEventListener('seeked', () => {
    updatePlayerOsdTime();
    if (!state.player.hasCompatAudio || !audio.src) return;
    try { audio.currentTime = video.currentTime; } catch (_) {}
    if (!video.paused) audio.play().catch(() => {});
  });
  video.addEventListener('ratechange', () => {
    if (state.player.hasCompatAudio) audio.playbackRate = video.playbackRate || 1;
  });
  document.addEventListener('fullscreenchange', updatePlayerOsdTime);

  subSelect.addEventListener('change', () => {
    const val = subSelect.value;
    for (let i = 0; i < video.textTracks.length; i += 1) {
      video.textTracks[i].mode = String(i) === val ? 'showing' : 'disabled';
    }
    subSelect.blur();
    resetPlayerIdleTimer();
  });

  video.addEventListener('error', () => updatePlayerBanner(t('codecUnsupported'), true));
  video.addEventListener('ended', () => {
    if (state.player.hasCompatAudio) audio.pause();
    closeOfflinePlayer(true);
  });

  return overlay;
}

function updatePlayerBanner(text, showOpenJf = false) {
  const banner = document.getElementById('jfsd-player-banner');
  const txtEl = document.getElementById('jfsd-player-banner-text');
  const openBtn = document.getElementById('jfsd-player-open-jf');
  if (!banner) return;
  if (!text) {
    banner.classList.remove('is-visible');
    return;
  }
  if (txtEl) txtEl.textContent = text;
  if (openBtn) openBtn.style.display = showOpenJf ? 'inline-flex' : 'none';
  banner.classList.add('is-visible');
}

async function attachCompatAudioToOpenPlayer(rec) {
  const overlay = document.getElementById('jfsd-player-overlay');
  if (!overlay) return false;
  const video = overlay.querySelector('#jfsd-player-video');
  const audio = overlay.querySelector('#jfsd-player-audio');
  const badgeEl = overlay.querySelector('#jfsd-player-badge');

  const audioBlob = await getCompatAudioBlob(rec);
  if (!audioBlob) return false;

  const audioUrl = URL.createObjectURL(audioBlob);
  state.player.objectUrls.push(audioUrl);
  state.player.hasCompatAudio = true;
  audio.src = audioUrl;
  applyPlayerVolume();
  if (badgeEl) badgeEl.textContent = rec.storageBackend === 'idb' ? 'IndexedDB + Opus' : 'OPFS + Opus';
  updatePlayerBanner('');

  const startSynced = () => {
    try { audio.currentTime = video.currentTime || 0; } catch (_) {}
    audio.playbackRate = video.playbackRate || 1;
    if (!video.paused) audio.play().catch(() => {});
  };
  if (audio.readyState >= 1) startSynced();
  else audio.addEventListener('loadedmetadata', startSynced, { once: true });

  return true;
}

function triggerCompatAudioRepair(rec) {
  if (!state.serverConfig.enableCompatAudio) return;
  if (state.player.fetchingAudioId === rec.id) return;
  const api = getApiInfo();
  if (!api || navigator.onLine === false) {
    updatePlayerBanner(t('audioOfflineBanner'), true);
    return;
  }
  state.player.fetchingAudioId = rec.id;
  updatePlayerBanner(t('audioFetchingBanner', { codec: String(rec.audioCodec || 'Dolby').toUpperCase() }), false);
  initDownloadWorker();
  state.worker.postMessage({
    type: 'FETCH_AUDIO',
    payload: { item: rec, baseUrl: api.baseUrl, token: api.token }
  });
}

async function syncPlaybackProgress(rec, positionSec, isPaused) {
  const payload = {
    ItemId: rec.id,
    MediaSourceId: rec.mediaSourceId || rec.id,
    PositionTicks: Math.floor(positionSec * 10000000),
    IsPaused: Boolean(isPaused),
    PlayMethod: 'DirectPlay'
  };
  if (navigator.onLine === false) {
    await putPendingSync({ id: `prog_${rec.id}`, kind: 'progress', itemId: rec.id, payload, ts: Date.now() });
    return;
  }
  try {
    await jfFetchJson('/Sessions/Playing/Progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  } catch (_) {
    await putPendingSync({ id: `prog_${rec.id}`, kind: 'progress', itemId: rec.id, payload, ts: Date.now() });
  }
}

async function markItemWatched(rec) {
  rec.watched = true;
  rec.playbackPositionSec = 0;
  await saveDownloadRecord(rec);

  const api = getApiInfo();
  if (navigator.onLine !== false && api) {
    try {
      await jfFetchJson(
        `/Users/${encodeURIComponent(api.userId)}/PlayedItems/${encodeURIComponent(rec.id)}`,
        { method: 'POST' }
      );
    } catch (_) {
      await putPendingSync({ id: `played_${rec.id}`, kind: 'played', itemId: rec.id, ts: Date.now() });
    }
  } else {
    await putPendingSync({ id: `played_${rec.id}`, kind: 'played', itemId: rec.id, ts: Date.now() });
  }

  if (rec.seriesId && state.rules.has(rec.seriesId)) {
    const rule = state.rules.get(rec.seriesId);
    if (rule && rule.enabled) {
      if (rule.deleteAfterWatched) {
        await deleteDownloadNow(rec.id, true);
        showToast(t('watchedFreed', { label: displayLabelForDownload(rec) }), 'success');
      }
      reconcileSmartRules({ singleSeriesId: rec.seriesId });
    }
  }
}

async function openOfflinePlayer(itemId) {
  const rec = state.downloads.get(itemId);
  if (!rec || rec.status !== 'completed') {
    showToast(t('notCompleteYet'), 'warn');
    return;
  }

  closeDrawer();
  const overlay = ensurePlayerDOM();
  const video = overlay.querySelector('#jfsd-player-video');
  const audio = overlay.querySelector('#jfsd-player-audio');
  const titleEl = overlay.querySelector('#jfsd-player-title');
  const badgeEl = overlay.querySelector('#jfsd-player-badge');
  const subSelect = overlay.querySelector('#jfsd-player-subs');
  const rateBtn = overlay.querySelector('#jfsd-osd-rate');

  updatePlayerBanner('');
  overlay.classList.remove('is-idle');
  state.player.hasCompatAudio = false;
  if (rateBtn) rateBtn.textContent = '1x';
  video.playbackRate = 1;
  titleEl.textContent = displayLabelForDownload(rec);
  if (badgeEl) badgeEl.textContent = rec.storageBackend === 'idb' ? 'IndexedDB' : 'OPFS';

  cleanupPlayerMedia(video, audio);
  applyPlayerVolume();

  try {
    const blob = await getVideoBlob(rec);
    const videoUrl = URL.createObjectURL(blob);
    state.player.objectUrls.push(videoUrl);
    video.src = videoUrl;

    const attached = await attachCompatAudioToOpenPlayer(rec);
    if (!attached) {
      if (rec.needsCompatAudio === undefined && navigator.onLine !== false) {
        try {
          const itemDetails = await fetchItemDetails(rec.id, true);
          if (itemDetails) {
            const spec = extractPrimaryAudioSpec(itemDetails);
            rec.audioCodec = spec.audioCodec;
            rec.audioStreamIndex = spec.audioStreamIndex;
            rec.needsCompatAudio = spec.needsCompatAudio;
            await saveDownloadRecord(rec);
          }
        } catch (_) {}
      }
      if (rec.needsCompatAudio) triggerCompatAudioRepair(rec);
    }

    subSelect.innerHTML = `<option value="off">${escapeHtml(t('noSubtitles'))}</option>`;
    const prefLang = getLang();
    const subs = Array.isArray(rec.subtitles) ? rec.subtitles : [];
    const loadedSubs = [];
    for (let i = 0; i < subs.length; i += 1) {
      const sub = subs[i];
      try {
        const vttText = await getSubtitleText(rec, sub.fileName);
        if (!vttText) continue;
        loadedSubs.push({ sub, vttText });
      } catch (_) {}
    }

    let defaultTrackIdx = -1;
    for (let i = 0; i < loadedSubs.length; i += 1) {
      const { sub } = loadedSubs[i];
      const l = String(sub.language || '').toLowerCase();
      const titleLower = String(sub.displayTitle || '').toLowerCase();
      const matchesPref = prefLang === 'es'
        ? (l.startsWith('es') || l === 'spa' || titleLower.includes('español') || titleLower.includes('spanish'))
        : (l.startsWith('en') || l === 'eng' || titleLower.includes('english'));
      if (defaultTrackIdx === -1 && matchesPref) defaultTrackIdx = i;
    }
    if (defaultTrackIdx === -1 && loadedSubs.length > 0) defaultTrackIdx = 0;

    for (let i = 0; i < loadedSubs.length; i += 1) {
      const { sub, vttText } = loadedSubs[i];
      const vttBlob = new Blob([vttText], { type: 'text/vtt;charset=utf-8' });
      const vttUrl = URL.createObjectURL(vttBlob);
      state.player.objectUrls.push(vttUrl);

      const track = document.createElement('track');
      track.kind = 'subtitles';
      track.label = sub.displayTitle || sub.language || `Track ${i + 1}`;
      track.srclang = sub.language || prefLang;
      track.src = vttUrl;
      track.default = i === defaultTrackIdx;
      video.appendChild(track);
      if (track.track) {
        track.track.mode = i === defaultTrackIdx ? 'showing' : 'disabled';
      }

      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = track.label;
      subSelect.appendChild(opt);

      const trackIdx = i;
      track.addEventListener('load', () => {
        if (track.track) {
          track.track.mode = subSelect.value === String(trackIdx) ? 'showing' : 'disabled';
        }
      });
    }
    subSelect.value = defaultTrackIdx >= 0 ? String(defaultTrackIdx) : 'off';

    state.player.open = true;
    state.player.itemId = itemId;
    state.player.markedWatched = false;
    overlay.classList.add('is-open');
    updateBodyScrollLock();
    applyPlayerVolume();
    resetPlayerIdleTimer();

    const onReady = () => {
      if (rec.playbackPositionSec > 5 && video.duration && rec.playbackPositionSec < video.duration * 0.94) {
        video.currentTime = rec.playbackPositionSec;
      }
      for (let i = 0; i < video.textTracks.length; i += 1) {
        video.textTracks[i].mode = i === defaultTrackIdx ? 'showing' : 'disabled';
      }
      if (defaultTrackIdx >= 0 && video.textTracks[defaultTrackIdx]) {
        subSelect.value = String(defaultTrackIdx);
      }
      video.play().catch(() => {});
    };
    if (video.readyState >= 1) onReady();
    else video.onloadedmetadata = onReady;

    state.player.audioSyncTimer = setInterval(() => {
      if (!state.player.open || !state.player.hasCompatAudio || !audio.src || video.paused) return;
      if (Math.abs(audio.currentTime - video.currentTime) > 0.22) {
        try { audio.currentTime = video.currentTime; } catch (_) {}
      }
    }, 400);

    state.player.localSaveTimer = setInterval(async () => {
      if (!state.player.open || !video.duration) return;
      rec.playbackPositionSec = Math.floor(video.currentTime || 0);
      await saveDownloadRecord(rec);
      if (!state.player.markedWatched && video.currentTime / video.duration >= 0.9) {
        state.player.markedWatched = true;
      }
    }, 5000);

    state.player.progressTimer = setInterval(() => {
      if (!state.player.open || !video.duration) return;
      syncPlaybackProgress(rec, video.currentTime || 0, video.paused);
    }, 30000);
  } catch (err) {
    console.error('[SmartDownloads] Error opening offline video:', err);
    showToast(t('cannotOpenLocal'), 'warn');
  }
}

function cleanupPlayerMedia(video, audio) {
  if (audio) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }
  if (video) {
    video.pause();
    video.removeAttribute('src');
    while (video.firstChild) video.removeChild(video.firstChild);
    video.load();
  }
  for (const url of state.player.objectUrls) {
    try { URL.revokeObjectURL(url); } catch (_) {}
  }
  state.player.objectUrls = [];
  state.player.hasCompatAudio = false;
}

async function closeOfflinePlayer(forceWatched) {
  if (!state.player.open) return;
  const overlay = document.getElementById('jfsd-player-overlay');
  const video = overlay ? overlay.querySelector('#jfsd-player-video') : null;
  const audio = overlay ? overlay.querySelector('#jfsd-player-audio') : null;
  const rec = state.downloads.get(state.player.itemId);

  clearInterval(state.player.localSaveTimer);
  clearInterval(state.player.progressTimer);
  clearInterval(state.player.audioSyncTimer);
  clearTimeout(state.player.idleTimer);
  state.player.localSaveTimer = null;
  state.player.progressTimer = null;
  state.player.audioSyncTimer = null;
  state.player.idleTimer = null;

  if (document.fullscreenElement === overlay) {
    document.exitFullscreen().catch(() => {});
  }

  const currentSec = video ? Math.floor(video.currentTime || 0) : 0;
  const duration = video && video.duration ? video.duration : 0;
  const reachedEnd = forceWatched || state.player.markedWatched || (duration > 0 && currentSec / duration >= 0.9);

  cleanupPlayerMedia(video, audio);
  state.player.open = false;
  state.player.itemId = null;
  if (overlay) overlay.classList.remove('is-open');
  updateBodyScrollLock();

  if (rec) {
    if (reachedEnd) {
      await markItemWatched(rec);
    } else if (currentSec > 5) {
      rec.playbackPositionSec = currentSec;
      await saveDownloadRecord(rec);
      syncPlaybackProgress(rec, currentSec, true);
    }
  }
  refreshAllUI();
}

// =========================================================================
// Slide-Over Downloads Drawer UI (Flicker-Free In-Place Reconciliation)
// =========================================================================
function ensureDrawerDOM() {
  if (document.getElementById('jfsd-drawer')) return;

  const backdrop = document.createElement('div');
  backdrop.id = 'jfsd-backdrop';
  backdrop.className = 'jfsd-backdrop';
  backdrop.addEventListener('click', closeDrawer);
  backdrop.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });
  backdrop.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });

  const drawer = document.createElement('aside');
  drawer.id = 'jfsd-drawer';
  drawer.className = 'jfsd-drawer';
  drawer.setAttribute('aria-label', t('downloadsTitle'));
  drawer.innerHTML = `
    <div class="jfsd-drawer-head">
      <h2>${escapeHtml(t('downloadsTitle'))}</h2>
      <button type="button" class="jfsd-close-btn" id="jfsd-drawer-close" aria-label="${escapeHtml(t('close'))}">${ICONS.close}</button>
    </div>
    <div class="jfsd-quota">
      <div class="jfsd-quota-row">
        <span>${escapeHtml(t('localStorage'))}</span>
        <span class="jfsd-tabular" id="jfsd-quota-text"></span>
      </div>
      <div class="jfsd-quota-track"><div class="jfsd-quota-fill" id="jfsd-quota-fill"></div></div>
      <div class="jfsd-quota-sub">
        <span id="jfsd-persist-text"></span>
        <div class="jfsd-quota-control">
          <label for="jfsd-quota-select">${escapeHtml(t('limit'))}</label>
          <select id="jfsd-quota-select" name="quota" class="jfsd-quota-select">
            <option value="10">10 GB</option>
            <option value="20">20 GB</option>
            <option value="40">40 GB</option>
            <option value="60">60 GB</option>
          </select>
        </div>
      </div>
      <div id="jfsd-cap-slot"></div>
    </div>
    <div class="jfsd-drawer-body" id="jfsd-drawer-body">
      <section id="jfsd-sec-active">
        <div class="jfsd-group-head"><span class="jfsd-group-title" id="jfsd-title-active"></span></div>
        <div id="jfsd-list-active"></div>
      </section>
      <section id="jfsd-sec-ready">
        <div class="jfsd-group-head"><span class="jfsd-group-title" id="jfsd-title-ready"></span></div>
        <div id="jfsd-list-ready"></div>
      </section>
      <section id="jfsd-sec-rules">
        <div class="jfsd-group-head"><span class="jfsd-group-title" id="jfsd-title-rules"></span></div>
        <div id="jfsd-list-rules"></div>
      </section>
    </div>
    <div class="jfsd-drawer-foot">
      <button type="button" class="jfsd-btn" id="jfsd-btn-reconcile"><span class="jfsd-btn-content">${ICONS.refresh}<span>${escapeHtml(t('checkRulesNow'))}</span></span></button>
      <button type="button" class="jfsd-btn" id="jfsd-btn-notify"><span class="jfsd-btn-content">${ICONS.bell}<span>${escapeHtml(t('enableAlerts'))}</span></span></button>
    </div>
  `;

  document.body.appendChild(backdrop);
  document.body.appendChild(drawer);

  drawer.querySelector('#jfsd-drawer-close').addEventListener('click', closeDrawer);
  drawer.querySelector('#jfsd-quota-select').addEventListener('change', async (e) => {
    const gb = Number(e.target.value) || 20;
    const bytes = gb * 1024 * 1024 * 1024;
    await setSetting('quotaBytes', bytes);
    state.quotaBytes = bytes;
    patchDrawerQuota();
    scheduleNextDownload();
  });
  drawer.querySelector('#jfsd-btn-reconcile').addEventListener('click', (e) => {
    const svg = e.currentTarget.querySelector('svg');
    if (svg) {
      svg.classList.remove('jfsd-spin');
      void svg.offsetWidth;
      svg.classList.add('jfsd-spin');
    }
    reconcileSmartRules({ manual: true });
  });
  drawer.querySelector('#jfsd-btn-notify').addEventListener('click', async () => {
    if (!state.caps.isSecure || typeof Notification === 'undefined') {
      showToast(t('alertsRequireHttps'), 'warn');
      return;
    }
    const perm = await Notification.requestPermission();
    showToast(perm === 'granted' ? t('alertsEnabled') : t('alertsDenied'), perm === 'granted' ? 'success' : 'warn');
    patchDrawerQuota();
  });
}

function updateBodyScrollLock() {
  const locked = Boolean(state.drawerOpen || state.player.open);
  document.documentElement.classList.toggle('jfsd-scroll-locked', locked);
  document.body.classList.toggle('jfsd-scroll-locked', locked);
}

function openDrawer() {
  ensureDrawerDOM();
  state.drawerOpen = true;
  document.getElementById('jfsd-backdrop').classList.add('is-open');
  document.getElementById('jfsd-drawer').classList.add('is-open');
  updateBodyScrollLock();
  refreshStorageUsage().then(() => renderDrawer());
}

function closeDrawer() {
  state.drawerOpen = false;
  const bd = document.getElementById('jfsd-backdrop');
  const dr = document.getElementById('jfsd-drawer');
  if (bd) bd.classList.remove('is-open');
  if (dr) dr.classList.remove('is-open');
  updateBodyScrollLock();
}

function formatActiveSectionTitle(n) {
  if (n === 0) return escapeHtml(t('activeTitleEmpty'));
  return `<span class="jfsd-group-count jfsd-tabular">${n}</span><span>${escapeHtml(t('activeTitle'))}</span>`;
}

function formatReadySectionTitle(n) {
  if (n === 0) return escapeHtml(t('readyTitleEmpty'));
  const label = n === 1 ? t('readyTitleOne') : t('readyTitleMany');
  return `<span class="jfsd-group-count jfsd-tabular">${n}</span><span>${escapeHtml(label)}</span>`;
}

function formatRulesSectionTitle(list) {
  const n = list.length;
  if (n === 0) return escapeHtml(t('rulesTitleEmpty'));
  const seriesCount = list.filter((r) => (r.mediaType || 'Series') === 'Series').length;
  const movieCount = list.filter((r) => r.mediaType === 'Movie').length;
  let key = 'rulesSeriesMany';
  if (seriesCount > 0 && movieCount > 0) key = 'rulesMixed';
  else if (movieCount > 0) key = movieCount === 1 ? 'rulesMovieOne' : 'rulesMovieMany';
  else key = seriesCount === 1 ? 'rulesSeriesOne' : 'rulesSeriesMany';
  return `<span class="jfsd-group-count jfsd-tabular">${n}</span><span>${escapeHtml(t(key))}</span>`;
}

function getLiveUsedBytes() {
  let live = 0;
  for (const dl of state.downloads.values()) live += Number(dl.downloadedBytes || 0);
  return Math.max(state.usedBytes, live);
}

function patchDrawerQuota() {
  if (!document.getElementById('jfsd-drawer')) return;
  const used = getLiveUsedBytes();
  const pct = state.quotaBytes > 0 ? Math.min(100, (used / state.quotaBytes) * 100) : 0;
  const qText = document.getElementById('jfsd-quota-text');
  const qFill = document.getElementById('jfsd-quota-fill');
  const qPersist = document.getElementById('jfsd-persist-text');
  const qSelect = document.getElementById('jfsd-quota-select');
  const capSlot = document.getElementById('jfsd-cap-slot');
  const notifyBtn = document.getElementById('jfsd-btn-notify');

  if (qText) qText.textContent = t('quotaOf', { used: formatBytes(used), total: formatBytes(state.quotaBytes) });
  if (qFill) {
    qFill.style.width = `${pct.toFixed(1)}%`;
    qFill.className = `jfsd-quota-fill ${pct >= 95 ? 'is-full' : pct >= 80 ? 'is-warn' : ''}`;
  }
  if (qPersist) {
    if (state.caps.backend === 'opfs') {
      qPersist.textContent = state.isPersisted ? t('engineOpfsPersistent') : t('engineOpfsActive');
    } else if (state.caps.backend === 'idb') {
      qPersist.textContent = t('engineIdbHttp');
    } else {
      qPersist.textContent = t('engineNone');
    }
  }
  if (qSelect) {
    const gb = Math.round(state.quotaBytes / (1024 * 1024 * 1024));
    if (['10', '20', '40', '60'].includes(String(gb)) && qSelect.value !== String(gb)) {
      qSelect.value = String(gb);
    }
  }
  if (capSlot && !capSlot.dataset.rendered) {
    capSlot.dataset.rendered = '1';
    if (!state.caps.isSecure && state.caps.backend === 'idb') {
      capSlot.innerHTML = `<div class="jfsd-cap-banner"><span>${escapeHtml(t('httpBanner'))}</span></div>`;
    } else if (state.caps.backend === 'none') {
      capSlot.innerHTML = `<div class="jfsd-cap-banner is-warn"><span>${escapeHtml(t('blockedBanner', { browser: state.caps.browserName }))}</span></div>`;
    } else {
      capSlot.innerHTML = '';
    }
  }
  if (notifyBtn) {
    notifyBtn.style.display = (state.caps.isSecure && typeof Notification !== 'undefined' && Notification.permission === 'default')
      ? 'inline-flex'
      : 'none';
  }
}

const drawerRenderSigs = { active: '', ready: '', rules: '' };

function renderDrawer() {
  if (!document.getElementById('jfsd-drawer')) return;
  patchDrawerQuota();

  const all = Array.from(state.downloads.values());
  const inProgress = all.filter((d) => ['downloading', 'paused', 'queued', 'error'].includes(d.status))
    .sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
  const completed = all.filter((d) => d.status === 'completed')
    .sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
  const rules = Array.from(state.rules.values()).filter((r) => r.enabled);

  const titleActive = document.getElementById('jfsd-title-active');
  const titleReady = document.getElementById('jfsd-title-ready');
  const titleRules = document.getElementById('jfsd-title-rules');
  if (titleActive) titleActive.innerHTML = formatActiveSectionTitle(inProgress.length);
  if (titleReady) titleReady.innerHTML = formatReadySectionTitle(completed.length);
  if (titleRules) titleRules.innerHTML = formatRulesSectionTitle(rules);

  const activeSig = inProgress.map((d) => d.id).join('|');
  const listActive = document.getElementById('jfsd-list-active');
  if (listActive && drawerRenderSigs.active !== activeSig) {
    drawerRenderSigs.active = activeSig;
    listActive.innerHTML = '';
    if (inProgress.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'jfsd-empty';
      empty.textContent = t('emptyActive');
      listActive.appendChild(empty);
    } else {
      for (const dl of inProgress) listActive.appendChild(buildActiveCard(dl));
    }
  }

  const readySig = completed.map((d) => `${d.id}:${(d.subtitles || []).length}`).join('|');
  const listReady = document.getElementById('jfsd-list-ready');
  if (listReady && drawerRenderSigs.ready !== readySig) {
    const hadPrev = drawerRenderSigs.ready !== '';
    drawerRenderSigs.ready = readySig;
    listReady.innerHTML = '';
    if (completed.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'jfsd-empty';
      empty.textContent = t('emptyReady');
      listReady.appendChild(empty);
    } else {
      completed.forEach((dl, idx) => {
        const card = buildCompletedCard(dl);
        if (hadPrev && idx === 0) card.classList.add('is-entering');
        listReady.appendChild(card);
      });
    }
  }

  const rulesSig = rules.map((r) => `${r.seriesId}:${r.keepAhead}:${r.deleteAfterWatched}:${r.autoDownloadNew}`).join('|');
  const listRules = document.getElementById('jfsd-list-rules');
  if (listRules && drawerRenderSigs.rules !== rulesSig) {
    drawerRenderSigs.rules = rulesSig;
    listRules.innerHTML = '';
    if (rules.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'jfsd-empty';
      empty.textContent = t('emptyRules');
      listRules.appendChild(empty);
    } else {
      for (const rule of rules) listRules.appendChild(buildRuleCard(rule));
    }
  }

  patchActiveCardsInPlace();
}

function patchActiveCardsInPlace() {
  const listActive = document.getElementById('jfsd-list-active');
  if (!listActive) return;

  for (const dl of state.downloads.values()) {
    if (!['downloading', 'paused', 'queued', 'error'].includes(dl.status)) continue;
    const card = listActive.querySelector(`.jfsd-item-wrap[data-id="${CSS.escape(dl.id)}"]`);
    if (!card) continue;

    const isDl = dl.status === 'downloading';
    const isPaused = dl.status === 'paused';
    const isErr = dl.status === 'error';
    const pct = dl.totalBytes > 0 ? Math.min(100, Math.round((dl.downloadedBytes / dl.totalBytes) * 100)) : 0;
    const live = state.liveProgress.get(dl.id);
    const speedBps = isDl && live ? live.speedBps : 0;

    const sizeEl = card.querySelector('[data-field="size"]');
    const speedEl = card.querySelector('[data-field="speed"]');
    const etaEl = card.querySelector('[data-field="eta"]');
    const errEl = card.querySelector('[data-field="error"]');
    const radial = card.querySelector('[data-field="radial"]');
    const radialFill = card.querySelector('[data-field="radialFill"]');
    const radialText = card.querySelector('[data-field="radialText"]');
    const toggleBtn = card.querySelector('[data-act="toggle"]');
    const toggleIcon = card.querySelector('[data-field="toggleIcon"]');
    const toggleLabel = card.querySelector('[data-field="toggleLabel"]');

    const sizeText = dl.totalBytes > 0
      ? t('quotaOf', { used: formatBytes(dl.downloadedBytes), total: formatBytes(dl.totalBytes) })
      : formatBytes(dl.downloadedBytes);
    if (sizeEl && sizeEl.textContent !== sizeText) sizeEl.textContent = sizeText;

    const rightStatus = isDl
      ? (live && live.audioBytes > 0
        ? t('stereoAudioProg', { size: formatBytes(live.audioBytes) })
        : (speedBps > 0 ? formatSpeed(speedBps) : t('connecting')))
      : isPaused
        ? t('paused')
        : isErr
          ? t('error')
          : t('queued');
    if (speedEl && speedEl.textContent !== rightStatus) speedEl.textContent = rightStatus;

    const etaText = isDl && !(live && live.audioBytes > 0) && speedBps > 0 && dl.totalBytes > dl.downloadedBytes
      ? formatEtaLocalized(dl.totalBytes - dl.downloadedBytes, speedBps)
      : '';
    if (etaEl && etaEl.textContent !== etaText) etaEl.textContent = etaText;

    if (errEl) {
      errEl.textContent = dl.error || '';
      errEl.style.display = dl.error ? 'block' : 'none';
    }

    if (radial) {
      const radialCls = `jfsd-radial jfsd-tabular ${isDl ? 'is-active' : isPaused ? 'is-paused' : isErr ? 'is-error' : 'is-queued'}`;
      if (radial.className !== radialCls) radial.className = radialCls;
      radial.setAttribute('aria-valuenow', String(pct));
    }
    if (radialFill) {
      const dashOffset = (RADIAL_CIRC * (1 - pct / 100)).toFixed(2);
      if (radialFill.getAttribute('stroke-dashoffset') !== dashOffset) {
        radialFill.setAttribute('stroke-dashoffset', dashOffset);
      }
    }
    if (radialText) {
      const pctLabel = `${pct}%`;
      if (radialText.textContent !== pctLabel) radialText.textContent = pctLabel;
    }

    if (toggleBtn && toggleIcon && toggleLabel) {
      const nextState = isDl ? 'downloading' : 'idle';
      if (toggleBtn.dataset.state !== nextState) {
        const hadPrev = Boolean(toggleBtn.dataset.state);
        toggleBtn.dataset.state = nextState;
        toggleBtn.classList.toggle('is-primary', !isDl);
        toggleIcon.innerHTML = isDl ? ICONS.pause : ICONS.play;
        toggleLabel.textContent = isDl ? t('pause') : t('resume');
        if (hadPrev) {
          toggleIcon.classList.remove('is-morph');
          void toggleIcon.offsetWidth;
          toggleIcon.classList.add('is-morph');
        }
      }
    }
  }
}

function buildActiveCard(dl) {
  const wrap = document.createElement('div');
  wrap.className = 'jfsd-item-wrap';
  wrap.dataset.id = dl.id;

  wrap.innerHTML = `
    <div class="jfsd-item-inner">
      <div class="jfsd-item">
        <div class="jfsd-item-top">
          <div class="jfsd-item-info">
            <div class="jfsd-item-name">${escapeHtml(displayLabelForDownload(dl))}</div>
            ${dl.type === 'Episode' && dl.name ? `<div class="jfsd-item-sub">${escapeHtml(dl.name)}</div>` : ''}
          </div>
          <div class="jfsd-radial jfsd-tabular" data-field="radial" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
            <svg class="jfsd-radial-svg" viewBox="0 0 40 40" aria-hidden="true">
              <circle class="jfsd-radial-bg" cx="20" cy="20" r="${RADIAL_R}" />
              <circle class="jfsd-radial-track" cx="20" cy="20" r="${RADIAL_R}" />
              <circle class="jfsd-radial-fill" data-field="radialFill" cx="20" cy="20" r="${RADIAL_R}" stroke-dasharray="${RADIAL_CIRC.toFixed(2)}" stroke-dashoffset="${RADIAL_CIRC.toFixed(2)}" />
            </svg>
            <span class="jfsd-radial-label" data-field="radialText">0%</span>
          </div>
        </div>
        <div class="jfsd-meta-line jfsd-tabular">
          <span data-field="size"></span>
          <span class="jfsd-meta-right">
            <span data-field="speed"></span>
            <span class="jfsd-eta" data-field="eta"></span>
          </span>
        </div>
        <div class="jfsd-item-error" data-field="error" style="display:none;"></div>
        <div class="jfsd-item-actions">
          <div class="jfsd-item-actions-left">
            <button type="button" class="jfsd-btn jfsd-btn-toggle-state" data-act="toggle">
              <span class="jfsd-btn-content">
                <span class="jfsd-icon-morph" data-field="toggleIcon"></span>
                <span data-field="toggleLabel"></span>
              </span>
            </button>
          </div>
          <div class="jfsd-item-actions-right">
            <button type="button" class="jfsd-btn is-danger" data-act="cancel"><span class="jfsd-btn-content">${ICONS.trash}<span>${escapeHtml(t('cancel'))}</span></span></button>
          </div>
        </div>
      </div>
    </div>
  `;

  wrap.querySelector('[data-act="toggle"]').addEventListener('click', () => {
    const cur = state.downloads.get(dl.id);
    if (!cur) return;
    if (cur.status === 'downloading') pauseDownload(dl.id);
    else resumeDownload(dl.id);
  });

  wrap.querySelector('[data-act="cancel"]').addEventListener('click', () => {
    wrap.classList.add('is-removing');
    setTimeout(() => cancelDownload(dl.id), 190);
  });

  return wrap;
}

function buildCompletedCard(dl) {
  const wrap = document.createElement('div');
  wrap.className = 'jfsd-item-wrap';
  wrap.dataset.id = dl.id;
  const subCount = Array.isArray(dl.subtitles) ? dl.subtitles.length : 0;
  const dur = formatDurationTicks(dl.runTimeTicks);
  const subLabel = subCount === 1 ? t('subtitlesOne') : subCount > 1 ? t('subtitlesMany', { count: subCount }) : '';

  wrap.innerHTML = `
    <div class="jfsd-item-inner">
      <div class="jfsd-item">
        <div class="jfsd-item-top">
          <div class="jfsd-item-info">
            <div class="jfsd-item-name">${escapeHtml(displayLabelForDownload(dl))}</div>
            ${dl.type === 'Episode' && dl.name ? `<div class="jfsd-item-sub">${escapeHtml(dl.name)}</div>` : ''}
            <div class="jfsd-item-meta jfsd-tabular">
              <span>${escapeHtml(formatBytes(dl.totalBytes))}</span>
              ${dur ? `<span>${escapeHtml(dur)}</span>` : ''}
              ${subLabel ? `<span>${escapeHtml(subLabel)}</span>` : ''}
            </div>
          </div>
          <span class="jfsd-pill jfsd-pill-ready">${ICONS.check}<span>${escapeHtml(t('ready'))}</span></span>
        </div>
        <div class="jfsd-item-actions">
          <div class="jfsd-item-actions-left">
            <button type="button" class="jfsd-btn is-primary" data-act="play"><span class="jfsd-btn-content">${ICONS.play}<span>${escapeHtml(t('play'))}</span></span></button>
          </div>
          <div class="jfsd-item-actions-right">
            <button type="button" class="jfsd-btn is-danger" data-act="delete"><span class="jfsd-btn-content">${ICONS.trash}<span>${escapeHtml(t('delete'))}</span></span></button>
          </div>
        </div>
      </div>
    </div>
  `;

  wrap.querySelector('[data-act="play"]').addEventListener('click', () => openOfflinePlayer(dl.id));
  wrap.querySelector('[data-act="delete"]').addEventListener('click', () => animateAndDeleteDownload(dl.id, wrap));
  return wrap;
}

function buildRuleCard(rule) {
  const wrap = document.createElement('div');
  wrap.className = 'jfsd-item-wrap';
  wrap.dataset.id = rule.seriesId;
  const tags = [
    `${t('keepAhead')} ${rule.keepAhead}`,
    rule.deleteAfterWatched ? t('deleteAfterWatched') : t('keepWatched'),
    rule.autoDownloadNew ? t('autoDownloadNew') : t('noAutoNew')
  ];

  wrap.innerHTML = `
    <div class="jfsd-item-inner">
      <div class="jfsd-item">
        <div class="jfsd-item-top">
          <div class="jfsd-item-info">
            <div class="jfsd-item-name">${escapeHtml(rule.seriesName)}</div>
            <div class="jfsd-item-meta">
              ${tags.map((tag) => `<span>${escapeHtml(tag)}</span>`).join('')}
            </div>
          </div>
          <div class="jfsd-rule-actions">
            <button type="button" class="jfsd-icon-action" data-act="check" title="${escapeHtml(t('checkNow'))}" aria-label="${escapeHtml(t('checkNow'))}">${ICONS.refresh}</button>
            <button type="button" class="jfsd-icon-action is-danger" data-act="off" title="${escapeHtml(t('disableSmartTip'))}" aria-label="${escapeHtml(t('disableSmartTip'))}">${ICONS.trash}</button>
          </div>
        </div>
      </div>
    </div>
  `;

  wrap.querySelector('[data-act="check"]').addEventListener('click', (e) => {
    const svg = e.currentTarget.querySelector('svg');
    if (svg) {
      svg.classList.remove('jfsd-spin');
      void svg.offsetWidth;
      svg.classList.add('jfsd-spin');
    }
    reconcileSmartRules({ singleSeriesId: rule.seriesId, manual: true });
  });
  wrap.querySelector('[data-act="off"]').addEventListener('click', () => {
    wrap.classList.add('is-removing');
    setTimeout(() => disableSeriesRule(rule.seriesId), 190);
  });
  return wrap;
}

// =========================================================================
// Native Jellyfin UI Integration (Header, Detail Icons, Series Smart Strip, Badges)
// =========================================================================
function ensureHeaderButton() {
  const headerRight = document.querySelector('.headerRight');
  if (!headerRight) return;

  let btn = document.getElementById('jfsd-header-btn');
  if (!btn) {
    btn = document.createElement('button');
    btn.id = 'jfsd-header-btn';
    btn.type = 'button';
    btn.setAttribute('is', 'emby-button');
    btn.className = 'headerButton headerButtonRight paper-icon-button-light jfsd-header-btn';
    btn.setAttribute('title', t('downloadsTooltip'));
    btn.setAttribute('aria-label', t('downloadsTooltip'));
    btn.innerHTML = `
      <span class="material-icons download" id="jfsd-header-icon" aria-hidden="true"></span>
      <span class="jfsd-count-badge jfsd-tabular" id="jfsd-header-count" style="display:none;">0</span>
      <span class="jfsd-header-prog" id="jfsd-header-prog" style="display:none;"><span id="jfsd-header-prog-fill" style="width:0%"></span></span>
    `;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (state.drawerOpen) closeDrawer();
      else openDrawer();
    });
    headerRight.insertBefore(btn, headerRight.firstChild);
  }
  updateHeaderButton();
}

function updateHeaderButton() {
  const btn = document.getElementById('jfsd-header-btn');
  if (!btn) return;

  const iconEl = document.getElementById('jfsd-header-icon');
  const countEl = document.getElementById('jfsd-header-count');
  const progWrap = document.getElementById('jfsd-header-prog');
  const progFill = document.getElementById('jfsd-header-prog-fill');

  const all = Array.from(state.downloads.values());
  const readyCount = all.filter((d) => d.status === 'completed').length;
  const active = all.find((d) => d.status === 'downloading');
  const badgeCount = all.length;

  let title = t('downloadsTooltip');
  if (active && active.totalBytes > 0) {
    const pct = Math.min(100, Math.round((active.downloadedBytes / active.totalBytes) * 100));
    if (iconEl && iconEl.className !== 'material-icons downloading') iconEl.className = 'material-icons downloading';
    if (progWrap) progWrap.style.display = 'block';
    if (progFill) progFill.style.width = `${pct}%`;
    title = t('downloadingTooltip', { label: displayLabelForDownload(active), pct });
  } else {
    if (iconEl && iconEl.className !== 'material-icons download') iconEl.className = 'material-icons download';
    if (progWrap) progWrap.style.display = 'none';
    if (progFill) progFill.style.width = '0%';
    if (readyCount > 0) title = t('downloadsReadyTooltip', { count: readyCount });
  }

  if (countEl) {
    if (badgeCount > 0) {
      countEl.style.display = 'inline-flex';
      const nextText = String(badgeCount);
      if (countEl.textContent !== nextText) {
        countEl.textContent = nextText;
        countEl.classList.remove('is-bump');
        void countEl.offsetWidth;
        countEl.classList.add('is-bump');
      }
    } else {
      countEl.style.display = 'none';
      countEl.textContent = '0';
    }
  }

  if (btn.getAttribute('title') !== title) {
    btn.setAttribute('title', title);
    btn.setAttribute('aria-label', title);
  }
}

function getCurrentRouteDetailId() {
  const hash = window.location.hash || '';
  if (!hash.includes('details')) return null;
  const m = hash.match(/[?&]id=([a-fA-F0-9-]+)/);
  return m ? m[1] : null;
}

function getVisibleDetailPage() {
  const pages = Array.from(document.querySelectorAll('#itemDetailPage, .itemDetailPage, [data-type="itemDetail"], .libraryPage'));
  for (const p of pages) {
    if (!p.classList.contains('hide') && p.offsetParent !== null) {
      if (p.querySelector('.mainDetailButtons')) return p;
    }
  }
  return document.querySelector('.mainDetailButtons') ? document : null;
}

async function syncDetailPageUI() {
  const itemId = getCurrentRouteDetailId();
  if (!itemId) {
    state.currentDetailItem = null;
    return;
  }

  const page = getVisibleDetailPage();
  if (!page) return;
  const buttonsBar = page.querySelector('.mainDetailButtons');
  if (!buttonsBar) return;

  let item = state.currentDetailItem;
  if (!item || item.Id !== itemId) {
    try {
      item = await fetchItemDetails(itemId);
      state.currentDetailItem = item;
    } catch (_) {
      return;
    }
  }
  if (!item) return;

  if (item.Type === 'Movie' || item.Type === 'Episode') {
    removeSeriesSmartPanel(page);
    renderItemDownloadButton(buttonsBar, item);
  } else if (item.Type === 'Series' || item.Type === 'Season') {
    const seriesId = item.Type === 'Series' ? item.Id : item.SeriesId;
    const seriesName = item.Type === 'Series' ? item.Name : (item.SeriesName || item.Name);
    if (seriesId) renderSeriesSmartButtonAndPanel(page, buttonsBar, seriesId, seriesName);
  }
  stampEpisodeListBadges(page);
}

function insertDetailIconButton(buttonsBar, btn) {
  const moreBtn = buttonsBar.querySelector('.btnMoreCommands');
  if (moreBtn && moreBtn.parentElement === buttonsBar) {
    buttonsBar.insertBefore(btn, moreBtn);
  } else {
    buttonsBar.appendChild(btn);
  }
}

function createNativeDetailButton(kind) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.setAttribute('is', 'emby-button');
  btn.className = 'button-flat detailButton emby-button jfsd-detail-btn';
  btn.dataset.jfsdKind = kind;
  return btn;
}

function renderItemDownloadButton(buttonsBar, item) {
  let btn = buttonsBar.querySelector('.jfsd-detail-btn[data-jfsd-kind="item"]');
  if (!btn) {
    const stale = buttonsBar.querySelector('.jfsd-detail-btn');
    if (stale) stale.remove();
    btn = createNativeDetailButton('item');
    insertDetailIconButton(buttonsBar, btn);
  }

  btn.dataset.jfsdItemId = item.Id;
  const dl = state.downloads.get(item.Id);
  const baseCls = 'button-flat detailButton emby-button jfsd-detail-btn';
  const statusKey = dl ? dl.status : 'none';
  const pct = dl && dl.totalBytes > 0 ? Math.round((dl.downloadedBytes / dl.totalBytes) * 100) : 0;

  const renderKey = `${item.Id}:${statusKey}`;
  if (btn.dataset.renderKey !== renderKey) {
    btn.dataset.renderKey = renderKey;
    if (!dl) {
      const ms = Array.isArray(item.MediaSources) ? item.MediaSources[0] : null;
      const sizeHint = ms && ms.Size ? ` ${formatBytes(ms.Size)}` : '';
      const tip = `${t('downloadOffline')}${sizeHint}`;
      btn.className = baseCls;
      btn.setAttribute('title', tip);
      btn.setAttribute('aria-label', tip);
      btn.innerHTML = '<div class="detailButton-content"><span class="material-icons detailButton-icon download" aria-hidden="true"></span></div>';
      btn.onclick = () => {
        enqueueItem(item, 'manual');
        showToast(t('addedToDownloads', { name: item.Name }));
      };
    } else if (dl.status === 'completed') {
      btn.className = `${baseCls} is-ready`;
      btn.setAttribute('title', t('playOffline'));
      btn.setAttribute('aria-label', t('playOffline'));
      btn.innerHTML = '<div class="detailButton-content"><span class="material-icons detailButton-icon download_done" aria-hidden="true"></span></div><span class="jfsd-corner-dot"></span>';
      btn.onclick = () => openOfflinePlayer(dl.id);
    } else if (dl.status === 'downloading') {
      btn.className = `${baseCls} is-on`;
      btn.innerHTML = '<div class="detailButton-content"><span class="material-icons detailButton-icon pause" aria-hidden="true"></span></div><span class="jfsd-detail-prog"><span data-field="detailProg" style="width:0%"></span></span>';
      btn.onclick = () => pauseDownload(dl.id);
    } else if (dl.status === 'paused' || dl.status === 'error') {
      btn.className = `${baseCls} is-paused`;
      btn.innerHTML = '<div class="detailButton-content"><span class="material-icons detailButton-icon play_arrow" aria-hidden="true"></span></div><span class="jfsd-detail-prog is-paused"><span data-field="detailProg" style="width:0%"></span></span>';
      btn.onclick = () => resumeDownload(dl.id);
    } else {
      btn.className = `${baseCls} is-on`;
      btn.setAttribute('title', t('queuedTip'));
      btn.setAttribute('aria-label', t('queued'));
      btn.innerHTML = '<div class="detailButton-content"><span class="material-icons detailButton-icon downloading" aria-hidden="true"></span></div>';
      btn.onclick = () => openDrawer();
    }
  }

  if (dl && (dl.status === 'downloading' || dl.status === 'paused' || dl.status === 'error')) {
    const fill = btn.querySelector('[data-field="detailProg"]');
    if (fill) fill.style.width = `${pct}%`;
    const tip = dl.status === 'downloading' ? t('downloadingPauseTip', { pct }) : t('pausedResumeTip', { pct });
    if (btn.getAttribute('title') !== tip) {
      btn.setAttribute('title', tip);
      btn.setAttribute('aria-label', tip);
    }
  }
}

function removeSeriesSmartPanel(page) {
  const existing = page.querySelector('.jfsd-smart-wrap');
  if (existing) existing.remove();
}

function renderSeriesSmartButtonAndPanel(page, buttonsBar, seriesId, seriesName) {
  const rule = state.rules.get(seriesId);
  const isOn = Boolean(rule && rule.enabled);

  let btn = buttonsBar.querySelector('.jfsd-detail-btn[data-jfsd-kind="series"]');
  if (!btn) {
    const stale = buttonsBar.querySelector('.jfsd-detail-btn');
    if (stale) stale.remove();
    btn = createNativeDetailButton('series');
    insertDetailIconButton(buttonsBar, btn);
  }

  const btnKey = `${seriesId}:${isOn}`;
  if (btn.dataset.renderKey !== btnKey) {
    btn.dataset.renderKey = btnKey;
    const tip = isOn ? t('smartOnTip') : t('smartOffTip');
    btn.className = `button-flat detailButton emby-button jfsd-detail-btn ${isOn ? 'is-on' : ''}`;
    btn.setAttribute('title', tip);
    btn.setAttribute('aria-label', tip);
    btn.innerHTML = `<div class="detailButton-content"><span class="material-icons detailButton-icon bolt" aria-hidden="true"></span></div>${isOn ? '<span class="jfsd-corner-dot"></span>' : ''}`;
    btn.onclick = async () => {
      if (!isOn) {
        await saveSeriesRule(seriesId, seriesName, { enabled: true });
        showToast(t('smartEnabledFor', { name: seriesName }), 'success');
      } else {
        if (state.smartPanelCollapsedIds.has(seriesId)) state.smartPanelCollapsedIds.delete(seriesId);
        else state.smartPanelCollapsedIds.add(seriesId);
        refreshAllUI();
      }
    };
  }

  const contentContainer = page.querySelector('.detailPagePrimaryContent')
    || page.querySelector('.detailPageContent')
    || buttonsBar.parentElement;
  if (!contentContainer) return;

  let wrap = page.querySelector('.jfsd-smart-wrap');
  if (wrap && wrap.parentElement !== contentContainer) {
    wrap.remove();
    wrap = null;
  }
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.className = 'jfsd-smart-wrap';
    wrap.innerHTML = '<div class="jfsd-smart-inner"><div class="jfsd-smart-panel"></div></div>';
    contentContainer.insertBefore(wrap, contentContainer.firstChild);
  }

  const isOpen = isOn && !state.smartPanelCollapsedIds.has(seriesId);
  wrap.classList.toggle('is-open', isOpen);
  if (!isOn) return;

  const panel = wrap.querySelector('.jfsd-smart-panel');
  const keepAhead = rule.keepAhead || 2;
  const delAfter = Boolean(rule.deleteAfterWatched);
  const autoNew = Boolean(rule.autoDownloadNew);
  const panelKey = `${seriesId}:${keepAhead}:${delAfter}:${autoNew}`;
  if (panel.dataset.renderKey === panelKey) return;
  panel.dataset.renderKey = panelKey;

  panel.innerHTML = `
    <div class="jfsd-smart-controls">
      <div class="jfsd-control-group">
        <span class="jfsd-control-label">${escapeHtml(t('keepAhead'))}</span>
        <div class="jfsd-segmented" role="group" aria-label="${escapeHtml(t('keepAhead'))}">
          ${[1, 2, 3].map((n) => `<button type="button" data-keep="${n}" class="${keepAhead === n ? 'is-active' : ''}">${n}</button>`).join('')}
        </div>
      </div>
      <div class="jfsd-control-group">
        <span class="jfsd-control-label">${escapeHtml(t('deleteAfterWatched'))}</span>
        <button type="button" class="jfsd-toggle ${delAfter ? 'is-on' : ''}" data-toggle="deleteAfterWatched" role="switch" aria-checked="${delAfter}"></button>
      </div>
      <div class="jfsd-control-group">
        <span class="jfsd-control-label">${escapeHtml(t('autoDownloadNew'))}</span>
        <button type="button" class="jfsd-toggle ${autoNew ? 'is-on' : ''}" data-toggle="autoDownloadNew" role="switch" aria-checked="${autoNew}"></button>
      </div>
    </div>
    <div class="jfsd-smart-summary">
      <button type="button" class="jfsd-btn" data-act="reconcile"><span class="jfsd-btn-content">${ICONS.refresh}<span>${escapeHtml(t('checkNow'))}</span></span></button>
      <button type="button" class="jfsd-btn is-danger" data-act="disable"><span class="jfsd-btn-content"><span>${escapeHtml(t('disable'))}</span></span></button>
    </div>
  `;

  panel.querySelectorAll('[data-keep]').forEach((b) => {
    b.addEventListener('click', () => saveSeriesRule(seriesId, seriesName, { keepAhead: Number(b.dataset.keep) }));
  });
  panel.querySelector('[data-toggle="deleteAfterWatched"]').addEventListener('click', () => {
    saveSeriesRule(seriesId, seriesName, { deleteAfterWatched: !delAfter });
  });
  panel.querySelector('[data-toggle="autoDownloadNew"]').addEventListener('click', () => {
    saveSeriesRule(seriesId, seriesName, { autoDownloadNew: !autoNew });
  });
  panel.querySelector('[data-act="reconcile"]').addEventListener('click', (e) => {
    const svg = e.currentTarget.querySelector('svg');
    if (svg) {
      svg.classList.remove('jfsd-spin');
      void svg.offsetWidth;
      svg.classList.add('jfsd-spin');
    }
    reconcileSmartRules({ singleSeriesId: seriesId, manual: true });
  });
  panel.querySelector('[data-act="disable"]').addEventListener('click', () => disableSeriesRule(seriesId));
}

function stampEpisodeListBadges(root) {
  const rows = root.querySelectorAll('.listItem[data-id], .card[data-id]');
  for (const row of rows) {
    const id = row.dataset.id;
    if (!id) continue;
    const dl = state.downloads.get(id);
    const existing = row.querySelector('.jfsd-ep-badge-btn');
    if (!dl) {
      if (existing) existing.remove();
      continue;
    }

    const host = row.querySelector('.listItemBodyText, .cardText-first') || row.querySelector('.listItemBody');
    if (!host) continue;

    let badge = existing;
    if (!badge) {
      badge = document.createElement('button');
      badge.type = 'button';
      badge.className = 'jfsd-pill jfsd-ep-badge-btn';
      host.appendChild(badge);
    }

    const pct = dl.totalBytes > 0 ? Math.round((dl.downloadedBytes / dl.totalBytes) * 100) : 0;
    let cls = 'jfsd-pill jfsd-pill-queued jfsd-ep-badge-btn';
    let label = t('epQueuedBadge');
    let handler = () => openDrawer();

    if (dl.status === 'completed') {
      cls = 'jfsd-pill jfsd-pill-ready jfsd-ep-badge-btn';
      label = t('epReadyBadge');
      handler = () => openOfflinePlayer(dl.id);
    } else if (dl.status === 'downloading') {
      cls = 'jfsd-pill jfsd-pill-downloading jfsd-ep-badge-btn jfsd-tabular';
      label = t('epDownloadingBadge', { pct });
    } else if (dl.status === 'paused') {
      cls = 'jfsd-pill jfsd-pill-paused jfsd-ep-badge-btn jfsd-tabular';
      label = t('epPausedBadge', { pct });
      handler = () => resumeDownload(dl.id);
    }

    if (badge.className !== cls) badge.className = cls;
    if (badge.textContent !== label) badge.textContent = label;
    badge.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      handler();
    };
  }
}

let refreshRaf = null;
function refreshAllUI() {
  if (refreshRaf) return;
  refreshRaf = requestAnimationFrame(() => {
    refreshRaf = null;
    ensureHeaderButton();
    if (state.drawerOpen) renderDrawer();
    syncDetailPageUI();
  });
}

let liveRaf = null;
function refreshLiveProgressUI() {
  if (liveRaf) return;
  liveRaf = requestAnimationFrame(() => {
    liveRaf = null;
    updateHeaderButton();
    if (state.drawerOpen) {
      patchDrawerQuota();
      patchActiveCardsInPlace();
    }
    const page = getVisibleDetailPage();
    if (page && state.currentDetailItem && (state.currentDetailItem.Type === 'Movie' || state.currentDetailItem.Type === 'Episode')) {
      const buttonsBar = page.querySelector('.mainDetailButtons');
      if (buttonsBar) renderItemDownloadButton(buttonsBar, state.currentDetailItem);
    }
    if (page) stampEpisodeListBadges(page);
  });
}

// =========================================================================
// Boot & Lifecycle
// =========================================================================
async function loadServerConfig() {
  try {
    const cfgUrl = new URL('./config', PLUGIN_ROOT_URL).href;
    const res = await fetch(cfgUrl, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      state.serverConfig = Object.assign(state.serverConfig, data);
    }
  } catch (_) {}
  detectLanguage(state.serverConfig.defaultLanguage || 'auto');
}

async function hydrateFromDB() {
  const defaultBytes = (state.serverConfig.defaultQuotaGb || 20) * 1024 * 1024 * 1024;
  const [downloads, rules, quotaBytes, usedBytes, isPersisted] = await Promise.all([
    getAllDownloads(),
    getAllRules(),
    getQuotaBytes(defaultBytes),
    computeUsedBytes(),
    requestPersistentStorage()
  ]);

  state.quotaBytes = quotaBytes;
  state.usedBytes = usedBytes;
  state.isPersisted = isPersisted;

  state.downloads.clear();
  for (const dl of downloads) {
    if (dl.status === 'downloading') {
      dl.status = 'paused';
      dl.pausedReason = 'offline';
      await putDownload(dl);
    }
    if (
      (dl.status === 'error' || dl.status === 'paused')
      && dl.error
      && (dl.error.includes('OPFS') || dl.error.includes('Access Handle') || dl.error.includes('createSyncAccessHandle'))
      && state.caps.backend !== 'none'
    ) {
      dl.status = 'queued';
      dl.error = null;
      dl.pausedReason = null;
      dl.storageBackend = state.caps.backend;
      await putDownload(dl);
    }
    state.downloads.set(dl.id, dl);
  }

  state.rules.clear();
  for (const rule of rules) state.rules.set(rule.seriesId, rule);
}

function attachGlobalListeners() {
  window.addEventListener('hashchange', () => {
    state.currentDetailItem = null;
    setTimeout(() => refreshAllUI(), 180);
  });
  window.addEventListener('popstate', () => {
    state.currentDetailItem = null;
    setTimeout(() => refreshAllUI(), 180);
  });

  window.addEventListener('keydown', (e) => {
    if (state.player.open) {
      const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
      if (e.key === 'Escape') {
        if (!document.fullscreenElement) closeOfflinePlayer(false);
        return;
      }
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
      if (e.key === ' ' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        togglePlayerPlayPause();
      } else if (e.key === 'ArrowLeft' || e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        seekPlayerBy(-10);
      } else if (e.key === 'ArrowRight' || e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        seekPlayerBy(10);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        state.player.muted = false;
        state.player.volume = Math.min(1, Number((state.player.volume + 0.1).toFixed(2)));
        try { localStorage.setItem('jfsd_vol', String(state.player.volume)); } catch (_) {}
        applyPlayerVolume();
        resetPlayerIdleTimer();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.player.volume = Math.max(0, Number((state.player.volume - 0.1).toFixed(2)));
        state.player.muted = state.player.volume === 0;
        try { localStorage.setItem('jfsd_vol', String(state.player.volume)); } catch (_) {}
        applyPlayerVolume();
        resetPlayerIdleTimer();
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        state.player.muted = !state.player.muted;
        applyPlayerVolume();
        resetPlayerIdleTimer();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        togglePlayerFullscreen();
      }
      return;
    }
    if (e.key === 'Escape' && state.drawerOpen) closeDrawer();
  });

  window.addEventListener('online', async () => {
    showToast(t('connectionRestored'), 'success');
    await flushPendingSyncs();
    for (const dl of state.downloads.values()) {
      if (dl.status === 'paused' && dl.pausedReason === 'offline') {
        dl.status = 'queued';
        dl.pausedReason = null;
        await saveDownloadRecord(dl);
      }
    }
    scheduleNextDownload();
    reconcileSmartRules();
  });

  window.addEventListener('offline', () => showToast(t('offlineNotice'), 'warn'));

  let obsTimer = null;
  const obs = new MutationObserver(() => {
    if (obsTimer) return;
    obsTimer = setTimeout(() => {
      obsTimer = null;
      ensureHeaderButton();
      if (getCurrentRouteDetailId()) syncDetailPageUI();
    }, 220);
  });
  obs.observe(document.body, { childList: true, subtree: true });
}

async function boot() {
  if (state.initialized) return;
  if (!getApiInfo()) {
    setTimeout(boot, 600);
    return;
  }
  state.initialized = true;

  await loadServerConfig();
  await hydrateFromDB();
  console.info(`[SmartDownloads] Active v${state.serverConfig.version} (${state.caps.backend}, lang=${getLang()})`);

  registerScopedServiceWorker();
  attachGlobalListeners();
  ensureHeaderButton();
  syncDetailPageUI();

  setTimeout(async () => {
    for (const dl of state.downloads.values()) {
      if (dl.status === 'paused' && dl.pausedReason === 'offline') {
        dl.status = 'queued';
        dl.pausedReason = null;
        await saveDownloadRecord(dl);
      }
    }
    scheduleNextDownload();
    reconcileSmartRules();
  }, 4000);

  setInterval(() => reconcileSmartRules(), RECONCILE_INTERVAL_MS);
}

boot();
