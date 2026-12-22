// Spofy Phase 6 – Centralized User Preferences, Appearance, Data Saver & Personal Backup Engine
// Persists all user settings safely in localStorage (`spofy_user_prefs_v1`), applies CSS theme/accent/text
// variables immediately, toggles Home sections without deleting data, and supports versioned JSON personal backup.

(function () {
  'use strict';

  const PREFS_KEY = 'spofy_user_prefs_v1';
  const ACCENT_MAP = {
    lime: '#C5F542',
    emerald: '#1FB678',
    mint: '#57C7A3',
    blue: '#38BDF8',
    violet: '#A78BFA',
    coral: '#FF6B7A'
  };

  const DEFAULT_PREFS = {
    // Profile
    avatarType: 'bulby', // 'bulby' | 'default' | 'photo'
    avatarPhotoDataUrl: '',
    customGreeting: '',
    showNameOnHome: true,

    // Playback
    wifiQuality: 'original',
    mobileQuality: 'auto',
    downloadQuality: 'original',
    resumeWhereLeft: true,
    autoplayNext: true,
    continueWithRecs: true,
    rememberPosition: true,
    keepSelectedSpeed: true,
    crossfadeSec: 0,
    playerBgMode: 'dynamic', // 'dynamic' | 'forest' | 'dark' | 'amoled'

    // Downloads & Data Saver
    downloadWifiOnly: false,
    allowMobileDownloads: true,
    confirmLargeDownloads: true,
    downloadOriginalCovers: true,
    maxConcurrentDownloads: 2,
    dataSaver: false,
    allowMobileStreaming: true,
    wifiOnlyCatalogSync: false,
    wifiOnlyRecs: false,
    prioritizeOffline: true,

    // Appearance
    theme: 'forest', // 'forest' | 'deep' | 'amoled'
    accent: 'lime',
    textSize: 'normal', // 'small' | 'normal' | 'large'
    animationsEnabled: true,
    reduceMotion: false,
    showEqualizer: true,
    homeSections: {
      'sec-continue-listening': true,
      'sec-made-for-you': true,
      'sec-moods': true,
      'sec-trends-mx': true,
      'sec-trends-global': true,
      'sec-new-releases': true,
      'sec-collection': true,
      'sec-bulby-recs': true
    },

    // Privacy
    savePlaybackHistory: true,
    saveSearchHistory: true,
    allowExternalAI: false,
    allowUsageStats: false,

    // Bulby Personality
    bulbyPersonality: 'amigable' // 'amigable' | 'alegre' | 'tranquilo' | 'directo'
  };

  class UserPreferencesManager {
    constructor() {
      this.prefs = this.load();
    }

    load() {
      try {
        const raw = localStorage.getItem(PREFS_KEY);
        if (!raw) return JSON.parse(JSON.stringify(DEFAULT_PREFS));
        const parsed = JSON.parse(raw);
        return {
          ...DEFAULT_PREFS,
          ...parsed,
          homeSections: { ...DEFAULT_PREFS.homeSections, ...(parsed.homeSections || {}) }
        };
      } catch (_) {
        return JSON.parse(JSON.stringify(DEFAULT_PREFS));
      }
    }

    save(partial = {}) {
      this.prefs = {
        ...this.prefs,
        ...partial,
        homeSections: partial.homeSections
          ? { ...this.prefs.homeSections, ...partial.homeSections }
          : this.prefs.homeSections
      };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs));
      } catch (_) {}
      this.applyToDOM();
      return this.prefs;
    }

    applyToDOM() {
      const root = document.documentElement;
      const accentHex = ACCENT_MAP[this.prefs.accent] || ACCENT_MAP.lime;
      root.style.setProperty('--sp-accent-primary', accentHex);
      root.style.setProperty('--sp-lime-bright', accentHex);

      document.body.classList.remove('theme-forest', 'theme-deep', 'theme-amoled', 'text-small', 'text-large');
      document.body.classList.add(`theme-${this.prefs.theme || 'forest'}`);
      if (this.prefs.textSize === 'small') document.body.classList.add('text-small');
      if (this.prefs.textSize === 'large') document.body.classList.add('text-large');

      // Show/Hide Home sections without deleting data
      Object.entries(this.prefs.homeSections || {}).forEach(([secId, visible]) => {
        const el = document.getElementById(secId);
        if (el) el.style.display = visible ? '' : 'none';
      });

      // Player background mode
      if (window.dynamicBackground) {
        window.dynamicBackground.setEnabled(this.prefs.playerBgMode === 'dynamic');
      }
      const fpModal = document.getElementById('full-player-modal');
      if (fpModal) {
        if (this.prefs.playerBgMode === 'amoled') fpModal.style.background = '#000000';
        else if (this.prefs.playerBgMode === 'dark') fpModal.style.background = '#051A16';
        else if (this.prefs.playerBgMode === 'forest') fpModal.style.background = window.dynamicBackground.getDefaultGradient();
      }
    }

    resetCategory(category) {
      if (category === 'appearance') {
        this.save({
          theme: DEFAULT_PREFS.theme,
          accent: DEFAULT_PREFS.accent,
          textSize: DEFAULT_PREFS.textSize,
          animationsEnabled: true,
          reduceMotion: false,
          showEqualizer: true,
          homeSections: { ...DEFAULT_PREFS.homeSections }
        });
      } else if (category === 'playback') {
        this.save({
          wifiQuality: 'original',
          mobileQuality: 'auto',
          resumeWhereLeft: true,
          autoplayNext: true,
          continueWithRecs: true,
          crossfadeSec: 0,
          playerBgMode: 'dynamic'
        });
      } else if (category === 'bulby') {
        this.save({ bulbyPersonality: 'amigable', allowExternalAI: false });
        if (window.bulbyMemory) {
          window.bulbyMemory.savePrefs({ spokenReplies: false, continuousVoice: false, speechRate: 1.02, privateMode: false });
        }
      } else if (category === 'all') {
        this.prefs = JSON.parse(JSON.stringify(DEFAULT_PREFS));
        this.save({});
      }
    }

    // Export sanitized personal backup JSON (NEVER includes credentials, tokens, API keys, or PINs)
    exportPersonalBackup(includeConversations = false) {
      const app = window.spofyApp;
      const cfg = window.storageEngine ? window.storageEngine.config : {};
      const payload = {
        schema: 'spofy_personal_backup_v1',
        version: 1,
        exportedAt: new Date().toISOString(),
        profile: {
          userName: cfg.userName || '',
          avatarType: this.prefs.avatarType,
          customGreeting: this.prefs.customGreeting
        },
        preferences: this.prefs,
        favorites: JSON.parse(localStorage.getItem('spofy_user_liked_ids') || '[]'),
        playlists: app ? app.playlists : [],
        bulbyPrefs: window.bulbyMemory ? window.bulbyMemory.prefs : null,
        conversations: includeConversations && window.bulbyMemory ? window.bulbyMemory.conversations : []
      };
      return payload;
    }

    validatePersonalBackup(obj) {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
        return { ok: false, error: 'Archivo JSON inválido.' };
      }
      if (obj.schema !== 'spofy_personal_backup_v1') {
        return { ok: false, error: 'Esquema de respaldo no reconocido por Spofy (se requiere spofy_personal_backup_v1).' };
      }
      if (obj.favorites !== undefined && (!Array.isArray(obj.favorites) || !obj.favorites.every((x) => typeof x === 'string'))) {
        return { ok: false, error: 'Lista de favoritos inválida en el respaldo.' };
      }
      if (obj.playlists !== undefined && (!Array.isArray(obj.playlists) || !obj.playlists.every((p) => p && typeof p === 'object' && typeof p.id === 'string'))) {
        return { ok: false, error: 'Lista de playlists inválida en el respaldo.' };
      }
      return {
        ok: true,
        summary: {
          favoritesCount: Array.isArray(obj.favorites) ? obj.favorites.length : 0,
          playlistsCount: Array.isArray(obj.playlists) ? obj.playlists.length : 0,
          hasPreferences: Boolean(obj.preferences && typeof obj.preferences === 'object'),
          hasProfile: Boolean(obj.profile && obj.profile.userName),
          hasBulbyPrefs: Boolean(obj.bulbyPrefs && typeof obj.bulbyPrefs === 'object')
        }
      };
    }

    applyPersonalBackup(obj, mergeMode = true) {
      const check = this.validatePersonalBackup(obj);
      if (!check.ok) throw new Error(check.error);

      if (obj.profile && typeof obj.profile.userName === 'string' && window.storageEngine) {
        window.storageEngine.saveCloudConfig({ userName: obj.profile.userName });
      }
      if (obj.preferences && typeof obj.preferences === 'object') {
        this.save(obj.preferences);
      }
      if (obj.bulbyPrefs && typeof obj.bulbyPrefs === 'object' && window.bulbyMemory) {
        window.bulbyMemory.savePrefs(obj.bulbyPrefs);
      }
      if (Array.isArray(obj.conversations) && obj.conversations.length && window.bulbyMemory) {
        window.bulbyMemory.conversations = mergeMode
          ? [...obj.conversations, ...(window.bulbyMemory.conversations || [])].slice(0, 40)
          : obj.conversations.slice(0, 40);
        if (typeof window.bulbyMemory.saveConversations === 'function') {
          window.bulbyMemory.saveConversations();
        }
      }
      if (Array.isArray(obj.favorites)) {
        const current = mergeMode ? JSON.parse(localStorage.getItem('spofy_user_liked_ids') || '[]') : [];
        const merged = Array.from(new Set([...current, ...obj.favorites]));
        localStorage.setItem('spofy_user_liked_ids', JSON.stringify(merged));
        if (window.spofyApp) {
          const set = new Set(merged);
          window.spofyApp.tracks.forEach((t) => { t.liked = set.has(t.id); });
        }
      }
      if (Array.isArray(obj.playlists) && window.spofyApp) {
        if (mergeMode) {
          const existingIds = new Set(window.spofyApp.playlists.map((p) => p.id));
          obj.playlists.forEach((pl) => {
            if (!existingIds.has(pl.id)) window.spofyApp.playlists.push(pl);
          });
        } else {
          window.spofyApp.playlists = obj.playlists;
        }
        window.spofyApp.saveLocalState();
      }
      if (window.spofyApp) {
        window.spofyApp.applyUserConfigToUI();
        window.spofyApp.renderAll();
      }
    }
  }

  window.userPrefs = new UserPreferencesManager();
})();
