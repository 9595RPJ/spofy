// Spofy Phase 2 – Modular Home Screen Controller
// Orchestrates all 11 Home sections, Bulby interactive avatar, Sigue escuchando (history),
// Quick Access (Favoritos / Descargas / Playlists), Hecho para ti, Mood selector,
// Lazy-loaded Charts & New Releases, Filtered Collection, and Bulby Recommendations.

(function () {
  'use strict';

  class HomeController {
    constructor(app) {
      this.app = app;
      this.bulby = null;
      this.activeMood = null;
      this.collectionFilter = 'all';
      this.collectionLimit = 8;
      this.lazyLoaded = { mx: false, global: false, releases: false };
      this.cachedSections = { mx: [], global: [], releases: [] };
      this.offlineTrackIds = new Set();
      this.savedScrollTop = 0;
      this._bound = false;
    }

    init() {
      if (this._bound) return;
      this._bound = true;

      // Mount frameless animated Bulby avatar on Home
      const stage = document.getElementById('user-avatar-btn');
      if (stage && window.BulbyAvatarController) {
        this.bulby = new window.BulbyAvatarController(stage, 'ba');
      }

      // Mount small Bulby SVG inside "Bulby te recomienda"
      const miniSlot = document.getElementById('bulby-mini-rec-avatar');
      if (miniSlot && typeof window.buildBulbyMarkup === 'function') {
        miniSlot.innerHTML = window.buildBulbyMarkup('bm');
      }

      this.bindEvents();
      this.setupLazyObserver();
    }

    esc(str) {
      return this.app.escapeHtml(str);
    }

    setHomeVisible(isVisible) {
      if (this.bulby) {
        this.bulby.setVisible(isVisible);
      }
    }

    onAudioStateChanged(isPlaying) {
      if (this.bulby) {
        this.bulby.setState(isPlaying ? 'playing' : 'idle');
      }
      this.updateActiveIndicators();
    }

    onFavoriteToggled(isLiked) {
      if (isLiked && this.bulby) {
        this.bulby.triggerFavoriteBurst();
      }
    }

    onVoiceStateChanged(isListening) {
      if (this.bulby) {
        if (isListening) this.bulby.setState('listening');
        else this.bulby.setState(this.app.isPlaying ? 'playing' : 'idle');
      }
    }

    async refreshOfflineCacheSet() {
      const set = new Set();
      for (const t of this.app.tracks) {
        const bid = t.blobId || `offline_${t.id}`;
        const hasLocal =
          (t.audioUrl && t.audioUrl.startsWith('idb://')) ||
          (window.storageEngine && window.storageEngine.db && (await window.storageEngine.hasBlob(bid)));
        if (hasLocal) set.add(t.id);
      }
      this.offlineTrackIds = set;
    }

    async renderAllSections() {
      await this.refreshOfflineCacheSet();
      this.renderContinueListening();
      this.renderMadeForYou();
      this.renderCollection();
      this.renderBulbyRecommendations();
    }

    // Fast targeted update when track changes or play/pause toggles (avoids full DOM rebuild)
    updateActiveIndicators() {
      const curId = this.app.getCurrentTrack()?.id;
      const isPlaying = this.app.isPlaying;

      document.querySelectorAll('.track-tile').forEach((tile) => {
        const tid = tile.dataset.trackId;
        const active = tid === curId;
        const titleEl = tile.querySelector('.track-tile-title');
        if (titleEl) titleEl.classList.toggle('is-active', active);

        const coverWrap = tile.querySelector('.track-tile-cover-wrap');
        if (!coverWrap) return;
        let eq = coverWrap.querySelector('.track-eq-badge');
        if (active) {
          if (!eq) {
            eq = document.createElement('span');
            eq.className = 'track-eq-badge';
            eq.innerHTML = '<span></span><span></span><span></span><span></span>';
            coverWrap.appendChild(eq);
          }
          eq.classList.toggle('paused', !isPlaying);
        } else if (eq) {
          eq.remove();
        }
      });

      document.querySelectorAll('.collection-row').forEach((row) => {
        const titleEl = row.querySelector('.collection-title');
        if (titleEl) titleEl.classList.toggle('is-active', row.dataset.trackId === curId);
      });
    }

    // Build reusable square cover tile for horizontal carousels
    createTrackTileEl(track, index, listRef, options = {}) {
      const curId = this.app.getCurrentTrack()?.id;
      const isActive = track.id === curId;
      const div = document.createElement('div');
      div.className = 'track-tile';
      div.dataset.trackId = track.id;

      const immediateUrl = window.coverManager.getImmediateCoverUrl(track);
      const rankBadge = options.showRank ? `<span class="track-tile-rank">#${track.rank || index + 1}</span>` : '';
      const previewBadge = track.isPreview && !this.app.hasFullCatalogMatch(track)
        ? '<span class="track-tile-preview-tag">30s</span>'
        : '';
      const eqHtml = isActive
        ? `<span class="track-eq-badge ${this.app.isPlaying ? '' : 'paused'}"><span></span><span></span><span></span><span></span></span>`
        : '';

      div.innerHTML = `
        <div class="track-tile-cover-wrap">
          <img loading="lazy" decoding="async" src="${this.esc(immediateUrl)}" alt="${this.esc(track.title)}" />
          ${rankBadge}
          ${previewBadge}
          ${eqHtml}
        </div>
        <div class="track-tile-title ${isActive ? 'is-active' : ''}">${this.esc(track.title)}</div>
        <div class="track-tile-artist">${this.esc(track.artist)}</div>
      `;

      const img = div.querySelector('img');
      window.coverManager.bindImageFallback(img, immediateUrl, track);

      // Async resolve idb:// cover if needed
      if (track.coverUrl && track.coverUrl.startsWith('idb://')) {
        window.coverManager.resolveTrackCover(track).then((url) => {
          if (url && img) {
            window.coverManager.applyCoverToImage(img, url, track);
          }
        });
      }

      div.addEventListener('click', () => {
        this.app.playFromList(listRef, index, {
          resumeFromHistory: Boolean(options.allowResume),
          contextLabel: options.contextLabel || 'Tu música'
        });
      });

      return div;
    }

    // 03. Sigue escuchando (Real History or "Empieza a escuchar" fallback)
    renderContinueListening() {
      const container = document.getElementById('home-continue-carousel');
      const titleEl = document.getElementById('continue-section-title');
      if (!container) return;

      const recent = window.playbackHistory ? window.playbackHistory.getRecentTracks(this.app.tracks, 12) : [];
      const hasHistory = recent.length > 0;

      if (titleEl) {
        titleEl.textContent = hasHistory ? 'Sigue escuchando' : 'Empieza a escuchar';
      }

      const list = hasHistory ? recent : this.app.tracks.slice(0, 10);
      container.innerHTML = '';

      if (!list.length) {
        container.innerHTML = '<p class="subtle-empty-note">Tu colección aparecerá aquí en cuanto se sincronice.</p>';
        return;
      }

      const frag = document.createDocumentFragment();
      list.forEach((trk, idx) => {
        frag.appendChild(
          this.createTrackTileEl(trk, idx, list, {
            allowResume: hasHistory,
            contextLabel: hasHistory ? 'Sigue escuchando' : 'Empieza a escuchar'
          })
        );
      });
      container.appendChild(frag);
    }

    // 05. Hecho para ti (Illustrated thematic playlists with real songs)
    renderMadeForYou() {
      const container = document.getElementById('home-mfy-carousel');
      if (!container || !window.recommendationsEngine) return;

      const historyEntries = window.playbackHistory ? window.playbackHistory.entries : [];
      this.madeForYouList = window.recommendationsEngine.buildMadeForYouPlaylists(this.app.tracks, historyEntries);

      container.innerHTML = '';
      if (!this.madeForYouList.length) {
        container.innerHTML = '<p class="subtle-empty-note">Sincroniza tu catálogo para ver mixes personalizados.</p>';
        return;
      }

      const frag = document.createDocumentFragment();
      this.madeForYouList.forEach((pl) => {
        const card = document.createElement('div');
        card.className = 'mfy-card';
        const countLabel = `${pl.tracks.length} ${pl.tracks.length === 1 ? 'canción' : 'canciones'}`;
        card.innerHTML = `
          <img class="mfy-card-bg" src="${pl.art}" alt="${this.esc(pl.title)}" loading="lazy" />
          <div class="mfy-card-gradient">
            <div class="mfy-card-meta">
              <div class="mfy-card-title">${this.esc(pl.title)}</div>
              <div class="mfy-card-count">${countLabel}</div>
            </div>
            <button type="button" class="mfy-play-btn" aria-label="Reproducir ${this.esc(pl.title)}">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>
            </button>
          </div>
        `;

        const playBtn = card.querySelector('.mfy-play-btn');
        playBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.app.playFromList(pl.tracks, 0, { contextLabel: pl.title });
          this.app.showToast(`Reproduciendo ${pl.title}`);
        });

        card.addEventListener('click', () => {
          this.openPlaylistDetail(pl.title, `${pl.subtitle} · ${countLabel}`, pl.tracks);
        });

        frag.appendChild(card);
      });
      container.appendChild(frag);
    }

    // 10. Tu música (Filtered, paginated compact rows — zero technical provider jargon)
    renderCollection() {
      const container = document.getElementById('home-tracks-list');
      const moreBtn = document.getElementById('btn-see-all-music');
      if (!container) return;

      let list = [...this.app.tracks];
      const filter = this.collectionFilter;

      if (filter === 'downloaded') {
        list = list.filter((t) => this.offlineTrackIds.has(t.id));
      } else if (filter === 'recent') {
        const recent = window.playbackHistory ? window.playbackHistory.getRecentTracks(this.app.tracks, 30) : [];
        list = recent.length ? recent : list;
      } else if (filter === 'albums') {
        const seen = new Set();
        list = list.filter((t) => {
          const alb = (t.album || 'Sencillo').toLowerCase();
          if (seen.has(alb)) return false;
          seen.add(alb);
          return true;
        });
      } else if (filter === 'artists') {
        const seen = new Set();
        list = list.filter((t) => {
          const art = (t.artist || 'Artista').toLowerCase();
          if (seen.has(art)) return false;
          seen.add(art);
          return true;
        });
      }

      container.innerHTML = '';
      if (!list.length) {
        container.innerHTML = `<p class="subtle-empty-note">${filter === 'downloaded' ? 'Todavía no tienes canciones guardadas sin conexión.' : 'No hay canciones en esta vista.'}</p>`;
        if (moreBtn) moreBtn.style.display = 'none';
        return;
      }

      const visibleSlice = list.slice(0, this.collectionLimit);
      const curId = this.app.getCurrentTrack()?.id;
      const frag = document.createDocumentFragment();

      visibleSlice.forEach((t, idx) => {
        const row = document.createElement('div');
        row.className = 'collection-row';
        row.dataset.trackId = t.id;
        const immediateCover = window.coverManager.getImmediateCoverUrl(t);
        const isOffline = this.offlineTrackIds.has(t.id);

        const primaryText = filter === 'albums' ? (t.album || t.title) : filter === 'artists' ? t.artist : t.title;
        const subText = filter === 'albums'
          ? t.artist
          : filter === 'artists'
            ? `${this.app.tracks.filter((x) => x.artist === t.artist).length} canciones`
            : `${t.artist}${t.album ? ` · ${t.album}` : ''}`;

        row.innerHTML = `
          <div class="collection-row-left">
            <img class="collection-thumb" loading="lazy" decoding="async" src="${this.esc(immediateCover)}" alt="${this.esc(primaryText)}" />
            <div class="collection-meta">
              <div class="collection-title ${t.id === curId ? 'is-active' : ''}">${this.esc(primaryText)}</div>
              <div class="collection-sub">
                ${isOffline ? '<span class="offline-dot-badge" title="Disponible sin internet"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></span>' : ''}
                <span>${this.esc(subText)}</span>
              </div>
            </div>
          </div>
          <div class="collection-actions">
            <button type="button" class="icon-btn btn-col-like" aria-label="Favorito" style="color:${t.liked ? '#FF6B7A' : '#9BC2B4'};">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="${t.liked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2.1"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>
            </button>
            <button type="button" class="icon-btn btn-col-opt" aria-label="Guardar offline" title="Guardar para escuchar sin internet" style="color:#9BC2B4;">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><circle cx="12" cy="5" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="19" r="1.5" fill="currentColor"/></svg>
            </button>
          </div>
        `;

        const img = row.querySelector('img');
        window.coverManager.bindImageFallback(img, immediateCover, t);

        row.addEventListener('click', (e) => {
          if (e.target.closest('.btn-col-like') || e.target.closest('.btn-col-opt')) return;
          if (filter === 'albums') {
            const albumTracks = this.app.tracks.filter((x) => (x.album || 'Sencillo') === (t.album || 'Sencillo'));
            this.openPlaylistDetail(t.album || 'Álbum', t.artist, albumTracks);
            return;
          }
          if (filter === 'artists') {
            const artistTracks = this.app.tracks.filter((x) => x.artist === t.artist);
            this.openPlaylistDetail(t.artist, `${artistTracks.length} canciones`, artistTracks);
            return;
          }
          this.app.playFromList(list, idx, { contextLabel: 'Tu música' });
        });

        row.querySelector('.btn-col-like').addEventListener('click', (e) => {
          e.stopPropagation();
          this.app.toggleTrackLike(t.id);
        });

        row.querySelector('.btn-col-opt').addEventListener('click', async (e) => {
          e.stopPropagation();
          await this.app.downloadSingleTrackOffline(t);
          await this.refreshOfflineCacheSet();
          this.renderCollection();
        });

        frag.appendChild(row);
      });

      container.appendChild(frag);

      if (moreBtn) {
        if (list.length > this.collectionLimit) {
          moreBtn.style.display = 'block';
          moreBtn.textContent = `Ver toda mi música (${list.length})`;
        } else {
          moreBtn.style.display = 'none';
        }
      }
    }

    // 11. Bulby te recomienda
    renderBulbyRecommendations() {
      const container = document.getElementById('home-bulby-recs-carousel');
      const msgEl = document.getElementById('bulby-rec-message');
      if (!container || !window.recommendationsEngine) return;

      const historyEntries = window.playbackHistory ? window.playbackHistory.entries : [];
      const rec = window.recommendationsEngine.buildBulbyRecommendations(this.app.tracks, historyEntries, this.activeMood);

      if (msgEl) msgEl.textContent = rec.message;
      container.innerHTML = '';

      if (!rec.tracks.length) {
        container.innerHTML = '<p class="subtle-empty-note">Escucha algunas canciones para que Bulby conozca tus gustos.</p>';
        return;
      }

      const frag = document.createDocumentFragment();
      rec.tracks.forEach((trk, idx) => {
        frag.appendChild(this.createTrackTileEl(trk, idx, rec.tracks, { contextLabel: 'Bulby te recomienda' }));
      });
      container.appendChild(frag);
    }

    // Lazy-load Below-the-Fold Network Sections (Tendencias MX, Top Mundial, Recién lanzado)
    setupLazyObserver() {
      const targets = document.querySelectorAll('[data-lazy-section]');
      if (!targets.length) return;

      const loadSection = (key) => {
        if (this.lazyLoaded[key]) return;
        this.lazyLoaded[key] = true;
        if (key === 'mx') this.loadMexicoTrends();
        if (key === 'global') this.loadGlobalTop();
        if (key === 'releases') this.loadNewReleases();
      };

      if ('IntersectionObserver' in window) {
        const io = new IntersectionObserver(
          (entries) => {
            entries.forEach((entry) => {
              if (entry.isIntersecting) {
                const key = entry.target.getAttribute('data-lazy-section');
                loadSection(key);
                io.unobserve(entry.target);
              }
            });
          },
          { rootMargin: '180px 0px' }
        );
        targets.forEach((el) => io.observe(el));
      } else {
        targets.forEach((el) => loadSection(el.getAttribute('data-lazy-section')));
      }
    }

    async loadMexicoTrends() {
      const container = document.getElementById('home-trends-mx-carousel');
      const sec = document.getElementById('sec-trends-mx');
      if (!container || !window.recommendationsEngine) return;
      try {
        const { tracks } = await window.recommendationsEngine.getMexicoTrends();
        this.cachedSections.mx = tracks;
        container.innerHTML = '';
        if (!tracks.length) {
          if (sec) sec.style.display = 'none';
          return;
        }
        if (sec) sec.style.display = '';
        const frag = document.createDocumentFragment();
        tracks.forEach((trk, idx) => frag.appendChild(this.createTrackTileEl(trk, idx, tracks, { showRank: true, contextLabel: 'Top México' })));
        container.appendChild(frag);
      } catch (_) {
        container.innerHTML = '<p class="subtle-empty-note">Sin conexión para cargar tendencias en este momento.</p>';
      }
    }

    async loadGlobalTop() {
      const container = document.getElementById('home-trends-global-carousel');
      const sec = document.getElementById('sec-trends-global');
      if (!container || !window.recommendationsEngine) return;
      try {
        const { tracks } = await window.recommendationsEngine.getInternationalTop();
        this.cachedSections.global = tracks;
        container.innerHTML = '';
        if (!tracks.length) {
          if (sec) sec.style.display = 'none';
          return;
        }
        if (sec) sec.style.display = '';
        const frag = document.createDocumentFragment();
        tracks.forEach((trk, idx) => frag.appendChild(this.createTrackTileEl(trk, idx, tracks, { showRank: true, contextLabel: 'Top mundial' })));
        container.appendChild(frag);
      } catch (_) {
        container.innerHTML = '<p class="subtle-empty-note">Sin conexión para cargar el ranking internacional.</p>';
      }
    }

    async loadNewReleases() {
      const container = document.getElementById('home-releases-carousel');
      const sec = document.getElementById('sec-new-releases');
      if (!container || !window.recommendationsEngine) return;
      try {
        const historyEntries = window.playbackHistory ? window.playbackHistory.entries : [];
        const { tracks } = await window.recommendationsEngine.getNewReleasesForUser(this.app.tracks, historyEntries);
        this.cachedSections.releases = tracks;
        container.innerHTML = '';
        if (!tracks.length) {
          if (sec) sec.style.display = 'none';
          return;
        }
        if (sec) sec.style.display = '';
        const frag = document.createDocumentFragment();
        tracks.forEach((trk, idx) => frag.appendChild(this.createTrackTileEl(trk, idx, tracks, { contextLabel: 'Recién lanzado' })));
        container.appendChild(frag);
      } catch (_) {
        container.innerHTML = '<p class="subtle-empty-note">Sin conexión para consultar lanzamientos recientes.</p>';
      }
    }

    // ==================== MODALS: HISTORY, DOWNLOADS, PLAYLIST DETAIL ====================
    openHistoryModal() {
      const modal = document.getElementById('history-modal');
      const listEl = document.getElementById('history-modal-list');
      if (!modal || !listEl) return;

      const recent = window.playbackHistory ? window.playbackHistory.getRecentTracks(this.app.tracks, 50) : [];
      listEl.innerHTML = '';

      if (!recent.length) {
        listEl.innerHTML = '<p class="subtle-empty-note">Aún no has reproducido canciones en este dispositivo.</p>';
        modal.classList.add('open');
        return;
      }

      const frag = document.createDocumentFragment();
      recent.forEach((t, idx) => {
        const row = document.createElement('div');
        row.className = 'collection-row';
        const cover = window.coverManager.getImmediateCoverUrl(t);
        const plays = t._history ? t._history.playCount : 1;
        row.innerHTML = `
          <div class="collection-row-left">
            <img class="collection-thumb" src="${this.esc(cover)}" alt="${this.esc(t.title)}" />
            <div class="collection-meta">
              <div class="collection-title">${this.esc(t.title)}</div>
              <div class="collection-sub">${this.esc(t.artist)} · ${plays} ${plays === 1 ? 'reproducción' : 'reproducciones'}</div>
            </div>
          </div>
          <button type="button" class="icon-btn btn-del-hist" title="Quitar del historial" style="color:#FF6B7A;">✕</button>
        `;
        window.coverManager.bindImageFallback(row.querySelector('img'), cover, t);
        row.addEventListener('click', (e) => {
          if (e.target.closest('.btn-del-hist')) return;
          this.app.playFromList(recent, idx, { resumeFromHistory: true, contextLabel: 'Sigue escuchando' });
          modal.classList.remove('open');
        });
        row.querySelector('.btn-del-hist').addEventListener('click', (e) => {
          e.stopPropagation();
          window.playbackHistory.removeFromHistory(t.id);
          this.renderContinueListening();
          this.openHistoryModal();
        });
        frag.appendChild(row);
      });
      listEl.appendChild(frag);
      modal.classList.add('open');
    }

    async openDownloadsModal() {
      const modal = document.getElementById('downloads-modal');
      const listEl = document.getElementById('downloads-modal-list');
      const infoEl = document.getElementById('downloads-storage-info');
      if (!modal || !listEl) return;

      await this.refreshOfflineCacheSet();
      const offlineTracks = this.app.tracks.filter((t) => this.offlineTrackIds.has(t.id));

      if (infoEl && window.storageEngine && typeof window.storageEngine.getOfflineStorageStats === 'function') {
        const stats = await window.storageEngine.getOfflineStorageStats();
        const mb = (stats.totalBytes / (1024 * 1024)).toFixed(1);
        infoEl.textContent = `${offlineTracks.length} ${offlineTracks.length === 1 ? 'canción disponible' : 'canciones disponibles'} sin internet · ${mb} MB en uso`;
      }

      listEl.innerHTML = '';
      if (!offlineTracks.length) {
        listEl.innerHTML = '<p class="subtle-empty-note">Aún no tienes descargas offline. Abre cualquier canción y pulsa "Guardar Offline".</p>';
        modal.classList.add('open');
        return;
      }

      const frag = document.createDocumentFragment();
      offlineTracks.forEach((t, idx) => {
        const isOnlyLocalCopy = Boolean(t.audioUrl && t.audioUrl.startsWith('idb://'));
        const cover = window.coverManager.getImmediateCoverUrl(t);
        const row = document.createElement('div');
        row.className = 'collection-row';
        row.innerHTML = `
          <div class="collection-row-left">
            <img class="collection-thumb" src="${this.esc(cover)}" alt="${this.esc(t.title)}" />
            <div class="collection-meta">
              <div class="collection-title">${this.esc(t.title)}</div>
              <div class="collection-sub">${this.esc(t.artist)}${isOnlyLocalCopy ? ' · Copia local única' : ' · Descarga offline'}</div>
            </div>
          </div>
          ${isOnlyLocalCopy ? '' : '<button type="button" class="icon-btn btn-rm-dl" title="Eliminar descarga local" style="color:#FF6B7A;">✕</button>'}
        `;
        window.coverManager.bindImageFallback(row.querySelector('img'), cover, t);

        row.addEventListener('click', (e) => {
          if (e.target.closest('.btn-rm-dl')) return;
          this.app.playFromList(offlineTracks, idx, { contextLabel: 'Reproduciendo desde descargas' });
          modal.classList.remove('open');
        });

        const rmBtn = row.querySelector('.btn-rm-dl');
        if (rmBtn) {
          rmBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            if (!window.confirm(`¿Eliminar la descarga local de "${t.title}"? La canción seguirá disponible en tu nube.`)) return;
            const bid = t.blobId || `offline_${t.id}`;
            await window.storageEngine.deleteBlob(bid);
            delete t.blobId;
            this.app.saveLocalState();
            await this.openDownloadsModal();
            this.renderCollection();
            this.app.showToast('Descarga local eliminada');
          });
        }

        frag.appendChild(row);
      });
      listEl.appendChild(frag);
      modal.classList.add('open');
    }

    openPlaylistDetail(title, subtitle, tracks) {
      const modal = document.getElementById('playlist-detail-modal');
      const titleEl = document.getElementById('pl-detail-title');
      const subEl = document.getElementById('pl-detail-subtitle');
      const listEl = document.getElementById('pl-detail-tracks-list');
      const playAllBtn = document.getElementById('btn-pl-detail-play-all');
      if (!modal || !listEl) return;

      if (titleEl) titleEl.textContent = title;
      if (subEl) subEl.textContent = subtitle || '';
      listEl.innerHTML = '';

      if (playAllBtn) {
        playAllBtn.onclick = () => {
          if (tracks && tracks.length) {
            this.app.playFromList(tracks, 0, { contextLabel: title });
            modal.classList.remove('open');
          }
        };
      }

      const frag = document.createDocumentFragment();
      (tracks || []).forEach((t, idx) => {
        const cover = window.coverManager.getImmediateCoverUrl(t);
        const row = document.createElement('div');
        row.className = 'collection-row';
        row.innerHTML = `
          <div class="collection-row-left">
            <img class="collection-thumb" src="${this.esc(cover)}" alt="${this.esc(t.title)}" />
            <div class="collection-meta">
              <div class="collection-title">${this.esc(t.title)}</div>
              <div class="collection-sub">${this.esc(t.artist)}${t.isPreview && !this.app.hasFullCatalogMatch(t) ? ' · Vista previa 30s' : ''}</div>
            </div>
          </div>
          <span style="color:var(--sp-lime-bright); font-size:13px;">▶</span>
        `;
        window.coverManager.bindImageFallback(row.querySelector('img'), cover, t);
        row.addEventListener('click', () => {
          this.app.playFromList(tracks, idx, { contextLabel: title });
          modal.classList.remove('open');
        });
        frag.appendChild(row);
      });
      listEl.appendChild(frag);
      modal.classList.add('open');
    }

    bindEvents() {
      // Quick Access Buttons
      const qaFav = document.getElementById('qa-btn-favorites');
      if (qaFav) qaFav.addEventListener('click', () => this.app.switchScreen('screen-favorites'));

      const qaDl = document.getElementById('qa-btn-downloads');
      if (qaDl) {
        qaDl.addEventListener('click', () => {
          if (this.app.libraryController) {
            this.app.switchScreen('screen-library');
            this.app.libraryController.openDownloadsView();
          } else {
            this.openDownloadsModal();
          }
        });
      }

      const qaPl = document.getElementById('qa-btn-playlists');
      if (qaPl) {
        qaPl.addEventListener('click', () => {
          this.app.switchScreen('screen-library');
          if (this.app.libraryController) {
            this.app.libraryController.setTab('playlists');
          }
        });
      }

      // See All buttons
      const contAll = document.getElementById('btn-continue-see-all');
      if (contAll) contAll.addEventListener('click', () => this.openHistoryModal());

      const mfyAll = document.getElementById('btn-mfy-see-all');
      if (mfyAll) mfyAll.addEventListener('click', () => this.app.switchScreen('screen-library'));

      const mxAll = document.getElementById('btn-mx-see-all');
      if (mxAll) {
        mxAll.addEventListener('click', () => {
          this.openPlaylistDetail('Tendencias en México', 'Ranking actual en México', this.cachedSections.mx);
        });
      }

      const glAll = document.getElementById('btn-global-see-all');
      if (glAll) {
        glAll.addEventListener('click', () => {
          this.openPlaylistDetail('Top mundial', 'Selección internacional multi-región', this.cachedSections.global);
        });
      }

      const relAll = document.getElementById('btn-releases-see-all');
      if (relAll) {
        relAll.addEventListener('click', () => {
          this.openPlaylistDetail('Recién lanzado', 'Lanzamientos recientes de tus artistas', this.cachedSections.releases);
        });
      }

      // Close new modals
      const closeHist = document.getElementById('btn-close-history-modal');
      if (closeHist) closeHist.addEventListener('click', () => document.getElementById('history-modal').classList.remove('open'));
      const closeDl = document.getElementById('btn-close-downloads-modal');
      if (closeDl) closeDl.addEventListener('click', () => document.getElementById('downloads-modal').classList.remove('open'));
      const closePl = document.getElementById('btn-close-pl-detail');
      if (closePl) closePl.addEventListener('click', () => document.getElementById('playlist-detail-modal').classList.remove('open'));

      // Mood Pills on Home (DOES NOT interrupt currently playing song!)
      document.querySelectorAll('#home-mood-pills .mood-pill-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const moodId = btn.getAttribute('data-mood');
          const wasActive = this.activeMood === moodId;
          document.querySelectorAll('#home-mood-pills .mood-pill-btn').forEach((b) => b.classList.remove('active'));
          const drawer = document.getElementById('home-mood-preview');

          if (wasActive) {
            this.activeMood = null;
            if (drawer) drawer.classList.remove('visible');
            this.renderBulbyRecommendations();
            return;
          }

          this.activeMood = moodId;
          btn.classList.add('active');
          if (this.bulby) this.bulby.triggerMoodExpression(moodId);

          const sel = window.recommendationsEngine.getMoodSelection(moodId, this.app.tracks);
          this.renderBulbyRecommendations();

          if (drawer) {
            drawer.classList.add('visible');
            drawer.innerHTML = `
              <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:8px;">
                <div>
                  <div style="font-size:13.5px; font-weight:900; color:#FFFBEF;">Mix para tu mood ${this.esc(sel.label)}</div>
                  <div style="font-size:11.5px; color:#CFF2D8;">${sel.tracks.length} canciones seleccionadas de tu música</div>
                </div>
                <button type="button" class="btn-primary-emerald" id="btn-play-mood-mix" style="width:auto; padding:8px 14px; font-size:12.5px;">Reproducir</button>
              </div>
            `;
            const playMoodBtn = drawer.querySelector('#btn-play-mood-mix');
            if (playMoodBtn) {
              playMoodBtn.addEventListener('click', () => {
                if (sel.tracks.length) {
                  this.app.playFromList(sel.tracks, 0, { contextLabel: `Mood ${sel.label}` });
                  this.app.showToast(`Reproduciendo mood ${sel.label}`);
                }
              });
            }
          }
        });
      });

      // Collection Filters
      document.querySelectorAll('#home-collection-filters .pill').forEach((pill) => {
        pill.addEventListener('click', () => {
          document.querySelectorAll('#home-collection-filters .pill').forEach((p) => p.classList.remove('active'));
          pill.classList.add('active');
          this.collectionFilter = pill.getAttribute('data-col-filter');
          this.collectionLimit = 8;
          this.renderCollection();
        });
      });

      const moreBtn = document.getElementById('btn-see-all-music');
      if (moreBtn) {
        moreBtn.addEventListener('click', () => {
          this.collectionLimit += 30;
          this.renderCollection();
        });
      }
    }
  }

  window.HomeController = HomeController;
})();
