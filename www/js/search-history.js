// Spofy Phase 4 – Local Search History Manager
// Stores up to 30 confirmed searches or selected items (artist, track, album, playlist, query).
// Never deletes actual music files or catalog items when removing history entries.

(function () {
  'use strict';

  const STORAGE_KEY = 'spofy_search_history_v1';
  const MAX_ITEMS = 30;

  class SearchHistoryManager {
    constructor() {
      this.items = this.load();
    }

    load() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
      } catch (_) {
        return [];
      }
    }

    save() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.items.slice(0, MAX_ITEMS)));
      } catch (_) {}
    }

    isEnabled() {
      if (window.userPrefs && window.userPrefs.prefs && window.userPrefs.prefs.saveSearchHistory === false) {
        return false;
      }
      return true;
    }

    add(entry) {
      if (!this.isEnabled()) return;
      if (!entry || !entry.label) return;
      const key = `${entry.type || 'query'}::${String(entry.id || entry.label).toLowerCase().trim()}`;
      this.items = this.items.filter((x) => x.key !== key);
      this.items.unshift({
        key,
        type: entry.type || 'query', // 'artist' | 'track' | 'album' | 'playlist' | 'query'
        id: entry.id || '',
        label: String(entry.label).trim(),
        subtitle: entry.subtitle || (entry.type === 'artist' ? 'Artista' : 'Búsqueda'),
        coverUrl: entry.coverUrl || '',
        query: entry.query || String(entry.label).trim(),
        updatedAt: Date.now()
      });
      if (this.items.length > MAX_ITEMS) this.items = this.items.slice(0, MAX_ITEMS);
      this.save();
    }

    remove(key) {
      this.items = this.items.filter((x) => x.key !== key);
      this.save();
    }

    clear() {
      this.items = [];
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch (_) {}
    }

    getRecent(limit = 4) {
      return this.items.slice(0, limit);
    }
  }

  window.searchHistory = new SearchHistoryManager();
})();
