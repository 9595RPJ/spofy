// Main Application Logic for "Spofy – Tu Asistente Musical" (Bulby Edition)
// Phase 7.1.5: Strict server-authorized admin writes, retry idempotency,
// Bulby Live AI Assistant Chat, and Secret 5-Tap Admin NIP Access.

const DEFAULT_TRACKS = [
  {
    id: 'trk_junior_h_las_noches',
    title: 'LAS NOCHES',
    artist: 'Junior H',
    album: '$AD BOYZ 4 LIFE II',
    category: 'Música',
    genre: 'Pop',
    duration: 226,
    liked: false,
    provider: 'supabase',
    coverUrl: 'https://jmtdskkkximvhbtxgunp.supabase.co/storage/v1/object/public/audios/covers/junior_h_las_noches.jpg',
    audioUrl: 'https://jmtdskkkximvhbtxgunp.supabase.co/storage/v1/object/public/audios/tracks/junior_h_las_noches.flac'
  }
];

const SPOFY_CURATED_PLAYLISTS = [
  {
    id: 'spofy_pl_estudio',
    name: 'Modo Estudio',
    subtitle: '50 canciones · Concentración',
    emoji: '📚',
    bg: 'linear-gradient(135deg, #2d7a6e 0%, #16443d 100%)',
    query: 'Lo-fi Study Beats'
  },
  {
    id: 'spofy_pl_entreno',
    name: 'Entrenamiento',
    subtitle: '45 canciones · Energía máxima',
    emoji: '🏋️',
    bg: 'linear-gradient(135deg, #c97a4b 0%, #6e3d20 100%)',
    query: 'Workout Hits'
  },
  {
    id: 'spofy_pl_relax',
    name: 'Relax Total',
    subtitle: '60 canciones · Paz interior',
    emoji: '🌿',
    bg: 'linear-gradient(135deg, #3b9c5e 0%, #1b5230 100%)',
    query: 'Acoustic Chill'
  },
  {
    id: 'spofy_pl_viaje',
    name: 'Viaje en Ruta',
    subtitle: '40 canciones · Carretera',
    emoji: '🛣️',
    bg: 'linear-gradient(135deg, #3b7c9c 0%, #193e52 100%)',
    query: 'Junior H'
  }
];

class SpofyApp {
  constructor() {
    this.tracks = [];
    this.playlists = [];
    this.libraryFilter = 'spofy_playlists';
    this.currentBulbyExpr = 'assets/bulby-sing.png';

    // Audio playback state
    this.audio = new Audio();
    this.audio.preload = 'metadata';
    this.queue = [];
    this.currentIndex = 0;
    this.isPlaying = false;
    this.shuffle = false;
    this.repeatMode = 'off';
    this.playbackSpeeds = [1, 1.25, 1.5, 2, 0.75];
    this.speedIndex = 0;

    // Upload & Admin session state (no hardcoded client PIN!)
    this.pendingAudioCoverFile = null;
    this.detectedAudioDuration = 210;
    this.isListenerMode = true; // Clean User View by default
    this.avatarTapCount = 0;
    this.avatarTapTimer = null;
    this._initialized = false;
    this._isSyncingCloud = false;
    this._syncEpoch = 0;
    this._activationEpoch = 0;
    this._lastSyncResult = null;
    this._audioBound = false;
    this._loadToken = 0;
    this._activeAudioBlobUrl = null;
    this.activeScreenId = 'screen-home';
    this.savedScrollByScreen = {};
    this.homeController = null;
    this.playerUI = null;
    this.searchController = null;
    this.libraryController = null;
    this.favoritesController = null;
    this.bulbyChat = null;
    this.settingsController = null;
    this.adminController = null;
  }

  async init() {
    if (this._initialized) return;
    this._initialized = true;

    document.body.classList.add('listener-mode');

    // 1. Instant local initialization (IndexedDB restored BEFORE first render & queue restore, even offline!)
    try {
      await window.storageEngine.init();
    } catch (idbErr) {
      console.warn('IndexedDB init warning:', idbErr);
    }

    await this.loadLocalStateAsync();
    this.bindAudioEvents();
    if (window.HomeController) {
      this.homeController = new window.HomeController(this);
      this.homeController.init();
    }
    if (window.PlayerUIController) {
      this.playerUI = new window.PlayerUIController(this);
      this.playerUI.init();
    }
    if (window.SearchController) {
      this.searchController = new window.SearchController(this);
      this.searchController.init();
    }
    if (window.LibraryController) {
      this.libraryController = new window.LibraryController(this);
      this.libraryController.init();
    }
    if (window.FavoritesController) {
      this.favoritesController = new window.FavoritesController(this);
      this.favoritesController.init();
    }
    if (window.BulbyChatController) {
      this.bulbyChat = new window.BulbyChatController(this);
      this.bulbyChat.init();
    }
    if (window.SettingsController) {
      this.settingsController = new window.SettingsController(this);
      this.settingsController.init();
    }
    if (window.AdminController) {
      this.adminController = new window.AdminController(this);
      this.adminController.init();
    }
    this.bindUIEvents();
    this.applyUserConfigToUI();

    await this.renderAll();

    if (this.tracks.length > 0) {
      const restored = window.playbackQueue && typeof window.playbackQueue.restoreQueueStateAsync === 'function'
        ? await window.playbackQueue.restoreQueueStateAsync(this.tracks)
        : (window.playbackQueue && window.playbackQueue.restoreQueueState(this.tracks));
      if (restored) {
        this.queue = window.playbackQueue.activeQueue;
        this.currentIndex = window.playbackQueue.currentIndex;
        await this.loadTrack(this.currentIndex, false);
      } else {
        if (window.playbackQueue) window.playbackQueue.setQueue(this.tracks, 0, 'Tu música');
        this.queue = window.playbackQueue ? window.playbackQueue.activeQueue : [...this.tracks];
        await this.loadTrack(0, false);
      }
    } else {
      const mp = document.getElementById('mini-player');
      if (mp) mp.classList.add('is-empty');
    }

    // 2. Background cloud sync (strictly READ-ONLY for normal listeners; never overwrites active/paused queue)
    this.syncFromSupabaseOnStartup()
      .then(async (updated) => {
        if (!updated) return;
        const currentTrackId = this.getCurrentTrack()?.id;
        // Only initialize queue if queue is currently empty; never clobber a restored or paused queue!
        if (!this.queue.length && this.tracks.length) {
          if (window.playbackQueue) {
            const idx = currentTrackId ? this.tracks.findIndex((t) => t.id === currentTrackId) : 0;
            window.playbackQueue.setQueue(this.tracks, idx >= 0 ? idx : 0, window.playbackQueue.contextLabel || 'Tu música');
            this.queue = window.playbackQueue.activeQueue;
            this.currentIndex = window.playbackQueue.currentIndex;
          } else {
            this.queue = [...this.tracks];
            this.currentIndex = 0;
          }
          if (!this.audio.src && this.queue.length) {
            await this.loadTrack(this.currentIndex, false);
          }
        }
        await this.renderAll();
      })
      .catch((err) => console.warn('Background cloud sync skipped:', err));
  }

  validateAuthorizedCatalogPayload(authCat) {
    if (!authCat || authCat.ok !== true || !Array.isArray(authCat.tracks) || authCat.tracks.length === 0) {
      return { ok: false, reason: 'empty' };
    }
    const seenIds = new Set();
    const privateTracks = [];
    const storageTracks = [];
    for (const t of authCat.tracks) {
      if (!t || !t.id || typeof t.id !== 'string') return { ok: false, reason: 'invalid_row' };
      if (seenIds.has(t.id)) return { ok: false, reason: 'duplicate_id' };
      seenIds.add(t.id);
      if (t.isPilot === true || String(t.id).startsWith('pilot_gdrive_')) {
        return { ok: false, reason: 'unexpected_pilot_row' };
      }
      if (window.spofyCatalogFilter && window.spofyCatalogFilter.isLegacyBlockedTrack(t)) {
        return { ok: false, reason: 'blocked_legacy_row' };
      }
      if (String(t.audioUrl || '').includes('/functions/v1/drive-bridge') || String(t.audioUrl || '').includes('/drive-bridge?')) {
        return { ok: false, reason: 'legacy_bridge_url' };
      }
      if (t.provider === 'spofy_private') privateTracks.push(t);
      else if (!String(t.audioUrl || '').startsWith('idb://')) storageTracks.push(t);
    }

    const cfg = (window.storageEngine && window.storageEngine.config) || {};
    const expectedPriv = Number(cfg.expectedPrivateCount || 100);
    if (expectedPriv > 0 && privateTracks.length !== expectedPriv) {
      return { ok: false, reason: 'incomplete_private', got: privateTracks.length, expected: expectedPriv };
    }
    if (authCat.privateCount !== undefined && Number(authCat.privateCount) !== privateTracks.length) {
      return { ok: false, reason: 'private_count_mismatch' };
    }
    if (storageTracks.length < 1 || !storageTracks.some((s) => String(s.title || '').trim().toUpperCase() === 'LAS NOCHES')) {
      return { ok: false, reason: 'missing_storage_las_noches' };
    }
    if (authCat.storageCount !== undefined && Number(authCat.storageCount) !== storageTracks.length) {
      return { ok: false, reason: 'storage_count_mismatch' };
    }
    if (authCat.count !== undefined && Number(authCat.count) !== authCat.tracks.length) {
      return { ok: false, reason: 'count_mismatch' };
    }
    return { ok: true, privateCount: privateTracks.length, storageCount: storageTracks.length };
  }

