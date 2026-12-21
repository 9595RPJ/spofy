// Main Application Logic for "Spofy – Tu Asistente Musical" (Bulby Edition)
// Implements Splash screen, 01 Inicio, 02 Explorar (with Live Charts & New Releases),
// 03 Playlists de Spofy + Supabase Cloud Catalog, 04 Favoritos & "¿Cómo te sientes hoy?" Mood Picker,
// Bulby Live AI Assistant Chat, and Secret 5-Tap PIN (1234) Admin Unlock.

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

    // Upload & Admin PIN state
    this.pendingAudioCoverFile = null;
    this.detectedAudioDuration = 210;
    this.isListenerMode = true; // Clean User View by default
    this.secretPin = '1234';
    this.avatarTapCount = 0;
    this.avatarTapTimer = null;
    this._initialized = false;
    this._isSyncingCloud = false;
    this._audioBound = false;
    this._loadToken = 0;
    this._activeAudioBlobUrl = null;
    this.activeScreenId = 'screen-home';
    this.homeController = null;
    this.playerUI = null;
  }

  async init() {
    if (this._initialized) return;
    this._initialized = true;

    document.body.classList.add('listener-mode');

    // 1. Instant local initialization (never blocked by network or cloud latency)
    this.loadLocalState();
    this.bindAudioEvents();
    if (window.HomeController) {
      this.homeController = new window.HomeController(this);
      this.homeController.init();
    }
    if (window.PlayerUIController) {
      this.playerUI = new window.PlayerUIController(this);
      this.playerUI.init();
    }
    this.bindUIEvents();
    this.applyUserConfigToUI();

    try {
      await window.storageEngine.init();
    } catch (idbErr) {
      console.warn('IndexedDB init warning:', idbErr);
    }

    await this.renderAll();

    if (this.tracks.length > 0) {
      const restored = window.playbackQueue && window.playbackQueue.restoreQueueState(this.tracks);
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

    // 2. Background cloud sync (non-blocking: welcome & Home never wait on Supabase/Drive)
    this.syncFromSupabaseOnStartup()
      .then(async (updated) => {
        if (!updated) return;
        // Preserve active playback queue & current song while refreshing catalog
        const currentTrackId = this.getCurrentTrack()?.id;
        if (!this.isPlaying && this.audio.currentTime === 0) {
          if (window.playbackQueue) {
            const idx = currentTrackId ? this.tracks.findIndex((t) => t.id === currentTrackId) : 0;
            window.playbackQueue.setQueue(this.tracks, idx >= 0 ? idx : 0, window.playbackQueue.contextLabel || 'Tu música');
            this.queue = window.playbackQueue.activeQueue;
            this.currentIndex = window.playbackQueue.currentIndex;
          } else {
            this.queue = [...this.tracks];
            const newIdx = currentTrackId ? this.queue.findIndex((t) => t.id === currentTrackId) : 0;
            this.currentIndex = newIdx >= 0 ? newIdx : 0;
          }
          if (!this.audio.src && this.queue.length) {
            await this.loadTrack(this.currentIndex, false);
          }
        }
        await this.renderAll();
      })
      .catch((err) => console.warn('Background cloud sync skipped:', err));
  }

  async syncFromSupabaseOnStartup() {
    if (this._isSyncingCloud) return false;
    if (!window.storageEngine.config.supabaseUrl || !window.storageEngine.config.supabaseAnonKey) return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;

    this._isSyncingCloud = true;
    try {
      // Remember which tracks the user explicitly liked on this device
      const userLikedIds = new Set(JSON.parse(localStorage.getItem('spofy_user_liked_ids') || '[]'));
      // Preserve local offline blobIds so downloaded tracks stay available offline
      const localBlobMap = new Map(this.tracks.filter((t) => t.blobId).map((t) => [t.id, t.blobId]));

      const byId = new Map();
      // 1. Fetch tracks stored in Supabase table
      try {
        const remoteTracks = await window.storageEngine.fetchTracksFromSupabase();
        if (remoteTracks && remoteTracks.length) {
          remoteTracks.forEach((rt) => {
            rt.liked = userLikedIds.has(rt.id);
            if (localBlobMap.has(rt.id)) rt.blobId = localBlobMap.get(rt.id);
            byId.set(rt.id, rt);
          });
        }
      } catch (sbErr) {
        console.warn('Supabase table fetch skipped:', sbErr.message);
      }

      // 2. Also auto-discover any tracks inside the user's 1 TB Google Drive Folder via the Secure Bridge
      try {
        const driveTracks = await window.storageEngine.fetchTracksFromGoogleDriveBridge();
        if (driveTracks && driveTracks.length) {
          driveTracks.forEach((dt) => {
            dt.liked = userLikedIds.has(dt.id);
            if (localBlobMap.has(dt.id)) dt.blobId = localBlobMap.get(dt.id);
            byId.set(dt.id, dt);
          });
        }
      } catch (driveErr) {
        console.warn('Drive folder startup check:', driveErr.message);
      }

      if (byId.size > 0) {
        this.tracks.forEach((lt) => {
          if (!byId.has(lt.id)) {
            lt.liked = userLikedIds.has(lt.id);
            byId.set(lt.id, lt);
          }
        });
        this.tracks = Array.from(byId.values());
        this.saveLocalState();
        return true;
      }
      return false;
    } catch (e) {
      console.warn('Supabase startup sync warning:', e.message);
      return false;
    } finally {
      this._isSyncingCloud = false;
    }
  }

  loadLocalState() {
    const savedTracks = localStorage.getItem('ritmo_tracks');
    const savedPlaylists = localStorage.getItem('ritmo_playlists');
    const userLikedIds = new Set(JSON.parse(localStorage.getItem('spofy_user_liked_ids') || '[]'));

    const demoIds = new Set(['trk_1', 'trk_2', 'trk_3', 'trk_4', 'trk_5']);
    if (savedTracks) {
      const parsed = JSON.parse(savedTracks)
        .filter((t) => !demoIds.has(t.id) && !(t.audioUrl && t.audioUrl.includes('soundhelix.com')))
        .map((t) => ({
          ...t,
          liked: userLikedIds.has(t.id),
          audioUrl: (t.audioUrl || '').replace('http://jmtdskkkximvhbtxgunp.supabase.co/drive-bridge', 'https://jmtdskkkximvhbtxgunp.supabase.co/functions/v1/drive-bridge'),
          coverUrl: (t.coverUrl || '').replace('http://jmtdskkkximvhbtxgunp.supabase.co/drive-bridge', 'https://jmtdskkkximvhbtxgunp.supabase.co/functions/v1/drive-bridge')
        }));
      this.tracks = parsed.length ? parsed : [...DEFAULT_TRACKS];
    } else {
      this.tracks = [...DEFAULT_TRACKS];
    }

    if (!this.tracks.some((t) => t.id === 'trk_junior_h_las_noches')) {
      this.tracks.unshift({ ...DEFAULT_TRACKS[0], liked: userLikedIds.has('trk_junior_h_las_noches') });
    }

    this.playlists = savedPlaylists ? JSON.parse(savedPlaylists) : [];
    this.saveLocalState();
  }

  saveLocalState() {
    localStorage.setItem('ritmo_tracks', JSON.stringify(this.tracks));
    localStorage.setItem('ritmo_playlists', JSON.stringify(this.playlists));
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

      if (this.isPlaying && curTrack && window.playbackHistory) {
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
      if (cur && window.playbackHistory && this._recordedPlayId !== cur.id) {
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
      this.audio.pause();
      this.audio.src = playableUrl;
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
      miniCoverEl.src = immediateCover;
      if (window.coverManager) window.coverManager.bindImageFallback(miniCoverEl, immediateCover);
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

    if (miniCoverEl && coverUrl && miniCoverEl.src !== coverUrl) {
      miniCoverEl.src = coverUrl;
      if (window.coverManager) window.coverManager.bindImageFallback(miniCoverEl, coverUrl);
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
    window.storageEngine.syncTrackToSupabase(t);
    this.updateLikeButtons();
    if (this.homeController) {
      this.homeController.onFavoriteToggled(t.liked);
      this.homeController.renderCollection();
      this.homeController.renderBulbyRecommendations();
    } else {
      this.renderHomeTracks();
    }
    this.renderFavorites();
    this.showToast(t.liked ? 'Añadido a Favoritos' : 'Quitado de Favoritos');
  }

  async renderLibrary() {
    const container = document.getElementById('library-list-container');
    const uploadPane = document.getElementById('create-upload-pane');

    if (this.libraryFilter === 'upload') {
      uploadPane.style.display = 'block';
      container.innerHTML = '';
      return;
    }
    uploadPane.style.display = 'none';

    if (this.libraryFilter === 'spofy_playlists') {
      const spofyHtml = SPOFY_CURATED_PLAYLISTS.map(
        (pl) => `
        <div class="suggestion-card spofy-curated-pl" data-query="${pl.query}" data-name="${pl.name}">
          <div class="suggestion-left">
            <div class="suggestion-thumb" style="background:${pl.bg}; display:flex; align-items:center; justify-content:center; font-size:30px;">
              ${pl.emoji}
            </div>
            <div>
              <div class="suggestion-title">${pl.name}</div>
              <div class="suggestion-sub">${pl.subtitle}</div>
            </div>
          </div>
          <button class="play-circle-lime">▶</button>
        </div>`
      ).join('');

      const customHtml = this.playlists
        .map(
          (pl) => `
        <div class="suggestion-card custom-user-pl" data-pl-id="${pl.id}">
          <div class="suggestion-left">
            <img class="suggestion-thumb" src="assets/app-icon.png" alt="${pl.name}" />
            <div>
              <div class="suggestion-title">${pl.name}</div>
              <div class="suggestion-sub">${pl.subtitle || 'Tu Playlist en Spofy'}</div>
            </div>
          </div>
          <button class="play-circle-lime">▶</button>
        </div>`
        )
        .join('');

      container.innerHTML = customHtml + spofyHtml;

      container.querySelectorAll('.spofy-curated-pl').forEach((card) => {
        card.addEventListener('click', () => {
          const name = card.getAttribute('data-name');
          this.playFromList(this.tracks, 0, { contextLabel: name });
          this.showToast(`Reproduciendo "${name}"`);
        });
      });

      container.querySelectorAll('.custom-user-pl').forEach((card) => {
        card.addEventListener('click', () => {
          const plId = card.getAttribute('data-pl-id');
          const pl = this.playlists.find((p) => p.id === plId);
          const list = pl && Array.isArray(pl.trackIds) && pl.trackIds.length
            ? this.tracks.filter((t) => pl.trackIds.includes(t.id))
            : this.tracks;
          this.playFromList(list.length ? list : this.tracks, 0, { contextLabel: pl ? pl.name : 'Tu Playlist' });
          this.showToast(`Reproduciendo "${pl ? pl.name : 'Tu Playlist'}"`);
        });
      });
      return;
    }

    // Tu Nube (Supabase tracks)
    const rows = await Promise.all(
      this.tracks.map(async (t) => {
        const cover = (await window.storageEngine.resolveCoverUrl(t.coverUrl)) || 'assets/app-icon.png';
        const safeTitle = this.escapeHtml(t.title);
        const safeArtist = this.escapeHtml(t.artist);
        const safeAlbum = t.album ? ` · ${this.escapeHtml(t.album)}` : '';
        return `
        <div class="list-row" data-lib-track="${this.escapeHtml(t.id)}">
          <div class="list-row-left">
            <img class="list-thumb" src="${this.escapeHtml(cover)}" alt="${safeTitle}" onerror="this.onerror=null;this.src='assets/app-icon.png';" />
            <div class="list-meta">
              <div class="list-title">${safeTitle}</div>
              <div class="list-sub">${safeArtist}${safeAlbum} · ${this.formatTime(t.duration)}</div>
            </div>
          </div>
          ${this.isListenerMode ? '' : `<button class="icon-btn btn-delete-track admin-only" data-del-id="${this.escapeHtml(t.id)}" title="Eliminar" style="color:var(--accent-coral);">🗑</button>`}
        </div>`;
      })
    );
    container.innerHTML = rows.join('');

    container.querySelectorAll('.list-row').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('.btn-delete-track')) return;
        const id = row.getAttribute('data-lib-track');
        const idx = this.tracks.findIndex((x) => x.id === id);
        this.playFromList(this.tracks, idx >= 0 ? idx : 0, { contextLabel: 'Tu biblioteca' });
      });
    });

    container.querySelectorAll('.btn-delete-track').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-del-id');
        if (this.tracks.length <= 1) {
          this.showToast('Conserva al menos 1 canción en tu biblioteca');
          return;
        }
        this.tracks = this.tracks.filter((t) => t.id !== id);
        this.saveLocalState();
        this.renderAll();
        this.showToast('Canción eliminada');
      });
    });
  }

  async renderFavorites() {
    const liked = this.tracks.filter((t) => t.liked);
    document.getElementById('liked-count-subtitle').textContent = `${liked.length} ${liked.length === 1 ? 'canción' : 'canciones'}`;
    const container = document.getElementById('favorites-tracks-list');

    if (!liked.length) {
      container.innerHTML = `<p style="font-size:13px; color:var(--text-secondary);">Toca el corazón ♡ en cualquier canción para guardarla aquí.</p>`;
      return;
    }

    const rows = await Promise.all(
      liked.map(async (t) => {
        const cover = (await window.storageEngine.resolveCoverUrl(t.coverUrl)) || 'assets/app-icon.png';
        const safeTitle = this.escapeHtml(t.title);
        const safeArtist = this.escapeHtml(t.artist);
        const safeAlbum = this.escapeHtml(t.album || 'Spofy');
        return `
        <div class="list-row" data-fav-id="${this.escapeHtml(t.id)}">
          <div class="list-row-left">
            <img class="list-thumb" src="${this.escapeHtml(cover)}" alt="${safeTitle}" onerror="this.onerror=null;this.src='assets/app-icon.png';" />
            <div class="list-meta">
              <div class="list-title">${safeTitle}</div>
              <div class="list-sub">${safeArtist} · ${safeAlbum}</div>
            </div>
          </div>
          <span style="color:var(--accent-coral); font-size:18px;">♥</span>
        </div>`;
      })
    );

    container.innerHTML = rows.join('');
    container.querySelectorAll('.list-row').forEach((row) => {
      row.addEventListener('click', () => {
        const id = row.getAttribute('data-fav-id');
        const idx = liked.findIndex((x) => x.id === id);
        this.playFromList(liked, idx >= 0 ? idx : 0, { contextLabel: 'Tus favoritos' });
      });
    });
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

    // Save Home scroll position when leaving Home
    if (this.activeScreenId === 'screen-home' && targetId !== 'screen-home' && scroller && this.homeController) {
      this.homeController.savedScrollTop = scroller.scrollTop;
    }

    // Tapping active Inicio scrolls smoothly back to top
    if (this.activeScreenId === 'screen-home' && targetId === 'screen-home' && scroller) {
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
      const isHome = targetId === 'screen-home';
      this.homeController.setHomeVisible(isHome);
      if (scroller) {
        scroller.scrollTop = isHome ? this.homeController.savedScrollTop : 0;
      }
    }
  }

  bindUIEvents() {
    // Bottom Navigation
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.switchScreen(btn.getAttribute('data-target'));
      });
    });

    // Bulby Chat Modal open/close & messages
    const openBulbyChat = () => document.getElementById('bulby-chat-modal').classList.add('open');
    const closeBulbyChat = () => document.getElementById('bulby-chat-modal').classList.remove('open');

    const talkBulbyBtn = document.getElementById('btn-open-bulby-chat');
    if (talkBulbyBtn) talkBulbyBtn.addEventListener('click', openBulbyChat);
    document.getElementById('btn-close-bulby-chat').addEventListener('click', closeBulbyChat);

    document.getElementById('btn-send-bulby-chat').addEventListener('click', () => {
      const inp = document.getElementById('bulby-chat-input');
      this.sendBulbyMessage(inp.value);
      inp.value = '';
    });
    document.getElementById('bulby-chat-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        this.sendBulbyMessage(e.target.value);
        e.target.value = '';
      }
    });

    document.querySelectorAll('.bulby-quick-q').forEach((chip) => {
      chip.addEventListener('click', () => {
        this.sendBulbyMessage(chip.getAttribute('data-q'));
      });
    });

    // Explore Screen: Search & Live Charts Tabs
    const searchInput = document.getElementById('search-input');
    searchInput.addEventListener('input', (e) => this.performSearch(e.target.value, false));
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.performSearch(e.target.value, true);
    });
    document.getElementById('btn-search-online').addEventListener('click', () => {
      this.performSearch(searchInput.value || 'Junior H', true);
    });
    document.getElementById('btn-clear-search').addEventListener('click', () => {
      searchInput.value = '';
      this.loadExploreTab('genres');
    });

    document.querySelectorAll('#explore-mode-pills .pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        document.querySelectorAll('#explore-mode-pills .pill').forEach((p) => p.classList.remove('active'));
        pill.classList.add('active');
        this.loadExploreTab(pill.getAttribute('data-explore'));
      });
    });

    document.querySelectorAll('#search-categories-grid .genre-tile').forEach((tile) => {
      tile.addEventListener('click', () => {
        const genre = tile.getAttribute('data-genre');
        searchInput.value = genre;
        this.performSearch(genre, true);
      });
    });

    // Legacy mood cards selector (moved to Home in Phase 2 — safely guarded)
    document.querySelectorAll('#mood-cards-grid .mood-card').forEach((card) => {
      card.addEventListener('click', () => {
        const expr = card.getAttribute('data-expr');
        if (expr) this.setBulbyExpression(expr);
      });
    });

    // Library Filter Pills & Upload Audio
    document.querySelectorAll('#library-filter-pills .pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        document.querySelectorAll('#library-filter-pills .pill').forEach((p) => p.classList.remove('active'));
        pill.classList.add('active');
        this.libraryFilter = pill.getAttribute('data-lib');
        this.renderLibrary();
      });
    });

    document.getElementById('btn-toggle-create-drawer').addEventListener('click', () => {
      const dr = document.getElementById('create-playlist-drawer');
      dr.style.display = dr.style.display === 'none' ? 'block' : 'none';
    });

    document.getElementById('btn-submit-playlist').addEventListener('click', () => {
      const inp = document.getElementById('playlist-name-input');
      const name = inp.value.trim() || 'Mi Playlist Spofy';
      this.playlists.unshift({
        id: `pl_${Date.now()}`,
        name,
        subtitle: `Playlist · ${this.tracks.length} canciones`,
        trackIds: this.tracks.map((t) => t.id)
      });
      this.saveLocalState();
      inp.value = '';
      document.getElementById('create-playlist-drawer').style.display = 'none';
      this.renderLibrary();
      this.showToast(`Playlist "${name}" creada 🌿`);
    });

    const goUpload = () => {
      this.switchScreen('screen-library');
      document.querySelectorAll('#library-filter-pills .pill').forEach((p) => {
        p.classList.toggle('active', p.getAttribute('data-lib') === 'upload');
      });
      this.libraryFilter = 'upload';
      this.renderLibrary();
    };
    document.getElementById('btn-open-upload-quick').addEventListener('click', goUpload);
    document.getElementById('home-upload-link').addEventListener('click', goUpload);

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

    // Manual 1-Tap Google Drive 1 TB Folder Sync button (both on Home and in Upload tab)
    const runDriveFolderSync = async (btnEl) => {
      const origText = btnEl ? btnEl.textContent : '';
      if (btnEl) {
        btnEl.disabled = true;
        btnEl.textContent = '🔄 Escaneando Drive...';
      }
      this.showToast('🔄 Escaneando tu carpeta de Google Drive (1 TB)...');
      try {
        const driveTracks = await window.storageEngine.fetchTracksFromGoogleDriveBridge();
        if (!driveTracks.length) {
          this.showToast('Tu carpeta de Drive está vacía por ahora. ¡Sube un .mp3 o .flac ahí!');
        } else {
          const existingIds = new Set(this.tracks.map((t) => t.id));
          let added = 0;
          driveTracks.forEach((dt) => {
            if (!existingIds.has(dt.id)) {
              this.tracks.unshift(dt);
              added++;
            }
          });
          this.queue = [...this.tracks];
          this.saveLocalState();
          await this.renderAll();
          this.showToast(`¡${driveTracks.length} canciones de Drive sincronizadas (${added} nuevas)! 🎉`);
        }
      } catch (err) {
        this.showToast(`Error al sincronizar Drive: ${err.message}`);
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

    // Public User Settings & Updates Modal (Top-left 3-dots button for ALL users!)
    const userSettingsModal = document.getElementById('user-settings-modal');
    const openUserSettingsBtn = document.getElementById('btn-open-user-settings');
    const closeUserSettingsBtn = document.getElementById('btn-close-user-settings');

    if (openUserSettingsBtn && userSettingsModal) {
      openUserSettingsBtn.addEventListener('click', () => {
        const personalInp = document.getElementById('user-personal-name');
        if (personalInp) {
          personalInp.value = (window.storageEngine.config.userName || '').trim();
        }
        const dynBgChk = document.getElementById('toggle-dynamic-bg');
        if (dynBgChk && window.dynamicBackground) dynBgChk.checked = window.dynamicBackground.enabled;
        const fmtChk = document.getElementById('toggle-format-badge');
        if (fmtChk && window.audioMetadataInspector) fmtChk.checked = window.audioMetadataInspector.showFormatBadge;
        userSettingsModal.classList.add('open');
      });
    }

    const dynBgToggle = document.getElementById('toggle-dynamic-bg');
    if (dynBgToggle) {
      dynBgToggle.addEventListener('change', (e) => {
        if (window.dynamicBackground) {
          window.dynamicBackground.setEnabled(e.target.checked);
          const cur = this.getCurrentTrack();
          const modal = document.getElementById('full-player-modal');
          const coverSrc = document.getElementById('fp-cover')?.src || '';
          if (modal && cur) window.dynamicBackground.applyToElement(modal, cur.id, coverSrc);
        }
      });
    }

    const fmtBadgeToggle = document.getElementById('toggle-format-badge');
    if (fmtBadgeToggle) {
      fmtBadgeToggle.addEventListener('change', (e) => {
        if (window.audioMetadataInspector) {
          window.audioMetadataInspector.setShowFormatBadge(e.target.checked);
          const cur = this.getCurrentTrack();
          if (this.playerUI && cur) {
            this.playerUI.onTrackLoaded(cur, document.getElementById('fp-cover')?.src || '');
          }
        }
      });
    }
    if (closeUserSettingsBtn && userSettingsModal) {
      closeUserSettingsBtn.addEventListener('click', () => {
        userSettingsModal.classList.remove('open');
      });
    }

    const userSyncCatalogBtn = document.getElementById('btn-user-sync-catalog');
    if (userSyncCatalogBtn) {
      userSyncCatalogBtn.addEventListener('click', async () => {
        userSyncCatalogBtn.disabled = true;
        userSyncCatalogBtn.textContent = '🔄 Buscando canciones nuevas...';
        try {
          await this.syncFromSupabaseOnStartup();
          this.queue = [...this.tracks];
          await this.renderAll();
          userSettingsModal.classList.remove('open');
          this.showToast(`¡Catálogo actualizado (${this.tracks.length} canciones disponibles)! 🎵`);
        } catch (err) {
          this.showToast('Catálogo sincronizado');
        } finally {
          userSyncCatalogBtn.disabled = false;
          userSyncCatalogBtn.textContent = '🔄 Buscar nuevas canciones ahora';
        }
      });
    }

    const userOtaBtn = document.getElementById('btn-user-ota-update');
    if (userOtaBtn) {
      userOtaBtn.addEventListener('click', async () => {
        userOtaBtn.textContent = '✨ Descargando última versión...';
        this.showToast('Aplicando última actualización de Spofy...');
        try {
          await this.syncFromSupabaseOnStartup();
          if ('serviceWorker' in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.map((r) => r.update()));
          }
          if ('caches' in window) {
            const keys = await caches.keys();
            await Promise.all(keys.map((k) => caches.delete(k)));
          }
        } catch (_) {}
        setTimeout(() => {
          window.location.reload(true);
        }, 400);
      });
    }

    const savePersonalNameBtn = document.getElementById('btn-save-personal-name');
    if (savePersonalNameBtn) {
      savePersonalNameBtn.addEventListener('click', () => {
        const personalInp = document.getElementById('user-personal-name');
        const newName = personalInp ? personalInp.value.trim() : '';
        window.storageEngine.saveCloudConfig({ userName: newName });
        this.applyUserConfigToUI();
        userSettingsModal.classList.remove('open');
        this.showToast(newName ? `¡Saludo actualizado: ¡Hola, ${newName}! ✨` : '¡Saludo actualizado: ¡Hola! ✨');
      });
    }

    document.getElementById('btn-submit-audio').addEventListener('click', async () => {
      const fileInput = document.getElementById('audio-file-input');
      const gdriveInput = document.getElementById('audio-gdrive-link-input');
      const file = fileInput.files[0];
      const gdriveLink = gdriveInput ? gdriveInput.value.trim() : '';

      if (!file && !gdriveLink) {
        this.showToast('Selecciona un archivo de audio o pega un enlace de Google Drive');
        return;
      }

      const btn = document.getElementById('btn-submit-audio');
      const title = document.getElementById('audio-title-input').value.trim() || (file ? file.name : 'Canción de Drive');
      const artist = document.getElementById('audio-artist-input').value.trim() || 'Artista';
      const album = document.getElementById('audio-album-input').value.trim() || 'Google Drive 1TB';
      const genre = document.getElementById('audio-genre-input').value;
      const duration = this.detectedAudioDuration || 210;

      btn.disabled = true;
      btn.textContent = 'Guardando en nube...';

      try {
        let audioUrl = '';
        let blobId = null;
        let coverUrl = 'assets/app-icon.png';
        let provider = 'supabase';

        if (gdriveLink && !file) {
          const bridgeInfo = window.storageEngine.buildDriveBridgeTrackUrls(gdriveLink);
          audioUrl = bridgeInfo.audioUrl;
          coverUrl = bridgeInfo.coverUrl;
          provider = 'gdrive_bridge';
        } else {
          const audioUpload = await window.storageEngine.uploadFile(file, 'tracks');
          audioUrl = audioUpload.url;
          blobId = audioUpload.blobId;
          provider = audioUpload.provider;
        }

        if (this.pendingAudioCoverFile) {
          const coverUpload = await window.storageEngine.uploadFile(this.pendingAudioCoverFile, 'covers');
          coverUrl = coverUpload.url;
        }

        const newTrack = {
          id: `trk_${Date.now()}`,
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

        await window.storageEngine.syncTrackToSupabase(newTrack);

        this.tracks.unshift(newTrack);
        this.queue = [...this.tracks];
        this.saveLocalState();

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

    // Secret 5-tap on Bulby avatar to unlock Editor Mode with PIN 1234
    // Single tap opens assistant cleanly; 2+ rapid taps suppress assistant so 5 taps open #pin-modal reliably
    let singleTapChatTimer = null;
    const handleBulbyAvatarTap = () => {
      if (this.homeController && this.homeController.bulby) {
        this.homeController.bulby.triggerTapReaction();
      }
      this.avatarTapCount++;

      // Cancel single-tap assistant opening as soon as a 2nd tap arrives
      if (this.avatarTapCount >= 2 && singleTapChatTimer) {
        clearTimeout(singleTapChatTimer);
        singleTapChatTimer = null;
      }

      // Reset multi-tap counter only after 2.2s of inactivity
      clearTimeout(this.avatarTapTimer);
      this.avatarTapTimer = setTimeout(() => {
        this.avatarTapCount = 0;
      }, 2200);

      if (this.avatarTapCount === 1) {
        singleTapChatTimer = setTimeout(() => {
          singleTapChatTimer = null;
          if (this.avatarTapCount === 1) {
            this.avatarTapCount = 0;
            openBulbyChat();
          }
        }, 480);
      } else if (this.avatarTapCount >= 5) {
        clearTimeout(this.avatarTapTimer);
        if (singleTapChatTimer) {
          clearTimeout(singleTapChatTimer);
          singleTapChatTimer = null;
        }
        this.avatarTapCount = 0;
        const pinInput = document.getElementById('admin-pin-input');
        pinInput.value = '';
        document.getElementById('pin-modal').classList.add('open');
        setTimeout(() => pinInput.focus(), 100);
      }
    };

    const unlockEditorWithPin = () => {
      const pinInput = document.getElementById('admin-pin-input');
      if (pinInput.value.trim() === this.secretPin) {
        this.isListenerMode = false;
        document.body.classList.remove('listener-mode');
        document.getElementById('pin-modal').classList.remove('open');
        this.renderLibrary();
        this.showToast('🔓 Modo Editor desbloqueado');
      } else {
        pinInput.value = '';
        this.showToast('❌ PIN incorrecto');
      }
    };

    document.getElementById('btn-submit-pin').addEventListener('click', unlockEditorWithPin);
    document.getElementById('admin-pin-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') unlockEditorWithPin();
    });
    document.getElementById('btn-close-pin-modal').addEventListener('click', () => {
      document.getElementById('pin-modal').classList.remove('open');
    });

    document.getElementById('btn-lock-admin-mode').addEventListener('click', () => {
      this.isListenerMode = true;
      document.body.classList.add('listener-mode');
      this.libraryFilter = 'spofy_playlists';
      this.renderLibrary();
      this.showToast('🔒 Modo Editor bloqueado (Vista Usuario)');
    });

    document.getElementById('user-avatar-btn').addEventListener('click', handleBulbyAvatarTap);
    document.getElementById('search-avatar-btn').addEventListener('click', handleBulbyAvatarTap);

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
      }

      if (finalTxt.trim()) {
        const queryToRun = finalTxt.trim();
        setMicUI(false);
        if (this.activeVoiceTarget === 'chat') {
          document.getElementById('bulby-chat-input').value = '';
          this.sendBulbyMessage(queryToRun);
        } else {
          this.performSearch(queryToRun, true);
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
        } else {
          this.performSearch(q, true);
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
    otaBtn.addEventListener('click', async () => {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      window.location.reload(true);
    });
  }

  window.spofyApp = new SpofyApp();
  window.spofyApp.init();
}, { once: true });
