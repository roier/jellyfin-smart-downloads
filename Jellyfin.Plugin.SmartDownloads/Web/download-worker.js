// Dedicated Web Worker: Chunked HTTP Range Downloader (OPFS on HTTPS, IndexedDB on HTTP LAN)
import {
  DEFAULT_CHUNK_BYTES,
  detectStorageCapabilities,
  getItemOpfsDir,
  deleteItemFiles,
  putVideoChunk,
  putSubtitleFileIdb,
  putCompatAudioIdb,
  getIdbChunkProgress
} from './db.js';

let activeJob = null;
let activeJobPromise = Promise.resolve();

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function openSyncHandleWithRetry(fileHandle, maxRetries = 5) {
  let lastErr;
  for (let i = 0; i < maxRetries; i += 1) {
    try {
      return await fileHandle.createSyncAccessHandle();
    } catch (err) {
      lastErr = err;
      const isLockErr = err && (err.name === 'NoModificationAllowedError' || String(err.message || '').includes('Access Handle'));
      if (!isLockErr || i === maxRetries - 1) throw err;
      await sleep(220 * (i + 1));
    }
  }
  throw lastErr;
}

function parseContentRangeTotal(header) {
  if (!header) return 0;
  const m = header.match(/bytes\s+\d+-\d+\/(\d+)/i);
  return m ? Number(m[1]) : 0;
}

async function downloadSubtitles(item, baseUrl, token, backend, opfsDir) {
  const saved = [];
  const specs = Array.isArray(item.subtitleSpecs) ? item.subtitleSpecs : [];
  for (const sub of specs) {
    if (activeJob && (activeJob.pauseRequested || activeJob.cancelRequested)) break;
    const fileName = `sub_${sub.index}.vtt`;
    const url = `${baseUrl}/Videos/${encodeURIComponent(item.id)}/${encodeURIComponent(item.mediaSourceId)}/Subtitles/${sub.index}/0/Stream.vtt`;
    try {
      const res = await fetch(url, {
        headers: { 'X-Emby-Token': token },
        cache: 'no-store'
      });
      if (!res.ok) continue;

      if (backend === 'opfs' && opfsDir) {
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.byteLength === 0) continue;
        const fh = await opfsDir.getFileHandle(fileName, { create: true });
        const sync = await openSyncHandleWithRetry(fh);
        try {
          sync.truncate(0);
          sync.write(buf, { at: 0 });
          sync.flush();
        } finally {
          sync.close();
        }
      } else {
        const text = await res.text();
        if (!text) continue;
        await putSubtitleFileIdb(item.id, fileName, text);
      }

      saved.push({
        index: sub.index,
        language: sub.language || 'und',
        displayTitle: sub.displayTitle || sub.language || `Track ${sub.index}`,
        isDefault: Boolean(sub.isDefault),
        fileName
      });
    } catch (_) {
      // Non-fatal subtitle fetch error
    }
  }
  return saved;
}

async function downloadCompatAudio(item, baseUrl, token, backend, opfsDir, onBytes, jobRef = null) {
  if (!item.needsCompatAudio) return null;
  const audioIdx = item.audioStreamIndex != null ? item.audioStreamIndex : 1;
  const url = `${baseUrl}/Audio/${encodeURIComponent(item.id)}/stream.webm?AudioCodec=opus&AudioBitrate=128000&MaxAudioChannels=2&AudioStreamIndex=${encodeURIComponent(audioIdx)}&SubtitleMethod=Drop&TranscodingProtocol=http&Static=false`;

  const controller = new AbortController();
  if (jobRef) jobRef.controller = controller;

  let sync = null;
  let written = 0;
  try {
    const res = await fetch(url, {
      headers: { 'X-Emby-Token': token },
      signal: controller.signal,
      cache: 'no-store'
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const reader = res.body ? res.body.getReader() : null;
    if (backend === 'opfs' && opfsDir) {
      const fh = await opfsDir.getFileHandle('audio_compat.webm', { create: true });
      sync = await openSyncHandleWithRetry(fh);
      sync.truncate(0);
      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            sync.write(value, { at: written });
            written += value.byteLength;
            if (onBytes) onBytes(written);
          }
          if (jobRef && (jobRef.pauseRequested || jobRef.cancelRequested)) {
            try { await reader.cancel(); } catch (_) {}
            break;
          }
        }
      } else {
        const buf = new Uint8Array(await res.arrayBuffer());
        sync.write(buf, { at: 0 });
        written = buf.byteLength;
        if (onBytes) onBytes(written);
      }
      sync.flush();
      sync.close();
      sync = null;
    } else {
      const parts = [];
      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            parts.push(value);
            written += value.byteLength;
            if (onBytes) onBytes(written);
          }
          if (jobRef && (jobRef.pauseRequested || jobRef.cancelRequested)) {
            try { await reader.cancel(); } catch (_) {}
            break;
          }
        }
      } else {
        const buf = new Uint8Array(await res.arrayBuffer());
        parts.push(buf);
        written = buf.byteLength;
        if (onBytes) onBytes(written);
      }
      if (written > 0) {
        await putCompatAudioIdb(item.id, new Blob(parts, { type: 'audio/webm' }));
      }
    }

    if (written === 0) return null;
    return {
      fileName: 'audio_compat.webm',
      codec: 'opus',
      mimeType: 'audio/webm',
      size: written,
      audioStreamIndex: audioIdx
    };
  } catch (err) {
    if (sync) {
      try { sync.flush(); } catch (_) {}
      try { sync.close(); } catch (_) {}
    }
    return null;
  } finally {
    if (jobRef && jobRef.controller === controller) jobRef.controller = null;
  }
}

