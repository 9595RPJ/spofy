// Spofy Phase 4 – Library Screen Controller (Biblioteca)
// Implements: Todo / Playlists / Álbumes / Artistas tabs, internal search, Create/Import sheet,
// All Songs full view (sort/filter/multi-select), Downloads view (real IndexedDB verification + queue),
// Panoramic Mis playlists + full CRUD manager, Agregado recientemente (stable dates + sort),
// Albums 2-col grid + detail, and Artists grid + detail. Preserves Admin Editor Upload when unlocked.

(function () {
  'use strict';

  const FILTER_KEY = 'spofy_library_filter_v1';
  const SORT_KEY = 'spofy_songs_sort_v1';
  const ADDED_DATES_KEY = 'spofy_track_added_dates_v1';

  class LibraryController {
    constructor(app) {
      this.app = app;
      this.activeTab = this.loadTab(); // 'todo' | 'playlists' | 'albums' | 'artists' | 'upload'
      this.recentSort = 'newest'; // 'newest' | 'oldest' | 'title' | 'artist'
      this.songsSort = localStorage.getItem(SORT_KEY) || 'added_desc';
      this.songsFilter = 'all';
      this.songsQuery = '';
      this.libSearchQuery = '';
      this.selectedTrackIds = new Set();
      this.multiSelectMode = false;
      this.addedDates = this.loadAddedDates();
      this._bound = false;
    }

    loadTab() {
      const saved = localStorage.getItem(FILTER_KEY);
      return ['todo', 'playlists', 'albums', 'artists'].includes(saved) ? saved : 'todo';
    }

    loadAddedDates() {
      try {
        return JSON.parse(localStorage.getItem(ADDED_DATES_KEY) || '{}');
      } catch (_) {
        return {};
      }
    }

    ensureStableAddedDates() {
      let changed = false;
      const now = Date.now();
      (this.app.tracks || []).forEach((t, idx) => {
        if (!this.addedDates[t.id]) {
          const parsed = t.createdAt ? Date.parse(t.createdAt) : NaN;
          this.addedDates[t.id] = isFinite(parsed) ? parsed : now - idx * 1000;
          changed = true;
        }
      });
      if (changed) {
        try { localStorage.setItem(ADDED_DATES_KEY, JSON.stringify(this.addedDates)); } catch (_) {}
      }
    }

    esc(str) {
      return this.app.escapeHtml(str);
    }

    init() {
      if (this._bound) return;
      this._bound = true;
      this.ensureStableAddedDates();
      this.bindEvents();
      if (window.downloadManager) {
        window.downloadManager.subscribe(() => {
          const modal = document.getElementById('p4-subview-modal');
          if (modal && modal.classList.contains('open') && modal.dataset.viewType === 'downloads') {
            this.renderDownloadsBody();
          }
        });
      }
    }

    setTab(tab) {
      this.activeTab = tab;
      if (['todo', 'playlists', 'albums', 'artists'].includes(tab)) {
        localStorage.setItem(FILTER_KEY, tab);
      }
      document.querySelectorAll('#lib-filter-pills .p4-filter-pill').forEach((p) => {
        p.classList.toggle('active', p.dataset.libTab === tab);
      });
      this.render();
    }

    render() {
      this.ensureStableAddedDates();
      const uploadPane = document.getElementById('create-upload-pane');
      const mainBody = document.getElementById('lib-main-body');
      if (!mainBody) return;

      if (this.activeTab === 'upload') {
        if (uploadPane) uploadPane.style.display = 'block';
        mainBody.innerHTML = '';
        return;
      }
      if (uploadPane) uploadPane.style.display = 'none';

      // Filter pills active sync
      document.querySelectorAll('#lib-filter-pills .p4-filter-pill').forEach((p) => {
        p.classList.toggle('active', p.dataset.libTab === this.activeTab);
      });

      const q = this.libSearchQuery.trim().toLowerCase();
      const filteredTracks = q
        ? this.app.tracks.filter(
            (t) =>
              (t.title || '').toLowerCase().includes(q) ||
              (t.artist || '').toLowerCase().includes(q) ||
              (t.album || '').toLowerCase().includes(q)
          )
        : this.app.tracks;

      mainBody.innerHTML = '';

      if (this.activeTab === 'todo') {
        this.renderPlaylistsSection(mainBody, true);
        this.renderRecentlyAddedSection(mainBody, filteredTracks);
      } else if (this.activeTab === 'playlists') {
        this.renderPlaylistsSection(mainBody, false);
      } else if (this.activeTab === 'albums') {
        this.renderAlbumsGrid(mainBody, filteredTracks);
      } else if (this.activeTab === 'artists') {
        this.renderArtistsGrid(mainBody, filteredTracks);
      }
    }

    // ==================== MIS PLAYLISTS ====================
    buildCombinedPlaylists() {
      const personal = (this.app.playlists || []).map((pl) => {
        const ids = Array.isArray(pl.trackIds) ? pl.trackIds : [];
        const tracks = ids.map((id) => this.app.tracks.find((t) => t.id === id)).filter(Boolean);
        return {
          id: pl.id,
          title: pl.name,
          subtitle: pl.description || `${tracks.length} ${tracks.length === 1 ? 'canción' : 'canciones'}`,
          tracks,
          isPersonal: true,
          customCover: pl.coverUrl || ''
        };
      });

      const hist = window.playbackHistory ? window.playbackHistory.entries : [];
      const thematic = window.recommendationsEngine
        ? window.recommendationsEngine.buildMadeForYouPlaylists(this.app.tracks, hist).map((m) => ({
            id: m.id,
            title: m.title,
            subtitle: m.subtitle,
            tracks: m.tracks,
            art: m.art,
            isPersonal: false
          }))
        : [];

      return [...personal, ...thematic];
    }

    renderPlaylistsSection(container, horizontalMode) {
      const allPls = this.buildCombinedPlaylists();
      const sec = document.createElement('section');
      sec.style.marginBottom = '22px';
      sec.innerHTML = `
        <div class="p4-sec-head">
          <h2 class="p4-sec-title">Mis playlists</h2>
          ${horizontalMode ? '<button type="button" class="p4-sec-link" id="lib-pl-see-all">Ver todo</button>' : '<button type="button" class="p4-sec-link" id="lib-pl-new-btn">+ Nueva</button>'}
        </div>
        <div class="${horizontalMode ? 'mfy-carousel' : 'p4-album-grid'}" id="lib-pl-wrap"></div>
      `;

      const wrap = sec.querySelector('#lib-pl-wrap');
      if (!allPls.length) {
        wrap.innerHTML = '<p class="subtle-empty-note">Crea tu primera playlist con el botón + arriba.</p>';
      } else {
        allPls.forEach((pl) => {
          const card = document.createElement('div');
          card.className = 'mfy-card';
          if (!horizontalMode) {
            card.style.width = '100%';
            card.style.height = '132px';
          }

          let bgHtml = '';
          if (pl.customCover) {
            bgHtml = `<img class="mfy-card-bg" src="${this.esc(pl.customCover)}" alt="${this.esc(pl.title)}" />`;
          } else if (pl.isPersonal && pl.tracks.length >= 4) {
            const c4 = pl.tracks.slice(0, 4).map((t) => window.coverManager.getImmediateCoverUrl(t));
            bgHtml = `<div class="p4-pl-collage">${c4.map((u) => `<img src="${this.esc(u)}" alt="" />`).join('')}</div>`;
          } else if (pl.art) {
            bgHtml = `<img class="mfy-card-bg" src="${pl.art}" alt="${this.esc(pl.title)}" />`;
          } else if (pl.tracks.length > 0) {
            bgHtml = `<img class="mfy-card-bg" src="${this.esc(window.coverManager.getImmediateCoverUrl(pl.tracks[0]))}" alt="${this.esc(pl.title)}" />`;
          } else {
            bgHtml = `<div class="mfy-card-bg" style="background:linear-gradient(135deg,#1A6B55,#082F26);"></div>`;
          }

          card.innerHTML = `
            ${bgHtml}
            <div class="mfy-card-gradient">
              <div class="mfy-card-meta">
                <div class="mfy-card-title">${this.esc(pl.title)}</div>
                <div class="mfy-card-count">${pl.tracks.length} ${pl.tracks.length === 1 ? 'canción' : 'canciones'}${pl.isPersonal ? ' · Personal' : ''}</div>
              </div>
              <button type="button" class="mfy-play-btn" aria-label="Reproducir ${this.esc(pl.title)}">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>
              </button>
            </div>
          `;

          if (pl.isPersonal && pl.tracks.length >= 4 && !pl.customCover) {
            const collageImgs = card.querySelectorAll('.p4-pl-collage img');
            collageImgs.forEach((imgEl, i) => {
              const tr = pl.tracks[i];
              window.coverManager.bindImageFallback(imgEl, window.coverManager.getImmediateCoverUrl(tr), tr);
            });
          } else if (!pl.customCover && !pl.art && pl.tracks.length > 0) {
            const singleImg = card.querySelector('img.mfy-card-bg');
            if (singleImg) {
              window.coverManager.bindImageFallback(singleImg, window.coverManager.getImmediateCoverUrl(pl.tracks[0]), pl.tracks[0]);
            }
          }

          card.querySelector('.mfy-play-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            if (pl.tracks.length) {
              this.app.playFromList(pl.tracks, 0, { contextLabel: pl.title });
              this.app.showToast(`Reproduciendo ${pl.title}`);
            } else {
              this.app.showToast('Esta playlist aún no tiene canciones');
            }
          });

          card.addEventListener('click', () => {
            if (pl.isPersonal) this.openPlaylistManager(pl.id);
            else if (this.app.homeController) {
              this.app.homeController.openPlaylistDetail(pl.title, pl.subtitle, pl.tracks);
            }
          });

          wrap.appendChild(card);
        });
      }

      const seeAll = sec.querySelector('#lib-pl-see-all');
      if (seeAll) seeAll.addEventListener('click', () => this.setTab('playlists'));
      const newBtn = sec.querySelector('#lib-pl-new-btn');
      if (newBtn) newBtn.addEventListener('click', () => this.promptCreatePlaylist());

      container.appendChild(sec);
    }

    // ==================== AGREGADO RECIENTEMENTE ====================
    renderRecentlyAddedSection(container, tracks) {
      const sorted = [...tracks].sort((a, b) => {
        if (this.recentSort === 'oldest') return (this.addedDates[a.id] || 0) - (this.addedDates[b.id] || 0);
        if (this.recentSort === 'title') return (a.title || '').localeCompare(b.title || '');
        if (this.recentSort === 'artist') return (a.artist || '').localeCompare(b.artist || '');
        return (this.addedDates[b.id] || 0) - (this.addedDates[a.id] || 0);
      });

      const sec = document.createElement('section');
      sec.innerHTML = `
        <div class="p4-sec-head">
          <h2 class="p4-sec-title">Agregado recientemente</h2>
          <button type="button" class="p4-sec-link" id="lib-recent-sort-btn" aria-label="Ordenar" style="display:inline-flex;align-items:center;gap:4px;">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="6" x2="15" y2="6"/><line x1="3" y1="12" x2="12" y2="12"/><line x1="3" y1="18" x2="9" y2="18"/><polyline points="16 14 19 17 22 14"/><line x1="19" y1="7" x2="19" y2="17"/></svg>
          </button>
        </div>
        <div class="p4-track-list" id="lib-recent-list"></div>
      `;

      const listEl = sec.querySelector('#lib-recent-list');
      if (!sorted.length) {
        listEl.innerHTML = '<p class="subtle-empty-note">Aún no hay canciones en tu biblioteca.</p>';
      } else {
        const frag = document.createDocumentFragment();
        sorted.slice(0, 15).forEach((t, idx) => {
          frag.appendChild(this.createCompactTrackRow(t, idx, sorted, 'Agregado recientemente'));
        });
        listEl.appendChild(frag);
      }

      sec.querySelector('#lib-recent-sort-btn').addEventListener('click', () => {
        const order = ['newest', 'oldest', 'title', 'artist'];
        const labels = { newest: 'Más recientes', oldest: 'Más antiguas', title: 'Título A-Z', artist: 'Artista A-Z' };
        this.recentSort = order[(order.indexOf(this.recentSort) + 1) % order.length];
        this.app.showToast(`Orden: ${labels[this.recentSort]}`);
        this.render();
      });

      container.appendChild(sec);
    }

    createCompactTrackRow(track, idx, listRef, contextLabel) {
      const curId = this.app.getCurrentTrack()?.id;
      const isActive = track.id === curId;
      const cover = window.coverManager.getImmediateCoverUrl(track);
      const offlineIds = this.app.homeController ? this.app.homeController.offlineTrackIds : new Set();
      const isOffline = offlineIds.has(track.id);

      const row = document.createElement('div');
      row.className = 'p4-track-row';
      row.dataset.trackId = track.id;
      row.innerHTML = `
        <div class="p4-track-left">
          <img class="p4-track-thumb" loading="lazy" src="${this.esc(cover)}" alt="${this.esc(track.title)}" />
          <div class="p4-track-meta">
            <div class="p4-track-title ${isActive ? 'is-active' : ''}">${this.esc(track.title)}</div>
            <div class="p4-track-sub">
              ${isOffline ? '<span class="offline-dot-badge"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></span>' : ''}
              <span>${this.esc(track.artist)}</span>
            </div>
          </div>
        </div>
        <div class="p4-track-right">
          ${isActive ? `<span class="p4-row-eq ${this.app.isPlaying ? '' : 'paused'}"><span></span><span></span><span></span><span></span></span>` : ''}
          <button type="button" class="p4-row-btn btn-lib-more" aria-label="Opciones">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>
          </button>
        </div>
      `;

      window.coverManager.bindImageFallback(row.querySelector('img'), cover, track);

      row.querySelector('.p4-track-left').addEventListener('click', () => {
        this.app.playFromList(listRef, idx, { contextLabel });
      });

      row.querySelector('.btn-lib-more').addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.app.playerUI) this.app.playerUI.openOptionsSheet(track);
      });

      return row;
    }

    // ==================== ÁLBUMES (2-COL GRID + DETAIL) ====================
    groupAlbums(tracks) {
      const map = new Map();
      (tracks || []).forEach((t) => {
        const albName = (t.album || 'Sencillos').trim();
        const artName = (t.albumArtist || t.artist || 'Artista').trim();
        const key = `${albName.toLowerCase()}::${artName.toLowerCase()}`;
        if (!map.has(key)) {
          map.set(key, {
            name: albName,
            artist: artName,
            year: t.year || '',
            repTrack: t,
            coverUrl: window.coverManager.getImmediateCoverUrl(t),
            tracks: []
          });
        }
        map.get(key).tracks.push(t);
      });

      // Respect original disc/track order when metadata exists
      map.forEach((alb) => {
        alb.tracks.sort((a, b) => {
          const dA = Number(a.discNumber) || 1;
          const dB = Number(b.discNumber) || 1;
          if (dA !== dB) return dA - dB;
          const tA = Number(a.trackNumber) || 9999;
          const tB = Number(b.trackNumber) || 9999;
          if (tA !== tB) return tA - tB;
          return 0;
        });
      });

      return Array.from(map.values());
    }

    renderAlbumsGrid(container, tracks) {
      if (this._albumObserver) {
        try { this._albumObserver.disconnect(); } catch (_) {}
        this._albumObserver = null;
      }
      const albums = this.groupAlbums(tracks);
      if (!albums.length) {
        container.innerHTML = '<p class="subtle-empty-note">No hay álbumes en tu biblioteca.</p>';
        return;
      }
      const grid = document.createElement('div');
      grid.className = 'p4-album-grid';

      const placeholder = window.coverManager ? window.coverManager.PLACEHOLDER_SVG : '';
      const observerEntries = new WeakMap();
      const loadCardCover = (imgEl) => {
        const meta = observerEntries.get(imgEl);
        if (!meta || meta.requested) return;
        meta.requested = true;
        window.coverManager.applyCoverToImage(imgEl, meta.coverUrl, meta.repTrack);
      };

      let observer = null;
      if (typeof IntersectionObserver !== 'undefined') {
        observer = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              loadCardCover(entry.target);
              observer.unobserve(entry.target);
            }
          }
        }, { rootMargin: '0px 0px 40px 0px', threshold: 0.01 });
        this._albumObserver = observer;
      }

      const frag = document.createDocumentFragment();
      albums.forEach((alb, idx) => {
        const card = document.createElement('div');
        card.className = 'p4-album-card';
        card.innerHTML = `
          <img class="p4-album-cover" decoding="async" src="${this.esc(placeholder)}" alt="${this.esc(alb.name)}" />
          <div class="p4-album-title">${this.esc(alb.name)}</div>
          <div class="p4-album-sub">${this.esc(alb.artist)}${alb.year ? ` · ${this.esc(alb.year)}` : ''}</div>
        `;
        const imgEl = card.querySelector('img');
        observerEntries.set(imgEl, { coverUrl: alb.coverUrl, repTrack: alb.repTrack, requested: false });
        if (idx < 8) {
          // Ensure first 8 visible album cards always start loading even if WebView delays IntersectionObserver
          loadCardCover(imgEl);
        } else if (observer) {
          observer.observe(imgEl);
        }
        card.addEventListener('click', () => this.openAlbumDetail(alb));
        frag.appendChild(card);
      });
      grid.appendChild(frag);
      container.appendChild(grid);
    }

    openAlbumDetail(alb) {
      const totalSec = alb.tracks.reduce((acc, t) => acc + (Number(t.duration) || 0), 0);
      const mins = Math.max(1, Math.round(totalSec / 60));
      const placeholder = window.coverManager ? window.coverManager.PLACEHOLDER_SVG : '';
      this.openSubview('album', alb.name, `${alb.artist}${alb.year ? ` · ${alb.year}` : ''} · ${alb.tracks.length} canciones · ${mins} min`, (body) => {
        body.innerHTML = `
          <div style="display:flex; flex-direction:column; align-items:center; text-align:center; margin-bottom:14px;">
            <img id="sub-alb-cover" style="width:168px; height:168px; border-radius:20px; object-fit:cover; box-shadow:0 14px 28px rgba(0,0,0,0.4);" src="${this.esc(placeholder)}" alt="${this.esc(alb.name)}" />
          </div>
          <div class="fav-action-row">
            <button type="button" class="fav-play-btn" id="sub-alb-play">▶ Reproducir</button>
            <button type="button" class="fav-shuffle-btn" id="sub-alb-shuf">Aleatorio</button>
          </div>
          <div style="display:flex; gap:8px; margin-bottom:14px;">
            <button type="button" class="pill" id="sub-alb-dl" style="flex:1; text-align:center;">↓ Descargar álbum</button>
            <button type="button" class="pill" id="sub-alb-queue" style="flex:1; text-align:center;">+ A la cola</button>
          </div>
          <div class="p4-track-list" id="sub-alb-tracks"></div>
        `;
        window.coverManager.applyCoverToImage(body.querySelector('#sub-alb-cover'), alb.coverUrl, alb.repTrack || alb.tracks[0]);

        body.querySelector('#sub-alb-play').addEventListener('click', () => {
          if (window.playbackQueue) window.playbackQueue.shuffle = false;
          this.app.playFromList(alb.tracks, 0, { contextLabel: alb.name });
        });
        body.querySelector('#sub-alb-shuf').addEventListener('click', () => {
          if (window.playbackQueue) window.playbackQueue.shuffle = true;
          this.app.playFromList(alb.tracks, 0, { contextLabel: alb.name });
        });
        body.querySelector('#sub-alb-dl').addEventListener('click', () => {
          const n = window.downloadManager.enqueueMany(alb.tracks);
          this.app.showToast(`${n} canciones añadidas a descargas`);
        });
        body.querySelector('#sub-alb-queue').addEventListener('click', () => {
          alb.tracks.forEach((t) => window.playbackQueue && window.playbackQueue.addToEnd(t));
          this.app.showToast('Álbum añadido a la cola');
        });

        const list = body.querySelector('#sub-alb-tracks');
        alb.tracks.forEach((t, idx) => list.appendChild(this.createCompactTrackRow(t, idx, alb.tracks, alb.name)));
      });
    }

    // ==================== ARTISTAS (GRID + PROFILE) ====================
    groupArtists(tracks) {
      const map = new Map();
      (tracks || []).forEach((t) => {
        const name = (t.artist || 'Artista').trim();
        const key = name.toLowerCase();
        if (!map.has(key)) {
          map.set(key, {
            name,
            repTrack: t,
            coverUrl: window.coverManager.getImmediateCoverUrl(t),
            tracks: [],
            albums: new Set()
          });
        }
        const entry = map.get(key);
        entry.tracks.push(t);
        if (t.album) entry.albums.add(t.album.toLowerCase());
      });
      return Array.from(map.values());
    }

    renderArtistsGrid(container, tracks) {
      if (this._artistObserver) {
        try { this._artistObserver.disconnect(); } catch (_) {}
        this._artistObserver = null;
      }
      const artists = this.groupArtists(tracks);
      if (!artists.length) {
        container.innerHTML = '<p class="subtle-empty-note">No hay artistas en tu biblioteca.</p>';
        return;
      }
      const list = document.createElement('div');
      list.className = 'p4-track-list';
      const placeholder = window.coverManager ? window.coverManager.PLACEHOLDER_SVG : '';
      const observerEntries = new WeakMap();
      let observer = null;
      if (typeof IntersectionObserver !== 'undefined') {
        observer = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              const meta = observerEntries.get(entry.target);
              if (meta && !meta.requested) {
                meta.requested = true;
                window.coverManager.applyCoverToImage(entry.target, meta.coverUrl, meta.repTrack);
              }
              observer.unobserve(entry.target);
            }
          }
        }, { rootMargin: '0px 0px 40px 0px', threshold: 0.01 });
        this._artistObserver = observer;
      }

      artists.forEach((art, idx) => {
        const row = document.createElement('div');
        row.className = 'p4-recent-row';
        row.innerHTML = `
          <div class="p4-recent-left">
            <div class="p4-artist-avatar" style="width:52px;height:52px;font-size:17px;">
              <img src="${this.esc(placeholder)}" alt="${this.esc(art.name)}" />
            </div>
            <div style="min-width:0;">
              <div class="p4-recent-title">${this.esc(art.name)}</div>
              <div class="p4-recent-sub">${art.tracks.length} ${art.tracks.length === 1 ? 'canción' : 'canciones'} · ${art.albums.size} ${art.albums.size === 1 ? 'álbum' : 'álbumes'}</div>
            </div>
          </div>
        `;
        const imgEl = row.querySelector('img');
        observerEntries.set(imgEl, { coverUrl: art.coverUrl, repTrack: art.repTrack, requested: false });
        if (observer) observer.observe(imgEl);
        else if (idx < 10) window.coverManager.applyCoverToImage(imgEl, art.coverUrl, art.repTrack);
        row.addEventListener('click', () => this.openArtistDetail(art.name));
        list.appendChild(row);
      });
      container.appendChild(list);
    }

    openArtistDetail(artistName) {
      const artistTracks = this.app.tracks.filter((t) => (t.artist || '').toLowerCase() === String(artistName || '').toLowerCase());
      const albums = this.groupAlbums(artistTracks);
      const repTrack = artistTracks.length ? artistTracks[0] : null;
      const cover = repTrack ? window.coverManager.getImmediateCoverUrl(repTrack) : window.coverManager.PLACEHOLDER_SVG;
      const placeholder = window.coverManager ? window.coverManager.PLACEHOLDER_SVG : '';

      this.openSubview('artist', artistName, `${artistTracks.length} canciones en tu música · ${albums.length} álbumes`, (body) => {
        body.innerHTML = `
          <div style="display:flex; flex-direction:column; align-items:center; margin-bottom:14px;">
            <div class="p4-artist-avatar" style="width:116px;height:116px;">
              <img id="sub-art-img" src="${this.esc(placeholder)}" alt="${this.esc(artistName)}" />
            </div>
          </div>
          <div class="fav-action-row">
            <button type="button" class="fav-play-btn" id="sub-art-play">▶ Reproducir</button>
            <button type="button" class="fav-shuffle-btn" id="sub-art-shuf">Aleatorio</button>
          </div>
          <div class="p4-sec-head"><h3 class="p4-sec-title">En tu biblioteca</h3></div>
          <div class="p4-track-list" id="sub-art-tracks"></div>
        `;
        window.coverManager.applyCoverToImage(body.querySelector('#sub-art-img'), cover, repTrack);
        body.querySelector('#sub-art-play').addEventListener('click', () => {
          if (artistTracks.length) this.app.playFromList(artistTracks, 0, { contextLabel: artistName });
        });
        body.querySelector('#sub-art-shuf').addEventListener('click', () => {
          if (artistTracks.length) {
            if (window.playbackQueue) window.playbackQueue.shuffle = true;
            this.app.playFromList(artistTracks, 0, { contextLabel: artistName });
          }
        });
        const list = body.querySelector('#sub-art-tracks');
        artistTracks.forEach((t, idx) => list.appendChild(this.createCompactTrackRow(t, idx, artistTracks, artistName)));
      });
    }

    // ==================== TODAS LAS CANCIONES (UNIFIED + SORT + FILTER + MULTI-SELECT) ====================
    openAllSongsView() {
      this.multiSelectMode = false;
      this.selectedTrackIds.clear();
      const totalSec = this.app.tracks.reduce((a, t) => a + (Number(t.duration) || 0), 0);
      const mins = Math.round(totalSec / 60);
      const n = this.app.tracks.length;
      this.openSubview('all_songs', 'Tus canciones', `${n} ${n === 1 ? 'canción' : 'canciones'} · ~${mins} min`, () => {
        this.renderAllSongsBody();
      });
    }

    renderAllSongsBody() {
      const body = document.getElementById('p4-subview-body');
      if (!body) return;

      const offlineIds = this.app.homeController ? this.app.homeController.offlineTrackIds : new Set();
      const hist = window.playbackHistory ? window.playbackHistory.entries : [];
      const playCountMap = new Map(hist.map((h) => [h.trackId, h.playCount || 0]));
      const lastPlayedMap = new Map(hist.map((h) => [h.trackId, h.lastPlayedAt || 0]));

      let list = [...this.app.tracks];
      if (this.songsQuery.trim()) {
        const q = this.songsQuery.trim().toLowerCase();
        list = list.filter((t) => `${t.title} ${t.artist} ${t.album || ''}`.toLowerCase().includes(q));
      }

      if (this.songsFilter === 'downloaded') list = list.filter((t) => offlineIds.has(t.id));
      else if (this.songsFilter === 'favorites') list = list.filter((t) => t.liked);
      else if (this.songsFilter === 'flac') list = list.filter((t) => window.audioMetadataInspector.detectFormatLabel(t) === 'FLAC');
      else if (this.songsFilter === 'mp3') list = list.filter((t) => window.audioMetadataInspector.detectFormatLabel(t) === 'MP3');

      list.sort((a, b) => {
        switch (this.songsSort) {
          case 'title_asc': return (a.title || '').localeCompare(b.title || '');
          case 'title_desc': return (b.title || '').localeCompare(a.title || '');
          case 'artist': return (a.artist || '').localeCompare(b.artist || '');
          case 'album': return (a.album || '').localeCompare(b.album || '');
          case 'duration': return (b.duration || 0) - (a.duration || 0);
          case 'most_played': return (playCountMap.get(b.id) || 0) - (playCountMap.get(a.id) || 0);
          case 'least_played': return (playCountMap.get(a.id) || 0) - (playCountMap.get(b.id) || 0);
          case 'last_played': return (lastPlayedMap.get(b.id) || 0) - (lastPlayedMap.get(a.id) || 0);
          default: return (this.addedDates[b.id] || 0) - (this.addedDates[a.id] || 0);
        }
      });

      body.innerHTML = `
        <div class="fav-search-row" style="margin-bottom:10px;">
          <div class="p4-search-capsule">
            <input type="text" id="all-songs-search" placeholder="Buscar en tus canciones..." value="${this.esc(this.songsQuery)}" />
          </div>
          <select id="all-songs-sort" class="form-select" style="width:auto; padding:10px 8px; font-size:12px;">
            <option value="added_desc" ${this.songsSort === 'added_desc' ? 'selected' : ''}>Recientes</option>
            <option value="title_asc" ${this.songsSort === 'title_asc' ? 'selected' : ''}>Título A-Z</option>
            <option value="title_desc" ${this.songsSort === 'title_desc' ? 'selected' : ''}>Título Z-A</option>
            <option value="artist" ${this.songsSort === 'artist' ? 'selected' : ''}>Artista</option>
            <option value="album" ${this.songsSort === 'album' ? 'selected' : ''}>Álbum</option>
            <option value="last_played" ${this.songsSort === 'last_played' ? 'selected' : ''}>Reproducción</option>
            <option value="duration" ${this.songsSort === 'duration' ? 'selected' : ''}>Duración</option>
            <option value="most_played" ${this.songsSort === 'most_played' ? 'selected' : ''}>Más escuchadas</option>
            <option value="least_played" ${this.songsSort === 'least_played' ? 'selected' : ''}>Menos escuchadas</option>
          </select>
        </div>

        <div class="p4-filter-row" id="all-songs-filters">
          <button type="button" class="p4-filter-pill ${this.songsFilter === 'all' ? 'active' : ''}" data-sf="all">Todas</button>
          <button type="button" class="p4-filter-pill ${this.songsFilter === 'downloaded' ? 'active' : ''}" data-sf="downloaded">Descargadas</button>
          <button type="button" class="p4-filter-pill ${this.songsFilter === 'favorites' ? 'active' : ''}" data-sf="favorites">Favoritas</button>
          <button type="button" class="p4-filter-pill ${this.songsFilter === 'flac' ? 'active' : ''}" data-sf="flac">FLAC</button>
          <button type="button" class="p4-filter-pill ${this.songsFilter === 'mp3' ? 'active' : ''}" data-sf="mp3">MP3</button>
          <button type="button" class="p4-filter-pill ${this.multiSelectMode ? 'active' : ''}" id="btn-toggle-multiselect">Seleccionar</button>
        </div>

        <div class="p4-multiselect-bar ${this.multiSelectMode ? 'visible' : ''}" id="all-songs-ms-bar">
          <span style="font-size:12.5px; font-weight:800; color:#C5F542;">${this.selectedTrackIds.size} selec.</span>
          <div style="display:flex; gap:6px;">
            <button type="button" class="pill" id="ms-queue" style="padding:5px 9px; font-size:11px;">+ Cola</button>
            <button type="button" class="pill" id="ms-fav" style="padding:5px 9px; font-size:11px;">♥ Fav</button>
            <button type="button" class="pill" id="ms-dl" style="padding:5px 9px; font-size:11px;">↓ Bajar</button>
          </div>
        </div>

        <div class="fav-action-row" style="margin-bottom:14px;">
          <button type="button" class="fav-play-btn" id="all-songs-play">▶ Reproducir</button>
          <button type="button" class="fav-shuffle-btn" id="all-songs-shuf">Aleatorio</button>
        </div>

        <div class="p4-track-list" id="all-songs-list"></div>
      `;

      body.querySelector('#all-songs-search').addEventListener('input', (e) => {
        this.songsQuery = e.target.value;
        this.renderAllSongsBody();
      });
      body.querySelector('#all-songs-sort').addEventListener('change', (e) => {
        this.songsSort = e.target.value;
        localStorage.setItem(SORT_KEY, this.songsSort);
        this.renderAllSongsBody();
      });
      body.querySelectorAll('#all-songs-filters [data-sf]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.songsFilter = btn.dataset.sf;
          this.renderAllSongsBody();
        });
      });
      body.querySelector('#btn-toggle-multiselect').addEventListener('click', () => {
        this.multiSelectMode = !this.multiSelectMode;
        if (!this.multiSelectMode) this.selectedTrackIds.clear();
        this.renderAllSongsBody();
      });

      body.querySelector('#all-songs-play').addEventListener('click', () => {
        if (list.length) this.app.playFromList(list, 0, { contextLabel: 'Tus canciones' });
      });
      body.querySelector('#all-songs-shuf').addEventListener('click', () => {
        if (list.length) {
          if (window.playbackQueue) window.playbackQueue.shuffle = true;
          this.app.playFromList(list, 0, { contextLabel: 'Tus canciones' });
        }
      });

      // Multi-select batch actions (never deletes original cloud/local files)
      body.querySelector('#ms-queue').addEventListener('click', () => {
        const picked = this.app.tracks.filter((t) => this.selectedTrackIds.has(t.id));
        picked.forEach((t) => window.playbackQueue && window.playbackQueue.addToEnd(t));
        this.app.showToast(`${picked.length} canciones añadidas a la cola`);
      });
      body.querySelector('#ms-fav').addEventListener('click', () => {
        this.app.tracks.forEach((t) => {
          if (this.selectedTrackIds.has(t.id) && !t.liked) this.app.toggleTrackLike(t.id);
        });
        this.app.showToast('Añadidas a favoritos');
      });
      body.querySelector('#ms-dl').addEventListener('click', () => {
        const picked = this.app.tracks.filter((t) => this.selectedTrackIds.has(t.id));
        const n = window.downloadManager.enqueueMany(picked);
        this.app.showToast(`${n} canciones en cola de descarga`);
      });

      const listEl = body.querySelector('#all-songs-list');
      if (!this.allSongsLimit || this.allSongsLimit < 60) this.allSongsLimit = 60;
      const visibleList = list.slice(0, this.allSongsLimit);
      visibleList.forEach((t, idx) => {
        const row = this.createCompactTrackRow(t, idx, list, 'Tus canciones');
        if (this.multiSelectMode) {
          row.classList.toggle('is-selected', this.selectedTrackIds.has(t.id));
          row.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (this.selectedTrackIds.has(t.id)) this.selectedTrackIds.delete(t.id);
            else this.selectedTrackIds.add(t.id);
            this.renderAllSongsBody();
          };
        }
        listEl.appendChild(row);
      });
      if (list.length > visibleList.length) {
        const moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.className = 'pill';
        moreBtn.style.cssText = 'width:100%; margin:12px 0; padding:10px; text-align:center; color:#C5F542; border-color:rgba(197,245,66,0.4);';
        moreBtn.textContent = `Cargar más canciones (${visibleList.length} de ${list.length})`;
        moreBtn.addEventListener('click', () => {
          this.allSongsLimit += 60;
          this.renderAllSongsBody();
        });
        listEl.appendChild(moreBtn);
      }
    }

    // ==================== DESCARGAS (VERIFIED INDEXEDDB + QUEUE) ====================
    openDownloadsView() {
      this.openSubview('downloads', 'Descargas', 'Verificando archivos locales...', () => {
        this.renderDownloadsBody();
      });
    }

    async renderDownloadsBody() {
      const body = document.getElementById('p4-subview-body');
      const subEl = document.getElementById('p4-subview-sub');
      if (!body || !window.downloadManager) return;

      const verified = await window.downloadManager.getVerifiedDownloadedTracks(this.app.tracks);
      const storage = await window.downloadManager.getStorageSummary();
      const usedMB = (storage.usedBytes / (1024 * 1024)).toFixed(1);
      const freeGB = storage.freeBytes ? (storage.freeBytes / (1024 * 1024 * 1024)).toFixed(1) : null;
      const pct = storage.quotaBytes ? Math.min(100, Math.max(2, (storage.usedBytes / storage.quotaBytes) * 100)) : 8;

      if (subEl) {
        subEl.textContent = `${verified.length} ${verified.length === 1 ? 'canción' : 'canciones'} sin conexión · ${usedMB} MB usados${freeGB ? ` · ${freeGB} GB libres` : ''}`;
      }

      const activeQueue = window.downloadManager.queue || [];
      let queueHtml = '';
      if (activeQueue.length) {
        queueHtml = `
          <div class="p4-sec-head"><h3 class="p4-sec-title" style="font-size:15px;">En progreso / Pendientes (${activeQueue.length})</h3></div>
          <div id="dl-queue-list" style="margin-bottom:14px;">
            ${activeQueue
              .map(
                (q) => `
              <div class="queue-drag-row">
                <div style="min-width:0; flex:1;">
                  <div class="p4-track-title">${this.esc(q.track.title)}</div>
                  <div class="p4-track-sub">${q.status === 'downloading' ? `Descargando ${q.progress}%` : q.status === 'failed' ? `Error: ${this.esc(q.error)}` : 'En espera...'}</div>
                </div>
                <div style="display:flex; gap:6px;">
                  ${q.status === 'failed' ? `<button type="button" class="pill btn-dl-retry" data-id="${this.esc(q.track.id)}" style="padding:4px 10px; font-size:11px;">Reintentar</button>` : ''}
                  <button type="button" class="icon-btn btn-dl-cancel" data-id="${this.esc(q.track.id)}" style="color:#FF9082;">✕</button>
                </div>
              </div>`
              )
              .join('')}
          </div>
        `;
      }

      body.innerHTML = `
        <div class="p4-storage-bar-wrap"><div class="p4-storage-bar-fill" style="width:${pct}%;"></div></div>
        ${queueHtml}
        ${verified.length ? '<div class="fav-action-row"><button type="button" class="fav-play-btn" id="dl-play-all">▶ Reproducir</button><button type="button" class="fav-shuffle-btn" id="dl-shuf-all">Aleatorio</button></div>' : ''}
        <div class="p4-track-list" id="dl-verified-list"></div>
      `;

      body.querySelectorAll('.btn-dl-retry').forEach((b) => b.addEventListener('click', () => window.downloadManager.retry(b.dataset.id)));
      body.querySelectorAll('.btn-dl-cancel').forEach((b) => b.addEventListener('click', () => window.downloadManager.cancel(b.dataset.id)));

      const verifiedTracks = verified.map((v) => v.track);
      const playAll = body.querySelector('#dl-play-all');
      const shufAll = body.querySelector('#dl-shuf-all');
      if (playAll) playAll.addEventListener('click', () => this.app.playFromList(verifiedTracks, 0, { contextLabel: 'Reproduciendo desde descargas' }));
      if (shufAll) {
        shufAll.addEventListener('click', () => {
          if (window.playbackQueue) window.playbackQueue.shuffle = true;
          this.app.playFromList(verifiedTracks, 0, { contextLabel: 'Reproduciendo desde descargas' });
        });
      }

      const listEl = body.querySelector('#dl-verified-list');
      if (!verified.length) {
        listEl.innerHTML = `
          <div class="p4-empty-state">
            <div class="p4-empty-title">Sin descargas offline</div>
            <div class="p4-empty-sub">Descarga tus canciones favoritas desde el reproductor para escucharlas sin internet.</div>
          </div>
        `;
        return;
      }

      verified.forEach(({ track, isOnlyLocalCopy }, idx) => {
        const row = this.createCompactTrackRow(track, idx, verifiedTracks, 'Reproduciendo desde descargas');
        if (!isOnlyLocalCopy) {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'p4-row-btn';
          delBtn.style.color = '#FF9082';
          delBtn.setAttribute('aria-label', 'Eliminar descarga local');
          delBtn.textContent = '✕';
          delBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            if (!window.confirm(`¿Eliminar la descarga local de "${track.title}"? Seguirá en tu catálogo en línea.`)) return;
            await window.downloadManager.removeLocalDownload(track);
            this.renderDownloadsBody();
            this.app.showToast('Descarga local eliminada');
          });
          row.querySelector('.p4-track-right').prepend(delBtn);
        }
        listEl.appendChild(row);
      });
    }

    // ==================== PLAYLIST MANAGER (CRUD) ====================
    promptCreatePlaylist() {
      const name = window.prompt('Nombre de la nueva playlist:');
      if (!name || !name.trim()) return;
      const now = new Date().toISOString();
      this.app.playlists.unshift({
        id: `pl_${Date.now()}`,
        name: name.trim(),
        description: '',
        subtitle: '0 canciones',
        coverUrl: '',
        createdAt: now,
        updatedAt: now,
        trackIds: []
      });
      this.app.saveLocalState();
      this.render();
      this.app.showToast(`Playlist "${name.trim()}" creada`);
    }

    openPlaylistManager(plId) {
      const pl = this.app.playlists.find((p) => p.id === plId);
      if (!pl) return;
      const tracks = (pl.trackIds || []).map((id) => this.app.tracks.find((t) => t.id === id)).filter(Boolean);

      this.openSubview('playlist_mgr', pl.name, `${tracks.length} canciones · Playlist personal`, (body) => {
        body.innerHTML = `
          <div class="fav-action-row" style="margin-bottom:10px;">
            <button type="button" class="fav-play-btn" id="pm-play">▶ Reproducir</button>
            <button type="button" class="fav-shuffle-btn" id="pm-shuf">Aleatorio</button>
          </div>
          <div class="p4-filter-row" style="margin-bottom:10px;">
            <button type="button" class="p4-filter-pill" id="pm-rename">Renombrar</button>
            <button type="button" class="p4-filter-pill" id="pm-dup">Duplicar</button>
            <button type="button" class="p4-filter-pill" id="pm-dl">Descargar</button>
            <button type="button" class="p4-filter-pill" id="pm-del" style="color:#FF9082;">Eliminar</button>
          </div>
          <div class="p4-track-list" id="pm-tracks"></div>
        `;

        body.querySelector('#pm-play').addEventListener('click', () => {
          if (tracks.length) this.app.playFromList(tracks, 0, { contextLabel: pl.name });
        });
        body.querySelector('#pm-shuf').addEventListener('click', () => {
          if (tracks.length) {
            if (window.playbackQueue) window.playbackQueue.shuffle = true;
            this.app.playFromList(tracks, 0, { contextLabel: pl.name });
          }
        });
        body.querySelector('#pm-rename').addEventListener('click', () => {
          const nextName = window.prompt('Nuevo nombre:', pl.name);
          if (!nextName || !nextName.trim()) return;
          pl.name = nextName.trim();
          pl.updatedAt = new Date().toISOString();
          this.app.saveLocalState();
          this.render();
          this.openPlaylistManager(pl.id);
        });
        body.querySelector('#pm-dup').addEventListener('click', () => {
          this.app.playlists.unshift({
            ...pl,
            id: `pl_${Date.now()}`,
            name: `${pl.name} (copia)`,
            trackIds: [...(pl.trackIds || [])],
            createdAt: new Date().toISOString()
          });
          this.app.saveLocalState();
          this.render();
          this.app.showToast('Playlist duplicada');
        });
        body.querySelector('#pm-dl').addEventListener('click', () => {
          const n = window.downloadManager.enqueueMany(tracks);
          this.app.showToast(`${n} canciones en cola de descarga`);
        });
        body.querySelector('#pm-del').addEventListener('click', () => {
          if (!window.confirm(`¿Eliminar la playlist "${pl.name}"? Tus canciones originales no se borrarán.`)) return;
          this.app.playlists = this.app.playlists.filter((p) => p.id !== pl.id);
          this.app.saveLocalState();
          document.getElementById('p4-subview-modal').classList.remove('open');
          this.render();
          this.app.showToast('Playlist eliminada');
        });

        const listEl = body.querySelector('#pm-tracks');
        if (!tracks.length) {
          listEl.innerHTML = '<p class="subtle-empty-note">Usa el botón + en cualquier canción para añadirla aquí.</p>';
          return;
        }
        tracks.forEach((t, idx) => {
          const row = this.createCompactTrackRow(t, idx, tracks, pl.name);
          const rmBtn = document.createElement('button');
          rmBtn.type = 'button';
          rmBtn.className = 'p4-row-btn';
          rmBtn.style.color = '#FF9082';
          rmBtn.textContent = '✕';
          rmBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            pl.trackIds = (pl.trackIds || []).filter((id) => id !== t.id);
            pl.subtitle = `${pl.trackIds.length} canciones`;
            this.app.saveLocalState();
            this.render();
            this.openPlaylistManager(pl.id);
          });
          row.querySelector('.p4-track-right').prepend(rmBtn);
          listEl.appendChild(row);
        });
      });
    }

    // ==================== SHARED SUBVIEW MODAL ====================
    openSubview(type, title, subtitle, renderFn) {
      const modal = document.getElementById('p4-subview-modal');
      const titleEl = document.getElementById('p4-subview-title');
      const subEl = document.getElementById('p4-subview-sub');
      const body = document.getElementById('p4-subview-body');
      if (!modal || !body) return;

      modal.dataset.viewType = type;
      if (titleEl) titleEl.textContent = title;
      if (subEl) subEl.textContent = subtitle || '';
      body.innerHTML = '';
      renderFn(body);
      modal.classList.add('open');
    }

    bindEvents() {
      document.querySelectorAll('#lib-filter-pills .p4-filter-pill').forEach((pill) => {
        pill.addEventListener('click', () => this.setTab(pill.dataset.libTab));
      });

      const songsBtn = document.getElementById('lib-btn-all-songs');
      if (songsBtn) songsBtn.addEventListener('click', () => this.openAllSongsView());

      const dlBtn = document.getElementById('lib-btn-downloads');
      if (dlBtn) dlBtn.addEventListener('click', () => this.openDownloadsView());

      // Internal Library Search toggle
      const searchToggle = document.getElementById('lib-btn-search');
      const searchBox = document.getElementById('lib-inline-search-wrap');
      const searchInp = document.getElementById('lib-inline-search');
      if (searchToggle && searchBox) {
        searchToggle.addEventListener('click', () => {
          const open = searchBox.style.display === 'none';
          searchBox.style.display = open ? 'flex' : 'none';
          if (open && searchInp) searchInp.focus();
          else if (!open) {
            this.libSearchQuery = '';
            if (searchInp) searchInp.value = '';
            this.render();
          }
        });
      }
      if (searchInp) {
        searchInp.addEventListener('input', (e) => {
          this.libSearchQuery = e.target.value;
          this.render();
        });
      }

      // Create/Import Sheet (+ button)
      const createBtn = document.getElementById('lib-btn-create');
      const createModal = document.getElementById('p4-lib-create-modal');
      if (createBtn && createModal) {
        createBtn.addEventListener('click', () => createModal.classList.add('open'));
      }
      const closeCreate = document.getElementById('btn-close-lib-create');
      if (closeCreate && createModal) {
        closeCreate.addEventListener('click', () => createModal.classList.remove('open'));
      }
      const actNewPl = document.getElementById('lib-act-new-pl');
      if (actNewPl) {
        actNewPl.addEventListener('click', () => {
          createModal.classList.remove('open');
          this.promptCreatePlaylist();
        });
      }
      const actFolder = document.getElementById('lib-act-new-folder');
      if (actFolder) {
        actFolder.addEventListener('click', () => {
          createModal.classList.remove('open');
          const name = window.prompt('Nombre de la carpeta de playlists:');
          if (!name || !name.trim()) return;
          this.app.playlists.unshift({
            id: `pl_folder_${Date.now()}`,
            name: `📁 ${name.trim()}`,
            description: 'Carpeta de playlists',
            subtitle: '0 canciones',
            trackIds: []
          });
          this.app.saveLocalState();
          this.render();
          this.app.showToast(`Carpeta "${name.trim()}" creada`);
        });
      }
      const actImport = document.getElementById('lib-act-import-pl');
      if (actImport) {
        actImport.addEventListener('change', (e) => {
          const file = e.target.files[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = (ev) => {
            try {
              const data = JSON.parse(ev.target.result);
              if (Array.isArray(data.playlists)) {
                this.app.playlists = [...data.playlists, ...this.app.playlists];
                this.app.saveLocalState();
                this.render();
                this.app.showToast('Playlists importadas');
              }
            } catch (_) {
              this.app.showToast('Archivo JSON inválido');
            }
          };
          reader.readAsText(file);
          createModal.classList.remove('open');
        });
      }

      const closeSub = document.getElementById('btn-close-p4-subview');
      if (closeSub) {
        closeSub.addEventListener('click', () => {
          this.multiSelectMode = false;
          this.selectedTrackIds.clear();
          document.getElementById('p4-subview-modal').classList.remove('open');
        });
      }
    }
  }

  window.LibraryController = LibraryController;
})();
