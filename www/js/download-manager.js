// Spofy Phase 4 – Offline Download Queue & Verification Manager
// Limits simultaneous downloads (max 2), verifies real IndexedDB blobs (never trusting flags alone),
// tracks active/pending/failed/completed states, supports cancel & retry, and protects original cloud/local files.

(function () {
  'use strict';

  const MAX_CONCURRENT = 2;

  class DownloadManager {
    constructor() {
      this.queue = []; // [{ track, status: 'pending'|'downloading'|'failed', progress: 0, error: '', abort: null }]
      this.activeCount = 0;
      this.listeners = new Set();
    }

    subscribe(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }

    notify() {
      this.listeners.forEach((fn) => {
        try {
          fn();
        } catch (_) {}
      });
    }

    enqueue(track) {
      if (!track || !track.id) return false;
      if (track.isPreview) return false;
      const existing = this.queue.find((q) => q.track.id === track.id);
      if (existing) {
        if (existing.status === 'failed') {
          existing.status = 'pending';
          existing.progress = 0;
          existing.error = '';
          this.notify();
          this.processQueue();
        }
        return true;
      }
      this.queue.push({
        track,
        status: 'pending',
        progress: 0,
        error: '',
        abort: null
      });
      this.notify();
      this.processQueue();
      return true;
    }

    enqueueMany(tracks) {
      let count = 0;
      (tracks || []).forEach((t) => {
        if (this.enqueue(t)) count++;
      });
      return count;
    }

    cancel(trackId) {
      const idx = this.queue.findIndex((q) => q.track.id === trackId);
      if (idx < 0) return;
      const item = this.queue[idx];
      if (item.abort) {
        try {
          item.abort.abort();
        } catch (_) {}
      }
      this.queue.splice(idx, 1);
      this.notify();
    }

    retry(trackId) {
      const item = this.queue.find((q) => q.track.id === trackId);
      if (!item) return;
      item.status = 'pending';
      item.progress = 0;
      item.error = '';
      this.notify();
      this.processQueue();
    }

    async processQueue() {
      while (this.activeCount < MAX_CONCURRENT) {
        const next = this.queue.find((q) => q.status === 'pending');
        if (!next) break;
        this.runDownload(next);
      }
    }

    async runDownload(item) {
      this.activeCount++;
      item.status = 'downloading';
      item.progress = 0;
      item.abort = new AbortController();
      this.notify();

      try {
        const blobId = await window.storageEngine.downloadTrackForOffline(item.track, {
          signal: item.abort.signal,
          onProgress: (pct) => {
            item.progress = pct === null ? 50 : pct;
            this.notify();
          }
        });
        if (typeof blobId === 'string') {
          item.track.blobId = blobId;
        }
        if (window.spofyApp) {
          window.spofyApp.saveLocalState();
          await window.spofyApp.updateOfflineButtonState(item.track);
          if (window.spofyApp.homeController) {
            await window.spofyApp.homeController.refreshOfflineCacheSet();
          }
        }
        // Remove completed item from active queue
        this.queue = this.queue.filter((q) => q.track.id !== item.track.id);
      } catch (err) {
        if (err && err.name === 'AbortError') {
          this.queue = this.queue.filter((q) => q.track.id !== item.track.id);
        } else {
          item.status = 'failed';
          item.error = (err && err.message) || 'Error de descarga';
        }
      } finally {
        this.activeCount = Math.max(0, this.activeCount - 1);
        this.notify();
        this.processQueue();
      }
    }

    // Verify real IndexedDB existence for every track in catalog (isolated store for pilot tracks)
    async getVerifiedDownloadedTracks(catalogTracks) {
      const verified = [];
      const offlineMap = window.storageEngine ? window.storageEngine.getOfflineMap() : {};
      const pilotMap = window.spofyPilotMode ? window.spofyPilotMode.offlineStore.getOfflineMap() : {};
      for (const t of catalogTracks || []) {
        if (window.spofyPilotMode && window.spofyPilotMode.isPilotTrack(t)) {
          const pBlobId = t.blobId || pilotMap[t.id] || `pilot_blob_${t.id}`;
          const pExists = await window.spofyPilotMode.offlineStore.hasBlob(pBlobId);
          if (pExists) verified.push({ track: t, blobId: pBlobId, isOnlyLocalCopy: false });
          continue;
        }
        const isDirectLocal = Boolean(t.audioUrl && t.audioUrl.startsWith('idb://'));
        const lookupId = isDirectLocal
          ? t.audioUrl.replace('idb://', '')
          : t.blobId || offlineMap[t.id] || `offline_${t.id}`;
        const exists =
          window.storageEngine && window.storageEngine.db
            ? await window.storageEngine.hasBlob(lookupId)
            : false;
        if (exists) {
          verified.push({ track: t, blobId: lookupId, isOnlyLocalCopy: isDirectLocal });
        }
      }
      return verified;
    }

    async removeLocalDownload(track) {
      if (!track) return { ok: false, reason: 'Sin canción' };
      if (track.audioUrl && track.audioUrl.startsWith('idb://')) {
        return { ok: false, reason: 'Esta canción es una copia local única y no se puede eliminar desde Descargas.' };
      }
      const offlineMap = window.storageEngine.getOfflineMap();
      const bid = track.blobId || offlineMap[track.id] || `offline_${track.id}`;
      await window.storageEngine.deleteBlob(bid);
      window.storageEngine.unregisterOfflineTrack(track.id);
      delete track.blobId;
      if (window.spofyApp) {
        window.spofyApp.saveLocalState();
        await window.spofyApp.updateOfflineButtonState(track);
        if (window.spofyApp.homeController) {
          await window.spofyApp.homeController.refreshOfflineCacheSet();
        }
      }
      this.notify();
      return { ok: true };
    }

    async getStorageSummary() {
      const stats = window.storageEngine && typeof window.storageEngine.getOfflineStorageStats === 'function'
        ? await window.storageEngine.getOfflineStorageStats()
        : { count: 0, totalBytes: 0 };
      let quotaBytes = null;
      let freeBytes = null;
      if (navigator.storage && typeof navigator.storage.estimate === 'function') {
        try {
          const est = await navigator.storage.estimate();
          if (est.quota) {
            quotaBytes = est.quota;
            freeBytes = Math.max(0, est.quota - (est.usage || 0));
          }
        } catch (_) {}
      }
      return {
        count: stats.count,
        usedBytes: stats.totalBytes,
        quotaBytes,
        freeBytes
      };
    }
  }

  window.downloadManager = new DownloadManager();
})();