async function runCompatAudioOnly(payload) {
  const { item, baseUrl, token } = payload;
  const caps = detectStorageCapabilities();
  const backend = caps.hasOpfs ? 'opfs' : caps.hasIdb ? 'idb' : 'none';
  if (backend === 'none') {
    self.postMessage({ type: 'AUDIO_ERROR', itemId: item.id, message: 'Local storage unavailable' });
    return;
  }
  try {
    const opfsDir = backend === 'opfs' ? await getItemOpfsDir(item.id, true) : null;
    let lastSent = 0;
    const compatAudio = await downloadCompatAudio(
      Object.assign({}, item, { needsCompatAudio: true }),
      baseUrl,
      token,
      backend,
      opfsDir,
      (bytes) => {
        const now = performance.now();
        if (now - lastSent > 300) {
          lastSent = now;
          self.postMessage({ type: 'AUDIO_PROGRESS', itemId: item.id, bytes });
        }
      }
    );
    if (!compatAudio) {
      self.postMessage({ type: 'AUDIO_ERROR', itemId: item.id, message: 'Could not generate stereo audio' });
      return;
    }
    self.postMessage({ type: 'AUDIO_READY', itemId: item.id, compatAudio });
  } catch (err) {
    self.postMessage({
      type: 'AUDIO_ERROR',
      itemId: item.id,
      message: err && err.message ? err.message : 'Audio transcode error'
    });
  }
}