  async syncFromSupabaseOnStartup() {
    if (this._isSyncingCloud) {
      this._lastSyncResult = { ok: false, reason: 'busy' };
      return false;
    }
    if (!window.storageEngine.config.supabaseUrl || !window.storageEngine.config.supabaseAnonKey) {
      this._lastSyncResult = { ok: false, reason: 'unconfigured' };
      return false;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this._lastSyncResult = { ok: false, reason: 'offline' };
      return false;
    }

    this._isSyncingCloud = true;
    const mySyncEpoch = ++this._syncEpoch;
    const myActivationEpoch = this._activationEpoch;
    try {
      const userLikedIds = new Set(this.safeJsonParse(localStorage.getItem('spofy_user_liked_ids'), [], 'spofy_user_liked_ids'));
      const offlineMap = window.storageEngine.getOfflineMap();
      const localBlobMap = new Map(this.tracks.filter((t) => t.blobId).map((t) => [t.id, t.blobId]));

      // Unified authorized listener library flow (startup, retry, and manual update!)
      if (window.listenerAuth) {
        if (window.listenerAuth.hasActiveSession()) {
          try {
            const authCat = await window.listenerAuth.fetchAuthorizedCatalog();
            if (myActivationEpoch !== this._activationEpoch || mySyncEpoch !== this._syncEpoch) {
              this._lastSyncResult = { ok: false, reason: 'superseded' };
              return false;
            }
            const check = this.validateAuthorizedCatalogPayload(authCat);
            if (!check.ok) {
              console.warn('Authorized catalog rejected (keeping last valid catalog):', check);
              this._lastSyncResult = { ok: false, reason: 'incomplete', detail: check.reason };
              return false;
            }
            const cleaned = authCat.tracks.map((rt) => ({
              ...rt,
              liked: userLikedIds.has(rt.id),
              blobId: offlineMap[rt.id] || localBlobMap.get(rt.id) || rt.blobId
            }));
            const byId = new Map(cleaned.map((t) => [t.id, t]));
            this.tracks.forEach((lt) => {
              if (!byId.has(lt.id) && lt.audioUrl && lt.audioUrl.startsWith('idb://')) {
                lt.liked = userLikedIds.has(lt.id);
                byId.set(lt.id, lt);
              }
            });
            const persistedTracks = Array.from(byId.values()).map((t) =>
              window.spofyCatalogFilter ? window.spofyCatalogFilter.sanitizeTrackForPersistence(t) : t
            );
            const committed = await window.storageEngine.saveCatalogAtomic(persistedTracks, 717, new Date().toISOString());
            if (!committed) {
              this._lastSyncResult = { ok: false, reason: 'persist_failed' };
              return false;
            }
            this.tracks = persistedTracks;
            this._lastSyncResult = { ok: true, count: persistedTracks.length, privateCount: check.privateCount, storageCount: check.storageCount };
            return true;
          } catch (lErr) {
            console.warn('Listener catalog sync warning:', lErr && lErr.message);
            if (lErr && (lErr.status === 401 || lErr.revoked)) {
              this._lastSyncResult = { ok: false, reason: 'revoked', error: lErr.message };
              if (window.listenerAuth && myActivationEpoch === this._activationEpoch) {
                window.listenerAuth.openActivationModal(() => this.syncFromSupabaseOnStartup().then((ok) => { if (ok) this.renderAll(); }));
              }
            } else {
              this._lastSyncResult = { ok: false, reason: 'network', error: (lErr && lErr.message) || 'Error de red' };
            }
            // NEVER fall back to the 41 old tracks!
            return false;
          }
        }

        // Without active listener session: prompt activation (if not hidden for admin login) & NEVER fall back to legacy 41!
        this._lastSyncResult = { ok: false, reason: 'auth_required' };
        if (typeof window.listenerAuth.openActivationModal === 'function' && !window.listenerAuth._hiddenForAdmin) {
          window.listenerAuth.openActivationModal(() => this.syncFromSupabaseOnStartup().then((ok) => { if (ok) this.renderAll(); }));
        }
        return false;
      }

      const lastKnownVer = Number(localStorage.getItem('spofy_catalog_version_v1') || '0');
      const remoteState = await window.storageEngine.fetchCatalogVersion();
      if (remoteState && Number(remoteState.catalog_version) === lastKnownVer && this.tracks.length > 0) {
        return false;
      }
      const lastServerCursor = localStorage.getItem('spofy_catalog_last_sync_v1') || '';
      const serverTimeHint = (remoteState && (remoteState.server_time || remoteState.updated_at || remoteState.last_completed_at)) || null;

      let nextTracks = null;
      let nextServerCursor = serverTimeHint;

      // Prefer TRUE INCREMENTAL delta sync using SERVER-EMITTED cursor (immune to ahead device clocks!)
      if (lastServerCursor && this.tracks.length > 0 && typeof window.storageEngine.fetchCatalogDelta === 'function') {
        try {
          const delta = await window.storageEngine.fetchCatalogDelta(lastServerCursor, serverTimeHint);
          if (delta) {
            const byId = new Map(this.tracks.map((t) => [t.id, t]));
            delta.deletedIds.forEach((delId) => {
              const cur = byId.get(delId);
              if (cur && !(cur.audioUrl && cur.audioUrl.startsWith('idb://'))) {
                byId.delete(delId);
              }
            });
            delta.upserts.forEach((rt) => {
              rt.liked = userLikedIds.has(rt.id);
              if (offlineMap[rt.id]) rt.blobId = offlineMap[rt.id];
              else if (localBlobMap.has(rt.id)) rt.blobId = localBlobMap.get(rt.id);
              byId.set(rt.id, rt);
            });
            nextTracks = Array.from(byId.values());
            nextServerCursor = delta.serverCursor || serverTimeHint;
          }
        } catch (deltaErr) {
          console.warn('Incremental delta aborted (falling back to full reconciliation):', deltaErr.message);
          // Do NOT advance cursor or version on mid-page error; attempt full reconciliation below
        }
      }

      // Full deterministic paginated reconciliation if cursor missing or delta had gaps/errors
      if (!nextTracks) {
        const remoteTracks = await window.storageEngine.fetchTracksFromSupabase();
        if (!Array.isArray(remoteTracks)) return false;
        if (remoteTracks.length === 0 && this.tracks.length > 0 && !remoteState) return false;

        const byId = new Map();
        let maxTrackUpdated = serverTimeHint;
        remoteTracks.forEach((rt) => {
          rt.liked = userLikedIds.has(rt.id);
          if (offlineMap[rt.id]) rt.blobId = offlineMap[rt.id];
          else if (localBlobMap.has(rt.id)) rt.blobId = localBlobMap.get(rt.id);
          byId.set(rt.id, rt);
          if (rt.updatedAt && (!maxTrackUpdated || Date.parse(rt.updatedAt) > Date.parse(maxTrackUpdated))) {
            maxTrackUpdated = rt.updatedAt;
          }
        });

        // Preserve strictly local-only tracks (`idb://`)
        this.tracks.forEach((lt) => {
          if (!byId.has(lt.id) && lt.audioUrl && lt.audioUrl.startsWith('idb://')) {
            lt.liked = userLikedIds.has(lt.id);
            byId.set(lt.id, lt);
          }
        });
        nextTracks = Array.from(byId.values());
        nextServerCursor = maxTrackUpdated;
      }

      const targetVer = remoteState && remoteState.catalog_version ? Number(remoteState.catalog_version) : null;
      // Atomic commit ONLY after ALL pages succeeded; saves server cursor (NEVER device clock!)
      const persisted = (window.spofyCatalogFilter ? window.spofyCatalogFilter.filterVisibleTracks(nextTracks) : nextTracks)
        .map((t) => (window.spofyCatalogFilter ? window.spofyCatalogFilter.sanitizeTrackForPersistence(t) : t));
      const committed = await window.storageEngine.saveCatalogAtomic(persisted, targetVer, nextServerCursor);
      if (!committed) return false;
      this.tracks = persisted;
      try { localStorage.setItem('ritmo_playlists', JSON.stringify(this.playlists)); } catch (_) {}
      return true;
    } catch (e) {
      console.warn('Supabase startup sync skipped (keeping local catalog):', e.message);
      return false;
    } finally {
      this._isSyncingCloud = false;
    }
  }

  async loadLocalStateAsync() {
    const rawLiked = localStorage.getItem('spofy_user_liked_ids');
    const likedArr = this.safeJsonParse(rawLiked, [], 'spofy_user_liked_ids');
    const userLikedIds = new Set(Array.isArray(likedArr) ? likedArr : []);
    const offlineMap = window.storageEngine ? window.storageEngine.getOfflineMap() : {};
    const demoIds = new Set(['trk_1', 'trk_2', 'trk_3', 'trk_4', 'trk_5']);

    const normalizeList = (arr) => {
      const cleaned = arr
        .filter((t) => t && t.id && !demoIds.has(t.id) && !(t.audioUrl && t.audioUrl.includes('soundhelix.com')))
        .map((t) => ({
          ...t,
          liked: userLikedIds.has(t.id),
          blobId: offlineMap[t.id] || t.blobId,
          audioUrl: (t.audioUrl || '').replace('http://jmtdskkkximvhbtxgunp.supabase.co/drive-bridge', 'https://jmtdskkkximvhbtxgunp.supabase.co/functions/v1/drive-bridge'),
          coverUrl: (t.coverUrl || '').replace('http://jmtdskkkximvhbtxgunp.supabase.co/drive-bridge', 'https://jmtdskkkximvhbtxgunp.supabase.co/functions/v1/drive-bridge')
        }));
      return window.spofyCatalogFilter ? window.spofyCatalogFilter.filterVisibleTracks(cleaned) : cleaned;
    };

    // 1. Always prefer IndexedDB as the primary catalog source (even offline & for >400 tracks!)
    let idbTracks = null;
    if (window.storageEngine && window.storageEngine.db) {
      idbTracks = await window.storageEngine.loadCatalogFromIndexedDB();
    }

    if (Array.isArray(idbTracks) && idbTracks.length > 0) {
      this.tracks = normalizeList(idbTracks);
    } else {
      // 2. Safe one-time migration from legacy localStorage `ritmo_tracks`
      const rawTracks = localStorage.getItem('ritmo_tracks');
      const parsedTracks = this.safeJsonParse(rawTracks, null, 'ritmo_tracks');
      if (Array.isArray(parsedTracks) && parsedTracks.length > 0) {
        this.tracks = normalizeList(parsedTracks);
        if (window.storageEngine && window.storageEngine.db) {
          await window.storageEngine.saveCatalogToIndexedDB(this.tracks);
        }
      } else {
        this.tracks = [...DEFAULT_TRACKS];
      }
    }

    const rawPlaylists = localStorage.getItem('ritmo_playlists');
    const parsedPlaylists = this.safeJsonParse(rawPlaylists, [], 'ritmo_playlists');
    this.playlists = Array.isArray(parsedPlaylists) ? parsedPlaylists : [];
  }

