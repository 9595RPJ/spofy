// Spofy Phase 2 – Real Per-Device Playback History Manager
// Tracks genuine playback sessions (up to 50 unique songs), resume position, play count,
// and metadata without storing temporary blob: URLs or deleting audio files.

(function () {
  'use strict';

  const STORAGE_KEY = 'spofy_playback_history_v1';
  const MAX_ENTRIES = 50;

  class PlaybackHistoryManager {
    constructor() {
      this.entries = this.load();
      this._lastSaveAt = 0;
    }

    load() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
      } catch (_) {
        return [];
      }
    }

    save() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.entries.slice(0, MAX_ENTRIES)));
      } catch (_) {}
    }

    sanitizeUrl(url) {
      if (!url || typeof url !== 'string') return '';
      if (url.startsWith('blob:')) return '';
      // Never persist temporary signed tokens, pilot media tickets, or Worker tickets in history!
      if (/[?&](?:lt|mt|t|token|signature|sig|expires)=/i.test(url) || /\.workers\.dev(?:\/|$|\?)/i.test(url)) return '';
      return url;
    }

    isHistoryEnabled() {
      if (window.userPrefs && window.userPrefs.prefs && window.userPrefs.prefs.savePlaybackHistory === false) {
        return false;
      }
      return true;
    }

    // Call ONLY when audio genuinely starts playing (not on initial preload)
    recordPlayStart(track, currentPosition = 0) {
      if (!this.isHistoryEnabled()) return;
      if (!track || !track.id) return;

      const now = Date.now();
      const idx = this.entries.findIndex((e) => e.trackId === track.id);
      const existing = idx >= 0 ? this.entries[idx] : null;

      const entry = {
        trackId: track.id,
        lastPlayedAt: now,
        position: Math.max(0, Math.floor(currentPosition || 0)),
        duration: Math.max(0, Math.floor(track.duration || (existing ? existing.duration : 0) || 0)),
        playCount: (existing ? existing.playCount : 0) + 1,
        meta: {
          title: track.title || 'Sin título',
          artist: track.artist || 'Artista',
          album: track.album || '',
          genre: track.genre || 'Música',
          category: track.category || 'Música',
          coverUrl: this.sanitizeUrl(track.coverUrl),
          audioUrl: this.sanitizeUrl(track.audioUrl),
          driveId: track.driveId || '',
          isPreview: Boolean(track.isPreview)
        }
      };

      if (idx >= 0) {
        this.entries.splice(idx, 1);
      }
      this.entries.unshift(entry);
      if (this.entries.length > MAX_ENTRIES) {
        this.entries = this.entries.slice(0, MAX_ENTRIES);
      }
      this.save();
    }

    // Throttled playback position updates (every 3 seconds)
    updatePosition(trackId, currentTime, duration) {
      if (!this.isHistoryEnabled()) return;
      if (!trackId || isNaN(currentTime)) return;
      const now = Date.now();
      if (now - this._lastSaveAt < 3000) return;

      const entry = this.entries.find((e) => e.trackId === trackId);
      if (!entry) return;

      entry.position = Math.max(0, Math.floor(currentTime));
      if (duration && !isNaN(duration) && duration > 0) {
        entry.duration = Math.floor(duration);
      }
      this._lastSaveAt = now;
      this.save();
    }

    // Returns resume time in seconds, or 0 if track was nearly finished or just started
    getResumePosition(trackId) {
      const entry = this.entries.find((e) => e.trackId === trackId);
      if (!entry || !entry.position) return 0;
      if (entry.position < 5) return 0;
      if (entry.duration > 15 && entry.position >= entry.duration - 8) return 0;
      return entry.position;
    }

    // Resolve recent history entries against the live catalog so metadata & covers stay fresh
    getRecentTracks(catalogTracks = [], limit = 20) {
      const byId = new Map((catalogTracks || []).map((t) => [t.id, t]));
      const result = [];
      for (const entry of this.entries) {
        if (window.spofyCatalogFilter && window.spofyCatalogFilter.isLegacyBlockedId(entry.trackId)) continue;
        const live = byId.get(entry.trackId);
        if (live) {
          result.push({
            ...live,
            _history: entry
          });
        } else if (entry.meta && entry.meta.audioUrl) {
          result.push({
            id: entry.trackId,
            title: entry.meta.title,
            artist: entry.meta.artist,
            album: entry.meta.album,
            genre: entry.meta.genre,
            category: entry.meta.category,
            coverUrl: entry.meta.coverUrl,
            audioUrl: entry.meta.audioUrl,
            driveId: entry.meta.driveId,
            duration: entry.duration,
            isPreview: entry.meta.isPreview,
            liked: false,
            _history: entry
          });
        }
        if (result.length >= limit) break;
      }
      return result;
    }

    getPlayCount(trackId) {
      const entry = this.entries.find((e) => e.trackId === trackId);
      return entry ? entry.playCount : 0;
    }

    removeFromHistory(trackId) {
      this.entries = this.entries.filter((e) => e.trackId !== trackId);
      this.save();
    }

    clearAll() {
      this.entries = [];
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch (_) {}
    }
  }

  window.playbackHistory = new PlaybackHistoryManager();
})();
