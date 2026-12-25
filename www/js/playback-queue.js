// Spofy Phase 3 – Playback Queue, True Non-Repeating Shuffle & Repeat Preferences
// Persists queue state, shuffle/repeat settings, playback context label, and supports
// play-next, add-to-end, remove-from-queue, reorder, clear-upcoming, and save-as-playlist.

(function () {
  'use strict';

  const QUEUE_STORAGE_KEY = 'spofy_queue_state_v1';
  const PREFS_STORAGE_KEY = 'spofy_player_prefs_v1';

  class PlaybackQueueManager {
    constructor() {
      this.originalQueue = [];
      this.activeQueue = [];
      this.currentIndex = 0;
      this.contextLabel = 'Tu biblioteca';
      this.shuffle = false;
      this.repeatMode = 'off'; // 'off' | 'all' | 'one'
      this.loadPrefs();
    }

    loadPrefs() {
      try {
        const raw = localStorage.getItem(PREFS_STORAGE_KEY);
        if (raw) {
          const p = JSON.parse(raw);
          this.shuffle = Boolean(p.shuffle);
          if (['off', 'all', 'one'].includes(p.repeatMode)) this.repeatMode = p.repeatMode;
        }
      } catch (_) {}
    }

    savePrefs() {
      const key = (window.spofyPilotMode && window.spofyPilotMode.isActive) ? 'spofy_pilot_prefs_v1' : PREFS_STORAGE_KEY;
      try {
        localStorage.setItem(
          key,
          JSON.stringify({ shuffle: this.shuffle, repeatMode: this.repeatMode })
        );
      } catch (_) {}
    }

    saveQueueState() {
      const current = this.getCurrentTrack();
      const allIds = this.activeQueue.map((t) => t.id);
      if (window.spofyPilotMode && window.spofyPilotMode.isActive) {
        try {
          localStorage.setItem('spofy_pilot_queue_v1', JSON.stringify({
            contextLabel: this.contextLabel,
            currentTrackId: current ? current.id : null,
            currentIndex: this.currentIndex,
            trackIds: allIds
          }));
        } catch (_) {}
        return;
      }
      const fullPayload = {
        contextLabel: this.contextLabel,
        currentTrackId: current ? current.id : null,
        currentIndex: this.currentIndex,
        shuffle: this.shuffle,
        repeatMode: this.repeatMode,
        trackIds: allIds
      };
      // Persist FULL queue order (7,000–20,000+ IDs, including shuffle order) in IndexedDB!
      if (window.storageEngine && window.storageEngine.db && typeof window.storageEngine.saveQueueToIndexedDB === 'function') {
        window.storageEngine.saveQueueToIndexedDB(fullPayload).catch(() => {});
      }
      // Keep only a lightweight pointer + small centered window in localStorage (zero QuotaExceededError!)
      try {
        const WINDOW_SIZE = 200;
        const half = Math.floor(WINDOW_SIZE / 2);
        const start = Math.max(0, Math.min(this.currentIndex - half, Math.max(0, allIds.length - WINDOW_SIZE)));
        const lightPayload = {
          contextLabel: this.contextLabel,
          currentTrackId: current ? current.id : null,
          currentIndex: this.currentIndex,
          trackIds: allIds.slice(start, start + WINDOW_SIZE)
        };
        localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(lightPayload));
      } catch (_) {}
    }

    async restoreQueueStateAsync(catalogTracks) {
      if (!Array.isArray(catalogTracks) || !catalogTracks.length) return false;
      try {
        if (window.storageEngine && window.storageEngine.db && typeof window.storageEngine.loadQueueFromIndexedDB === 'function') {
          const idbSaved = await window.storageEngine.loadQueueFromIndexedDB();
          if (idbSaved && Array.isArray(idbSaved.trackIds) && idbSaved.trackIds.length) {
            const byId = new Map(catalogTracks.map((t) => [t.id, t]));
            const restored = idbSaved.trackIds
              .filter((id) => !(window.spofyCatalogFilter && window.spofyCatalogFilter.isLegacyBlockedId(id)))
              .map((id) => byId.get(id))
              .filter(Boolean);
            if (restored.length) {
              this.originalQueue = [...restored];
              this.activeQueue = [...restored];
              this.contextLabel = idbSaved.contextLabel || 'Sigue escuchando';
              const savedCurBlocked = Boolean(idbSaved.currentTrackId && window.spofyCatalogFilter && window.spofyCatalogFilter.isLegacyBlockedId(idbSaved.currentTrackId));
              const idx = (!savedCurBlocked && idbSaved.currentTrackId) ? restored.findIndex((t) => t.id === idbSaved.currentTrackId) : -1;
              this.currentIndex = idx >= 0 ? idx : 0;
              return idx >= 0;
            }
          }
        }
      } catch (_) {}
      return this.restoreQueueState(catalogTracks);
    }

    restoreQueueState(catalogTracks) {
      try {
        const raw = localStorage.getItem(QUEUE_STORAGE_KEY);
        if (!raw || !Array.isArray(catalogTracks) || !catalogTracks.length) return false;
        const saved = JSON.parse(raw);
        const byId = new Map(catalogTracks.map((t) => [t.id, t]));
        const restored = (saved.trackIds || [])
          .filter((id) => !(window.spofyCatalogFilter && window.spofyCatalogFilter.isLegacyBlockedId(id)))
          .map((id) => byId.get(id))
          .filter(Boolean);
        if (!restored.length) return false;

        this.originalQueue = [...restored];
        this.activeQueue = [...restored];
        this.contextLabel = saved.contextLabel || 'Sigue escuchando';
        const savedCurBlocked = Boolean(saved.currentTrackId && window.spofyCatalogFilter && window.spofyCatalogFilter.isLegacyBlockedId(saved.currentTrackId));
        const idx = (!savedCurBlocked && saved.currentTrackId) ? restored.findIndex((t) => t.id === saved.currentTrackId) : -1;
        this.currentIndex = idx >= 0 ? idx : 0;
        return idx >= 0;
      } catch (_) {
        return false;
      }
    }

    fisherYatesShuffle(arr) {
      const a = [...arr];
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    }

    setQueue(tracks, startIndex = 0, contextLabel = 'Tu música') {
      const list = Array.isArray(tracks) ? [...tracks] : [];
      this.originalQueue = [...list];
      this.contextLabel = contextLabel || 'Tu música';

      const safeIdx = Math.max(0, Math.min(startIndex, Math.max(0, list.length - 1)));
      const current = list[safeIdx];

      if (this.shuffle && list.length > 1 && current) {
        const rest = list.filter((_, i) => i !== safeIdx);
        this.activeQueue = [current, ...this.fisherYatesShuffle(rest)];
        this.currentIndex = 0;
      } else {
        this.activeQueue = [...list];
        this.currentIndex = safeIdx;
      }

      this.saveQueueState();
    }

    getCurrentTrack() {
      return this.activeQueue[this.currentIndex] || null;
    }

    toggleShuffle() {
      this.shuffle = !this.shuffle;
      const current = this.getCurrentTrack();

      if (this.activeQueue.length > 1 && current) {
        if (this.shuffle) {
          // Keep current track at index 0, Fisher-Yates shuffle the remaining tracks (zero repeats until full cycle)
          const rest = this.activeQueue.filter((_, i) => i !== this.currentIndex);
          this.activeQueue = [current, ...this.fisherYatesShuffle(rest)];
          this.currentIndex = 0;
        } else {
          // Restore original order while keeping the currently playing song intact
          const base = this.originalQueue.length ? [...this.originalQueue] : [...this.activeQueue];
          const foundIdx = base.findIndex((t) => t.id === current.id);
          if (foundIdx >= 0) {
            this.activeQueue = base;
            this.currentIndex = foundIdx;
          }
        }
      }

      this.savePrefs();
      this.saveQueueState();
      return this.shuffle;
    }

    cycleRepeatMode() {
      const order = ['off', 'all', 'one'];
      this.repeatMode = order[(order.indexOf(this.repeatMode) + 1) % order.length];
      this.savePrefs();
      return this.repeatMode;
    }

    // Returns next index or -1 if queue ended with repeatMode === 'off'
    advanceNext(userInitiated = false) {
      if (!this.activeQueue.length) return -1;
      if (!userInitiated && this.repeatMode === 'one') {
        return this.currentIndex;
      }
      if (this.currentIndex + 1 < this.activeQueue.length) {
        this.currentIndex++;
        this.saveQueueState();
        return this.currentIndex;
      }
      if (this.repeatMode === 'all' || userInitiated) {
        if (this.shuffle && this.activeQueue.length > 1) {
          this.activeQueue = this.fisherYatesShuffle(this.activeQueue);
        }
        this.currentIndex = 0;
        this.saveQueueState();
        return 0;
      }
      return -1; // End of queue when repeat is off
    }

    goPrevious() {
      if (!this.activeQueue.length) return -1;
      if (this.currentIndex > 0) {
        this.currentIndex--;
      } else if (this.repeatMode === 'all') {
        this.currentIndex = this.activeQueue.length - 1;
      } else {
        this.currentIndex = 0;
      }
      this.saveQueueState();
      return this.currentIndex;
    }

    playNext(track) {
      if (!track) return;
      const insertAt = Math.min(this.activeQueue.length, this.currentIndex + 1);
      this.activeQueue.splice(insertAt, 0, track);
      if (!this.originalQueue.some((t) => t.id === track.id)) {
        this.originalQueue.push(track);
      }
      this.saveQueueState();
    }

    addToEnd(track) {
      if (!track) return;
      this.activeQueue.push(track);
      if (!this.originalQueue.some((t) => t.id === track.id)) {
        this.originalQueue.push(track);
      }
      this.saveQueueState();
    }

    removeAt(index) {
      if (index < 0 || index >= this.activeQueue.length || index === this.currentIndex) return false;
      this.activeQueue.splice(index, 1);
      if (index < this.currentIndex) this.currentIndex--;
      this.saveQueueState();
      return true;
    }

    moveItem(fromIdx, toIdx) {
      if (
        fromIdx === toIdx ||
        fromIdx < 0 ||
        toIdx < 0 ||
        fromIdx >= this.activeQueue.length ||
        toIdx >= this.activeQueue.length ||
        fromIdx === this.currentIndex ||
        toIdx === this.currentIndex
      ) {
        return false;
      }
      const [moved] = this.activeQueue.splice(fromIdx, 1);
      this.activeQueue.splice(toIdx, 0, moved);
      // Adjust currentIndex if needed
      if (fromIdx < this.currentIndex && toIdx >= this.currentIndex) this.currentIndex--;
      else if (fromIdx > this.currentIndex && toIdx <= this.currentIndex) this.currentIndex++;
      this.saveQueueState();
      return true;
    }

    clearUpcoming() {
      this.activeQueue = this.activeQueue.slice(0, this.currentIndex + 1);
      this.saveQueueState();
    }

    getUpcoming() {
      return this.activeQueue.slice(this.currentIndex + 1).map((track, offset) => ({
        track,
        queueIndex: this.currentIndex + 1 + offset
      }));
    }

    getRemainingDurationSec() {
      return this.activeQueue
        .slice(this.currentIndex + 1)
        .reduce((acc, t) => acc + (Number(t.duration) || 0), 0);
    }
  }

  window.playbackQueue = new PlaybackQueueManager();
})();
