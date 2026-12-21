// Spofy Phase 3 – Synchronized & Plain Lyrics Engine
// Priority: 1. Track-associated synced/LRC lyrics -> 2. Embedded lyrics -> 3. Legal LRCLIB public API.
// Never invents lyrics or fake timestamps, never scrapes unauthorized sites, never blocks playback.

(function () {
  'use strict';

  const LYRICS_CACHE_KEY = 'spofy_lyrics_cache_v1';

  class LyricsEngine {
    constructor() {
      this.memoryCache = new Map();
      this.activeLines = []; // [{ timeSec: number|null, text: string }]
      this.isSynced = false;
      this.activeTrackId = null;
      this.lastHighlightedIdx = -1;
      this.userScrolling = false;
      this._scrollTimer = null;
      this._abortController = null;
      this.loadPersistentCache();
    }

    loadPersistentCache() {
      try {
        const raw = localStorage.getItem(LYRICS_CACHE_KEY);
        if (raw) {
          const obj = JSON.parse(raw);
          Object.entries(obj).forEach(([k, v]) => this.memoryCache.set(k, v));
        }
      } catch (_) {}
    }

    savePersistentCache() {
      try {
        const entries = Array.from(this.memoryCache.entries()).slice(-30);
        const obj = {};
        entries.forEach(([k, v]) => {
          obj[k] = v;
        });
        localStorage.setItem(LYRICS_CACHE_KEY, JSON.stringify(obj));
      } catch (_) {}
    }

    parseLRC(lrcText) {
      if (!lrcText || typeof lrcText !== 'string') return [];
      const lines = lrcText.split(/\r?\n/);
      const parsed = [];
      const timeRe = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

      for (const rawLine of lines) {
        const matches = [...rawLine.matchAll(timeRe)];
        const text = rawLine.replace(timeRe, '').trim();
        if (!matches.length) continue;
        for (const m of matches) {
          const mins = parseInt(m[1], 10);
          const secs = parseInt(m[2], 10);
          const msStr = (m[3] || '0').padEnd(3, '0').slice(0, 3);
          const timeSec = mins * 60 + secs + parseInt(msStr, 10) / 1000;
          if (text) {
            parsed.push({ timeSec, text });
          }
        }
      }
      parsed.sort((a, b) => a.timeSec - b.timeSec);
      return parsed;
    }

    parsePlain(plainText) {
      if (!plainText || typeof plainText !== 'string') return [];
      return plainText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((text) => ({ timeSec: null, text }));
    }

    async fetchForTrack(track) {
      if (!track || !track.id) {
        return { synced: false, lines: [] };
      }

      if (this._abortController) {
        try {
          this._abortController.abort();
        } catch (_) {}
      }

      this.activeTrackId = track.id;
      this.lastHighlightedIdx = -1;

      // 1. Check track-associated lyrics or LRC directly
      if (track.syncedLyrics) {
        const lines = this.parseLRC(track.syncedLyrics);
        if (lines.length) {
          this.activeLines = lines;
          this.isSynced = true;
          return { synced: true, lines };
        }
      }
      if (track.lyrics) {
        const lrcAttempt = this.parseLRC(track.lyrics);
        if (lrcAttempt.length) {
          this.activeLines = lrcAttempt;
          this.isSynced = true;
          return { synced: true, lines: lrcAttempt };
        }
        const plain = this.parsePlain(track.lyrics);
        if (plain.length) {
          this.activeLines = plain;
          this.isSynced = false;
          return { synced: false, lines: plain };
        }
      }

      // 2. Memory/localStorage cache
      if (this.memoryCache.has(track.id)) {
        const cached = this.memoryCache.get(track.id);
        this.activeLines = cached.lines || [];
        this.isSynced = Boolean(cached.synced);
        return cached;
      }

      // 3. Legal public LRCLIB API (only if online)
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        this.activeLines = [];
        this.isSynced = false;
        return { synced: false, lines: [] };
      }

      this._abortController = new AbortController();
      try {
        const cleanTitle = (track.title || '').replace(/\(.*?\)|\[.*?\]/g, '').trim();
        const cleanArtist = (track.artist || '').split(/[,&]/)[0].trim();
        const params = new URLSearchParams({
          track_name: cleanTitle,
          artist_name: cleanArtist
        });
        if (track.album && !/spofy|google drive|sencillo/i.test(track.album)) {
          params.set('album_name', track.album);
        }

        const res = await fetch(`https://lrclib.net/api/get?${params.toString()}`, {
          signal: this._abortController.signal
        });

        if (res.ok) {
          const data = await res.json();
          if (data && data.syncedLyrics) {
            const lines = this.parseLRC(data.syncedLyrics);
            if (lines.length) {
              const result = { synced: true, lines };
              this.memoryCache.set(track.id, result);
              this.savePersistentCache();
              if (this.activeTrackId === track.id) {
                this.activeLines = lines;
                this.isSynced = true;
              }
              return result;
            }
          }
          if (data && data.plainLyrics) {
            const lines = this.parsePlain(data.plainLyrics);
            if (lines.length) {
              const result = { synced: false, lines };
              this.memoryCache.set(track.id, result);
              this.savePersistentCache();
              if (this.activeTrackId === track.id) {
                this.activeLines = lines;
                this.isSynced = false;
              }
              return result;
            }
          }
        }
      } catch (_) {}

      const empty = { synced: false, lines: [] };
      this.activeLines = [];
      this.isSynced = false;
      return empty;
    }

    findActiveIndex(currentTimeSec) {
      if (!this.isSynced || !this.activeLines.length) return -1;
      let found = -1;
      for (let i = 0; i < this.activeLines.length; i++) {
        if (this.activeLines[i].timeSec <= currentTimeSec + 0.15) {
          found = i;
        } else {
          break;
        }
      }
      return found;
    }

    markManualScroll() {
      this.userScrolling = true;
      clearTimeout(this._scrollTimer);
      this._scrollTimer = setTimeout(() => {
        this.userScrolling = false;
      }, 4500);
    }

    resetManualScroll() {
      this.userScrolling = false;
      clearTimeout(this._scrollTimer);
    }
  }

  window.lyricsEngine = new LyricsEngine();
})();
