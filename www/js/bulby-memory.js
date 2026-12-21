// Spofy Phase 5 – Bulby Privacy-First Memory, Learning & Conversation History Engine
// Separates: (A) Temporary conversation context, (B) Authorized Musical Memory,
// (C) Saved Conversation History (Hoy / Ayer / Últimos 7 días / Anteriores), and (D) Bulby Settings.
// Never activates permanent learning without user authorization and never stores voice recordings.

(function () {
  'use strict';

  const MEMORY_KEY = 'spofy_bulby_memory_v1';
  const CONV_KEY = 'spofy_bulby_conversations_v1';
  const PREFS_KEY = 'spofy_bulby_prefs_v1';

  class BulbyMemoryEngine {
    constructor() {
      this.prefs = this.loadPrefs();
      this.memory = this.loadMemory();
      this.conversations = this.loadConversations();
    }

    loadPrefs() {
      const defaults = {
        animationsEnabled: true,
        animationIntensity: 'normal', // 'subtle' | 'normal'
        spokenReplies: false,
        voiceName: '',
        speechRate: 1.02,
        speechVolume: 0.95,
        continuousVoice: false,
        personalizedRecs: true,
        memoryConsent: 'pending', // 'pending' | 'granted' | 'declined'
        privateMode: false,
        dataSaver: false
      };
      try {
        const raw = localStorage.getItem(PREFS_KEY);
        return raw ? { ...defaults, ...JSON.parse(raw) } : defaults;
      } catch (_) {
        return defaults;
      }
    }

    savePrefs(partial = {}) {
      this.prefs = { ...this.prefs, ...partial };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs));
      } catch (_) {}
      return this.prefs;
    }

    loadMemory() {
      const defaults = {
        favoriteArtists: {}, // { artistLower: { name, score, updatedAt } }
        favoriteGenres: {},  // { genreLower: { name, score, updatedAt } }
        dislikedTrackIds: [],
        explicitNotes: []    // [{ id, text, createdAt }]
      };
      try {
        const raw = localStorage.getItem(MEMORY_KEY);
        return raw ? { ...defaults, ...JSON.parse(raw) } : defaults;
      } catch (_) {
        return defaults;
      }
    }

    saveMemory() {
      try {
        localStorage.setItem(MEMORY_KEY, JSON.stringify(this.memory));
      } catch (_) {}
    }

    canLearn() {
      return this.prefs.memoryConsent === 'granted' && this.prefs.personalizedRecs && !this.prefs.privateMode;
    }

    setMemoryConsent(granted) {
      this.savePrefs({ memoryConsent: granted ? 'granted' : 'declined' });
    }

    // Record positive/negative musical signals with gradual decay
    recordSignal(type, track) {
      if (!this.canLearn() || !track) return;
      const weightMap = {
        favorite: 4,
        complete: 2,
        playlist_add: 3,
        download: 3,
        explicit_like: 5,
        explicit_dislike: -6,
        skip: -1
      };
      const delta = weightMap[type] || 0;
      if (!delta) return;

      if (type === 'explicit_dislike') {
        if (!this.memory.dislikedTrackIds.includes(track.id)) {
          this.memory.dislikedTrackIds.push(track.id);
        }
      }

      const now = Date.now();
      if (track.artist) {
        const k = track.artist.toLowerCase().trim();
        const prev = this.memory.favoriteArtists[k] || { name: track.artist, score: 0, updatedAt: now };
        prev.score = Math.max(-10, Math.min(100, prev.score + delta));
        prev.updatedAt = now;
        this.memory.favoriteArtists[k] = prev;
      }
      if (track.genre) {
        const g = track.genre.toLowerCase().trim();
        const prev = this.memory.favoriteGenres[g] || { name: track.genre, score: 0, updatedAt: now };
        prev.score = Math.max(-10, Math.min(100, prev.score + delta * 0.7));
        prev.updatedAt = now;
        this.memory.favoriteGenres[g] = prev;
      }
      this.saveMemory();
    }

    addExplicitNote(text) {
      if (!this.canLearn() || !text) return;
      this.memory.explicitNotes.unshift({
        id: `note_${Date.now()}`,
        text: String(text).trim(),
        createdAt: Date.now()
      });
      this.memory.explicitNotes = this.memory.explicitNotes.slice(0, 20);
      this.saveMemory();
    }

    getTopArtists(limit = 5) {
      const now = Date.now();
      return Object.values(this.memory.favoriteArtists || {})
        .map((a) => {
          const daysOld = Math.max(0, (now - (a.updatedAt || now)) / 86400000);
          const decayed = a.score * Math.pow(0.97, daysOld);
          return { ...a, effectiveScore: decayed };
        })
        .filter((a) => a.effectiveScore > 0.5)
        .sort((a, b) => b.effectiveScore - a.effectiveScore)
        .slice(0, limit);
    }

    getTopGenres(limit = 5) {
      return Object.values(this.memory.favoriteGenres || {})
        .filter((g) => g.score > 0.5)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
    }

    removeArtistMemory(artistName) {
      const k = String(artistName || '').toLowerCase().trim();
      delete this.memory.favoriteArtists[k];
      this.saveMemory();
    }

    removeNote(noteId) {
      this.memory.explicitNotes = (this.memory.explicitNotes || []).filter((n) => n.id !== noteId);
      this.saveMemory();
    }

    clearAllMemory() {
      this.memory = { favoriteArtists: {}, favoriteGenres: {}, dislikedTrackIds: [], explicitNotes: [] };
      this.saveMemory();
    }

    // Transparent recommendation reason ONLY when real authorized evidence exists
    getEvidenceReason(track) {
      if (!this.canLearn() || !track) return '';
      const art = this.memory.favoriteArtists[(track.artist || '').toLowerCase().trim()];
      if (art && art.score >= 3) {
        return `Te la recomiendo porque últimamente has escuchado a ${track.artist}.`;
      }
      const gen = this.memory.favoriteGenres[(track.genre || '').toLowerCase().trim()];
      if (gen && gen.score >= 3) {
        return `Va con tu gusto por el género ${track.genre}.`;
      }
      return '';
    }

    // ==================== CONVERSATION HISTORY ====================
    loadConversations() {
      try {
        const raw = localStorage.getItem(CONV_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
      } catch (_) {
        return [];
      }
    }

    saveConversations() {
      try {
        localStorage.setItem(CONV_KEY, JSON.stringify(this.conversations.slice(0, 40)));
      } catch (_) {}
    }

    upsertConversation(conv) {
      if (this.prefs.privateMode || !conv || !conv.id) return;
      this.conversations = this.conversations.filter((c) => c.id !== conv.id);
      this.conversations.unshift({
        id: conv.id,
        title: conv.title || 'Conversación musical',
        updatedAt: Date.now(),
        preview: conv.preview || '',
        messages: (conv.messages || []).slice(-40)
      });
      this.saveConversations();
    }

    renameConversation(id, newTitle) {
      const c = this.conversations.find((x) => x.id === id);
      if (!c || !newTitle) return;
      c.title = String(newTitle).trim();
      this.saveConversations();
    }

    deleteConversation(id) {
      this.conversations = this.conversations.filter((x) => x.id !== id);
      this.saveConversations();
    }

    clearAllConversations() {
      this.conversations = [];
      this.saveConversations();
    }

    getGroupedConversations(filterQuery = '') {
      const q = String(filterQuery || '').trim().toLowerCase();
      const filtered = q
        ? this.conversations.filter((c) => `${c.title} ${c.preview}`.toLowerCase().includes(q))
        : this.conversations;

      const now = new Date();
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const startOfYesterday = startOfToday - 86400000;
      const startOfWeek = startOfToday - 7 * 86400000;

      const groups = { Hoy: [], Ayer: [], 'Últimos siete días': [], Anteriores: [] };
      filtered.forEach((c) => {
        const ts = c.updatedAt || 0;
        if (ts >= startOfToday) groups.Hoy.push(c);
        else if (ts >= startOfYesterday) groups.Ayer.push(c);
        else if (ts >= startOfWeek) groups['Últimos siete días'].push(c);
        else groups.Anteriores.push(c);
      });
      return groups;
    }
  }

  window.bulbyMemory = new BulbyMemoryEngine();
})();
