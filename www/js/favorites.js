// Spofy Phase 4 – Favorites Screen Controller (Favoritos)
// Dedicated Favoritos screen matching Right Reference:
// Animated coral heart SVG, real dynamic count, instant local search, 9-mode persistent sort,
// bright-lime Reproducir + dark-jade Aleatorio buttons, compact rows with 5s Undo removal toast,
// friendly empty state with Bulby, and spofy_user_liked_ids + spofy_favorites_meta_v1 persistence.

(function () {
  'use strict';

  const SORT_KEY = 'spofy_fav_sort_v1';
  const META_KEY = 'spofy_favorites_meta_v1';

  class FavoritesController {
    constructor(app) {
      this.app = app;
      this.query = '';
      this.sortMode = localStorage.getItem(SORT_KEY) || 'added_desc';
      this.meta = this.loadMeta(); // { [trackId]: { likedAt: number } }
      this.undoTimer = null;
      this.lastRemovedTrack = null;
      this._bound = false;
    }

    loadMeta() {
      try {
        return JSON.parse(localStorage.getItem(META_KEY) || '{}');
      } catch (_) {
        return {};
      }
    }

    saveMeta() {
      try {
        localStorage.setItem(META_KEY, JSON.stringify(this.meta));
      } catch (_) {}
    }

    recordFavoriteAdded(trackId) {
      if (!trackId) return;
      this.meta[trackId] = { likedAt: Date.now() };
      this.saveMeta();
      const heart = document.getElementById('fav-hero-heart');
      if (heart) {
        heart.classList.remove('pulse-beat');
        void heart.offsetWidth;
        heart.classList.add('pulse-beat');
      }
    }

    esc(str) {
      return this.app.escapeHtml(str);
    }

    init() {
      if (this._bound) return;
      this._bound = true;
      this.bindEvents();
    }

    getVisibleFavorites() {
      const offlineIds = this.app.homeController ? this.app.homeController.offlineTrackIds : new Set();
      const hist = window.playbackHistory ? window.playbackHistory.entries : [];
      const playCountMap = new Map(hist.map((h) => [h.trackId, h.playCount || 0]));

      let list = this.app.tracks.filter((t) => t.liked);

      if (this.query.trim()) {
        const q = this.query.trim().toLowerCase();
        list = list.filter((t) => `${t.title} ${t.artist} ${t.album || ''} ${t.genre || ''}`.toLowerCase().includes(q));
      }

      if (this.sortMode === 'offline') {
        list = list.filter((t) => offlineIds.has(t.id));
      }

      list.sort((a, b) => {
        const tA = (this.meta[a.id] && this.meta[a.id].likedAt) || 0;
        const tB = (this.meta[b.id] && this.meta[b.id].likedAt) || 0;
        switch (this.sortMode) {
          case 'added_asc': return tA - tB;
          case 'title_asc': return (a.title || '').localeCompare(b.title || '');
          case 'artist': return (a.artist || '').localeCompare(b.artist || '');
          case 'album': return (a.album || '').localeCompare(b.album || '');
          case 'most_played': return (playCountMap.get(b.id) || 0) - (playCountMap.get(a.id) || 0);
          case 'least_played': return (playCountMap.get(a.id) || 0) - (playCountMap.get(b.id) || 0);
          default: return tB - tA;
        }
      });

      return list;
    }

    render() {
      const totalLiked = this.app.tracks.filter((t) => t.liked).length;
      const countEl = document.getElementById('liked-count-subtitle');
      if (countEl) {
        countEl.textContent = `${totalLiked} ${totalLiked === 1 ? 'canción' : 'canciones'}`;
      }

      const playBtn = document.getElementById('fav-btn-play');
      const shufBtn = document.getElementById('fav-btn-shuffle');
      const listEl = document.getElementById('favorites-tracks-list');
      if (!listEl) return;

      const visible = this.getVisibleFavorites();
      if (playBtn) playBtn.disabled = visible.length === 0;
      if (shufBtn) shufBtn.disabled = visible.length === 0;

      listEl.innerHTML = '';

      if (totalLiked === 0) {
        listEl.innerHTML = `
          <div class="p4-empty-state">
            <img src="assets/bulby-love.png" alt="Bulby" style="width:108px; height:108px; object-fit:contain; border-radius:20px;" />
            <div class="p4-empty-title">Tu música favorita empieza aquí</div>
            <div class="p4-empty-sub">Toca el corazón de cualquier canción para guardarla aquí.</div>
            <button type="button" class="fav-play-btn" id="fav-empty-explore-btn" style="padding:0 24px; margin-top:6px;">Explorar música</button>
          </div>
        `;
        const expBtn = listEl.querySelector('#fav-empty-explore-btn');
        if (expBtn) expBtn.addEventListener('click', () => this.app.switchScreen('screen-search'));
        return;
      }

      if (visible.length === 0) {
        listEl.innerHTML = `
          <div class="p4-empty-state">
            <div class="p4-empty-title">Sin coincidencias</div>
            <div class="p4-empty-sub">Ninguna canción favorita coincide con el filtro actual.</div>
          </div>
        `;
        return;
      }

      const curId = this.app.getCurrentTrack()?.id;
      const frag = document.createDocumentFragment();

      visible.forEach((t, idx) => {
        const isActive = t.id === curId;
        const cover = window.coverManager.getImmediateCoverUrl(t);
        const row = document.createElement('div');
        row.className = 'p4-track-row';
        row.innerHTML = `
          <div class="p4-track-left">
            <img class="p4-track-thumb" loading="lazy" src="${this.esc(cover)}" alt="${this.esc(t.title)}" />
            <div class="p4-track-meta">
              <div class="p4-track-title ${isActive ? 'is-active' : ''}">${this.esc(t.title)}</div>
              <div class="p4-track-sub">${this.esc(t.artist)}</div>
            </div>
          </div>
          <div class="p4-track-right">
            ${isActive ? `<span class="p4-row-eq ${this.app.isPlaying ? '' : 'paused'}"><span></span><span></span><span></span><span></span></span>` : ''}
            <button type="button" class="p4-row-btn is-liked btn-fav-heart" aria-label="Quitar de favoritos">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.8"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>
            </button>
            <button type="button" class="p4-row-btn btn-fav-more" aria-label="Opciones">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>
            </button>
          </div>
        `;

        window.coverManager.bindImageFallback(row.querySelector('img'), cover, t);

        row.querySelector('.p4-track-left').addEventListener('click', () => {
          this.app.playFromList(visible, idx, { contextLabel: 'Tus favoritos' });
        });

        row.querySelector('.btn-fav-heart').addEventListener('click', (e) => {
          e.stopPropagation();
          this.lastRemovedTrack = t;
          this.app.toggleTrackLike(t.id);
          this.showUndoBar(t);
        });

        row.querySelector('.btn-fav-more').addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.app.playerUI) this.app.playerUI.openOptionsSheet(t);
        });

        frag.appendChild(row);
      });

      listEl.appendChild(frag);
    }

    showUndoBar(track) {
      const bar = document.getElementById('p4-undo-bar');
      const txt = document.getElementById('p4-undo-text');
      if (!bar || !txt) return;
      txt.textContent = `"${track.title}" eliminada de favoritos`;
      bar.classList.add('show');
      clearTimeout(this.undoTimer);
      this.undoTimer = setTimeout(() => {
        bar.classList.remove('show');
        this.lastRemovedTrack = null;
      }, 5000);
    }

    openSortSheet() {
      const modal = document.getElementById('p4-sort-modal');
      const list = document.getElementById('p4-sort-list');
      if (!modal || !list) return;

      const options = [
        { id: 'added_desc', label: 'Agregadas recientemente' },
        { id: 'added_asc', label: 'Agregadas antiguamente' },
        { id: 'title_asc', label: 'Título A-Z' },
        { id: 'artist', label: 'Artista' },
        { id: 'album', label: 'Álbum' },
        { id: 'most_played', label: 'Más escuchadas' },
        { id: 'least_played', label: 'Menos escuchadas' },
        { id: 'offline', label: 'Disponibles sin conexión' }
      ];

      list.innerHTML = options
        .map(
          (o) => `
          <button type="button" class="fp-sheet-option" data-fav-sort="${o.id}">
            <span class="fp-sheet-option-left">${o.label}</span>
            ${this.sortMode === o.id ? '<span class="fp-sheet-option-right">✓</span>' : ''}
          </button>`
        )
        .join('');

      list.querySelectorAll('[data-fav-sort]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.sortMode = btn.dataset.favSort;
          localStorage.setItem(SORT_KEY, this.sortMode);
          modal.classList.remove('open');
          this.render();
        });
      });

      modal.classList.add('open');
    }

    bindEvents() {
      const searchInp = document.getElementById('fav-search-input');
      if (searchInp) {
        searchInp.addEventListener('input', (e) => {
          this.query = e.target.value;
          this.render();
        });
      }

      const sortBtn = document.getElementById('fav-btn-sort');
      if (sortBtn) sortBtn.addEventListener('click', () => this.openSortSheet());

      const closeSort = document.getElementById('btn-close-p4-sort');
      if (closeSort) closeSort.addEventListener('click', () => document.getElementById('p4-sort-modal').classList.remove('open'));

      const playBtn = document.getElementById('fav-btn-play');
      if (playBtn) {
        playBtn.addEventListener('click', () => {
          const list = this.getVisibleFavorites();
          if (!list.length) return;
          if (window.playbackQueue) window.playbackQueue.shuffle = false;
          this.app.playFromList(list, 0, { contextLabel: 'Tus favoritos' });
        });
      }

      const shufBtn = document.getElementById('fav-btn-shuffle');
      if (shufBtn) {
        shufBtn.addEventListener('click', () => {
          const list = this.getVisibleFavorites();
          if (!list.length) return;
          if (window.playbackQueue) window.playbackQueue.shuffle = true;
          this.app.playFromList(list, 0, { contextLabel: 'Tus favoritos' });
        });
      }

      const undoBtn = document.getElementById('p4-undo-btn');
      if (undoBtn) {
        undoBtn.addEventListener('click', () => {
          if (this.lastRemovedTrack && !this.lastRemovedTrack.liked) {
            this.app.toggleTrackLike(this.lastRemovedTrack.id);
          }
          const bar = document.getElementById('p4-undo-bar');
          if (bar) bar.classList.remove('show');
          clearTimeout(this.undoTimer);
          this.lastRemovedTrack = null;
        });
      }
    }
  }

  window.FavoritesController = FavoritesController;
})();
