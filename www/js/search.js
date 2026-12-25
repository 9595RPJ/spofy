// Spofy Phase 4 – Search Screen Controller (Buscar)
// Implements: Animated Bulby avatar in Buscar, capsule search bar, accent/typo-tolerant local search,
// debounced external search with AbortController, filter pills, voice intent parsing,
// Recent searches (max 30), illustrated Genre cards + Genre detail, and below-the-fold discovery sharing Home cache.

(function () {
  'use strict';

  function svgDataUri(svg) {
    return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
  }

  // Illustrated local SVG art for the 6 signature Genre Cards (matching Left Reference)
  const GENRE_CARDS = [
    {
      id: 'pop',
      name: 'Pop',
      keywords: ['pop', 'dance', 'latin pop', 'synthpop'],
      art: svgDataUri(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 120">' +
          '<defs><linearGradient id="gp" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#D63384"/><stop offset="55%" stop-color="#B82178"/><stop offset="100%" stop-color="#6B145A"/></linearGradient></defs>' +
          '<rect width="220" height="120" fill="url(#gp)"/>' +
          '<circle cx="165" cy="68" r="56" fill="#FF6AC2" opacity="0.22"/>' +
          '<path d="M116 74c0-30 22-52 50-52s50 22 50 52" fill="none" stroke="#FF9AD5" stroke-width="11" stroke-linecap="round"/>' +
          '<rect x="103" y="64" width="24" height="40" rx="11" fill="#FF6FB5" stroke="#FFD6EC" stroke-width="2.5"/>' +
          '<rect x="195" y="64" width="24" height="40" rx="11" fill="#FF6FB5" stroke="#FFD6EC" stroke-width="2.5"/>' +
        '</svg>'
      )
    },
    {
      id: 'rock',
      name: 'Rock',
      keywords: ['rock', 'metal', 'punk', 'alternative', 'indie rock'],
      art: svgDataUri(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 120">' +
          '<defs><linearGradient id="gr" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#C93B16"/><stop offset="60%" stop-color="#E85A1B"/><stop offset="100%" stop-color="#78180C"/></linearGradient></defs>' +
          '<rect width="220" height="120" fill="url(#gr)"/>' +
          '<circle cx="170" cy="56" r="54" fill="#FFB347" opacity="0.22"/>' +
          '<g transform="translate(152 64) rotate(-32)">' +
            '<rect x="-7" y="-58" width="14" height="62" rx="4" fill="#3B120C"/>' +
            '<path d="M-26 6c-6 18 2 44 26 44s32-26 26-44c-4-12-14-14-26-14s-22 2-26 14z" fill="#FF3D1F" stroke="#FFD27D" stroke-width="3"/>' +
            '<rect x="-12" y="14" width="24" height="7" rx="2" fill="#FFF2C6"/>' +
            '<rect x="-12" y="27" width="24" height="7" rx="2" fill="#FFF2C6"/>' +
          '</g>' +
        '</svg>'
      )
    },
    {
      id: 'regional',
      name: 'Regional',
      keywords: ['regional', 'corrido', 'corridos', 'banda', 'norteño', 'ranchera', 'sierreño', 'mexicana', 'junior h'],
      art: svgDataUri(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 120">' +
          '<defs><linearGradient id="greg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1A7D6D"/><stop offset="60%" stop-color="#0E5A52"/><stop offset="100%" stop-color="#07312E"/></linearGradient></defs>' +
          '<rect width="220" height="120" fill="url(#greg)"/>' +
          '<path d="M0 100 L55 74 L105 94 L165 68 L220 92 L220 120 L0 120 Z" fill="#0B3E39" opacity="0.7"/>' +
          '<ellipse cx="164" cy="84" rx="52" ry="18" fill="#E6B87A" stroke="#7A481D" stroke-width="3"/>' +
          '<path d="M132 80 C136 44 192 44 196 80 Z" fill="#D49E5A" stroke="#7A481D" stroke-width="3"/>' +
          '<path d="M134 73 Q164 81 194 73" fill="none" stroke="#8C2F1B" stroke-width="5"/>' +
        '</svg>'
      )
    },
    {
      id: 'urbano',
      name: 'Urbano',
      keywords: ['urbano', 'reggaeton', 'reguetón', 'trap', 'hip-hop', 'hip hop', 'rap', 'latin'],
      art: svgDataUri(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 120">' +
          '<defs><linearGradient id="gu" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#6E28B5"/><stop offset="60%" stop-color="#4A178C"/><stop offset="100%" stop-color="#240A4D"/></linearGradient></defs>' +
          '<rect width="220" height="120" fill="url(#gu)"/>' +
          '<rect x="112" y="34" width="94" height="62" rx="10" transform="rotate(-10 159 65)" fill="#2D1557" stroke="#C084FC" stroke-width="3"/>' +
          '<rect x="126" y="48" width="66" height="24" rx="5" transform="rotate(-10 159 60)" fill="#8B5CF6"/>' +
          '<circle cx="144" cy="61" r="7" fill="#FFFBEF"/><circle cx="174" cy="56" r="7" fill="#FFFBEF"/>' +
        '</svg>'
      )
    },
    {
      id: 'lofi',
      name: 'Lo-fi',
      keywords: ['lo-fi', 'lofi', 'chill', 'study', 'ambient', 'instrumental', 'acústica'],
      art: svgDataUri(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 120">' +
          '<defs><linearGradient id="gl" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#22356B"/><stop offset="60%" stop-color="#192852"/><stop offset="100%" stop-color="#0D1633"/></linearGradient></defs>' +
          '<rect width="220" height="120" fill="url(#gl)"/>' +
          '<path d="M148 34 Q142 22 152 14 M166 36 Q160 22 170 12" fill="none" stroke="#A5C8FF" stroke-width="3.5" stroke-linecap="round" opacity="0.7"/>' +
          '<path d="M126 52 h56 v32 c0 15-12 24-28 24 s-28-9-28-24 z" fill="#E8F1FF" stroke="#8FB8FF" stroke-width="2.5"/>' +
          '<path d="M182 60 h10 c8 0 12 6 12 12 s-4 12-12 12 h-10" fill="none" stroke="#E8F1FF" stroke-width="5.5"/>' +
          '<ellipse cx="154" cy="52" rx="28" ry="6" fill="#6F4E37"/>' +
        '</svg>'
      )
    },
    {
      id: 'electronica',
      name: 'Electrónica',
      keywords: ['electrónica', 'electronica', 'electronic', 'edm', 'house', 'techno', 'dance'],
      art: svgDataUri(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 120">' +
          '<defs><linearGradient id="ge" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0E5FD8"/><stop offset="60%" stop-color="#0A41A6"/><stop offset="100%" stop-color="#051F5C"/></linearGradient></defs>' +
          '<rect width="220" height="120" fill="url(#ge)"/>' +
          '<g transform="translate(106 44) skewX(-12)">' +
            '<rect width="108" height="62" rx="10" fill="#0B224E" stroke="#38BDF8" stroke-width="2.5"/>' +
            '<rect x="12" y="12" width="18" height="16" rx="4" fill="#38BDF8"/>' +
            '<rect x="36" y="12" width="18" height="16" rx="4" fill="#A9E86C"/>' +
            '<rect x="60" y="12" width="18" height="16" rx="4" fill="#38BDF8"/>' +
            '<rect x="12" y="34" width="18" height="16" rx="4" fill="#818CF8"/>' +
            '<rect x="36" y="34" width="18" height="16" rx="4" fill="#38BDF8"/>' +
            '<rect x="60" y="34" width="18" height="16" rx="4" fill="#C5F542"/>' +
          '</g>' +
        '</svg>'
      )
    }
  ];

  const EXTRA_GENRES = ['Corridos', 'Banda', 'Norteño', 'Ranchera', 'Reguetón', 'Hip-Hop', 'Rap', 'Clásica', 'Salsa', 'Bachata', 'Jazz', 'Indie', 'Metal', 'Instrumental'];

  function normalizeText(str) {
    return String(str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function compactText(str) {
    return normalizeText(str).replace(/\s+/g, '');
  }

  // Fast bounded Levenshtein distance <= 1 for typo tolerance ("junor" -> "junior")
  function withinOneEdit(a, b) {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, edits = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        i++; j++;
      } else {
        edits++;
        if (edits > 1) return false;
        if (a.length > b.length) i++;
        else if (b.length > a.length) j++;
        else { i++; j++; }
      }
    }
    return edits + (a.length - i) + (b.length - j) <= 1;
  }

  function tokenMatches(queryToken, haystackTokens, compactHaystack) {
    if (!queryToken) return false;
    if (compactHaystack.includes(queryToken)) return true;
    for (const ht of haystackTokens) {
      if (ht.startsWith(queryToken) || ht.includes(queryToken)) return true;
      if (queryToken.length >= 4 && ht.length >= 4 && withinOneEdit(queryToken, ht)) return true;
    }
    return false;
  }

  class SearchController {
    constructor(app) {
      this.app = app;
      this.bulby = null;
      this.query = '';
      this.activeFilter = 'all'; // 'all' | 'songs' | 'artists' | 'albums' | 'playlists' | 'downloaded'
      this.externalCache = new Map();
      this.debounceTimer = null;
      this.searchToken = 0;
      this.abortController = null;
      this.lastResults = null;
      this.discoveryLoaded = false;
      this._bound = false;
    }

    init() {
      if (this._bound) return;
      this._bound = true;

      const stage = document.getElementById('search-bulby-stage');
      if (stage && window.BulbyAvatarController) {
        this.bulby = new window.BulbyAvatarController(stage, 'bs');
        this.bulby.setVisible(false); // Starts hidden until user opens Buscar tab
      }

      this.renderGenres();
      this.renderRecents();
      this.bindEvents();
    }

    esc(str) {
      return this.app.escapeHtml(str);
    }

    setVisible(visible) {
      if (this.bulby) this.bulby.setVisible(visible);
      if (visible) {
        this.renderRecents();
        this.renderRecommendedArtists();
        if (!this.discoveryLoaded) {
          this.discoveryLoaded = true;
          this.loadDiscoverySections();
        }
      }
    }

    onVoiceState(isListening, transcriptText = '') {
      const micBtn = document.getElementById('btn-search-mic');
      const hint = document.getElementById('search-voice-hint');
      const hintTxt = document.getElementById('search-voice-hint-text');
      if (micBtn) micBtn.classList.toggle('is-listening', isListening);
      if (hint) hint.classList.toggle('visible', isListening);
      if (hintTxt) hintTxt.textContent = transcriptText ? `Te escucho: "${transcriptText}"` : 'Te escucho...';
      if (this.bulby) {
        this.bulby.setState(isListening ? 'listening' : (this.app.isPlaying ? 'playing' : 'idle'));
      }
    }

    handleVoiceQuery(spoken) {
      const raw = String(spoken || '').trim();
      if (!raw) return;
      const lower = normalizeText(raw);

      // Voice intent: downloaded songs
      if (lower.includes('descargad')) {
        const inp = document.getElementById('search-input');
        if (inp) inp.value = '';
        this.activeFilter = 'downloaded';
        this.query = 'descargadas';
        this.executeSearch('', false, true);
        return;
      }

      // Clean command prefixes: "busca canciones de X", "quiero escuchar X", "pon X"
      const isPlayOrder = /^(pon|reproduce|ponme|escuchar)\b/.test(lower);
      const cleaned = raw
        .replace(/^(busca|buscar|quiero escuchar|ponme|pon|reproduce)\s+(canciones de|musica de|música de|albumes de|álbumes de|el album|la cancion|la canción)?\s*/i, '')
        .trim() || raw;

      const inp = document.getElementById('search-input');
      if (inp) inp.value = cleaned;
      this.setQuery(cleaned, true);

      if (isPlayOrder && this.lastResults && this.lastResults.songs.length) {
        this.app.playFromList(this.lastResults.songs, 0, { contextLabel: `Búsqueda: ${cleaned}` });
      }
    }

    // ==================== RECENTS ====================
    renderRecents() {
      const section = document.getElementById('search-recents-section');
      const listEl = document.getElementById('search-recents-list');
      if (!section || !listEl || !window.searchHistory) return;

      const recents = window.searchHistory.getRecent(4);
      if (!recents.length) {
        section.style.display = 'none';
        return;
      }
      section.style.display = '';
      listEl.innerHTML = '';

      const frag = document.createDocumentFragment();
      recents.forEach((item) => {
        const row = document.createElement('div');
        row.className = 'p4-recent-row';
        const isArtist = item.type === 'artist';
        const thumbSrc = item.coverUrl || window.coverManager.PLACEHOLDER_SVG;

        row.innerHTML = `
          <div class="p4-recent-left">
            <img class="p4-recent-thumb ${isArtist ? 'is-artist' : ''}" src="${this.esc(thumbSrc)}" alt="${this.esc(item.label)}" />
            <div style="min-width:0; flex:1;">
              <div class="p4-recent-title">${this.esc(item.label)}</div>
              <div class="p4-recent-sub">${this.esc(item.subtitle || '')}</div>
            </div>
          </div>
          <button type="button" class="p4-recent-rm" aria-label="Eliminar de recientes">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        `;

        window.coverManager.bindImageFallback(row.querySelector('img'), thumbSrc, item.id ? { id: item.id } : null);

        row.querySelector('.p4-recent-left').addEventListener('click', () => {
          if (item.type === 'artist' && this.app.libraryController) {
            this.app.libraryController.openArtistDetail(item.label);
            return;
          }
          if (item.type === 'track') {
            const match = this.app.tracks.find((t) => t.id === item.id);
            if (match) {
              this.app.playFromList([match], 0, { contextLabel: 'Búsquedas recientes' });
              return;
            }
          }
          const inp = document.getElementById('search-input');
          if (inp) inp.value = item.query || item.label;
          this.setQuery(item.query || item.label, true);
        });

        row.querySelector('.p4-recent-rm').addEventListener('click', (e) => {
          e.stopPropagation();
          window.searchHistory.remove(item.key);
          this.renderRecents();
        });

        frag.appendChild(row);
      });
      listEl.appendChild(frag);
    }

    // ==================== GENRES ====================
    renderGenres() {
      const grid = document.getElementById('search-genres-grid');
      const extraRow = document.getElementById('search-extra-genres');
      if (!grid) return;

      grid.innerHTML = '';
      const frag = document.createDocumentFragment();
      GENRE_CARDS.forEach((g) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'p4-genre-card';
        btn.innerHTML = `
          <img class="p4-genre-card-art" src="${g.art}" alt="${this.esc(g.name)}" />
          <span class="p4-genre-card-label">${this.esc(g.name)}</span>
        `;
        btn.addEventListener('click', () => this.openGenreView(g));
        frag.appendChild(btn);
      });
      grid.appendChild(frag);

      if (extraRow) {
        // Combine real catalog genres + extra presets without duplicates
        const catalogGenres = Array.from(new Set(this.app.tracks.map((t) => t.genre).filter(Boolean)));
        const merged = Array.from(new Set([...catalogGenres, ...EXTRA_GENRES]))
          .filter((name) => !GENRE_CARDS.some((g) => normalizeText(g.name) === normalizeText(name)))
          .slice(0, 12);

        extraRow.innerHTML = merged
          .map((g) => `<button type="button" class="p4-filter-pill" data-extra-genre="${this.esc(g)}">${this.esc(g)}</button>`)
          .join('');

        extraRow.querySelectorAll('[data-extra-genre]').forEach((chip) => {
          chip.addEventListener('click', () => {
            const name = chip.dataset.extraGenre;
            this.openGenreView({ id: normalizeText(name), name, keywords: [normalizeText(name)] });
          });
        });
      }
    }

    openGenreView(genreObj) {
      const kws = (genreObj.keywords || [normalizeText(genreObj.name)]).map(normalizeText);
      const matchingTracks = this.app.tracks.filter((t) => {
        const hay = normalizeText(`${t.genre || ''} ${t.artist || ''} ${t.album || ''} ${t.title || ''}`);
        return kws.some((k) => hay.includes(k));
      });
      const list = matchingTracks.length ? matchingTracks : this.app.tracks.slice(0, 15);
      if (this.app.homeController) {
        const sub = matchingTracks.length
          ? `${matchingTracks.length} canciones en tu música`
          : `Selección sugerida para ${genreObj.name}`;
        this.app.homeController.openPlaylistDetail(genreObj.name, sub, list);
      }
    }

    // ==================== SMART SEARCH ENGINE ====================
    setQuery(rawQuery, immediateExternal = false) {
      this.query = String(rawQuery || '').trim();
      const clearBtn = document.getElementById('btn-search-clear');
      if (clearBtn) clearBtn.classList.toggle('visible', this.query.length > 0);

      const discoveryPane = document.getElementById('search-discovery-pane');
      const resultsPane = document.getElementById('search-results-pane');

      if (!this.query) {
        if (this.abortController) {
          try { this.abortController.abort(); } catch (_) {}
        }
        clearTimeout(this.debounceTimer);
        if (discoveryPane) discoveryPane.style.display = '';
        if (resultsPane) resultsPane.style.display = 'none';
        if (this.bulby) this.bulby.setState(this.app.isPlaying ? 'playing' : 'idle');
        this.renderRecents();
        return;
      }

      if (discoveryPane) discoveryPane.style.display = 'none';
      if (resultsPane) resultsPane.style.display = '';
      if (this.bulby) this.bulby.setState('listening');

      // 1. Instant local search
      const localRes = this.runLocalSearch(this.query);
      this.lastResults = localRes;
      this.renderSearchResults(localRes, []);

      // 2. Debounced external search (300ms) with stale-request guard
      clearTimeout(this.debounceTimer);
      const token = ++this.searchToken;
      const delay = immediateExternal ? 40 : 300;
      this.debounceTimer = setTimeout(() => this.runExternalSearch(this.query, token, localRes), delay);
    }

    runLocalSearch(rawQuery) {
      const normQ = normalizeText(rawQuery);
      const compactQ = compactText(rawQuery);
      const tokens = normQ.split(' ').filter(Boolean);
      const offlineIds = this.app.homeController ? this.app.homeController.offlineTrackIds : new Set();

      const scoredSongs = [];
      for (const t of this.app.tracks) {
        const titleN = normalizeText(t.title);
        const artistN = normalizeText(t.artist);
        const albumN = normalizeText(t.album);
        const genreN = normalizeText(t.genre);
        const fullHay = `${titleN} ${artistN} ${albumN} ${genreN} ${t.year || ''}`.trim();
        const hayTokens = fullHay.split(' ').filter(Boolean);
        const compHay = fullHay.replace(/\s+/g, '');

        let score = 0;
        if (titleN === normQ || artistN === normQ || compHay === compactQ) score += 120;
        else if (titleN.startsWith(normQ) || artistN.startsWith(normQ)) score += 85;
        else if (fullHay.includes(normQ) || compHay.includes(compactQ)) score += 65;
        else if (tokens.length && tokens.every((tk) => tokenMatches(tk, hayTokens, compHay))) score += 50;

        if (score > 0) {
          if (offlineIds.has(t.id)) score += 18; // Priority 2: locally downloaded tracks
          if (t.liked) score += 6;
          scoredSongs.push({ track: t, score });
        }
      }
      scoredSongs.sort((a, b) => b.score - a.score);
      const songs = scoredSongs.map((s) => s.track);

      // Unique matching artists
      const artistMap = new Map();
      this.app.tracks.forEach((t) => {
        const aNorm = normalizeText(t.artist);
        if (aNorm.includes(normQ) || compactText(t.artist).includes(compactQ)) {
          if (!artistMap.has(t.artist)) {
            artistMap.set(t.artist, { name: t.artist, repTrack: t, coverUrl: window.coverManager.getImmediateCoverUrl(t), count: 0 });
          }
          artistMap.get(t.artist).count++;
        }
      });

      // Unique matching albums
      const albumMap = new Map();
      this.app.tracks.forEach((t) => {
        if (!t.album) return;
        const key = `${normalizeText(t.album)}::${normalizeText(t.artist)}`;
        if (normalizeText(`${t.album} ${t.artist}`).includes(normQ)) {
          if (!albumMap.has(key)) {
            albumMap.set(key, { name: t.album, artist: t.artist, repTrack: t, coverUrl: window.coverManager.getImmediateCoverUrl(t), tracks: [] });
          }
          albumMap.get(key).tracks.push(t);
        }
      });

      // Matching playlists
      const playlists = (this.app.playlists || []).filter((pl) => normalizeText(pl.name).includes(normQ));

      return {
        songs,
        artists: Array.from(artistMap.values()),
        albums: Array.from(albumMap.values()),
        playlists
      };
    }

    async runExternalSearch(query, token, localRes) {
      if (navigator.onLine === false) return;
      const cacheKey = normalizeText(query);
      if (this.externalCache.has(cacheKey)) {
        if (token === this.searchToken) {
          this.renderSearchResults(localRes, this.externalCache.get(cacheKey));
        }
        return;
      }

      if (this.abortController) {
        try { this.abortController.abort(); } catch (_) {}
      }
      this.abortController = new AbortController();

      try {
        const res = await fetch(
          `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=12`,
          { signal: this.abortController.signal }
        );
        if (!res.ok) return;
        const data = await res.json();
        if (token !== this.searchToken) return;

        const externalSongs = (data.results || [])
          .filter((r) => r.previewUrl)
          .map((r) => ({
            id: `itunes_${r.trackId}`,
            title: r.trackName,
            artist: r.artistName,
            album: r.collectionName || '',
            genre: r.primaryGenreName || 'Pop',
            duration: r.trackTimeMillis ? Math.round(r.trackTimeMillis / 1000) : 30,
            coverUrl: (r.artworkUrl100 || '').replace('100x100bb', '600x600bb'),
            audioUrl: r.previewUrl,
            isPreview: true,
            liked: false,
            provider: 'itunes'
          }));

        this.externalCache.set(cacheKey, externalSongs);
        this.renderSearchResults(localRes, externalSongs);
      } catch (_) {}
    }

    renderSearchResults(localRes, externalSongs) {
      const container = document.getElementById('search-results-container');
      if (!container) return;

      const offlineIds = this.app.homeController ? this.app.homeController.offlineTrackIds : new Set();

      // Deduplicate external songs ONLY if exact same recording exists in local catalog
      const localSigs = new Set(localRes.songs.map((t) => `${normalizeText(t.title)}::${normalizeText(t.artist)}`));
      const dedupedExternal = (externalSongs || []).filter((et) => {
        const sig = `${normalizeText(et.title)}::${normalizeText(et.artist)}`;
        return !localSigs.has(sig);
      });

      const allSongs = [...localRes.songs, ...dedupedExternal];
      const filteredSongs = this.activeFilter === 'downloaded'
        ? allSongs.filter((t) => offlineIds.has(t.id))
        : allSongs;

      const totalCount =
        filteredSongs.length + localRes.artists.length + localRes.albums.length + localRes.playlists.length;

      if (this.bulby) {
        if (totalCount > 0) this.bulby.triggerMoodExpression('feliz');
        else this.bulby.setState('idle');
      }

      container.innerHTML = '';
      if (totalCount === 0) {
        container.innerHTML = `
          <div class="p4-empty-state">
            <div class="p4-empty-title">No encontramos "${this.esc(this.query)}"</div>
            <div class="p4-empty-sub">Prueba con otro artista, título o revisa la ortografía.</div>
          </div>
        `;
        return;
      }

      const frag = document.createDocumentFragment();
      const showSongs = ['all', 'songs', 'downloaded'].includes(this.activeFilter);
      const showArtists = ['all', 'artists'].includes(this.activeFilter);
      const showAlbums = ['all', 'albums'].includes(this.activeFilter);
      const showPlaylists = ['all', 'playlists'].includes(this.activeFilter);

      // Songs section
      if (showSongs && filteredSongs.length) {
        const head = document.createElement('div');
        head.className = 'p4-sec-head';
        head.innerHTML = `<h3 class="p4-sec-title">${this.activeFilter === 'downloaded' ? 'Descargadas' : 'Canciones'}</h3>`;
        frag.appendChild(head);

        const listWrap = document.createElement('div');
        listWrap.className = 'p4-track-list';
        filteredSongs.slice(0, 25).forEach((t, idx) => {
          listWrap.appendChild(this.createSearchTrackRow(t, idx, filteredSongs));
        });
        frag.appendChild(listWrap);
      }

      // Artists section
      if (showArtists && localRes.artists.length) {
        const head = document.createElement('div');
        head.className = 'p4-sec-head';
        head.style.marginTop = '16px';
        head.innerHTML = '<h3 class="p4-sec-title">Artistas</h3>';
        frag.appendChild(head);

        localRes.artists.slice(0, 6).forEach((art) => {
          const row = document.createElement('div');
          row.className = 'p4-recent-row';
          row.innerHTML = `
            <div class="p4-recent-left">
              <img class="p4-recent-thumb is-artist" src="${this.esc(window.coverManager.PLACEHOLDER_SVG)}" alt="${this.esc(art.name)}" />
              <div style="min-width:0;">
                <div class="p4-recent-title">${this.esc(art.name)}</div>
                <div class="p4-recent-sub">Artista · ${art.count} ${art.count === 1 ? 'canción' : 'canciones'}</div>
              </div>
            </div>
          `;
          window.coverManager.applyCoverToImage(row.querySelector('img'), art.coverUrl, art.repTrack);
          row.addEventListener('click', () => {
            if (window.searchHistory) {
              window.searchHistory.add({ type: 'artist', label: art.name, subtitle: 'Artista', coverUrl: art.coverUrl });
            }
            if (this.app.libraryController) this.app.libraryController.openArtistDetail(art.name);
          });
          frag.appendChild(row);
        });
      }

      // Albums section
      if (showAlbums && localRes.albums.length) {
        const head = document.createElement('div');
        head.className = 'p4-sec-head';
        head.style.marginTop = '16px';
        head.innerHTML = '<h3 class="p4-sec-title">Álbumes</h3>';
        frag.appendChild(head);

        localRes.albums.slice(0, 6).forEach((alb) => {
          const row = document.createElement('div');
          row.className = 'p4-recent-row';
          row.innerHTML = `
            <div class="p4-recent-left">
              <img class="p4-recent-thumb" src="${this.esc(window.coverManager.PLACEHOLDER_SVG)}" alt="${this.esc(alb.name)}" />
              <div style="min-width:0;">
                <div class="p4-recent-title">${this.esc(alb.name)}</div>
                <div class="p4-recent-sub">Álbum · ${this.esc(alb.artist)}</div>
              </div>
            </div>
          `;
          window.coverManager.applyCoverToImage(row.querySelector('img'), alb.coverUrl, alb.repTrack);
          row.addEventListener('click', () => {
            if (window.searchHistory) {
              window.searchHistory.add({ type: 'album', label: alb.name, subtitle: alb.artist, coverUrl: alb.coverUrl });
            }
            if (this.app.libraryController) this.app.libraryController.openAlbumDetail(alb);
          });
          frag.appendChild(row);
        });
      }

      // Playlists section
      if (showPlaylists && localRes.playlists.length) {
        const head = document.createElement('div');
        head.className = 'p4-sec-head';
        head.style.marginTop = '16px';
        head.innerHTML = '<h3 class="p4-sec-title">Playlists</h3>';
        frag.appendChild(head);

        localRes.playlists.forEach((pl) => {
          const row = document.createElement('div');
          row.className = 'p4-recent-row';
          row.innerHTML = `
            <div class="p4-recent-left">
              <div class="p4-recent-thumb" style="display:flex;align-items:center;justify-content:center;background:#144F40;color:#C5F542;font-weight:900;">♪</div>
              <div style="min-width:0;">
                <div class="p4-recent-title">${this.esc(pl.name)}</div>
                <div class="p4-recent-sub">${this.esc(pl.subtitle || 'Playlist')}</div>
              </div>
            </div>
          `;
          row.addEventListener('click', () => {
            if (this.app.libraryController) this.app.libraryController.openPlaylistManager(pl.id);
          });
          frag.appendChild(row);
        });
      }

      container.appendChild(frag);
    }

    createSearchTrackRow(track, idx, listRef) {
      const curId = this.app.getCurrentTrack()?.id;
      const isActive = track.id === curId;
      const offlineIds = this.app.homeController ? this.app.homeController.offlineTrackIds : new Set();
      const isOffline = offlineIds.has(track.id);
      const cover = window.coverManager.getImmediateCoverUrl(track);
      const isPrevOnly = track.isPreview && !this.app.hasFullCatalogMatch(track);

      const row = document.createElement('div');
      row.className = 'p4-track-row';
      row.innerHTML = `
        <div class="p4-track-left">
          <img class="p4-track-thumb" loading="lazy" src="${this.esc(cover)}" alt="${this.esc(track.title)}" />
          <div class="p4-track-meta">
            <div class="p4-track-title ${isActive ? 'is-active' : ''}">${this.esc(track.title)}</div>
            <div class="p4-track-sub">
              ${isOffline ? '<span class="offline-dot-badge"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></span>' : ''}
              <span>${this.esc(track.artist)}${isPrevOnly ? ` · Vista previa ${Math.round(track.duration || 30)}s` : ''}</span>
            </div>
          </div>
        </div>
        <div class="p4-track-right">
          ${!track.isPreview ? `<button type="button" class="p4-row-btn btn-s-like ${track.liked ? 'is-liked' : ''}" aria-label="Favorito"><svg width="18" height="18" viewBox="0 0 24 24" fill="${track.liked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2.1"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg></button>` : ''}
          <button type="button" class="p4-row-btn btn-s-more" aria-label="Opciones">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>
          </button>
        </div>
      `;

      window.coverManager.bindImageFallback(row.querySelector('img'), cover, track);

      row.querySelector('.p4-track-left').addEventListener('click', () => {
        if (window.searchHistory) {
          window.searchHistory.add({
            type: 'track',
            id: track.id,
            label: track.title,
            subtitle: track.artist,
            coverUrl: cover
          });
        }
        this.app.playFromList(listRef, idx, { contextLabel: `Búsqueda: ${this.query}` });
      });

      const likeBtn = row.querySelector('.btn-s-like');
      if (likeBtn) {
        likeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.app.toggleTrackLike(track.id);
          likeBtn.classList.toggle('is-liked', Boolean(track.liked));
          const svg = likeBtn.querySelector('svg');
          if (svg) svg.setAttribute('fill', track.liked ? 'currentColor' : 'none');
        });
      }

      row.querySelector('.btn-s-more').addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.app.playerUI) this.app.playerUI.openOptionsSheet(track);
      });

      return row;
    }

    // ==================== BELOW-THE-FOLD DISCOVERY (SHARED CACHE) ====================
    async loadDiscoverySections() {
      if (!window.recommendationsEngine) return;
      this.renderRecommendedArtists();

      const renderCarousel = (elId, tracks, ctx, showRank) => {
        const el = document.getElementById(elId);
        if (!el || !this.app.homeController) return;
        el.innerHTML = '';
        if (!tracks || !tracks.length) {
          el.innerHTML = '<p class="subtle-empty-note">Disponible al conectarte a internet.</p>';
          return;
        }
        const frag = document.createDocumentFragment();
        tracks.forEach((trk, idx) => {
          frag.appendChild(this.app.homeController.createTrackTileEl(trk, idx, tracks, { showRank, contextLabel: ctx }));
        });
        el.appendChild(frag);
      };

      try {
        const mx = await window.recommendationsEngine.getMexicoTrends();
        renderCarousel('search-trends-mx', mx.tracks, 'Top México', true);
      } catch (_) {}

      try {
        const gl = await window.recommendationsEngine.getInternationalTop();
        renderCarousel('search-trends-global', gl.tracks, 'Top mundial', true);
      } catch (_) {}

      try {
        const hist = window.playbackHistory ? window.playbackHistory.entries : [];
        const rel = await window.recommendationsEngine.getNewReleasesForUser(this.app.tracks, hist);
        renderCarousel('search-new-releases', rel.tracks, 'Recién lanzado', false);
      } catch (_) {}
    }

    renderRecommendedArtists() {
      const wrap = document.getElementById('search-rec-artists');
      if (!wrap) return;
      const seen = new Map();
      this.app.tracks.forEach((t) => {
        if (!t.artist || seen.has(t.artist)) return;
        seen.set(t.artist, { track: t, coverUrl: window.coverManager.getImmediateCoverUrl(t) });
      });
      const artists = Array.from(seen.entries()).slice(0, 10);
      if (!artists.length) {
        wrap.innerHTML = '<p class="subtle-empty-note">Tus artistas aparecerán aquí.</p>';
        return;
      }
      wrap.innerHTML = '';
      const frag = document.createDocumentFragment();
      artists.forEach(([name, entry]) => {
        const chip = document.createElement('div');
        chip.className = 'p4-artist-chip';
        chip.innerHTML = `
          <div class="p4-artist-avatar"><img src="${this.esc(entry.coverUrl)}" alt="${this.esc(name)}" /></div>
          <div class="p4-artist-name">${this.esc(name)}</div>
        `;
        window.coverManager.applyCoverToImage(chip.querySelector('img'), entry.coverUrl, entry.track);
        chip.addEventListener('click', () => {
          if (this.app.libraryController) this.app.libraryController.openArtistDetail(name);
        });
        frag.appendChild(chip);
      });
      wrap.appendChild(frag);
    }

    bindEvents() {
      const inp = document.getElementById('search-input');
      const clearBtn = document.getElementById('btn-search-clear');
      const clearRecentsBtn = document.getElementById('btn-clear-recents');
      const bulbyStage = document.getElementById('search-bulby-stage');

      if (inp) {
        inp.addEventListener('input', (e) => this.setQuery(e.target.value, false));
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && inp.value.trim()) {
            if (window.searchHistory) {
              window.searchHistory.add({ type: 'query', label: inp.value.trim(), subtitle: 'Búsqueda' });
            }
            this.setQuery(inp.value.trim(), true);
            inp.blur();
          }
        });
      }

      if (clearBtn) {
        clearBtn.addEventListener('click', () => {
          if (inp) inp.value = '';
          this.setQuery('');
          if (inp) inp.focus();
        });
      }

      if (clearRecentsBtn) {
        clearRecentsBtn.addEventListener('click', () => {
          if (!window.confirm('¿Borrar todo el historial de búsquedas recientes?')) return;
          if (window.searchHistory) window.searchHistory.clear();
          this.renderRecents();
        });
      }

      if (bulbyStage) {
        bulbyStage.addEventListener('click', () => {
          if (this.bulby) this.bulby.triggerTapReaction();
          if (this.app.bulbyChat) this.app.bulbyChat.open();
        });
      }

      // Search Result Filter Pills
      document.querySelectorAll('#search-result-filters .p4-filter-pill').forEach((pill) => {
        pill.addEventListener('click', () => {
          document.querySelectorAll('#search-result-filters .p4-filter-pill').forEach((p) => p.classList.remove('active'));
          pill.classList.add('active');
          this.activeFilter = pill.dataset.sfilter || 'all';
          if (this.lastResults) {
            const ext = this.externalCache.get(normalizeText(this.query)) || [];
            this.renderSearchResults(this.lastResults, ext);
          }
        });
      });

      const stopVoiceHint = document.getElementById('btn-stop-search-voice');
      if (stopVoiceHint) {
        stopVoiceHint.addEventListener('click', () => {
          if (this.app.recognition && this.app.isListeningVoice) {
            try { this.app.recognition.stop(); } catch (_) {}
          }
          this.onVoiceState(false);
        });
      }
    }
  }

  window.SearchController = SearchController;
})();
