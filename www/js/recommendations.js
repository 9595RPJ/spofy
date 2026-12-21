// Spofy Phase 2 – Smart Recommendations, Thematic Playlists & Cached Charts Engine
// Generates dynamic "Hecho para ti" mixes, mood playlists, Bulby contextual suggestions,
// Mexico Top Charts, True Multi-Region International Top Charts, and Personalized New Releases.

(function () {
  'use strict';

  const CHARTS_CACHE_KEY = 'spofy_home_charts_cache_v1';
  const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes cache so Home never spams APIs

  // Local inline SVG illustrations for "Hecho para ti" thematic playlists (never used as song covers!)
  const PLAYLIST_ILLUSTRATIONS = {
    estudio:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">' +
        '<defs><linearGradient id="esSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#f59a74"/><stop offset="48%" stop-color="#f7be85"/><stop offset="100%" stop-color="#c97274"/></linearGradient></defs>' +
        '<rect width="320" height="180" fill="url(#esSky)"/>' +
        '<circle cx="164" cy="76" r="38" fill="#ff8f36"/>' +
        '<path d="M0 112 Q55 74 115 98 T235 88 T320 104 L320 180 L0 180 Z" fill="#b4666c"/>' +
        '<path d="M0 128 Q80 94 165 120 T320 112 L320 180 L0 180 Z" fill="#6f4c58"/>' +
        '<path d="M0 148 Q110 122 215 144 T320 132 L320 180 L0 180 Z" fill="#183f37"/>' +
        '<path d="M22 180 L38 78 L54 180 Z M52 180 L65 102 L78 180 Z M265 180 L282 86 L299 180 Z M240 180 L254 112 L268 180 Z" fill="#0d2e28"/>' +
      '</svg>',
    relax:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">' +
        '<defs><linearGradient id="rxSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#3c2668"/><stop offset="55%" stop-color="#6a459c"/><stop offset="100%" stop-color="#222a5a"/></linearGradient></defs>' +
        '<rect width="320" height="180" fill="url(#rxSky)"/>' +
        '<circle cx="212" cy="52" r="24" fill="#f7f4ff" opacity="0.96"/>' +
        '<circle cx="52" cy="28" r="1.5" fill="#fff"/><circle cx="96" cy="40" r="1.3" fill="#fff"/><circle cx="145" cy="22" r="1.6" fill="#fff"/><circle cx="268" cy="34" r="1.5" fill="#fff"/><circle cx="290" cy="60" r="1.2" fill="#fff"/>' +
        '<path d="M0 114 Q70 76 140 104 T275 88 L320 108 L320 132 L0 132 Z" fill="#323876"/>' +
        '<rect y="124" width="320" height="56" fill="#181f48"/>' +
        '<ellipse cx="212" cy="146" rx="44" ry="8" fill="#d9c6ff" opacity="0.35"/>' +
        '<ellipse cx="212" cy="160" rx="28" ry="5" fill="#d9c6ff" opacity="0.25"/>' +
        '<path d="M0 124 L26 88 L50 124 Z M276 124 L298 90 L320 124 Z" fill="#121738"/>' +
      '</svg>',
    entreno:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">' +
        '<defs><linearGradient id="enBg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#e84a3c"/><stop offset="55%" stop-color="#f28c38"/><stop offset="100%" stop-color="#5c1724"/></linearGradient></defs>' +
        '<rect width="320" height="180" fill="url(#enBg)"/>' +
        '<path d="M0 135 L95 75 L175 118 L265 48 L320 92 L320 180 L0 180 Z" fill="rgba(45,10,18,0.45)"/>' +
        '<path d="M188 26 L146 92 L176 92 L156 144 L212 74 L182 74 Z" fill="#ffe17d" opacity="0.88"/>' +
      '</svg>',
    viaje:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">' +
        '<defs><linearGradient id="vjSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#1c6c7c"/><stop offset="55%" stop-color="#4bb2a8"/><stop offset="100%" stop-color="#0d3538"/></linearGradient></defs>' +
        '<rect width="320" height="180" fill="url(#vjSky)"/>' +
        '<circle cx="90" cy="54" r="22" fill="#ffe89c" opacity="0.9"/>' +
        '<path d="M0 112 Q85 74 165 106 T320 94 L320 180 L0 180 Z" fill="#144d4a"/>' +
        '<path d="M138 180 L156 108 L166 108 L194 180 Z" fill="#092120"/>' +
        '<path d="M161 116 L163 130 M164 140 L166 156 M168 166 L170 178" stroke="#c5f542" stroke-width="3" stroke-linecap="round"/>' +
      '</svg>',
    energia:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">' +
        '<defs><linearGradient id="egBg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1fb678"/><stop offset="60%" stop-color="#57c7a3"/><stop offset="100%" stop-color="#0b3a30"/></linearGradient></defs>' +
        '<rect width="320" height="180" fill="url(#egBg)"/>' +
        '<circle cx="245" cy="52" r="48" fill="#c5f542" opacity="0.32"/>' +
        '<path d="M0 128 Q90 88 180 124 T320 102 L320 180 L0 180 Z" fill="#0c3c31"/>' +
      '</svg>',
    descubrimientos:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">' +
        '<defs><linearGradient id="dsBg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#154d5e"/><stop offset="55%" stop-color="#227a72"/><stop offset="100%" stop-color="#092428"/></linearGradient></defs>' +
        '<rect width="320" height="180" fill="url(#dsBg)"/>' +
        '<circle cx="230" cy="64" r="36" fill="#a9e86c" opacity="0.22"/>' +
        '<circle cx="105" cy="48" r="22" fill="#57c7a3" opacity="0.25"/>' +
        '<path d="M0 132 Q100 100 200 128 T320 112 L320 180 L0 180 Z" fill="#0a2926"/>' +
      '</svg>'
  };

  function toDataUri(svg) {
    return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
  }

  function shuffleCopy(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  class RecommendationsEngine {
    constructor() {
      this.cache = this.loadCache();
    }

    loadCache() {
      try {
        const raw = localStorage.getItem(CHARTS_CACHE_KEY);
        return raw ? JSON.parse(raw) : {};
      } catch (_) {
        return {};
      }
    }

    saveCache() {
      try {
        localStorage.setItem(CHARTS_CACHE_KEY, JSON.stringify(this.cache));
      } catch (_) {}
    }

    isFresh(key) {
      const entry = this.cache[key];
      return Boolean(entry && entry.ts && Date.now() - entry.ts < CACHE_TTL_MS && Array.isArray(entry.data) && entry.data.length);
    }

    // Build dynamic "Hecho para ti" playlists strictly from REAL catalog songs
    buildMadeForYouPlaylists(catalogTracks = [], historyEntries = []) {
      if (!catalogTracks.length) return [];

      const playCountMap = new Map((historyEntries || []).map((e) => [e.trackId, e.playCount || 0]));
      const liked = catalogTracks.filter((t) => t.liked);
      const leastPlayed = [...catalogTracks].sort((a, b) => (playCountMap.get(a.id) || 0) - (playCountMap.get(b.id) || 0));
      const mostPlayed = [...catalogTracks].sort((a, b) => (playCountMap.get(b.id) || 0) - (playCountMap.get(a.id) || 0));

      const matchByKeywords = (keywords, fallbackList) => {
        const matched = catalogTracks.filter((t) => {
          const blob = `${t.genre || ''} ${t.album || ''} ${t.artist || ''} ${t.title || ''}`.toLowerCase();
          return keywords.some((kw) => blob.includes(kw));
        });
        const combined = [...matched];
        for (const fb of fallbackList) {
          if (!combined.some((x) => x.id === fb.id)) combined.push(fb);
          if (combined.length >= Math.min(12, catalogTracks.length)) break;
        }
        return combined;
      };

      const definitions = [
        {
          id: 'mfy_estudio',
          title: 'Modo estudio',
          subtitle: 'Concentración y ritmo constante',
          art: toDataUri(PLAYLIST_ILLUSTRATIONS.estudio),
          tracks: matchByKeywords(['lo-fi', 'chill', 'indie', 'duck fizz', 'acoustic', 'clásica'], leastPlayed)
        },
        {
          id: 'mfy_relax',
          title: 'Relax total',
          subtitle: 'Ambiente suave para desconectar',
          art: toDataUri(PLAYLIST_ILLUSTRATIONS.relax),
          tracks: matchByKeywords(['relax', 'sad', 'noches', 'luna', 'calm', 'lofi'], liked.length ? liked : catalogTracks)
        },
        {
          id: 'mfy_entreno',
          title: 'Entrenamiento',
          subtitle: 'Ritmo alto y energía',
          art: toDataUri(PLAYLIST_ILLUSTRATIONS.entreno),
          tracks: matchByKeywords(['dembow', 'rock', 'electr', 'animals', 'diva', 'garrix', 'bélico', 'tito'], mostPlayed)
        },
        {
          id: 'mfy_viaje',
          title: 'Viaje en ruta',
          subtitle: 'Tus esenciales para el camino',
          art: toDataUri(PLAYLIST_ILLUSTRATIONS.viaje),
          tracks: matchByKeywords(['junior h', 'peso pluma', 'dareyes', 'tito', 'pop', 'rock'], mostPlayed)
        },
        {
          id: 'mfy_energia',
          title: 'Energía para hoy',
          subtitle: 'Selección activa de tu catálogo',
          art: toDataUri(PLAYLIST_ILLUSTRATIONS.energia),
          tracks: shuffleCopy(catalogTracks).slice(0, Math.min(12, catalogTracks.length))
        },
        {
          id: 'mfy_descubrimientos',
          title: 'Descubrimientos',
          subtitle: 'Joyas poco reproducidas de tu música',
          art: toDataUri(PLAYLIST_ILLUSTRATIONS.descubrimientos),
          tracks: leastPlayed.slice(0, Math.min(12, catalogTracks.length))
        }
      ];

      return definitions.filter((d) => d.tracks.length > 0);
    }

    // Build real mood-filtered selection without inventing fake tracks
    getMoodSelection(moodId, catalogTracks = []) {
      const moodMap = {
        energia: { label: 'Energía', expr: 'cool', keywords: ['dembow', 'animals', 'diva', 'rock', 'electr', 'tito', 'cake', 'garrix'] },
        feliz: { label: 'Feliz', expr: 'love', keywords: ['pop', 'ocean', 'shape', 'linda', 'taste', 'lemonade', 'disco'] },
        relax: { label: 'Relax', expr: 'sleep', keywords: ['noches', 'sad', 'blue', 'relax', 'lo-fi', 'chill', 'calm'] },
        calma: { label: 'Calma', expr: 'sleep', keywords: ['noches', 'letal', 'nadie', 'clásica', 'blue', 'if'] },
        enfocado: { label: 'Enfocado', expr: 'sing', keywords: ['duck fizz', 'indie', 'rock', 'come together', 'lo-fi'] },
        inspirado: { label: 'Inspirado', expr: 'cool', keywords: ['mix', 'beatles', 'junior h', 'peso', 'wisin', 'sheeran'] }
      };

      const cfg = moodMap[moodId] || moodMap.energia;
      const scored = catalogTracks.map((t) => {
        const hay = `${t.title || ''} ${t.artist || ''} ${t.album || ''} ${t.genre || ''}`.toLowerCase();
        let score = 0;
        cfg.keywords.forEach((kw) => {
          if (hay.includes(kw)) score += 3;
        });
        if (t.liked) score += 1;
        return { track: t, score };
      });

      scored.sort((a, b) => b.score - a.score);
      const picked = scored.map((s) => s.track).slice(0, Math.min(10, catalogTracks.length));
      return {
        moodId,
        label: cfg.label,
        expr: cfg.expr,
        tracks: picked
      };
    }

    // Build personalized "Bulby te recomienda" section strictly from real user signals
    buildBulbyRecommendations(catalogTracks = [], historyEntries = [], activeMood = null) {
      if (!catalogTracks.length) {
        return {
          message: '¿Descubrimos algo nuevo? Sube o sincroniza tu música para empezar.',
          expr: 'sing',
          tracks: []
        };
      }

      const liked = catalogTracks.filter((t) => t.liked);
      const playCountMap = new Map((historyEntries || []).map((e) => [e.trackId, e.playCount || 0]));

      // Determine top artist from real favorites or history
      const artistFreq = new Map();
      [...liked, ...catalogTracks.filter((t) => (playCountMap.get(t.id) || 0) > 0)].forEach((t) => {
        if (t.artist) artistFreq.set(t.artist, (artistFreq.get(t.artist) || 0) + 1);
      });
      let topArtist = '';
      let maxCount = 0;
      artistFreq.forEach((cnt, art) => {
        if (cnt > maxCount) {
          maxCount = cnt;
          topArtist = art;
        }
      });

      if (activeMood) {
        const m = this.getMoodSelection(activeMood, catalogTracks);
        return {
          message: `Preparé esta selección para tu mood ${m.label}.`,
          expr: m.expr,
          tracks: m.tracks.slice(0, 8)
        };
      }

      if (topArtist) {
        const byArtist = catalogTracks.filter((t) => t.artist === topArtist);
        const unplayed = catalogTracks.filter((t) => (playCountMap.get(t.id) || 0) === 0 && t.artist !== topArtist);
        const mix = [...byArtist, ...shuffleCopy(unplayed)].slice(0, 8);
        return {
          message: `Encontré más música de ${topArtist} y pistas que aún no escuchas.`,
          expr: 'love',
          tracks: mix
        };
      }

      return {
        message: 'Creo que estas canciones de tu colección te van a gustar.',
        expr: 'sing',
        tracks: shuffleCopy(catalogTracks).slice(0, 8)
      };
    }

    // Fetch Mexico Top Charts with 30-min cache + offline fallback
    async getMexicoTrends(force = false) {
      if (!force && this.isFresh('mx')) {
        return { tracks: this.cache.mx.data, fromCache: true };
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return { tracks: this.cache.mx ? this.cache.mx.data : [], fromCache: true, offline: true };
      }
      const tracks = await window.bulbyAssistant.fetchTopChart('mx', 12);
      if (tracks && tracks.length) {
        this.cache.mx = { ts: Date.now(), data: tracks };
        this.saveCache();
      }
      return { tracks: tracks || [], fromCache: false };
    }

    // True Multi-Region International Chart (aggregates MX, US, GB, ES, BR, JP iTunes RSS feeds)
    // Never mislabels a single-country chart as "Global"
    async getInternationalTop(force = false) {
      if (!force && this.isFresh('global')) {
        return { tracks: this.cache.global.data, fromCache: true };
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return { tracks: this.cache.global ? this.cache.global.data : [], fromCache: true, offline: true };
      }

      const regions = ['us', 'gb', 'es', 'br', 'jp'];
      const results = await Promise.allSettled(
        regions.map((code) => window.bulbyAssistant.fetchTopChart(code, 10))
      );

      const scoreMap = new Map();
      results.forEach((res) => {
        if (res.status !== 'fulfilled' || !Array.isArray(res.value)) return;
        res.value.forEach((trk, idx) => {
          const normKey = `${(trk.title || '').toLowerCase().replace(/\(.*?\)/g, '').trim()}|${(trk.artist || '').toLowerCase().split(/[,&]/)[0].trim()}`;
          const pts = 12 - idx; // Higher rank = more points; appearing in multiple countries boosts score
          if (!scoreMap.has(normKey)) {
            scoreMap.set(normKey, { track: { ...trk, country: 'INTL' }, score: pts, countries: 1 });
          } else {
            const cur = scoreMap.get(normKey);
            cur.score += pts + 5; // Cross-country bonus
            cur.countries += 1;
          }
        });
      });

      const ranked = Array.from(scoreMap.values())
        .sort((a, b) => b.score - a.score)
        .slice(0, 12)
        .map((item, idx) => ({
          ...item.track,
          rank: idx + 1
        }));

      if (ranked.length) {
        this.cache.global = { ts: Date.now(), data: ranked };
        this.saveCache();
      }
      return { tracks: ranked, fromCache: false };
    }

    // New Releases from user's favorite / recent / catalog artists sorted by real releaseDate
    async getNewReleasesForUser(catalogTracks = [], historyEntries = [], force = false) {
      if (!force && this.isFresh('releases')) {
        return { tracks: this.cache.releases.data, fromCache: true };
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return { tracks: this.cache.releases ? this.cache.releases.data : [], fromCache: true, offline: true };
      }

      // Pick up to 3 top distinct artists from favorites -> recent history -> catalog
      const artistPriority = [];
      const addArtist = (a) => {
        const clean = (a || '').trim();
        if (!clean || clean === 'Spofy Drive' || clean === 'Artista') return;
        if (!artistPriority.includes(clean)) artistPriority.push(clean);
      };

      catalogTracks.filter((t) => t.liked).forEach((t) => addArtist(t.artist));
      (historyEntries || []).forEach((e) => addArtist(e.meta && e.meta.artist));
      catalogTracks.forEach((t) => addArtist(t.artist));

      const targetArtists = artistPriority.slice(0, 3);
      if (!targetArtists.length) return { tracks: [], fromCache: false };

      const responses = await Promise.allSettled(
        targetArtists.map((art) => window.bulbyAssistant.searchLatestByArtist(art, 5))
      );

      const merged = [];
      const seen = new Set();
      responses.forEach((r) => {
        if (r.status !== 'fulfilled' || !Array.isArray(r.value)) return;
        r.value.forEach((trk) => {
          const k = `${(trk.title || '').toLowerCase()}|${(trk.artist || '').toLowerCase()}`;
          if (!seen.has(k) && trk.rawReleaseDate) {
            seen.add(k);
            merged.push(trk);
          }
        });
      });

      // Sort strictly by real releaseDate descending (newest first)
      merged.sort((a, b) => new Date(b.rawReleaseDate || 0) - new Date(a.rawReleaseDate || 0));
      const topReleases = merged.slice(0, 12);

      if (topReleases.length) {
        this.cache.releases = { ts: Date.now(), data: topReleases };
        this.saveCache();
      }
      return { tracks: topReleases, fromCache: false };
    }
  }

  window.recommendationsEngine = new RecommendationsEngine();
})();