async function runDownload(payload) {
  const { item, baseUrl, token, enableCompatAudio = true } = payload;
  const chunkSize = payload.chunkSize || DEFAULT_CHUNK_BYTES;
  const itemId = item.id;
  const caps = detectStorageCapabilities();
  const backend = caps.hasOpfs ? 'opfs' : caps.hasIdb ? 'idb' : 'none';

  if (backend === 'none') {
    self.postMessage({
      type: 'ERROR',
      itemId,
      downloadedBytes: 0,
      totalBytes: Number(item.totalBytes) || 0,
      message: 'Local storage blocked in this browser tab'
    });
    return;
  }

  const job = {
    itemId,
    controller: null,
    pauseRequested: false,
    cancelRequested: false
  };
  activeJob = job;

  let opfsDir = null;
  let syncHandle = null;
  let offset = 0;
  let idbChunkIndex = 0;
  let totalBytes = Number(item.totalBytes) || 0;

  try {
    if (backend === 'opfs') {
      opfsDir = await getItemOpfsDir(itemId, true);
      const videoHandle = await opfsDir.getFileHandle('video', { create: true });
      syncHandle = await openSyncHandleWithRetry(videoHandle);
      const diskSize = syncHandle.getSize();
      offset = diskSize;
      if (totalBytes > 0 && offset > totalBytes) {
        syncHandle.truncate(0);
        offset = 0;
      }
    } else {
      const prog = await getIdbChunkProgress(itemId);
      offset = prog.totalBytes;
      idbChunkIndex = prog.nextIndex;
      if (totalBytes > 0 && offset > totalBytes) {
        await deleteItemFiles(itemId);
        offset = 0;
        idbChunkIndex = 0;
      }
    }

    const downloadUrl = `${baseUrl}/Items/${encodeURIComponent(itemId)}/Download`;
    let lastReportAt = 0;
    let speedWindowBytes = 0;
    let speedWindowStart = performance.now();
    let currentSpeedBps = 0;

    const reportProgress = (liveOffset, force = false) => {
      const now = performance.now();
      const dt = (now - speedWindowStart) / 1000;
      if (dt >= 0.45) {
        const instantSpeed = speedWindowBytes / dt;
        currentSpeedBps = currentSpeedBps > 0
          ? currentSpeedBps * 0.72 + instantSpeed * 0.28
          : instantSpeed;
        speedWindowBytes = 0;
        speedWindowStart = now;
      }
      if (!force && now - lastReportAt < 280) return;
      lastReportAt = now;
      const totalChunks = totalBytes > 0 ? Math.max(1, Math.ceil(totalBytes / chunkSize)) : 1;
      const chunkIndex = Math.min(totalChunks, Math.floor(liveOffset / chunkSize) + 1);
      self.postMessage({
        type: 'PROGRESS',
        itemId,
        storageBackend: backend,
        downloadedBytes: liveOffset,
        totalBytes,
        chunkIndex,
        totalChunks,
        speedBps: currentSpeedBps
      });
    };

    reportProgress(offset, true);

    while (totalBytes === 0 || offset < totalBytes) {
      if (job.cancelRequested || job.pauseRequested) break;

      const end = totalBytes > 0
        ? Math.min(offset + chunkSize - 1, totalBytes - 1)
        : offset + chunkSize - 1;

      let attempt = 0;
      let chunkDone = false;

      while (!chunkDone) {
        if (job.cancelRequested || job.pauseRequested) break;
        const controller = new AbortController();
        job.controller = controller;

        try {
          const res = await fetch(downloadUrl, {
            method: 'GET',
            headers: {
              'X-Emby-Token': token,
              'Range': `bytes=${offset}-${end}`
            },
            signal: controller.signal,
            cache: 'no-store'
          });

          if (res.status === 416) {
            if (totalBytes > 0 && offset >= totalBytes) {
              chunkDone = true;
              break;
            }
            throw new Error('HTTP 416 Range Not Satisfiable');
          }

          if (res.status === 401 || res.status === 403) {
            throw new Error('Jellyfin session expired. Reload the page.');
          }

          if (res.status !== 206 && res.status !== 200) {
            throw new Error(`HTTP ${res.status}`);
          }

          if (res.status === 206) {
            const crTotal = parseContentRangeTotal(res.headers.get('Content-Range'));
            if (crTotal > 0) totalBytes = crTotal;
          } else if (res.status === 200) {
            const cl = Number(res.headers.get('Content-Length') || 0);
            if (cl > 0) totalBytes = cl;
            if (offset > 0) {
              if (backend === 'opfs' && syncHandle) syncHandle.truncate(0);
              else await deleteItemFiles(itemId);
              offset = 0;
              idbChunkIndex = 0;
            }
          }

          const reader = res.body ? res.body.getReader() : null;
          if (backend === 'opfs' && syncHandle) {
            if (reader) {
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value && value.byteLength > 0) {
                  syncHandle.write(value, { at: offset });
                  offset += value.byteLength;
                  speedWindowBytes += value.byteLength;
                  reportProgress(offset, false);
                }
                if (job.pauseRequested || job.cancelRequested) {
                  try { await reader.cancel(); } catch (_) {}
                  break;
                }
              }
            } else {
              const buf = new Uint8Array(await res.arrayBuffer());
              syncHandle.write(buf, { at: offset });
              offset += buf.byteLength;
              speedWindowBytes += buf.byteLength;
              reportProgress(offset, false);
            }
            syncHandle.flush();
          } else {
            const parts = [];
            let partBytes = 0;
            if (reader) {
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value && value.byteLength > 0) {
                  parts.push(value);
                  partBytes += value.byteLength;
                  speedWindowBytes += value.byteLength;
                  reportProgress(offset + partBytes, false);
                }
                if (job.pauseRequested || job.cancelRequested) {
                  try { await reader.cancel(); } catch (_) {}
                  break;
                }
              }
            } else {
              const buf = new Uint8Array(await res.arrayBuffer());
              parts.push(buf);
              partBytes = buf.byteLength;
              speedWindowBytes += buf.byteLength;
            }
            if (partBytes > 0 && !job.cancelRequested) {
              const chunkBlob = new Blob(parts);
              await putVideoChunk(itemId, idbChunkIndex, chunkBlob, partBytes);
              idbChunkIndex += 1;
              offset += partBytes;
              reportProgress(offset, false);
            }
          }

          chunkDone = true;
        } catch (err) {
          if (job.cancelRequested || job.pauseRequested) break;

          const msg = err && err.message ? err.message : String(err);
          const isAuthErr = msg.includes('session expired');
          const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;

          if (offlineNow) {
            if (syncHandle) {
              syncHandle.flush();
              syncHandle.close();
              syncHandle = null;
            }
            self.postMessage({
              type: 'PAUSED',
              itemId,
              storageBackend: backend,
              downloadedBytes: offset,
              totalBytes,
              reason: 'offline'
            });
            return;
          }

          attempt += 1;
          if (isAuthErr || attempt > 5) throw err;
          const backoffMs = Math.min(24000, 1500 * Math.pow(2, attempt - 1));
          await sleep(backoffMs);
        } finally {
          job.controller = null;
        }
      }

      if (job.cancelRequested || job.pauseRequested) break;
      if (totalBytes === 0 && offset > 0) {
        totalBytes = offset;
        break;
      }
    }

    if (syncHandle) {
      syncHandle.flush();
      syncHandle.close();
      syncHandle = null;
    }

    if (job.cancelRequested) {
      await deleteItemFiles(itemId);
      self.postMessage({ type: 'CANCELLED', itemId });
      return;
    }

    if (job.pauseRequested) {
      self.postMessage({
        type: 'PAUSED',
        itemId,
        storageBackend: backend,
        downloadedBytes: offset,
        totalBytes,
        reason: 'user'
      });
      return;
    }

    reportProgress(offset, true);
    const subtitles = await downloadSubtitles(item, baseUrl, token, backend, opfsDir);
    let compatAudio = null;
    if (enableCompatAudio && item.needsCompatAudio && !job.pauseRequested && !job.cancelRequested) {
      let lastAudioSent = 0;
      compatAudio = await downloadCompatAudio(item, baseUrl, token, backend, opfsDir, (bytes) => {
        const now = performance.now();
        if (now - lastAudioSent > 350) {
          lastAudioSent = now;
          self.postMessage({ type: 'AUDIO_PROGRESS', itemId, bytes });
        }
      }, job);
    }

    self.postMessage({
      type: 'COMPLETED',
      itemId,
      storageBackend: backend,
      totalBytes: totalBytes || offset,
      subtitles,
      compatAudio
    });
  } catch (err) {
    if (syncHandle) {
      try { syncHandle.flush(); } catch (_) {}
      try { syncHandle.close(); } catch (_) {}
      syncHandle = null;
    }
    const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (offlineNow) {
      self.postMessage({
        type: 'PAUSED',
        itemId,
        storageBackend: backend,
        downloadedBytes: offset,
        totalBytes,
        reason: 'offline'
      });
    } else {
      const rawMsg = err && err.message ? err.message : 'Network error during download';
      const friendlyMsg = (err && err.name === 'NoModificationAllowedError') || rawMsg.includes('Access Handle')
        ? 'File is locked by another open Jellyfin tab. Close duplicate tabs and resume.'
        : rawMsg;
      self.postMessage({
        type: 'ERROR',
        itemId,
        storageBackend: backend,
        downloadedBytes: offset,
        totalBytes,
        message: friendlyMsg
      });
    }
  } finally {
    if (activeJob === job) activeJob = null;
  }
}

self.onmessage = (e) => {
  const msg = e.data || {};
  if (msg.type === 'START') {
    if (activeJob) {
      activeJob.pauseRequested = true;
      if (activeJob.controller) activeJob.controller.abort();
    }
    const prev = activeJobPromise;
    activeJobPromise = prev.catch(() => {}).then(() => runDownload(msg.payload));
  } else if (msg.type === 'PAUSE') {
    if (activeJob && (!msg.itemId || activeJob.itemId === msg.itemId)) {
      activeJob.pauseRequested = true;
      if (activeJob.controller) activeJob.controller.abort();
    }
  } else if (msg.type === 'FETCH_AUDIO') {
    runCompatAudioOnly(msg.payload);
  } else if (msg.type === 'CANCEL') {
    if (activeJob && (!msg.itemId || activeJob.itemId === msg.itemId)) {
      activeJob.cancelRequested = true;
      if (activeJob.controller) activeJob.controller.abort();
    }
  }
};