  safeJsonParse(raw, fallback, keyName) {
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw);
      return parsed !== null && parsed !== undefined ? parsed : fallback;
    } catch (_) {
      // Preserve corrupted data copy for recovery without crashing startup or clearing storage
      if (keyName) {
        try { localStorage.setItem(`${keyName}_corrupt_backup`, String(raw).slice(0, 8000)); } catch (__) {}
      }
      return fallback;
    }
  }

  loadLocalState() {
    const rawTracks = localStorage.getItem('ritmo_tracks');
    const rawPlaylists = localStorage.getItem('ritmo_playlists');
    const rawLiked = localStorage.getItem('spofy_user_liked_ids');

    const likedArr = this.safeJsonParse(rawLiked, [], 'spofy_user_liked_ids');
    const userLikedIds = new Set(Array.isArray(likedArr) ? likedArr : []);

    const demoIds = new Set(['trk_1', 'trk_2', 'trk_3', 'trk_4', 'trk_5']);
    const parsedTracks = this.safeJsonParse(rawTracks, null, 'ritmo_tracks');

    if (Array.isArray(parsedTracks)) {
      const cleaned = parsedTracks
        .filter((t) => t && t.id && !demoIds.has(t.id) && !(t.audioUrl && t.audioUrl.includes('soundhelix.com')))
        .map((t) => ({
          ...t,
          liked: userLikedIds.has(t.id),
          audioUrl: (t.audioUrl || '').replace('http://jmtdskkkximvhbtxgunp.supabase.co/drive-bridge', 'https://jmtdskkkximvhbtxgunp.supabase.co/functions/v1/drive-bridge'),
          coverUrl: (t.coverUrl || '').replace('http://jmtdskkkximvhbtxgunp.supabase.co/drive-bridge', 'https://jmtdskkkximvhbtxgunp.supabase.co/functions/v1/drive-bridge')
        }));
      this.tracks = cleaned.length ? cleaned : [...DEFAULT_TRACKS];
    } else {
      this.tracks = [...DEFAULT_TRACKS];
    }

    const parsedPlaylists = this.safeJsonParse(rawPlaylists, [], 'ritmo_playlists');
    this.playlists = Array.isArray(parsedPlaylists) ? parsedPlaylists : [];
  }

  saveLocalState() {
    // NEVER overwrite normal IndexedDB catalog or localStorage when isolated Pilot Mode is active!
    if (window.spofyPilotMode && window.spofyPilotMode.isActive) {
      return;
    }
    const toPersist = (window.spofyCatalogFilter ? window.spofyCatalogFilter.filterVisibleTracks(this.tracks) : this.tracks)
      .map((t) => (window.spofyCatalogFilter ? window.spofyCatalogFilter.sanitizeTrackForPersistence(t) : t));
    if (window.storageEngine && window.storageEngine.db) {
      window.storageEngine.saveCatalogToIndexedDB(toPersist).catch(() => {});
    }
    try {
      // Avoid QuotaExceededError on large catalogs (>400 tracks live in IndexedDB)
      if (toPersist.length <= 400) {
        localStorage.setItem('ritmo_tracks', JSON.stringify(toPersist));
      }
    } catch (_) {}
    try {
      localStorage.setItem('ritmo_playlists', JSON.stringify(this.playlists));
    } catch (_) {}
  }

  showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove('show'), 2700);
  }

  formatTime(sec) {
    if (!sec || isNaN(sec)) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  // Escape HTML characters like <3 in "DEPR</3$$ED MFKZ" so they never break the DOM or overlap cards!
  escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  setBulbyExpression(exprPath) {
    this.currentBulbyExpr = exprPath;
    ['home-bulby-img', 'mood-bulby-img', 'chat-bulby-avatar'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.src = exprPath;
    });
  }

  // ==================== AUDIO ENGINE (HARDENED PHASE 3) ====================
  bindAudioEvents() {
    if (this._audioBound) return;
    this._audioBound = true;

    this.audio.addEventListener('timeupdate', () => {
      const cur = this.audio.currentTime || 0;
      const curTrack = this.getCurrentTrack();
      const dur = (this.audio.duration && isFinite(this.audio.duration)) ? this.audio.duration : (curTrack?.duration || 0);
      const pct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;

      const miniFill = document.getElementById('mini-progress-fill');
      if (miniFill) miniFill.style.width = `${pct}%`;

      if (this.playerUI) {
        this.playerUI.updateProgressUI(cur, dur);
      }

      if (this.isPlaying && curTrack && window.playbackHistory && !(window.spofyPilotMode && window.spofyPilotMode.isActive)) {
        window.playbackHistory.updatePosition(curTrack.id, cur, dur);
      }
    });

    this.audio.addEventListener('progress', () => {
      if (this.playerUI) {
        const curTrack = this.getCurrentTrack();
        const dur = (this.audio.duration && isFinite(this.audio.duration)) ? this.audio.duration : (curTrack?.duration || 0);
        this.playerUI.updateProgressUI(this.audio.currentTime || 0, dur);
      }
    });

    this.audio.addEventListener('loadedmetadata', () => {
      const dur = this.audio.duration;
      if (dur && isFinite(dur) && dur > 0) {
        if (this.playerUI) this.playerUI.updateProgressUI(this.audio.currentTime || 0, dur);
        if (window.mediaSessionBridge) {
          window.mediaSessionBridge.updatePositionState(dur, this.audio.playbackRate || 1, this.audio.currentTime || 0);
        }
      }
    });

    this.audio.addEventListener('waiting', () => {
      if (this.playerUI) this.playerUI.onPlaybackStateChanged(this.isPlaying, true);
    });

    this.audio.addEventListener('canplay', () => {
      if (this.playerUI) this.playerUI.onPlaybackStateChanged(this.isPlaying, false);
    });

    this.audio.addEventListener('playing', () => {
      this.isPlaying = true;
      this.updatePlayIcons();
      if (this.playerUI) this.playerUI.onPlaybackStateChanged(true, false);
      if (window.mediaSessionBridge) {
        window.mediaSessionBridge.updatePlaybackState(true);
        if (this.audio.duration && isFinite(this.audio.duration)) {
          window.mediaSessionBridge.updatePositionState(this.audio.duration, this.audio.playbackRate || 1, this.audio.currentTime || 0);
        }
      }
    });

    this.audio.addEventListener('ended', () => {
      // Check Sleep Timer "End of Track" mode before advancing
      if (window.sleepTimer && window.sleepTimer.handleTrackEnded(this.audio)) {
        this.isPlaying = false;
        this.updatePlayIcons();
        if (this.playerUI) this.playerUI.onPlaybackStateChanged(false, false);
        return;
      }

      if (window.playbackQueue) {
        if (window.playbackQueue.repeatMode === 'one') {
          this.audio.currentTime = 0;
          this.audio.play().catch(() => {});
          return;
        }
        const nextIdx = window.playbackQueue.advanceNext(false);
        if (nextIdx >= 0) {
          this.loadTrack(nextIdx, true);
        } else {
          this.isPlaying = false;
          this.updatePlayIcons();
          if (this.playerUI) this.playerUI.onPlaybackStateChanged(false, false);
        }
      } else {
        this.nextTrack(false);
      }
    });

    this.audio.addEventListener('play', () => {
      this.isPlaying = true;
      this.updatePlayIcons();
      if (this.playerUI) this.playerUI.onPlaybackStateChanged(true, false);
      if (window.mediaSessionBridge) window.mediaSessionBridge.updatePlaybackState(true);

      const cur = this.getCurrentTrack();
      if (cur && window.playbackHistory && this._recordedPlayId !== cur.id && !(window.spofyPilotMode && window.spofyPilotMode.isActive)) {
        this._recordedPlayId = cur.id;
        window.playbackHistory.recordPlayStart(cur, this.audio.currentTime || 0);
        if (this.homeController) {
          this.homeController.renderContinueListening();
        }
      }
      if (this.homeController) this.homeController.onAudioStateChanged(true);
    });

    this.audio.addEventListener('pause', () => {
      this.isPlaying = false;
      this.updatePlayIcons();
      if (this.playerUI) this.playerUI.onPlaybackStateChanged(false, false);
      if (window.mediaSessionBridge) window.mediaSessionBridge.updatePlaybackState(false);
      if (this.homeController) this.homeController.onAudioStateChanged(false);
    });

    this.audio.addEventListener('error', () => {
      this.isPlaying = false;
      this.updatePlayIcons();
      if (this.playerUI) this.playerUI.onPlaybackStateChanged(false, false);
      if (this.audio.src) {
        this.showToast(navigator.onLine === false ? 'Sin conexión · Reproduce una canción descargada' : 'No se pudo reproducir este archivo ahora');
      }
    });

    // Bind Media Session API actions (Lock Screen / Bluetooth / Android Controls)
    if (window.mediaSessionBridge) {
      window.mediaSessionBridge.bindActions({
        onPlay: () => this.audio.play().catch(() => {}),
        onPause: () => this.audio.pause(),
        onPrev: () => this.prevTrack(),
        onNext: () => this.nextTrack(true),
        onSeekRelative: (delta) => {
          if (this.audio.duration && isFinite(this.audio.duration)) {
            this.audio.currentTime = Math.max(0, Math.min(this.audio.duration, (this.audio.currentTime || 0) + delta));
          }
        },
        onSeekTo: (timeSec) => {
          if (this.audio.duration && isFinite(this.audio.duration)) {
            this.audio.currentTime = Math.max(0, Math.min(this.audio.duration, timeSec));
          }
        }
      });
    }
  }

  getCurrentTrack() {
    if (window.playbackQueue && window.playbackQueue.activeQueue.length) {
      return window.playbackQueue.getCurrentTrack();
    }
    return this.queue[this.currentIndex] || this.tracks[0];
  }

  hasFullCatalogMatch(track) {
    if (!track || !track.isPreview) return true;
    const normTitle = (track.title || '').toLowerCase().replace(/\(.*?\)/g, '').trim();
    const normArtist = (track.artist || '').toLowerCase().split(/[,&]/)[0].trim();
    return this.tracks.some(
      (t) =>
        !t.isPreview &&
        (t.title || '').toLowerCase().replace(/\(.*?\)/g, '').trim() === normTitle &&
        (t.artist || '').toLowerCase().includes(normArtist)
    );
  }

  // Check if a live internet chart song exists in user's Supabase/Drive catalog so we play the full track!
  findFullSupabaseMatch(track) {
    if (!track || !track.isPreview) return track;
    const normTitle = (track.title || '').toLowerCase().replace(/\(.*?\)/g, '').trim();
    const normArtist = (track.artist || '').toLowerCase().split(/[,&]/)[0].trim();
    const match = this.tracks.find(
      (t) =>
        !t.isPreview &&
        (t.title || '').toLowerCase().replace(/\(.*?\)/g, '').trim() === normTitle &&
        (t.artist || '').toLowerCase().includes(normArtist)
    );
    return match || track;
  }

  async playFromList(list, index, options = {}) {
    if (!Array.isArray(list) || !list.length) return;
    const ctxLabel = options.contextLabel || 'Tu música';
    if (window.playbackQueue) {
      window.playbackQueue.setQueue(list, index, ctxLabel);
      this.queue = window.playbackQueue.activeQueue;
      await this.loadTrack(window.playbackQueue.currentIndex, true, options);
    } else {
      this.queue = [...list];
      await this.loadTrack(index, true, options);
    }
  }

  async downloadSingleTrackOffline(track) {
    if (!track) return;
    this.showToast(`Guardando "${track.title}" offline...`);
    try {
      const blobId = await window.storageEngine.downloadTrackForOffline(track);
      if (typeof blobId === 'string') track.blobId = blobId;
      this.saveLocalState();
      await this.updateOfflineButtonState(track);
      this.showToast('Disponible sin internet');
    } catch (e) {
      this.showToast(e.message || 'No se pudo guardar offline en este momento');
    }
  }

  async loadTrack(index, autoPlay = true, options = {}) {
    const loadToken = ++this._loadToken;

    if (window.playbackQueue) {
      if (!window.playbackQueue.activeQueue.length && this.tracks.length) {
        window.playbackQueue.setQueue(this.tracks, 0, 'Tu música');
      }
      const len = window.playbackQueue.activeQueue.length;
      if (!len) {
        const mp = document.getElementById('mini-player');
        if (mp) mp.classList.add('is-empty');
        return;
      }
      if (index < 0) index = len - 1;
      if (index >= len) index = 0;
      window.playbackQueue.currentIndex = index;
      window.playbackQueue.saveQueueState();
      this.queue = window.playbackQueue.activeQueue;
      this.currentIndex = index;
    } else {
      if (!this.queue.length) this.queue = [...this.tracks];
      if (index < 0) index = this.queue.length - 1;
      if (index >= this.queue.length) index = 0;
      this.currentIndex = index;
    }

    const rawTrack = this.getCurrentTrack();
    if (!rawTrack) {
      const mp = document.getElementById('mini-player');
      if (mp) mp.classList.add('is-empty');
      return;
    }

    if (window.spofyCatalogFilter && window.spofyCatalogFilter.isLegacyBlockedTrack(rawTrack)) {
      const mp = document.getElementById('mini-player');
      if (mp) mp.classList.add('is-empty');
      return;
    }

    const track = this.findFullSupabaseMatch(rawTrack);
    // Keep queue identity synchronized when a reliable full catalog match is found
    if (track.id !== rawTrack.id && window.playbackQueue) {
      window.playbackQueue.activeQueue[window.playbackQueue.currentIndex] = track;
    }
    this._recordedPlayId = null;

    const mp = document.getElementById('mini-player');
    if (mp) mp.classList.remove('is-empty');

    if (this.playerUI && autoPlay) {
      this.playerUI.onPlaybackStateChanged(false, true);
    }

    // Resolve playable audio FIRST so cover/lyrics never delay playback start!
    const playableUrl = await window.storageEngine.resolvePlayableUrl(track);
    if (loadToken !== this._loadToken) {
      if (playableUrl && playableUrl.startsWith('blob:')) {
        try { URL.revokeObjectURL(playableUrl); } catch (_) {}
      }
      return;
    }

    // Revoke previous temporary audio blob URL safely
    if (this._activeAudioBlobUrl && this._activeAudioBlobUrl !== playableUrl) {
      try { URL.revokeObjectURL(this._activeAudioBlobUrl); } catch (_) {}
      this._activeAudioBlobUrl = null;
    }
    if (playableUrl && playableUrl.startsWith('blob:')) {
      this._activeAudioBlobUrl = playableUrl;
    }

    if (playableUrl) {
      // Record sanitized playback provenance (source only — NEVER stores raw URLs, tokens, or Drive IDs!)
      const classifyPlaybackSource = (tr, resolved) => {
        if (resolved && resolved.startsWith('blob:')) return 'local-idb';
        if (tr && tr.isPreview) return 'preview';
        const u = String(resolved || (tr && tr.audioUrl) || '');
        if (tr && tr.provider === 'cloudflare_worker_trial') return 'cloudflare-worker-trial';
        if (/\.workers\.dev(?:\/|$|\?)/i.test(u)) return 'cloudflare-worker-trial';
        if (u.includes('/functions/v1/pilot-bridge')) return 'pilot-bridge';
        if (u.includes('/functions/v1/drive-private-bridge')) return 'drive-private-bridge';
        if (u.includes('/functions/v1/drive-bridge')) return 'drive-bridge';
        if (u.includes('/storage/v1/object/')) return 'supabase-storage';
        if (u.startsWith('idb://')) return 'local-idb';
        return 'remoto';
      };
      const provSource = classifyPlaybackSource(track, playableUrl);
      const recordProv = (evtName) => {
        if (!Array.isArray(this._playbackProvenance)) this._playbackProvenance = [];
        this._playbackProvenance.push({
          trackTitle: String(track.title || 'Sin título').slice(0, 60),
          source: provSource,
          event: evtName,
          isOfflineBlob: Boolean(playableUrl && playableUrl.startsWith('blob:')),
          at: new Date().toISOString()
        });
        if (this._playbackProvenance.length > 10) this._playbackProvenance.shift();
      };
      recordProv('load');

      this.audio.pause();
      this.audio.src = playableUrl;
      this.audio.addEventListener('playing', () => {
        if (loadToken === this._loadToken) recordProv('playing');
      }, { once: true });
      if (track.provider === 'spofy_private' && !String(playableUrl).startsWith('blob:') && window.listenerAuth) {
        let retriedListener = false;
        this.audio.addEventListener('error', async () => {
          if (loadToken !== this._loadToken || retriedListener) return;
          retriedListener = true;
          const wasPaused = this.audio.paused;
          const savedPos = Number(this.audio.currentTime || 0);
          const freshUrl = await window.listenerAuth.decoratePrivateMediaUrl(track, 'stream', true);
          if (!freshUrl || loadToken !== this._loadToken) {
            this.showToast('Tu sesión de escucha venció o fue revocada.');
            return;
          }
          this.audio.src = freshUrl;
          this.audio.addEventListener('loadedmetadata', () => {
            if (loadToken === this._loadToken && savedPos > 0) {
              try { this.audio.currentTime = savedPos; } catch (_) {}
            }
          }, { once: true });
          if (!wasPaused) this.audio.play().catch(() => {});
        }, { once: true });
      }
      if (track.mediaMode === 'worker_trial' && !String(playableUrl).startsWith('blob:') && window.spofyPilotMode) {
        let retriedOnError = false;
        this.audio.addEventListener('error', async () => {
          if (loadToken !== this._loadToken || retriedOnError) return;
          retriedOnError = true;
          const wasPaused = this.audio.paused;
          const savedPos = Number(this.audio.currentTime || 0);
          const refreshed = await window.spofyPilotMode.refreshWorkerTicketOnce(track, true);
          if (!refreshed || loadToken !== this._loadToken) {
            this.showToast('El permiso temporal caducó o el modo ahorro no está disponible.');
            return;
          }
          // Retry ONCE strictly on Worker URL (NEVER fallback to Supabase!) keeping position & pause state!
          this.audio.src = refreshed.audioUrl;
          this.audio.addEventListener('loadedmetadata', () => {
            if (loadToken === this._loadToken && savedPos > 0) {
              try { this.audio.currentTime = savedPos; } catch (_) {}
            }
          }, { once: true });
          if (!wasPaused) {
            this.audio.play().catch(() => {});
          }
        }, { once: true });
      }
      const spd = this.playerUI ? this.playerUI.playbackSpeed : 1;
      this.audio.playbackRate = spd;
      if ('preservesPitch' in this.audio) this.audio.preservesPitch = true;
      if ('webkitPreservesPitch' in this.audio) this.audio.webkitPreservesPitch = true;

      // Restore saved playback position if requested from History
      if (options.resumeFromHistory && window.playbackHistory) {
        const resumeAt = window.playbackHistory.getResumePosition(track.id);
        if (resumeAt > 0) {
          this.audio.addEventListener(
            'loadedmetadata',
            () => {
              if (loadToken === this._loadToken && resumeAt < (this.audio.duration || Infinity) - 5) {
                this.audio.currentTime = resumeAt;
              }
            },
            { once: true }
          );
        }
      }
    }

    // Start playback immediately without waiting for cover/lyrics
    if (autoPlay && playableUrl) {
      this.audio.play().catch((err) => {
        if (loadToken === this._loadToken) {
          console.warn('Autoplay note:', err);
          if (this.playerUI) this.playerUI.onPlaybackStateChanged(false, false);
        }
      });
    }

    // Immediate UI metadata update
    document.getElementById('mini-title').textContent = track.title;
    document.getElementById('mini-artist').textContent = track.isPreview
      ? `${track.artist} · Vista previa · ${Math.round(track.duration || 30)} s`
      : track.artist;

    const immediateCover = window.coverManager
      ? window.coverManager.getImmediateCoverUrl(track)
      : (track.coverUrl || '');

    const miniCoverEl = document.getElementById('mini-cover');
    if (miniCoverEl && immediateCover) {
      if (window.coverManager && typeof window.coverManager.applyCoverToImage === 'function') {
        window.coverManager.applyCoverToImage(miniCoverEl, immediateCover, track);
      } else {
        miniCoverEl.src = immediateCover;
        if (window.coverManager) window.coverManager.bindImageFallback(miniCoverEl, immediateCover, track);
      }
    }

    if (this.playerUI) {
      this.playerUI.onTrackLoaded(track, immediateCover);
    }

    this.updateLikeButtons();
    if (this.homeController) {
      this.homeController.updateActiveIndicators();
    }

    // Resolve full-resolution cover asynchronously (guarding against stale track loads)
    const coverUrl = window.coverManager
      ? await window.coverManager.resolveTrackCover(track)
      : (await window.storageEngine.resolveCoverUrl(track.coverUrl)) || immediateCover;

    if (loadToken !== this._loadToken) return;

    if (miniCoverEl && coverUrl) {
      if (window.coverManager && typeof window.coverManager.applyCoverToImage === 'function') {
        window.coverManager.applyCoverToImage(miniCoverEl, coverUrl, track);
      } else if (miniCoverEl.src !== coverUrl) {
        miniCoverEl.src = coverUrl;
        if (window.coverManager) window.coverManager.bindImageFallback(miniCoverEl, coverUrl, track);
      }
    }
    if (this.playerUI) {
      this.playerUI.onTrackLoaded(track, coverUrl);
    }
    if (window.mediaSessionBridge) {
      window.mediaSessionBridge.updateMetadata(track, coverUrl);
    }
  }

  async togglePlay() {
    if (!this.audio.src && this.tracks.length) {
      await this.loadTrack(0, true);
      return;
    }
    if (this.audio.paused) {
      try {
        await this.audio.play();
      } catch (e) {
        this.showToast('Toca de nuevo para reproducir');
      }
    } else {
      this.audio.pause();
    }
  }

  async nextTrack(userInitiated = true) {
    if (window.playbackQueue) {
      const idx = window.playbackQueue.advanceNext(userInitiated);
      if (idx >= 0) await this.loadTrack(idx, true);
      return;
    }
    if (!this.queue.length) return;
    await this.loadTrack((this.currentIndex + 1) % this.queue.length, true);
  }

  async prevTrack() {
    if (this.audio.currentTime > 3) {
      this.audio.currentTime = 0;
      return;
    }
    if (window.playbackQueue) {
      const idx = window.playbackQueue.goPrevious();
      if (idx >= 0) await this.loadTrack(idx, true);
      return;
    }
    if (!this.queue.length) return;
    await this.loadTrack((this.currentIndex - 1 + this.queue.length) % this.queue.length, true);
  }

  updatePlayIcons() {
    const playSvg = '<polygon points="6 4 20 12 6 20 6 4"/>';
    const pauseSvg = '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>';
    const miniIcon = document.getElementById('mini-play-icon');
    if (miniIcon) miniIcon.innerHTML = this.isPlaying ? pauseSvg : playSvg;
    if (this.playerUI) {
      this.playerUI.onPlaybackStateChanged(this.isPlaying, false);
    }
  }

  updateLikeButtons() {
    const track = this.getCurrentTrack();
    const liked = Boolean(track && track.liked);
    const miniBtn = document.getElementById('mini-like-btn');
    const fpBtn = document.getElementById('fp-like-btn');

    if (miniBtn) {
      miniBtn.classList.toggle('is-liked', liked);
      miniBtn.style.color = liked ? '#FF6B7A' : '#FFFBEF';
      const mSvg = miniBtn.querySelector('svg');
      if (mSvg) mSvg.setAttribute('fill', liked ? 'currentColor' : 'none');
    }
    if (fpBtn) {
      fpBtn.classList.toggle('is-liked', liked);
      fpBtn.setAttribute('aria-pressed', String(liked));
      const fSvg = fpBtn.querySelector('svg');
      if (fSvg) fSvg.setAttribute('fill', liked ? 'currentColor' : 'none');
    }
  }

  async updateOfflineButtonState(track) {
    if (this.playerUI && track) {
      await this.playerUI.updateOfflineCapsuleState(track);
    }
  }

  // ==================== RENDERING SCREENS ====================
  async renderAll() {
    if (this.homeController) {
      await this.homeController.renderAllSections();
    } else {
      await this.renderHomeTracks();
    }
    await this.renderLibrary();
    await this.renderFavorites();
  }

  async renderHomeTracks() {
    const container = document.getElementById('home-tracks-list');
    const currentId = this.getCurrentTrack()?.id;

    if (!this.tracks.length) {
      container.innerHTML = `<p style="color:var(--text-secondary); font-size:13px;">Aún no has subido canciones a Supabase.</p>`;
      return;
    }

    const htmlRows = await Promise.all(
      this.tracks.map(async (t) => {
        const cover = (await window.storageEngine.resolveCoverUrl(t.coverUrl)) || 'assets/app-icon.png';
        const isCurrent = t.id === currentId;
        const safeTitle = this.escapeHtml(t.title);
        const safeArtist = this.escapeHtml(t.artist);
        const safeAlbum = t.album ? ` · ${this.escapeHtml(t.album)}` : '';
        return `
        <div class="list-row" data-track-id="${this.escapeHtml(t.id)}">
          <div class="list-row-left">
            <img class="list-thumb" src="${this.escapeHtml(cover)}" alt="${safeTitle}" onerror="this.onerror=null;this.src='assets/app-icon.png';" />
            <div class="list-meta">
              <div class="list-title ${isCurrent ? 'playing' : ''}">${safeTitle}</div>
              <div class="list-sub">${safeArtist}${safeAlbum} · ${this.formatTime(t.duration)}</div>
            </div>
          </div>
          <button class="icon-btn btn-row-like" data-like-id="${this.escapeHtml(t.id)}" style="color:${t.liked ? 'var(--accent-coral)' : 'var(--text-secondary)'}; font-size:18px;">
            ${t.liked ? '♥' : '♡'}
          </button>
        </div>`;
      })
    );

    container.innerHTML = htmlRows.join('');

    container.querySelectorAll('.list-row').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('.btn-row-like')) return;
        const id = row.getAttribute('data-track-id');
        this.queue = [...this.tracks];
        const idx = this.queue.findIndex((x) => x.id === id);
        this.loadTrack(idx >= 0 ? idx : 0, true);
      });
    });

    container.querySelectorAll('.btn-row-like').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleTrackLike(btn.getAttribute('data-like-id'));
      });
    });
  }

  toggleTrackLike(trackId) {
    const t = this.tracks.find((x) => x.id === trackId);
    if (!t) return;
    t.liked = !t.liked;

    // Persist explicit user likes in spofy_user_liked_ids
    const userLikedIds = new Set(JSON.parse(localStorage.getItem('spofy_user_liked_ids') || '[]'));
    if (t.liked) userLikedIds.add(t.id);
    else userLikedIds.delete(t.id);
    localStorage.setItem('spofy_user_liked_ids', JSON.stringify(Array.from(userLikedIds)));

    this.saveLocalState();
    // Keep personal favorites local per device (never overwrite shared catalog table's global liked flag)
    this.updateLikeButtons();
    if (t.liked && this.favoritesController) {
      this.favoritesController.recordFavoriteAdded(t.id);
    }
    if (t.liked && window.bulbyMemory) {
      window.bulbyMemory.recordSignal('favorite', t);
    }
    if (this.homeController) {
      this.homeController.onFavoriteToggled(t.liked);
      this.homeController.renderCollection();
      this.homeController.renderBulbyRecommendations();
    }
    this.renderFavorites();
    this.showToast(t.liked ? 'Añadido a Favoritos' : 'Quitado de Favoritos');
  }

  async renderLibrary() {
    if (this.libraryController) {
      this.libraryController.render();
      return;
    }
  }

  async renderFavorites() {
    if (this.favoritesController) {
      this.favoritesController.render();
      return;
    }
  }

  // ==================== EXPLORE & LIVE CHARTS / NEW RELEASES ====================
  renderTrackResultsList(containerEl, trackList, showRanks = false) {
    if (!trackList || !trackList.length) {
      containerEl.innerHTML = `<p style="font-size:13px; color:var(--text-secondary);">No se encontraron resultados.</p>`;
      return;
    }

    containerEl.innerHTML = trackList
      .map(
        (t, idx) => `
      <div class="list-row" data-live-idx="${idx}">
        <div class="list-row-left">
          ${showRanks ? `<span class="rank-badge">#${t.rank || idx + 1}</span>` : ''}
          <img class="list-thumb" src="${this.escapeHtml(t.coverUrl || 'assets/app-icon.png')}" alt="${this.escapeHtml(t.title)}" onerror="this.onerror=null;this.src='assets/app-icon.png';" />
          <div class="list-meta">
            <div class="list-title">${this.escapeHtml(t.title)}</div>
            <div class="list-sub">${this.escapeHtml(t.artist)} · ${this.escapeHtml(t.releaseDate ? `📅 ${t.releaseDate}` : t.album || t.genre)}</div>
          </div>
        </div>
        <button class="play-circle-lime" style="width:32px; height:32px; font-size:12px;">▶</button>
      </div>`
      )
      .join('');

    containerEl.querySelectorAll('.list-row').forEach((row) => {
      row.addEventListener('click', () => {
        const idx = Number(row.getAttribute('data-live-idx'));
        this.playFromList(trackList, idx, { contextLabel: showRanks ? 'Tendencias' : 'Resultados de búsqueda' });
        const chosen = trackList[idx];
        this.showToast(`Reproduciendo "${chosen.title}" – ${chosen.artist}`);
      });
    });
  }

  async loadExploreTab(mode) {
    const area = document.getElementById('search-results-area');
    const list = document.getElementById('search-results-list');
    const heading = document.getElementById('search-results-heading');
    const genresPane = document.getElementById('explore-genres-pane');

    if (mode === 'genres') {
      area.style.display = 'none';
      genresPane.style.display = 'block';
      return;
    }

    genresPane.style.display = 'none';
    area.style.display = 'block';
    list.innerHTML = `<p style="font-size:13px; color:var(--accent-cream);">🌐 Bulby está consultando información en vivo de internet...</p>`;

    try {
      if (mode === 'top_mx') {
        heading.textContent = '🇲🇽 Top Canciones en México (En Vivo)';
        const chart = await window.bulbyAssistant.fetchTopChart('mx', 15);
        this.renderTrackResultsList(list, chart, true);
      } else if (mode === 'top_global') {
        heading.textContent = '🌍 Top Canciones Mundial (En Vivo)';
        const chart = await window.bulbyAssistant.fetchTopChart('us', 15);
        this.renderTrackResultsList(list, chart, true);
      } else if (mode === 'new_releases') {
        const q = document.getElementById('search-input').value.trim() || 'Junior H';
        heading.textContent = `🆕 Últimos Lanzamientos: ${q}`;
        const releases = await window.bulbyAssistant.searchLatestByArtist(q, 12);
        this.renderTrackResultsList(list, releases, false);
      }
    } catch (e) {
      list.innerHTML = `<p style="font-size:13px; color:var(--accent-coral);">No se pudo conectar al servidor de charts. Revisa tu conexión a internet.</p>`;
    }
  }

  async performSearch(query, forceOnline = false) {
    const q = query.trim();
    const area = document.getElementById('search-results-area');
    const list = document.getElementById('search-results-list');
    const heading = document.getElementById('search-results-heading');
    const genresPane = document.getElementById('explore-genres-pane');

    if (!q) {
      area.style.display = 'none';
      genresPane.style.display = 'block';
      return;
    }

    area.style.display = 'block';
    genresPane.style.display = 'none';

    const localMatches = this.tracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q.toLowerCase()) ||
        t.artist.toLowerCase().includes(q.toLowerCase()) ||
        (t.genre && t.genre.toLowerCase().includes(q.toLowerCase()))
    );

    if (localMatches.length && !forceOnline) {
      heading.textContent = `En tu nube Spofy (${localMatches.length})`;
      this.renderTrackResultsList(list, localMatches, false);
      return;
    }

    heading.textContent = `🌐 Lanzamientos en internet: "${q}"`;
    list.innerHTML = `<p style="font-size:13px; color:var(--accent-cream);">🔍 Buscando canciones y estrenos de "${q}" en internet...</p>`;
    try {
      const onlineTracks = await window.bulbyAssistant.searchLatestByArtist(q, 12);
      this.renderTrackResultsList(list, [...localMatches, ...onlineTracks], false);
    } catch (e) {
      this.renderTrackResultsList(list, localMatches, false);
    }
  }

  // ==================== BULBY INTERACTIVE CHAT ====================
  async sendBulbyMessage(questionText) {
    const q = questionText.trim();
    if (!q) return;

    const msgBox = document.getElementById('bulby-chat-messages');
    const tracksBox = document.getElementById('bulby-chat-tracks');

    const userBubble = document.createElement('div');
    userBubble.className = 'chat-bubble user';
    userBubble.textContent = q;
    msgBox.appendChild(userBubble);

    const loadingBubble = document.createElement('div');
    loadingBubble.className = 'chat-bubble bulby';
    loadingBubble.textContent = '🎧 Consultando charts y lanzamientos en internet...';
    msgBox.appendChild(loadingBubble);
    msgBox.scrollTop = msgBox.scrollHeight;

    try {
      const res = await window.bulbyAssistant.askBulby(q, this.tracks);
      window.bulbyAssistant.playBulbySound('reply');
      const exprMap = {
        sing: 'assets/bulby-sing.png',
        cool: 'assets/bulby-cool.png',
        love: 'assets/bulby-love.png',
        sleep: 'assets/bulby-sleep.png'
      };
      if (res.mood && exprMap[res.mood]) {
        this.setBulbyExpression(exprMap[res.mood]);
      }

      loadingBubble.innerHTML = res.reply
        .replace(/\*\*(.*?)\*\*/g, '<b>$1</b>')
        .replace(/\*(.*?)\*/g, '<i>$1</i>')
        .replace(/\n/g, '<br/>');

      this.renderTrackResultsList(tracksBox, res.tracks || [], q.toLowerCase().includes('top') || q.toLowerCase().includes('méxico'));
    } catch (err) {
      loadingBubble.textContent = 'Hubo un problema al consultar internet, pero aquí tienes tu música de Supabase.';
    }
    msgBox.scrollTop = msgBox.scrollHeight;
  }

  // ==================== UI EVENTS & NAVIGATION ====================
  switchScreen(targetId) {
    const scroller = document.querySelector('.screen-container');

    // Save current screen scroll position
    if (scroller && this.activeScreenId) {
      this.savedScrollByScreen[this.activeScreenId] = scroller.scrollTop;
    }

    // Tapping active tab scrolls smoothly back to top
    if (this.activeScreenId === targetId && scroller) {
      scroller.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    const target = document.getElementById(targetId);
    if (target) target.classList.add('active');

    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-target') === targetId);
    });

    this.activeScreenId = targetId;

    if (this.homeController) {
      this.homeController.setHomeVisible(targetId === 'screen-home');
    }
    if (this.searchController) {
      this.searchController.setVisible(targetId === 'screen-search');
    }
    if (targetId === 'screen-library' && this.libraryController) {
      this.libraryController.render();
    }
    if (targetId === 'screen-favorites' && this.favoritesController) {
      this.favoritesController.render();
    }

    if (scroller) {
      scroller.scrollTop = this.savedScrollByScreen[targetId] || 0;
    }
  }

  bindUIEvents() {
    // Bottom Navigation
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.switchScreen(btn.getAttribute('data-target'));
      });
    });

    // Full-Screen Bulby Assistant open/close (Phase 5)
    const openBulbyChat = () => {
      if (this.bulbyChat) this.bulbyChat.open();
    };

    const talkBulbyBtn = document.getElementById('btn-open-bulby-chat');
    if (talkBulbyBtn) talkBulbyBtn.addEventListener('click', openBulbyChat);

    // Admin quick upload entry point
    const goUpload = () => {
      this.switchScreen('screen-library');
      if (this.libraryController) {
        this.libraryController.setTab('upload');
      }
    };
    const upQuick = document.getElementById('btn-open-upload-quick');
    if (upQuick) upQuick.addEventListener('click', goUpload);
    const homeUp = document.getElementById('home-upload-link');
    if (homeUp) homeUp.addEventListener('click', goUpload);

    // Automatic ID3 / FLAC Metadata Extraction on File Selection
    document.getElementById('audio-cover-input').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      this.pendingAudioCoverFile = file;
      const preview = document.getElementById('audio-cover-preview');
      preview.src = URL.createObjectURL(file);
      preview.style.display = 'block';
    });

    document.getElementById('audio-file-input').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;

      const banner = document.getElementById('audio-meta-detected-banner');
      banner.classList.add('visible');
      banner.textContent = '🔍 Bulby está leyendo los metadatos del archivo...';

      const meta = await window.AudioMetadataReader.extract(file);

      document.getElementById('audio-title-input').value = meta.title || '';
      document.getElementById('audio-artist-input').value = meta.artist || '';
      document.getElementById('audio-album-input').value = meta.album || '';
      this.detectedAudioDuration = meta.duration || 210;
      document.getElementById('audio-duration-display').value = `${this.formatTime(this.detectedAudioDuration)} (${this.detectedAudioDuration}s)`;

      if (meta.coverBlob) {
        this.pendingAudioCoverFile = new File([meta.coverBlob], 'cover.jpg', {
          type: meta.coverBlob.type || 'image/jpeg'
        });
        const preview = document.getElementById('audio-cover-preview');
        preview.src = meta.coverUrl;
        preview.style.display = 'block';
      }

      banner.innerHTML = `✨ <b>Metadatos detectados por Bulby:</b><br/>
        • <b>Título:</b> ${meta.title || '—'} · <b>Artista:</b> ${meta.artist || '—'}<br/>
        • <b>Álbum:</b> ${meta.album || '—'} · <b>Duración:</b> ${this.formatTime(this.detectedAudioDuration)}`;
    });

    // Legacy Drive Sync buttons now route through authorized Admin Drive Sync (never shows fake "carpeta vacía"!)
    const runDriveFolderSync = async (btnEl) => {
      if (!window.adminAuth || !window.adminAuth.isAuthenticated()) {
        this.showToast('Inicia sesión administrativa para sincronizar Google Drive.');
        if (this.adminController) this.adminController.openAuthOrPanel();
        return;
      }
      const origText = btnEl ? btnEl.textContent : '';
      if (btnEl) {
        btnEl.disabled = true;
        btnEl.textContent = 'Sincronizando Drive...';
      }
      this.showToast('Ejecutando sincronización administrativa con Google Drive...');
      try {
        const res = await window.storageEngine.triggerAdminDriveSync();
        const summary = res.summary || {};
        await this.syncFromSupabaseOnStartup();
        await this.renderAll();
        this.showToast(`Sincronizado: ${summary.upserted || 0} actualizadas (${summary.discovered || 0} en Drive).`);
      } catch (err) {
        this.showToast(err.message || 'No se pudo sincronizar Google Drive.');
      } finally {
        if (btnEl) {
          btnEl.disabled = false;
          btnEl.textContent = origText;
        }
      }
    };

    const syncDriveBtn = document.getElementById('btn-sync-gdrive-folder');
    if (syncDriveBtn) {
      syncDriveBtn.addEventListener('click', () => runDriveFolderSync(syncDriveBtn));
    }
    const homeSyncDriveBtn = document.getElementById('home-sync-drive-btn');
    if (homeSyncDriveBtn) {
      homeSyncDriveBtn.addEventListener('click', () => runDriveFolderSync(homeSyncDriveBtn));
    }

    // Full-Screen Ajustes open from Home gear button (Phase 6)
    const openUserSettingsBtn = document.getElementById('btn-open-user-settings');
    if (openUserSettingsBtn) {
      openUserSettingsBtn.addEventListener('click', () => {
        if (this.settingsController) this.settingsController.open();
      });
    }

    document.getElementById('btn-submit-audio').addEventListener('click', async () => {
      const fileInput = document.getElementById('audio-file-input');
      const gdriveInput = document.getElementById('audio-gdrive-link-input');
      const file = fileInput.files[0];
      const gdriveLink = gdriveInput ? gdriveInput.value.trim() : '';

      if (!window.adminAuth || !window.adminAuth.isAuthenticated()) {
        this.showToast('Inicia sesión administrativa para subir o registrar canciones');
        return;
      }

      if (!file && !gdriveLink) {
        this.showToast('Selecciona un archivo de audio o pega un enlace de Google Drive');
        return;
      }

      const btn = document.getElementById('btn-submit-audio');
      const title = document.getElementById('audio-title-input').value.trim() || (file ? file.name : 'Canción de Drive');
      const artist = document.getElementById('audio-artist-input').value.trim() || 'Artista';
      const album = document.getElementById('audio-album-input').value.trim() || 'Google Drive';
      const genre = document.getElementById('audio-genre-input').value;
      const duration = this.detectedAudioDuration || 210;

      // Idempotent draft key so a network failure + retry NEVER duplicates tracks or Storage objects!
      const draftSignature = file
        ? `file:${file.name}:${file.size}:${file.lastModified || 0}:${this.pendingAudioCoverFile ? this.pendingAudioCoverFile.name : ''}`
        : `drive:${gdriveLink}`;
      if (!this._pendingUploadDraft || this._pendingUploadDraft.signature !== draftSignature) {
        const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        this._pendingUploadDraft = {
          signature: draftSignature,
          clientRequestId: `req_${suffix}`,
          trackId: `trk_${suffix}`,
          audioUpload: null,
          coverUpload: null
        };
      }
      const draft = this._pendingUploadDraft;

      btn.disabled = true;
      btn.textContent = 'Guardando en nube...';

      try {
        let audioUrl = '';
        let blobId = null;
        let coverUrl = '';
        let provider = 'supabase';
        let driveFileId = '';
        let storageAudioPath = '';
        let storageCoverPath = '';

        if (gdriveLink && !file) {
          const bridgeInfo = window.storageEngine.buildDriveBridgeTrackUrls(gdriveLink);
          audioUrl = bridgeInfo.audioUrl;
          coverUrl = bridgeInfo.coverUrl;
          driveFileId = bridgeInfo.fileId;
          provider = 'gdrive_bridge';
        } else {
          if (!draft.audioUpload) {
            draft.audioUpload = await window.storageEngine.uploadFile(file, 'tracks', {
              clientRequestId: `${draft.clientRequestId}:audio`
            });
          }
          audioUrl = draft.audioUpload.url;
          storageAudioPath = draft.audioUpload.objectPath || '';
          blobId = draft.audioUpload.blobId;
          provider = draft.audioUpload.provider;
        }

        if (this.pendingAudioCoverFile) {
          if (!draft.coverUpload) {
            draft.coverUpload = await window.storageEngine.uploadFile(this.pendingAudioCoverFile, 'covers', {
              clientRequestId: `${draft.clientRequestId}:cover`
            });
          }
          coverUrl = draft.coverUpload.url;
          storageCoverPath = draft.coverUpload.objectPath || '';
        }

        const newTrack = {
          id: driveFileId ? `gdrive_${driveFileId}` : draft.trackId,
          driveId: driveFileId,
          driveFileId,
          storageAudioPath,
          storageCoverPath,
          title,
          artist,
          album,
          category: 'Música',
          genre,
          audioUrl,
          blobId,
          coverUrl,
          duration,
          liked: false,
          provider,
          createdAt: new Date().toISOString()
        };

        const serverRes = await window.storageEngine.syncTrackToSupabase(newTrack, {
          clientRequestId: draft.clientRequestId
        });
        const confirmedTrack = (serverRes && serverRes.track && window.storageEngine.mapDbRowToTrack)
          ? { ...newTrack, ...window.storageEngine.mapDbRowToTrack(serverRes.track), blobId }
          : newTrack;

        // Deduplicated local update (never inserts duplicate on retry)
        const existingIdx = this.tracks.findIndex((t) => t.id === confirmedTrack.id);
        if (existingIdx >= 0) {
          this.tracks[existingIdx] = confirmedTrack;
        } else {
          this.tracks.unshift(confirmedTrack);
        }
        this.queue = [...this.tracks];
        this.saveLocalState();
        this._pendingUploadDraft = null;

        fileInput.value = '';
        if (gdriveInput) gdriveInput.value = '';
        document.getElementById('audio-title-input').value = '';
        document.getElementById('audio-artist-input').value = '';
        document.getElementById('audio-album-input').value = '';
        document.getElementById('audio-duration-display').value = '';
        document.getElementById('audio-meta-detected-banner').classList.remove('visible');
        this.pendingAudioCoverFile = null;
        document.getElementById('audio-cover-preview').style.display = 'none';

        await this.renderAll();
        await this.loadTrack(0, true);
        this.switchScreen('screen-home');
        this.showToast(`"${title}" guardado y reproduciendo 🎧`);
      } catch (err) {
        this.showToast(`Error: ${err.message}`);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Subir y guardar en Supabase';
      }
    });

    // Secret 5 consecutive taps within 3 seconds on Bulby avatar -> opens Admin NIP Login (NEVER auto-grants admin!)
    let singleTapChatTimer = null;
    let tapTimestamps = [];
    const handleBulbyAvatarTap = () => {
      if (this.homeController && this.homeController.bulby) {
        this.homeController.bulby.triggerTapReaction();
      }
      const now = Date.now();
      tapTimestamps = tapTimestamps.filter((ts) => now - ts <= 3000);
      tapTimestamps.push(now);

      // Cancel single-tap assistant opening as soon as a 2nd tap arrives
      if (tapTimestamps.length >= 2 && singleTapChatTimer) {
        clearTimeout(singleTapChatTimer);
        singleTapChatTimer = null;
      }

      if (tapTimestamps.length === 1) {
        singleTapChatTimer = setTimeout(() => {
          singleTapChatTimer = null;
          if (tapTimestamps.length === 1) {
            tapTimestamps = [];
            openBulbyChat();
          }
        }, 620);
      } else if (tapTimestamps.length >= 5) {
        if (singleTapChatTimer) {
          clearTimeout(singleTapChatTimer);
          singleTapChatTimer = null;
        }
        tapTimestamps = [];
        if (this.adminController) {
          this.adminController.requestAdminAccess();
        }
      }
    };

    const lockBtn = document.getElementById('btn-lock-admin-mode');
    if (lockBtn) {
      lockBtn.addEventListener('click', () => {
        this.isListenerMode = true;
        if (this.adminController) this.adminController.close(true);
      });
    }

    const userAv = document.getElementById('user-avatar-btn');
    if (userAv) userAv.addEventListener('click', handleBulbyAvatarTap);

    // Real-time Microphone Voice Recognition for Bulby Chat & Search
    this.initVoiceRecognition();

    // Mini-Player Controls (Full-Player controls & gestures are managed by PlayerUIController)
    document.getElementById('mini-play-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePlay();
    });
    const miniNextBtn = document.getElementById('mini-next-btn');
    if (miniNextBtn) {
      miniNextBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.nextTrack(true);
      });
    }
    document.getElementById('mini-like-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      const cur = this.getCurrentTrack();
      if (cur) this.toggleTrackLike(cur.id);
    });

    // Cloud Settings Modal
    const openCloudModal = () => document.getElementById('cloud-modal').classList.add('open');
    const closeCloudModal = () => document.getElementById('cloud-modal').classList.remove('open');

    document.getElementById('btn-cloud-settings').addEventListener('click', openCloudModal);
    document.getElementById('btn-close-cloud-modal').addEventListener('click', closeCloudModal);

    document.getElementById('btn-save-cloud-cfg').addEventListener('click', async () => {
      window.storageEngine.saveCloudConfig({
        userName: document.getElementById('cfg-username').value.trim(),
        provider: document.getElementById('cfg-provider').value,
        supabaseUrl: document.getElementById('cfg-sb-url').value.trim(),
        supabaseAnonKey: document.getElementById('cfg-sb-key').value.trim(),
        supabaseBucket: document.getElementById('cfg-sb-bucket').value.trim() || 'audios',
        cloudinaryCloudName: document.getElementById('cfg-cl-name').value.trim(),
        cloudinaryUploadPreset: document.getElementById('cfg-cl-preset').value.trim()
      });

      this.applyUserConfigToUI();
      closeCloudModal();
      this.showToast('Configuración de nube guardada ☁️');
    });

    document.getElementById('btn-export-catalog').addEventListener('click', () => {
      const payload = {
        exportedAt: new Date().toISOString(),
        tracks: this.tracks,
        playlists: this.playlists
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `respaldo-spofy-${Date.now()}.json`;
      a.click();
      this.showToast('Respaldo descargado 📦');
    });

    document.getElementById('input-import-catalog').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async (ev) => {
        try {
          const data = JSON.parse(ev.target.result);
          if (Array.isArray(data.tracks)) this.tracks = data.tracks;
          if (Array.isArray(data.playlists)) this.playlists = data.playlists;
          this.saveLocalState();
          await this.renderAll();
          closeCloudModal();
          this.showToast('¡Catálogo restaurado! 🎉');
        } catch (err) {
          this.showToast('Archivo inválido');
        }
      };
      reader.readAsText(file);
    });
  }

  // ==================== SWIPE-DOWN TO MINIMIZE FULL PLAYER ====================
  initPlayerSwipeDownGesture() {
    const modal = document.getElementById('full-player-modal');
    let startY = 0;
    let currentDeltaY = 0;
    let isDragging = false;

    const onStart = (clientY, target) => {
      // Do not hijack horizontal range sliders
      if (target && (target.tagName === 'INPUT' || target.closest('#fp-seek-slider'))) return;
      startY = clientY;
      currentDeltaY = 0;
      isDragging = true;
    };

    const onMove = (clientY) => {
      if (!isDragging) return;
      const delta = clientY - startY;
      if (delta > 0) {
        currentDeltaY = delta;
        modal.classList.add('dragging');
        modal.style.transform = `translateY(${delta}px)`;
      }
    };

    const onEnd = () => {
      if (!isDragging) return;
      isDragging = false;
      modal.classList.remove('dragging');
      if (currentDeltaY > 95) {
        // Minimize player smoothly
        modal.style.transform = '';
        modal.classList.remove('open');
      } else {
        // Snap back to open state
        modal.style.transform = '';
      }
      currentDeltaY = 0;
    };

    // Touch events (Mobile Android APK)
    modal.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) onStart(e.touches[0].clientY, e.target);
    }, { passive: true });

    modal.addEventListener('touchmove', (e) => {
      if (isDragging && e.touches.length === 1) onMove(e.touches[0].clientY);
    }, { passive: true });

    modal.addEventListener('touchend', onEnd);

    // Mouse drag support (for testing on PC browser)
    const dragZone = document.getElementById('fp-drag-zone');
    if (dragZone) {
      dragZone.addEventListener('mousedown', (e) => onStart(e.clientY, e.target));
      window.addEventListener('mousemove', (e) => {
        if (isDragging) onMove(e.clientY);
      });
      window.addEventListener('mouseup', onEnd);
    }
  }

  // ==================== REAL-TIME VOICE RECOGNITION (MIC) ====================
  initVoiceRecognition() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    const chatMicBtn = document.getElementById('btn-bulby-mic');
    const searchMicBtn = document.getElementById('btn-search-mic');
    const liveBanner = document.getElementById('voice-live-banner');
    const liveStatus = document.getElementById('voice-live-status');
    const stopVoiceBtn = document.getElementById('btn-stop-voice');

    this.isListeningVoice = false;
    this.activeVoiceTarget = 'chat'; // 'chat' | 'search'

    if (!SpeechRec) {
      const warnNoSpeech = () => this.showToast('Tu navegador no soporta reconocimiento de voz directo');
      if (chatMicBtn) chatMicBtn.addEventListener('click', warnNoSpeech);
      if (searchMicBtn) searchMicBtn.addEventListener('click', warnNoSpeech);
      return;
    }

    this.recognition = new SpeechRec();
    this.recognition.lang = 'es-MX';
    this.recognition.interimResults = true;
    this.recognition.continuous = false;

    let latestTranscript = '';

    const setMicUI = (listening) => {
      this.isListeningVoice = listening;
      if (chatMicBtn) chatMicBtn.classList.toggle('listening', listening && this.activeVoiceTarget === 'chat');
      if (searchMicBtn) searchMicBtn.classList.toggle('listening', listening && this.activeVoiceTarget === 'search');
      if (liveBanner) liveBanner.classList.toggle('active', listening && this.activeVoiceTarget === 'chat');
      if (this.homeController) this.homeController.onVoiceStateChanged(listening);
      if (this.searchController && this.activeVoiceTarget === 'search') {
        this.searchController.onVoiceState(listening);
      }
    };

    this.recognition.onstart = () => {
      latestTranscript = '';
      window.bulbyAssistant.playBulbySound('listen');
      setMicUI(true);
      if (liveStatus) liveStatus.textContent = '🎙️ Escuchando en tiempo real... habla ahora';
    };

    this.recognition.onresult = (event) => {
      let interim = '';
      let finalTxt = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const txt = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          finalTxt += txt;
        } else {
          interim += txt;
        }
      }
      latestTranscript = (finalTxt || interim).trim();

      if (this.activeVoiceTarget === 'chat') {
        const inp = document.getElementById('bulby-chat-input');
        if (inp) inp.value = latestTranscript;
        if (liveStatus) liveStatus.textContent = `🎙️ "${latestTranscript}"`;
      } else {
        const sInp = document.getElementById('search-input');
        if (sInp) sInp.value = latestTranscript;
        if (this.searchController) this.searchController.onVoiceState(true, latestTranscript);
      }

      if (finalTxt.trim()) {
        const queryToRun = finalTxt.trim();
        setMicUI(false);
        if (this.activeVoiceTarget === 'chat') {
          document.getElementById('bulby-chat-input').value = '';
          this.sendBulbyMessage(queryToRun);
        } else if (this.searchController) {
          this.searchController.handleVoiceQuery(queryToRun);
        }
      }
    };

    this.recognition.onerror = (e) => {
      setMicUI(false);
      if (e.error === 'not-allowed') {
        this.showToast('Permite el acceso al micrófono 🎙️');
      }
    };

    this.recognition.onend = () => {
      if (this.isListeningVoice && latestTranscript) {
        const q = latestTranscript;
        setMicUI(false);
        if (this.activeVoiceTarget === 'chat') {
          document.getElementById('bulby-chat-input').value = '';
          this.sendBulbyMessage(q);
        } else if (this.searchController) {
          this.searchController.handleVoiceQuery(q);
        }
      } else {
        setMicUI(false);
      }
    };

    const toggleMic = (targetMode) => {
      if (this.isListeningVoice) {
        this.recognition.stop();
        setMicUI(false);
        return;
      }
      this.activeVoiceTarget = targetMode;
      // Pause music briefly while speaking so mic hears clearly
      if (this.isPlaying) {
        this.audio.pause();
      }
      try {
        this.recognition.start();
      } catch (e) {
        console.warn(e);
      }
    };

    if (chatMicBtn) {
      chatMicBtn.addEventListener('click', () => toggleMic('chat'));
    }
    if (searchMicBtn) {
      searchMicBtn.addEventListener('click', () => toggleMic('search'));
    }
    if (stopVoiceBtn) {
      stopVoiceBtn.addEventListener('click', () => {
        this.recognition.stop();
        setMicUI(false);
      });
    }
  }

  applyUserConfigToUI() {
    const cfg = window.storageEngine.config;
    const name = (cfg.userName || '').trim();
    const prefixEl = document.getElementById('greeting-prefix');
    const nameEl = document.getElementById('greeting-user-name');
    const lineEl = document.getElementById('greeting-name');

    if (prefixEl && nameEl) {
      prefixEl.textContent = name ? 'Hola, ' : '¡Hola!';
      nameEl.textContent = name;
      if (lineEl) {
        if (name.length > 18) lineEl.style.fontSize = '21px';
        else if (name.length > 12) lineEl.style.fontSize = '24px';
        else lineEl.style.fontSize = '';
      }
    } else if (lineEl) {
      lineEl.textContent = name ? `Hola, ${name}` : '¡Hola!';
    }

    if (this.bulbyChat) this.bulbyChat.updateGreeting();

    document.getElementById('cfg-username').value = name;
    document.getElementById('cfg-provider').value = cfg.provider || 'supabase';
    document.getElementById('cfg-sb-url').value = cfg.supabaseUrl || '';
    document.getElementById('cfg-sb-key').value = cfg.supabaseAnonKey || '';
    document.getElementById('cfg-sb-bucket').value = cfg.supabaseBucket || 'audios';
    document.getElementById('cfg-cl-name').value = cfg.cloudinaryCloudName || '';
    document.getElementById('cfg-cl-preset').value = cfg.cloudinaryUploadPreset || '';
  }
}

window.addEventListener('DOMContentLoaded', () => {
  if (window.__spofyBooted) return;
  window.__spofyBooted = true;

  // Register OTA Service Worker so future updates load automatically without reinstalling the APK
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('SW register note:', err));
  }

  const otaBtn = document.getElementById('btn-force-ota-update');
  if (otaBtn) {
    otaBtn.addEventListener('click', () => {
      if (window.spofyApp && window.spofyApp.settingsController) {
        window.spofyApp.settingsController.openVersionAndOTA();
      }
    });
  }

  window.spofyApp = new SpofyApp();
  window.spofyApp.init();
}, { once: true });
