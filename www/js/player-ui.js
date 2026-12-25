// Spofy Phase 3 – Full-Screen Musical Player UI Controller (OPCIÓN A)
// Coordinates the Option A full-screen player layout, dynamic background, scrubbable progress bar,
// 4-bar equalizer, speed picker with preservesPitch, validated offline download with progress & cancel,
// reorderable playback queue, synchronized lyrics, sleep timer, technical info, 3-dots options,
// add-to-playlist multi-select, and touch gestures.

(function () {
  'use strict';

  const SPEED_PREF_KEY = 'spofy_playback_speed_v1';

  class PlayerUIController {
    constructor(app) {
      this.app = app;
      this.isOpen = false;
      this.isScrubbing = false;
      this.scrubFraction = 0;
      this.lyricsOpen = false;
      this.playbackSpeed = this.loadSavedSpeed();
      this.downloadAbort = null;
      this.downloadingTrackId = null;
      this.gestures = null;
      this._bound = false;
    }

    loadSavedSpeed() {
      try {
        const val = parseFloat(localStorage.getItem(SPEED_PREF_KEY));
        if (val && val >= 0.5 && val <= 2) return val;
      } catch (_) {}
      return 1;
    }

    saveSpeed(speed) {
      try {
        localStorage.setItem(SPEED_PREF_KEY, String(speed));
      } catch (_) {}
    }

    esc(str) {
      return this.app.escapeHtml(str);
    }

    init() {
      if (this._bound) return;
      this._bound = true;

      this.applyPlaybackSpeed(this.playbackSpeed, false);
      this.bindHeaderAndControls();
      this.bindProgressScrubber();
      this.bindSpeedModal();
      this.bindQueueModal();
      this.bindTimerModal();
      this.bindLyricsEvents();
      this.bindOptionsAndInfoModals();
      this.bindAddToPlaylistModal();
      this.bindBackButtonSupport();

      // Wire Sleep Timer UI updates
      if (window.sleepTimer) {
        window.sleepTimer.setHandlers({
          onTick: (state) => this.updateTimerUI(state),
          onExpire: () => {
            this.app.showToast('Temporizador finalizado · Reproducción pausada');
            this.updateTimerUI({ active: false, label: '' });
          }
        });
      }

      // Wire Touch Gestures
      const modal = document.getElementById('full-player-modal');
      const artwork = document.getElementById('fp-artwork-stage');
      if (window.PlayerGestureController && modal && artwork) {
        this.gestures = new window.PlayerGestureController(modal, artwork, {
          onMinimize: () => this.close(),
          onNext: () => this.app.nextTrack(true),
          onPrev: () => this.app.prevTrack(),
          onOpenQueue: () => this.openQueueSheet(),
          onSingleTapLyrics: () => this.toggleLyricsView(),
          onDoubleTapFavorite: () => this.handleDoubleTapFavorite()
        });
      }

      this.syncShuffleRepeatUI();
    }

    open() {
      const modal = document.getElementById('full-player-modal');
      if (!modal) return;
      modal.style.transform = '';
      modal.classList.add('open');
      this.isOpen = true;
      document.body.classList.add('player-open');

      // Update context, cover, dynamic background, and button states
      const cur = this.app.getCurrentTrack();
      if (cur) {
        this.onTrackLoaded(cur, document.getElementById('fp-cover')?.src || '');
      }
      if (this.app.homeController) {
        this.app.homeController.setHomeVisible(false);
      }
    }

    close() {
      const modal = document.getElementById('full-player-modal');
      if (!modal) return;
      modal.style.transform = '';
      modal.classList.remove('open');
      this.isOpen = false;
      document.body.classList.remove('player-open');
      this.closeAllSheets();
      if (this.lyricsOpen) this.setLyricsOpen(false);
      if (this.app.homeController && this.app.activeScreenId === 'screen-home') {
        this.app.homeController.setHomeVisible(true);
      }
    }

    closeAllSheets() {
      [
        'fp-options-modal',
        'fp-speed-modal',
        'fp-queue-modal',
        'fp-timer-modal',
        'fp-info-modal',
        'fp-add-playlist-modal'
      ].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.classList.remove('open');
      });
    }

    bindBackButtonSupport() {
      // Close any open sheet on overlay backdrop click
      [
        'fp-options-modal',
        'fp-speed-modal',
        'fp-queue-modal',
        'fp-timer-modal',
        'fp-info-modal',
        'fp-add-playlist-modal'
      ].forEach((id) => {
        const overlay = document.getElementById(id);
        if (overlay) {
          overlay.addEventListener('click', (e) => {
            if (e.target === overlay) overlay.classList.remove('open');
          });
        }
      });

      // Android hardware back / Escape key closes sheets first, then lyrics, then minimizes player
      window.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        const openSheet = document.querySelector('#fp-options-modal.open, #fp-speed-modal.open, #fp-queue-modal.open, #fp-timer-modal.open, #fp-info-modal.open, #fp-add-playlist-modal.open');
        if (openSheet) {
          openSheet.classList.remove('open');
          return;
        }
        if (this.lyricsOpen) {
          this.setLyricsOpen(false);
          return;
        }
        if (this.isOpen) this.close();
      });
    }

    // ==================== TRACK & PLAYBACK STATE SYNC ====================
    onTrackLoaded(track, resolvedCoverUrl) {
      if (!track) return;

      const ctxEl = document.getElementById('fp-context-label');
      if (ctxEl && window.playbackQueue) {
        ctxEl.textContent = window.playbackQueue.contextLabel || 'Tu música';
      }

      const titleEl = document.getElementById('fp-title');
      const artistEl = document.getElementById('fp-artist');
      if (titleEl) titleEl.textContent = track.title || 'Sin título';
      if (artistEl) artistEl.textContent = track.artist || 'Artista';

      // Format badge (FLAC / MP3 / AAC) — only when real & enabled in Settings
      const fmtBadge = document.getElementById('fp-format-badge');
      if (fmtBadge && window.audioMetadataInspector) {
        const fmt = window.audioMetadataInspector.detectFormatLabel(track);
        const show = window.audioMetadataInspector.showFormatBadge && Boolean(fmt) && !track.isPreview;
        fmtBadge.textContent = fmt;
        fmtBadge.classList.toggle('visible', show);
      }

      // Preview badge (only when truly playing a 30s preview)
      const prevBadge = document.getElementById('fp-preview-badge');
      if (prevBadge) {
        const isPrev = Boolean(track.isPreview);
        const durSec = Math.round(track.duration || 30);
        prevBadge.textContent = `Vista previa · ${durSec} s`;
        prevBadge.classList.toggle('visible', isPrev);
      }

      // Smooth cover swap (always cancels pending retry from previous track on #fp-cover)
      const fpCover = document.getElementById('fp-cover');
      if (fpCover && resolvedCoverUrl) {
        const changed = fpCover.src !== resolvedCoverUrl;
        if (changed) fpCover.classList.add('is-swapping');
        if (window.coverManager && typeof window.coverManager.applyCoverToImage === 'function') {
          window.coverManager.applyCoverToImage(fpCover, resolvedCoverUrl, track);
        } else if (changed) {
          fpCover.src = resolvedCoverUrl;
          if (window.coverManager) window.coverManager.bindImageFallback(fpCover, resolvedCoverUrl, track);
        }
        if (changed) setTimeout(() => fpCover.classList.remove('is-swapping'), 180);
      }

      // Dynamic cover-matched dark forest background
      const modal = document.getElementById('full-player-modal');
      if (modal && window.dynamicBackground) {
        window.dynamicBackground.applyToElement(modal, track.id, resolvedCoverUrl);
      }

      // Reset progress bar visual to 0 until timeupdate arrives
      this.updateProgressUI(0, track.duration || 0);
      this.syncShuffleRepeatUI();
      this.updateOfflineCapsuleState(track);

      // Refresh lyrics non-blocking if lyrics overlay is open
      if (this.lyricsOpen) {
        this.loadLyricsForCurrentTrack();
      }

      // Refresh queue sheet if open
      const qModal = document.getElementById('fp-queue-modal');
      if (qModal && qModal.classList.contains('open')) {
        this.renderQueueSheet();
      }
    }

    onPlaybackStateChanged(isPlaying, isLoading = false) {
      const eq = document.getElementById('fp-title-eq');
      if (eq) eq.classList.toggle('paused', !isPlaying || isLoading);

      const playBtn = document.getElementById('fp-play-btn');
      const playIcon = document.getElementById('fp-play-icon');
      if (playBtn) playBtn.classList.toggle('is-loading', isLoading);

      if (playIcon) {
        if (isLoading) {
          playIcon.innerHTML = '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2.6" stroke-dasharray="34 18" stroke-linecap="round"/>';
        } else if (isPlaying) {
          playIcon.innerHTML = '<rect x="6" y="4" width="4.2" height="16" rx="1.4"/><rect x="13.8" y="4" width="4.2" height="16" rx="1.4"/>';
        } else {
          playIcon.innerHTML = '<polygon points="7 4 20 12 7 20 7 4"/>';
        }
      }
    }

    updateProgressUI(currentTime, duration) {
      if (this.isScrubbing) return;
      const dur = duration && isFinite(duration) && duration > 0 ? duration : 0;
      const cur = currentTime && isFinite(currentTime) ? currentTime : 0;
      const pct = dur > 0 ? Math.min(100, Math.max(0, (cur / dur) * 100)) : 0;

      const fill = document.getElementById('fp-progress-fill');
      const thumb = document.getElementById('fp-progress-thumb');
      const curEl = document.getElementById('fp-current-time');
      const totEl = document.getElementById('fp-total-time');
      const zone = document.getElementById('fp-progress-zone');

      if (fill) fill.style.width = `${pct}%`;
      if (thumb) thumb.style.left = `${pct}%`;
      if (curEl) curEl.textContent = this.app.formatTime(cur);
      if (totEl && dur > 0) totEl.textContent = this.app.formatTime(dur);
      if (zone) zone.setAttribute('aria-valuenow', String(Math.round(pct)));

      // Update buffered bar
      const bufBar = document.getElementById('fp-buffered-bar');
      const audio = this.app.audio;
      if (bufBar && audio && dur > 0 && audio.buffered && audio.buffered.length > 0) {
        try {
          const end = audio.buffered.end(audio.buffered.length - 1);
          bufBar.style.width = `${Math.min(100, (end / dur) * 100)}%`;
        } catch (_) {}
      }

      // Sync active lyrics line
      if (this.lyricsOpen && window.lyricsEngine && window.lyricsEngine.isSynced) {
        this.syncLyricsHighlight(cur);
      }
    }

    syncShuffleRepeatUI() {
      const q = window.playbackQueue;
      if (!q) return;

      const shufBtn = document.getElementById('fp-shuffle-btn');
      if (shufBtn) {
        shufBtn.classList.toggle('is-active', q.shuffle);
        shufBtn.classList.toggle('is-muted', !q.shuffle);
        shufBtn.setAttribute('aria-pressed', String(q.shuffle));
      }

      const repBtn = document.getElementById('fp-repeat-btn');
      if (repBtn) {
        repBtn.classList.toggle('is-active', q.repeatMode !== 'off');
        repBtn.classList.toggle('is-muted', q.repeatMode === 'off');
        repBtn.classList.toggle('is-repeat-one', q.repeatMode === 'one');
        repBtn.setAttribute('aria-pressed', String(q.repeatMode !== 'off'));
      }
    }

    // ==================== HEADER, MAIN CONTROLS & CAPSULE ====================
    bindHeaderAndControls() {
      const miniOpen = document.getElementById('mini-open-full');
      if (miniOpen) miniOpen.addEventListener('click', () => this.open());

      const closeBtn = document.getElementById('fp-close-btn');
      if (closeBtn) closeBtn.addEventListener('click', () => this.close());

      const optBtn = document.getElementById('fp-options-btn');
      if (optBtn) optBtn.addEventListener('click', () => this.openOptionsSheet());

      const timerChip = document.getElementById('fp-timer-chip');
      if (timerChip) timerChip.addEventListener('click', () => this.openTimerSheet());

      const playBtn = document.getElementById('fp-play-btn');
      if (playBtn) playBtn.addEventListener('click', () => this.app.togglePlay());

      const nextBtn = document.getElementById('fp-next-btn');
      if (nextBtn) nextBtn.addEventListener('click', () => this.app.nextTrack(true));

      const prevBtn = document.getElementById('fp-prev-btn');
      if (prevBtn) prevBtn.addEventListener('click', () => this.app.prevTrack());

      const likeBtn = document.getElementById('fp-like-btn');
      if (likeBtn) {
        likeBtn.addEventListener('click', () => {
          const cur = this.app.getCurrentTrack();
          if (cur) this.app.toggleTrackLike(cur.id);
        });
      }

      const addPlBtn = document.getElementById('fp-add-to-playlist-btn');
      if (addPlBtn) addPlBtn.addEventListener('click', () => this.openAddToPlaylistSheet());

      const shufBtn = document.getElementById('fp-shuffle-btn');
      if (shufBtn) {
        shufBtn.addEventListener('click', () => {
          if (!window.playbackQueue) return;
          const active = window.playbackQueue.toggleShuffle();
          this.syncShuffleRepeatUI();
          this.app.showToast(active ? 'Aleatorio activado' : 'Aleatorio desactivado');
        });
      }

      const repBtn = document.getElementById('fp-repeat-btn');
      if (repBtn) {
        repBtn.addEventListener('click', () => {
          if (!window.playbackQueue) return;
          const mode = window.playbackQueue.cycleRepeatMode();
          this.syncShuffleRepeatUI();
          const labels = { off: 'Repetir desactivado', all: 'Repetir cola', one: 'Repetir canción' };
          this.app.showToast(labels[mode] || 'Repetir');
        });
      }

      // Compact Bottom Capsule buttons
      const speedBtn = document.getElementById('fp-speed-btn');
      if (speedBtn) speedBtn.addEventListener('click', () => this.openSpeedSheet());

      const offlineBtn = document.getElementById('fp-offline-btn');
      if (offlineBtn) offlineBtn.addEventListener('click', () => this.handleOfflineButtonTap());

      const queueBtn = document.getElementById('fp-queue-btn');
      if (queueBtn) queueBtn.addEventListener('click', () => this.openQueueSheet());
    }

    handleDoubleTapFavorite() {
      const cur = this.app.getCurrentTrack();
      if (!cur) return;
      if (!cur.liked) {
        this.app.toggleTrackLike(cur.id);
      }
      const burst = document.getElementById('fp-heart-burst');
      if (burst) {
        burst.classList.add('pop');
        clearTimeout(this._burstTimer);
        this._burstTimer = setTimeout(() => burst.classList.remove('pop'), 650);
      }
    }

    // ==================== SCRUBBABLE PROGRESS BAR ====================
    bindProgressScrubber() {
      const zone = document.getElementById('fp-progress-zone');
      if (!zone) return;

      const calcFraction = (clientX) => {
        const rect = zone.getBoundingClientRect();
        if (!rect.width) return 0;
        return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      };

      const previewScrub = (frac) => {
        this.scrubFraction = frac;
        const pct = frac * 100;
        const fill = document.getElementById('fp-progress-fill');
        const thumb = document.getElementById('fp-progress-thumb');
        const curEl = document.getElementById('fp-current-time');
        const dur = this.getEffectiveDuration();

        if (fill) fill.style.width = `${pct}%`;
        if (thumb) thumb.style.left = `${pct}%`;
        if (curEl && dur > 0) curEl.textContent = this.app.formatTime(frac * dur);
      };

      const commitScrub = () => {
        if (!this.isScrubbing) return;
        this.isScrubbing = false;
        zone.classList.remove('is-scrubbing');
        const dur = this.getEffectiveDuration();
        if (dur > 0 && this.app.audio) {
          const targetSec = this.scrubFraction * dur;
          try {
            this.app.audio.currentTime = targetSec;
            if (window.mediaSessionBridge) {
              window.mediaSessionBridge.updatePositionState(dur, this.app.audio.playbackRate, targetSec);
            }
          } catch (_) {
            this.app.showToast('Esta fuente no permite desplazarse en este momento');
          }
        }
      };

      zone.addEventListener('pointerdown', (e) => {
        this.isScrubbing = true;
        zone.classList.add('is-scrubbing');
        try {
          zone.setPointerCapture(e.pointerId);
        } catch (_) {}
        previewScrub(calcFraction(e.clientX));
      });

      zone.addEventListener('pointermove', (e) => {
        if (!this.isScrubbing) return;
        previewScrub(calcFraction(e.clientX));
      });

      zone.addEventListener('pointerup', commitScrub);
      zone.addEventListener('pointercancel', commitScrub);
    }

    getEffectiveDuration() {
      const a = this.app.audio;
      if (a && a.duration && isFinite(a.duration) && a.duration > 0) return a.duration;
      const cur = this.app.getCurrentTrack();
      return cur && cur.duration ? cur.duration : 0;
    }

    // ==================== SPEED PICKER ====================
    applyPlaybackSpeed(speed, notify = true) {
      const clamped = Math.min(2, Math.max(0.5, Number(speed) || 1));
      this.playbackSpeed = Math.round(clamped * 100) / 100;
      this.saveSpeed(this.playbackSpeed);

      if (this.app.audio) {
        this.app.audio.playbackRate = this.playbackSpeed;
        if ('preservesPitch' in this.app.audio) this.app.audio.preservesPitch = true;
        if ('webkitPreservesPitch' in this.app.audio) this.app.audio.webkitPreservesPitch = true;
      }

      const labelEl = document.getElementById('fp-speed-label');
      const disp = Number.isInteger(this.playbackSpeed) ? `${this.playbackSpeed}×` : `${this.playbackSpeed}×`;
      if (labelEl) labelEl.textContent = `${disp} Velocidad`;

      const fineVal = document.getElementById('fp-speed-fine-val');
      const slider = document.getElementById('fp-speed-slider');
      if (fineVal) fineVal.textContent = `${this.playbackSpeed.toFixed(2)}×`;
      if (slider) slider.value = String(this.playbackSpeed);

      document.querySelectorAll('#fp-speed-grid .speed-opt-btn[data-speed]').forEach((btn) => {
        btn.classList.toggle('active', parseFloat(btn.dataset.speed) === this.playbackSpeed);
      });

      if (notify) this.app.showToast(`Velocidad: ${disp}`);
    }

    openSpeedSheet() {
      this.applyPlaybackSpeed(this.playbackSpeed, false);
      const modal = document.getElementById('fp-speed-modal');
      if (modal) modal.classList.add('open');
    }

    bindSpeedModal() {
      const closeBtn = document.getElementById('btn-close-fp-speed');
      if (closeBtn) closeBtn.addEventListener('click', () => document.getElementById('fp-speed-modal').classList.remove('open'));

      document.querySelectorAll('#fp-speed-grid .speed-opt-btn[data-speed]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.applyPlaybackSpeed(parseFloat(btn.dataset.speed), true);
        });
      });

      const resetBtn = document.getElementById('fp-speed-reset-btn');
      if (resetBtn) resetBtn.addEventListener('click', () => this.applyPlaybackSpeed(1, true));

      const slider = document.getElementById('fp-speed-slider');
      if (slider) {
        slider.addEventListener('input', (e) => {
          this.applyPlaybackSpeed(parseFloat(e.target.value), false);
        });
      }
    }

    // ==================== VALIDATED OFFLINE DOWNLOADS ====================
    async updateOfflineCapsuleState(track) {
      const btn = document.getElementById('fp-offline-btn');
      const label = document.getElementById('fp-offline-label');
      const icon = document.getElementById('fp-offline-icon');
      if (!btn || !label || !icon || !track) return;

      if (this.downloadingTrackId === track.id) return;

      const blobId = track.blobId || `offline_${track.id}`;
      const isSaved =
        (track.audioUrl && track.audioUrl.startsWith('idb://')) ||
        (window.storageEngine && window.storageEngine.db && (await window.storageEngine.hasBlob(blobId)));

      btn.classList.toggle('is-saved', isSaved);
      if (isSaved) {
        label.textContent = 'Guardada';
        icon.innerHTML = '<polyline points="20 6 9 17 4 12"/>';
      } else {
        label.textContent = 'Descargar';
        icon.innerHTML = '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>';
      }
    }

    async handleOfflineButtonTap() {
      const track = this.app.getCurrentTrack();
      if (!track) return;

      // Cancel active download if tapped while downloading
      if (this.downloadingTrackId === track.id && this.downloadAbort) {
        this.downloadAbort.abort();
        this.downloadAbort = null;
        this.downloadingTrackId = null;
        await this.updateOfflineCapsuleState(track);
        this.app.showToast('Descarga cancelada');
        return;
      }

      if (track.isPreview) {
        this.app.showToast('Solo las canciones completas pueden guardarse sin conexión');
        return;
      }

      const blobId = track.blobId || `offline_${track.id}`;
      const isOnlyLocal = Boolean(track.audioUrl && track.audioUrl.startsWith('idb://'));
      const isSaved = isOnlyLocal || (window.storageEngine && (await window.storageEngine.hasBlob(blobId)));

      if (isSaved) {
        if (isOnlyLocal) {
          this.app.showToast('Esta canción es una copia local única en tu dispositivo');
          return;
        }
        if (!window.confirm(`¿Eliminar la descarga local de "${track.title}"? Seguirá disponible en tu catálogo en línea.`)) {
          return;
        }
        await window.storageEngine.deleteBlob(blobId);
        if (typeof window.storageEngine.unregisterOfflineTrack === 'function') {
          window.storageEngine.unregisterOfflineTrack(track.id);
        }
        delete track.blobId;
        this.app.saveLocalState();
        await this.updateOfflineCapsuleState(track);
        if (this.app.homeController) {
          await this.app.homeController.refreshOfflineCacheSet();
          this.app.homeController.renderCollection();
        }
        this.app.showToast('Descarga local eliminada');
        return;
      }

      // Start validated download with progress
      const label = document.getElementById('fp-offline-label');
      this.downloadingTrackId = track.id;
      this.downloadAbort = new AbortController();
      if (label) label.textContent = '0%';

      try {
        const savedId = await window.storageEngine.downloadTrackForOffline(track, {
          signal: this.downloadAbort.signal,
          onProgress: (pct) => {
            if (this.downloadingTrackId === track.id && label) {
              label.textContent = pct !== null ? `${pct}%` : 'Bajando...';
            }
          }
        });
        if (typeof savedId === 'string') track.blobId = savedId;
        this.app.saveLocalState();
        this.downloadingTrackId = null;
        this.downloadAbort = null;
        await this.updateOfflineCapsuleState(track);
        if (this.app.homeController) {
          await this.app.homeController.refreshOfflineCacheSet();
          this.app.homeController.renderCollection();
        }
        this.app.showToast('Canción guardada para escuchar sin internet');
      } catch (err) {
        this.downloadingTrackId = null;
        this.downloadAbort = null;
        await this.updateOfflineCapsuleState(track);
        if (err && err.name !== 'AbortError') {
          this.app.showToast(err.message || 'Error al descargar. Toca para reintentar.');
        }
      }
    }

    // ==================== PLAYBACK QUEUE SHEET ====================
    openQueueSheet() {
      this.renderQueueSheet();
      const modal = document.getElementById('fp-queue-modal');
      if (modal) modal.classList.add('open');
    }

    renderQueueSheet() {
      const q = window.playbackQueue;
      if (!q) return;

      const curWrap = document.getElementById('fp-queue-current');
      const upWrap = document.getElementById('fp-queue-upcoming');
      const metaEl = document.getElementById('fp-queue-meta');
      if (!curWrap || !upWrap) return;

      const current = q.getCurrentTrack();
      const upcoming = q.getUpcoming();
      const remSec = q.getRemainingDurationSec();

      if (metaEl) {
        const remMin = Math.ceil(remSec / 60);
        metaEl.textContent = `${upcoming.length + (current ? 1 : 0)} canciones${remMin > 0 ? ` · ~${remMin} min restantes` : ''}`;
      }

      if (current) {
        const cover = window.coverManager.getImmediateCoverUrl(current);
        curWrap.innerHTML = `
          <div class="queue-drag-row" style="border:1px solid rgba(197,245,66,0.35);">
            <div class="collection-row-left">
              <img class="collection-thumb" src="${this.esc(cover)}" alt="${this.esc(current.title)}" />
              <div class="collection-meta">
                <div class="collection-title is-active">${this.esc(current.title)}</div>
                <div class="collection-sub">${this.esc(current.artist)}</div>
              </div>
            </div>
            <span style="font-size:11px; font-weight:900; color:#C5F542;">SONANDO</span>
          </div>
        `;
        window.coverManager.bindImageFallback(curWrap.querySelector('img'), cover, current);
      } else {
        curWrap.innerHTML = '<p class="subtle-empty-note">Ninguna canción activa.</p>';
      }

      upWrap.innerHTML = '';
      if (!upcoming.length) {
        upWrap.innerHTML = '<p class="subtle-empty-note">No hay más canciones en la cola.</p>';
        return;
      }

      const frag = document.createDocumentFragment();
      upcoming.forEach(({ track, queueIndex }, pos) => {
        const cover = window.coverManager.getImmediateCoverUrl(track);
        const row = document.createElement('div');
        row.className = 'queue-drag-row';
        row.innerHTML = `
          <div class="collection-row-left" style="cursor:pointer;">
            <img class="collection-thumb" src="${this.esc(cover)}" alt="${this.esc(track.title)}" />
            <div class="collection-meta">
              <div class="collection-title">${this.esc(track.title)}</div>
              <div class="collection-sub">${this.esc(track.artist)}</div>
            </div>
          </div>
          <div class="queue-move-btns">
            ${pos > 0 ? '<button type="button" class="icon-btn btn-q-up" title="Subir en cola" aria-label="Subir">↑</button>' : ''}
            ${pos < upcoming.length - 1 ? '<button type="button" class="icon-btn btn-q-down" title="Bajar en cola" aria-label="Bajar">↓</button>' : ''}
            <button type="button" class="icon-btn btn-q-rm" title="Quitar de la cola" aria-label="Quitar de la cola" style="color:#FF9082;">✕</button>
          </div>
        `;

        window.coverManager.bindImageFallback(row.querySelector('img'), cover, track);

        row.querySelector('.collection-row-left').addEventListener('click', () => {
          this.app.loadTrack(queueIndex, true);
          this.renderQueueSheet();
        });

        const upBtn = row.querySelector('.btn-q-up');
        if (upBtn) {
          upBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            q.moveItem(queueIndex, queueIndex - 1);
            this.renderQueueSheet();
          });
        }

        const downBtn = row.querySelector('.btn-q-down');
        if (downBtn) {
          downBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            q.moveItem(queueIndex, queueIndex + 1);
            this.renderQueueSheet();
          });
        }

        row.querySelector('.btn-q-rm').addEventListener('click', (e) => {
          e.stopPropagation();
          q.removeAt(queueIndex);
          this.renderQueueSheet();
          this.app.showToast('Quitada de la cola');
        });

        frag.appendChild(row);
      });
      upWrap.appendChild(frag);
    }

    bindQueueModal() {
      const closeBtn = document.getElementById('btn-close-fp-queue');
      if (closeBtn) closeBtn.addEventListener('click', () => document.getElementById('fp-queue-modal').classList.remove('open'));

      const clearBtn = document.getElementById('fp-queue-clear-btn');
      if (clearBtn) {
        clearBtn.addEventListener('click', () => {
          if (!window.playbackQueue) return;
          window.playbackQueue.clearUpcoming();
          this.renderQueueSheet();
          this.app.showToast('Siguientes canciones eliminadas de la cola');
        });
      }

      const savePlBtn = document.getElementById('fp-queue-save-pl-btn');
      if (savePlBtn) {
        savePlBtn.addEventListener('click', () => {
          if (!window.playbackQueue || !window.playbackQueue.activeQueue.length) return;
          const name = window.prompt('Nombre para la nueva playlist:', `Cola ${new Date().toLocaleDateString()}`);
          if (!name || !name.trim()) return;
          const ids = Array.from(new Set(window.playbackQueue.activeQueue.map((t) => t.id)));
          this.app.playlists.unshift({
            id: `pl_${Date.now()}`,
            name: name.trim(),
            subtitle: `${ids.length} canciones`,
            trackIds: ids
          });
          this.app.saveLocalState();
          this.app.renderLibrary();
          this.app.showToast(`Playlist "${name.trim()}" guardada`);
        });
      }
    }

    // ==================== SYNCHRONIZED LYRICS ====================
    toggleLyricsView() {
      this.setLyricsOpen(!this.lyricsOpen);
    }

    setLyricsOpen(open) {
      this.lyricsOpen = Boolean(open);
      const view = document.getElementById('fp-lyrics-view');
      if (view) view.classList.toggle('open', this.lyricsOpen);
      if (this.lyricsOpen) {
        this.loadLyricsForCurrentTrack();
      }
    }

    async loadLyricsForCurrentTrack() {
      const track = this.app.getCurrentTrack();
      const scrollEl = document.getElementById('fp-lyrics-scroll');
      const badgeEl = document.getElementById('fp-lyrics-mode-badge');
      const resyncBtn = document.getElementById('fp-lyrics-resync-btn');
      if (!scrollEl || !window.lyricsEngine || !track) return;

      scrollEl.innerHTML = '<p class="fp-lyric-line plain" style="opacity:0.7;">Buscando letra...</p>';
      if (badgeEl) badgeEl.textContent = 'Letra';
      if (resyncBtn) resyncBtn.classList.remove('visible');

      const result = await window.lyricsEngine.fetchForTrack(track);
      // Guard against track change while fetching
      if (this.app.getCurrentTrack()?.id !== track.id) return;

      scrollEl.innerHTML = '';
      if (!result.lines || !result.lines.length) {
        scrollEl.innerHTML = '<p class="fp-lyric-line plain" style="opacity:0.75;">Letra no disponible para esta canción.</p>';
        return;
      }

      if (badgeEl) badgeEl.textContent = result.synced ? 'Letra sincronizada' : 'Letra';

      const frag = document.createDocumentFragment();
      result.lines.forEach((line, idx) => {
        const p = document.createElement('p');
        p.className = `fp-lyric-line ${result.synced ? 'synced' : 'plain'}`;
        p.dataset.lyricIdx = String(idx);
        p.textContent = line.text;

        if (result.synced && typeof line.timeSec === 'number') {
          p.addEventListener('click', (e) => {
            e.stopPropagation();
            if (this.app.audio) {
              this.app.audio.currentTime = line.timeSec;
              window.lyricsEngine.resetManualScroll();
              this.syncLyricsHighlight(line.timeSec, true);
            }
          });
        }
        frag.appendChild(p);
      });
      scrollEl.appendChild(frag);

      if (result.synced && this.app.audio) {
        this.syncLyricsHighlight(this.app.audio.currentTime || 0, true);
      }
    }

    syncLyricsHighlight(currentTimeSec, forceScroll = false) {
      const eng = window.lyricsEngine;
      if (!eng || !eng.isSynced) return;
      const idx = eng.findActiveIndex(currentTimeSec);
      if (idx === eng.lastHighlightedIdx && !forceScroll) return;
      eng.lastHighlightedIdx = idx;

      const scrollEl = document.getElementById('fp-lyrics-scroll');
      if (!scrollEl) return;
      const nodes = scrollEl.querySelectorAll('.fp-lyric-line');
      nodes.forEach((node, i) => {
        node.classList.toggle('active', i === idx);
      });

      if (idx >= 0 && nodes[idx] && (!eng.userScrolling || forceScroll)) {
        nodes[idx].scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }

    bindLyricsEvents() {
      const closeBtn = document.getElementById('fp-lyrics-close-btn');
      if (closeBtn) {
        closeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.setLyricsOpen(false);
        });
      }

      const scrollEl = document.getElementById('fp-lyrics-scroll');
      const resyncBtn = document.getElementById('fp-lyrics-resync-btn');
      if (scrollEl) {
        const onUserScroll = () => {
          if (!window.lyricsEngine || !window.lyricsEngine.isSynced) return;
          window.lyricsEngine.markManualScroll();
          if (resyncBtn) resyncBtn.classList.add('visible');
        };
        scrollEl.addEventListener('touchstart', onUserScroll, { passive: true });
        scrollEl.addEventListener('wheel', onUserScroll, { passive: true });
      }

      if (resyncBtn) {
        resyncBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (window.lyricsEngine) window.lyricsEngine.resetManualScroll();
          resyncBtn.classList.remove('visible');
          this.syncLyricsHighlight(this.app.audio ? this.app.audio.currentTime : 0, true);
        });
      }
    }

    // ==================== SLEEP TIMER SHEET ====================
    openTimerSheet() {
      this.updateTimerUI({
        active: window.sleepTimer ? window.sleepTimer.isActive() : false,
        label: window.sleepTimer ? window.sleepTimer.getRemainingLabel() : ''
      });
      const modal = document.getElementById('fp-timer-modal');
      if (modal) modal.classList.add('open');
    }

    updateTimerUI(state) {
      const chip = document.getElementById('fp-timer-chip');
      const chipTxt = document.getElementById('fp-timer-chip-text');
      const statusTxt = document.getElementById('fp-timer-status-text');
      const cancelBtn = document.getElementById('fp-timer-cancel-btn');

      const active = Boolean(state && state.active);
      if (chip) chip.classList.toggle('visible', active);
      if (chipTxt) chipTxt.textContent = state.label || '';
      if (statusTxt) statusTxt.textContent = active ? `Activo · ${state.label}` : 'Desactivado';
      if (cancelBtn) cancelBtn.style.display = active ? 'block' : 'none';
    }

    bindTimerModal() {
      const closeBtn = document.getElementById('btn-close-fp-timer');
      if (closeBtn) closeBtn.addEventListener('click', () => document.getElementById('fp-timer-modal').classList.remove('open'));

      document.querySelectorAll('#fp-timer-presets .speed-opt-btn[data-mins]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const mins = Number(btn.dataset.mins);
          if (window.sleepTimer) {
            window.sleepTimer.startMinutes(mins);
            this.app.showToast(`Temporizador: ${mins} minutos`);
            document.getElementById('fp-timer-modal').classList.remove('open');
          }
        });
      });

      const eotBtn = document.getElementById('fp-timer-eot-btn');
      if (eotBtn) {
        eotBtn.addEventListener('click', () => {
          if (window.sleepTimer) {
            window.sleepTimer.startEndOfTrack();
            this.app.showToast('Se pausará al finalizar esta canción');
            document.getElementById('fp-timer-modal').classList.remove('open');
          }
        });
      }

      const customBtn = document.getElementById('fp-timer-custom-btn');
      if (customBtn) {
        customBtn.addEventListener('click', () => {
          const inp = document.getElementById('fp-timer-custom-input');
          const mins = Number(inp ? inp.value : 0);
          if (!mins || mins < 1) {
            this.app.showToast('Ingresa un tiempo válido en minutos');
            return;
          }
          window.sleepTimer.startMinutes(mins);
          if (inp) inp.value = '';
          this.app.showToast(`Temporizador: ${mins} minutos`);
          document.getElementById('fp-timer-modal').classList.remove('open');
        });
      }

      const cancelBtn = document.getElementById('fp-timer-cancel-btn');
      if (cancelBtn) {
        cancelBtn.addEventListener('click', () => {
          if (window.sleepTimer) window.sleepTimer.cancel(true);
          this.app.showToast('Temporizador cancelado');
          document.getElementById('fp-timer-modal').classList.remove('open');
        });
      }
    }

    // ==================== 3-DOTS OPTIONS MENU & TECHNICAL INFO SHEET ====================
    async openOptionsSheet(targetTrack = null) {
      const track = targetTrack || this.app.getCurrentTrack();
      if (!track) return;
      this._optionsTrack = track;

      const coverEl = document.getElementById('fp-opt-cover');
      const titleEl = document.getElementById('fp-opt-title');
      const artistEl = document.getElementById('fp-opt-artist');
      const listEl = document.getElementById('fp-options-list');
      if (!listEl) return;

      const coverUrl = window.coverManager.getImmediateCoverUrl(track);
      if (coverEl) {
        if (window.coverManager && typeof window.coverManager.applyCoverToImage === 'function') {
          window.coverManager.applyCoverToImage(coverEl, coverUrl, track);
        } else {
          coverEl.src = coverUrl;
          window.coverManager.bindImageFallback(coverEl, coverUrl, track);
        }
      }
      if (titleEl) titleEl.textContent = track.title || '';
      if (artistEl) artistEl.textContent = track.artist || '';

      const bid = track.blobId || `offline_${track.id}`;
      const isSaved = (track.audioUrl && track.audioUrl.startsWith('idb://')) ||
        (window.storageEngine && window.storageEngine.db && (await window.storageEngine.hasBlob(bid)));
      const timerLabel = window.sleepTimer && window.sleepTimer.isActive() ? window.sleepTimer.getRemainingLabel() : '';
      const isCurrent = this.app.getCurrentTrack()?.id === track.id;

      const options = [
        ...(!isCurrent ? [{ id: 'play_now', label: 'Reproducir' }] : []),
        { id: 'fav', label: track.liked ? 'Quitar de favoritos' : 'Añadir a favoritos' },
        { id: 'add_pl', label: 'Añadir a playlist' },
        { id: 'play_next', label: 'Reproducir a continuación' },
        { id: 'add_queue', label: 'Añadir a la cola' },
        { id: 'go_artist', label: 'Ir al artista' },
        ...(track.album ? [{ id: 'go_album', label: 'Ir al álbum' }] : []),
        { id: 'lyrics', label: 'Ver letra' },
        { id: 'info', label: 'Información de la canción' },
        ...(isCurrent ? [{ id: 'timer', label: 'Temporizador', right: timerLabel }] : []),
        ...(!track.isPreview ? [{ id: 'download', label: isSaved ? 'Eliminar descarga local' : 'Descargar sin conexión' }] : []),
        { id: 'share', label: 'Compartir canción' }
      ];

      listEl.innerHTML = options
        .map(
          (o) => `
          <button type="button" class="fp-sheet-option" data-opt="${o.id}">
            <span class="fp-sheet-option-left">${this.esc(o.label)}</span>
            ${o.right ? `<span class="fp-sheet-option-right">${this.esc(o.right)}</span>` : ''}
          </button>`
        )
        .join('');

      listEl.querySelectorAll('.fp-sheet-option').forEach((btn) => {
        btn.addEventListener('click', () => {
          document.getElementById('fp-options-modal').classList.remove('open');
          this.handleOptionAction(btn.dataset.opt, track);
        });
      });

      document.getElementById('fp-options-modal').classList.add('open');
    }

    async handleOptionAction(action, track) {
      if (action === 'play_now') {
        this.app.playFromList([track], 0, { contextLabel: track.artist || 'Spofy' });
      } else if (action === 'fav') {
        this.app.toggleTrackLike(track.id);
      } else if (action === 'add_pl') {
        this.openAddToPlaylistSheet(track);
      } else if (action === 'play_next') {
        if (window.playbackQueue) {
          window.playbackQueue.playNext(track);
          this.app.showToast('Se reproducirá a continuación');
        }
      } else if (action === 'add_queue') {
        if (window.playbackQueue) {
          window.playbackQueue.addToEnd(track);
          this.app.showToast('Añadida al final de la cola');
        }
      } else if (action === 'go_artist') {
        const artistTracks = this.app.tracks.filter((t) => t.artist === track.artist);
        this.close();
        if (this.app.homeController && artistTracks.length) {
          this.app.homeController.openPlaylistDetail(track.artist, `${artistTracks.length} canciones en tu música`, artistTracks);
        } else {
          this.app.switchScreen('screen-search');
          const inp = document.getElementById('search-input');
          if (inp) inp.value = track.artist;
          this.app.performSearch(track.artist, true);
        }
      } else if (action === 'go_album') {
        const albumTracks = this.app.tracks.filter((t) => (t.album || '') === (track.album || ''));
        this.close();
        if (this.app.homeController && albumTracks.length) {
          this.app.homeController.openPlaylistDetail(track.album, track.artist, albumTracks);
        }
      } else if (action === 'lyrics') {
        this.setLyricsOpen(true);
      } else if (action === 'info') {
        await this.openSongInfoSheet(track);
      } else if (action === 'timer') {
        this.openTimerSheet();
      } else if (action === 'download') {
        if (this.app.getCurrentTrack()?.id === track.id) {
          await this.handleOfflineButtonTap();
        } else if (window.downloadManager) {
          const bid = track.blobId || `offline_${track.id}`;
          const isSaved = window.storageEngine && window.storageEngine.db && (await window.storageEngine.hasBlob(bid));
          if (isSaved) {
            if (window.confirm(`¿Eliminar la descarga local de "${track.title}"?`)) {
              await window.downloadManager.removeLocalDownload(track);
              this.app.showToast('Descarga local eliminada');
            }
          } else {
            window.downloadManager.enqueue(track);
            this.app.showToast(`Descargando "${track.title}"...`);
          }
        }
      } else if (action === 'share') {
        // Safe public share ONLY — never share credentials, API keys, Drive or Supabase internal URLs
        const shareText = `Escuchando "${track.title}" de ${track.artist} en Spofy`;
        if (navigator.share) {
          try {
            await navigator.share({ title: `${track.title} – ${track.artist}`, text: shareText });
            return;
          } catch (_) {}
        }
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(shareText);
            this.app.showToast('Información copiada para compartir');
            return;
          }
        } catch (_) {}
        this.app.showToast(shareText);
      }
    }

    async openSongInfoSheet(track) {
      const content = document.getElementById('fp-info-content');
      const modal = document.getElementById('fp-info-modal');
      if (!content || !modal || !window.audioMetadataInspector) return;

      content.innerHTML = '<p class="subtle-empty-note">Leyendo detalles técnicos...</p>';
      modal.classList.add('open');

      const report = await window.audioMetadataInspector.getTrackTechnicalReport(track, this.app.audio);
      if (!report) return;

      const coverUrl = window.coverManager.getImmediateCoverUrl(track);
      const durStr = report.durationSec ? this.app.formatTime(report.durationSec) : 'No disponible';

      content.innerHTML = `
        <div style="display:flex; align-items:center; gap:12px; margin-bottom:12px;">
          <img id="fp-info-cover" class="collection-thumb" style="width:62px; height:62px; border-radius:14px;" src="${this.esc(coverUrl)}" alt="${this.esc(report.title)}" />
          <div style="min-width:0;">
            <div style="font-size:16px; font-weight:900; color:#FFFBEF;">${this.esc(report.title)}</div>
            <div style="font-size:13px; color:#9ED1BC;">${this.esc(report.artist)}</div>
            <div style="font-size:11.5px; color:#A9E86C; margin-top:2px;">${this.esc(report.format)} · ${this.esc(report.compressionLabel)}</div>
          </div>
        </div>
        <div class="tech-info-grid">
          <div class="tech-info-card"><div class="tech-info-label">Álbum</div><div class="tech-info-value">${this.esc(report.album)}</div></div>
          <div class="tech-info-card"><div class="tech-info-label">Año / Género</div><div class="tech-info-value">${this.esc(report.year)} · ${this.esc(report.genre)}</div></div>
          <div class="tech-info-card"><div class="tech-info-label">Duración</div><div class="tech-info-value">${this.esc(durStr)}</div></div>
          <div class="tech-info-card"><div class="tech-info-label">Bitrate</div><div class="tech-info-value">${this.esc(report.bitrate)}</div></div>
          <div class="tech-info-card"><div class="tech-info-label">Frecuencia</div><div class="tech-info-value">${this.esc(report.sampleRate)}</div></div>
          <div class="tech-info-card"><div class="tech-info-label">Profundidad</div><div class="tech-info-value">${this.esc(report.bitDepth)}</div></div>
          <div class="tech-info-card"><div class="tech-info-label">Canales</div><div class="tech-info-value">${this.esc(report.channels)}</div></div>
          <div class="tech-info-card"><div class="tech-info-label">Tamaño</div><div class="tech-info-value">${this.esc(report.fileSize)}</div></div>
          <div class="tech-info-card"><div class="tech-info-label">Descarga</div><div class="tech-info-value">${this.esc(report.downloadStatus)}</div></div>
          <div class="tech-info-card"><div class="tech-info-label">Origen</div><div class="tech-info-value">${this.esc(report.playbackSource)}</div></div>
        </div>
        <p style="font-size:11px; color:#9ED1BC; line-height:1.4; margin-top:6px;">${this.esc(report.outputNote)}</p>
      `;
      window.coverManager.bindImageFallback(content.querySelector('#fp-info-cover'), coverUrl, track);
    }

    bindOptionsAndInfoModals() {
      const closeOpt = document.getElementById('btn-close-fp-options');
      if (closeOpt) closeOpt.addEventListener('click', () => document.getElementById('fp-options-modal').classList.remove('open'));
      const closeInfo = document.getElementById('btn-close-fp-info');
      if (closeInfo) closeInfo.addEventListener('click', () => document.getElementById('fp-info-modal').classList.remove('open'));
    }

    // ==================== ADD TO PLAYLIST MULTI-SELECT ====================
    openAddToPlaylistSheet(targetTrack = null) {
      const track = targetTrack || this.app.getCurrentTrack();
      if (!track) return;
      this._addPlTrack = track;
      this.renderAddToPlaylistList(track);
      const modal = document.getElementById('fp-add-playlist-modal');
      if (modal) modal.classList.add('open');
    }

    renderAddToPlaylistList(track) {
      const listEl = document.getElementById('fp-add-pl-list');
      if (!listEl) return;

      if (!this.app.playlists.length) {
        listEl.innerHTML = '<p class="subtle-empty-note">Crea tu primera playlist arriba para guardar esta canción.</p>';
        return;
      }

      listEl.innerHTML = this.app.playlists
        .map((pl) => {
          const ids = Array.isArray(pl.trackIds) ? pl.trackIds : [];
          const checked = ids.includes(track.id);
          return `
            <label class="fp-sheet-option" style="cursor:pointer;">
              <span class="fp-sheet-option-left">
                <input type="checkbox" class="fp-pl-check" value="${this.esc(pl.id)}" ${checked ? 'checked' : ''} style="width:18px; height:18px; accent-color:#C5F542;" />
                <span>${this.esc(pl.name)}</span>
              </span>
              <span class="fp-sheet-option-right">${ids.length} canciones</span>
            </label>
          `;
        })
        .join('');
    }

    bindAddToPlaylistModal() {
      const closeBtn = document.getElementById('btn-close-fp-add-pl');
      if (closeBtn) closeBtn.addEventListener('click', () => document.getElementById('fp-add-playlist-modal').classList.remove('open'));

      const createBtn = document.getElementById('fp-create-pl-btn');
      if (createBtn) {
        createBtn.addEventListener('click', () => {
          const inp = document.getElementById('fp-new-pl-name');
          const name = inp ? inp.value.trim() : '';
          if (!name) return;
          const track = this._addPlTrack || this.app.getCurrentTrack();
          this.app.playlists.unshift({
            id: `pl_${Date.now()}`,
            name,
            subtitle: track ? '1 canción' : '0 canciones',
            trackIds: track ? [track.id] : []
          });
          this.app.saveLocalState();
          if (inp) inp.value = '';
          this.renderAddToPlaylistList(track);
          this.app.renderLibrary();
        });
      }

      const saveBtn = document.getElementById('fp-save-pl-memberships');
      if (saveBtn) {
        saveBtn.addEventListener('click', () => {
          const track = this._addPlTrack || this.app.getCurrentTrack();
          if (!track) return;
          document.querySelectorAll('#fp-add-pl-list .fp-pl-check').forEach((chk) => {
            const pl = this.app.playlists.find((p) => p.id === chk.value);
            if (!pl) return;
            const set = new Set(Array.isArray(pl.trackIds) ? pl.trackIds : []);
            if (chk.checked) set.add(track.id);
            else set.delete(track.id);
            pl.trackIds = Array.from(set);
            pl.subtitle = `${pl.trackIds.length} ${pl.trackIds.length === 1 ? 'canción' : 'canciones'}`;
          });
          this.app.saveLocalState();
          this.app.renderLibrary();
          document.getElementById('fp-add-playlist-modal').classList.remove('open');
          this.app.showToast('Playlists actualizadas');
        });
      }
    }
  }

  window.PlayerUIController = PlayerUIController;
})();
