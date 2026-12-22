// Spofy Phase 5 – Hybrid Local Command, Conversational Context & Smart Playlist Engine
// Resolves natural Spanish (es-MX) music commands locally against real app state,
// tracks conversational context ("pon la tercera", "agrega esa a favoritos", "más animada",
// "guarda esta playlist"), generates real-duration playlists from the user's catalog,
// and works smoothly offline with downloaded tracks.

(function () {
  'use strict';

  function norm(s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function svgUri(svg) {
    return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
  }

  // Panoramic thematic banners for Bulby Musical Selection Cards (never replace song covers!)
  const CARD_BANNERS = {
    night_road: svgUri(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 210">' +
        '<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0C214A"/><stop offset="55%" stop-color="#1A3B6E"/><stop offset="100%" stop-color="#072227"/></linearGradient></defs>' +
        '<rect width="600" height="210" fill="url(#sky)"/>' +
        '<circle cx="95" cy="36" r="2" fill="#FFFBEF"/><circle cx="195" cy="24" r="1.8" fill="#FFFBEF"/><circle cx="310" cy="42" r="2.2" fill="#A9E86C"/><circle cx="420" cy="28" r="2" fill="#FFFBEF"/><circle cx="510" cy="48" r="1.8" fill="#FFFBEF"/>' +
        '<path d="M0 142 L90 95 L180 128 L295 82 L410 124 L520 88 L600 125 L600 210 L0 210 Z" fill="#0A2B36"/>' +
        '<path d="M0 165 Q160 145 305 158 Q450 172 600 154 L600 210 L0 210 Z" fill="#061D21"/>' +
        '<path d="M295 210 Q315 162 455 154 Q360 172 390 210 Z" fill="#1C3D52"/>' +
        '<path d="M338 205 Q352 174 422 158" fill="none" stroke="#C5F542" stroke-width="3" stroke-dasharray="10 8" opacity="0.85"/>' +
      '</svg>'
    ),
    study: svgUri(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 210">' +
        '<defs><linearGradient id="st" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#D96B43"/><stop offset="55%" stop-color="#E89A5A"/><stop offset="100%" stop-color="#1E3F3B"/></linearGradient></defs>' +
        '<rect width="600" height="210" fill="url(#st)"/>' +
        '<circle cx="300" cy="96" r="46" fill="#FFD98E" opacity="0.85"/>' +
        '<path d="M0 152 L120 105 L240 140 L370 96 L500 135 L600 112 L600 210 L0 210 Z" fill="#123A34"/>' +
      '</svg>'
    ),
    energy: svgUri(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 210">' +
        '<defs><linearGradient id="en" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#B8293D"/><stop offset="55%" stop-color="#E85A2A"/><stop offset="100%" stop-color="#1B2E2B"/></linearGradient></defs>' +
        '<rect width="600" height="210" fill="url(#en)"/>' +
        '<circle cx="480" cy="70" r="64" fill="#FFD43B" opacity="0.28"/>' +
        '<path d="M0 164 Q200 120 400 156 T600 132 L600 210 L0 210 Z" fill="#0B2E28" opacity="0.72"/>' +
      '</svg>'
    ),
    relax: svgUri(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 210">' +
        '<defs><linearGradient id="rx" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#282361"/><stop offset="55%" stop-color="#4A348C"/><stop offset="100%" stop-color="#0B2E28"/></linearGradient></defs>' +
        '<rect width="600" height="210" fill="url(#rx)"/>' +
        '<circle cx="460" cy="54" r="30" fill="#FFFBEF" opacity="0.9"/>' +
        '<path d="M0 148 L150 110 L310 142 L470 104 L600 136 L600 210 L0 210 Z" fill="#0E283D"/>' +
      '</svg>'
    ),
    charts: svgUri(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 210">' +
        '<defs><linearGradient id="ch" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0E5A47"/><stop offset="60%" stop-color="#1FB678"/><stop offset="100%" stop-color="#062B23"/></linearGradient></defs>' +
        '<rect width="600" height="210" fill="url(#ch)"/>' +
        '<rect x="370" y="95" width="22" height="75" rx="8" fill="#A9E86C" opacity="0.5"/>' +
        '<rect x="406" y="65" width="22" height="105" rx="8" fill="#C5F542" opacity="0.7"/>' +
        '<rect x="442" y="42" width="22" height="128" rx="8" fill="#C5F542" opacity="0.88"/>' +
        '<rect x="478" y="80" width="22" height="90" rx="8" fill="#A9E86C" opacity="0.6"/>' +
      '</svg>'
    )
  };

  class BulbyCommandEngine {
    constructor(app) {
      this.app = app;
      this.context = {
        lastSearch: '',
        lastTracks: [],
        lastTrack: null,
        lastArtist: '',
        lastDraftTitle: '',
        lastMood: null
      };
    }

    getOfflineTracks() {
      const offlineIds = this.app.homeController ? this.app.homeController.offlineTrackIds : new Set();
      return this.app.tracks.filter((t) => offlineIds.has(t.id) || (t.audioUrl && t.audioUrl.startsWith('idb://')));
    }

    pickTracksByDuration(pool, targetMinutes) {
      if (!targetMinutes || targetMinutes <= 0) return pool.slice(0, 12);
      const targetSec = targetMinutes * 60;
      const out = [];
      let sum = 0;
      for (const t of pool) {
        out.push(t);
        sum += Number(t.duration) || 200;
        if (sum >= targetSec) break;
      }
      return out;
    }

    formatTotalDuration(tracks) {
      const total = (tracks || []).reduce((acc, t) => acc + (Number(t.duration) || 0), 0);
      if (!total) return '';
      const mins = Math.max(1, Math.round(total / 60));
      return `${mins} min`;
    }

    findOrdinalIndex(text) {
      const map = [
        [/\b(primera|primero|1a|1ra|numero 1|la 1)\b/, 0],
        [/\b(segunda|segundo|2a|2da|numero 2|la 2)\b/, 1],
        [/\b(tercera|tercero|3a|3ra|numero 3|la 3)\b/, 2],
        [/\b(cuarta|cuarto|4a|4ta|numero 4|la 4)\b/, 3],
        [/\b(quinta|quinto|5a|5ta|numero 5|la 5)\b/, 4]
      ];
      for (const [re, idx] of map) {
        if (re.test(text)) return idx;
      }
      return -1;
    }

    // Main entry: returns { text, bulbyState, card?, suggestions?, spokenText? }
    async processMessage(rawText) {
      const text = String(rawText || '').trim();
      const q = norm(text);
      const isOffline = navigator.onLine === false;

      // 1. Offline guard for internet-only queries
      if (isOffline && /(top mexico|top mundial|estrenos|lanzamientos|nuevas de|chart|internet)/.test(q)) {
        const offlineList = this.getOfflineTracks();
        this.context.lastTracks = offlineList;
        return {
          bulbyState: 'offline',
          text: offlineList.length
            ? 'Ahora mismo no tengo conexión, pero podemos seguir escuchando tu música descargada.'
            : 'Ahora mismo no tienes conexión y todavía no hay canciones descargadas en este dispositivo.',
          card: offlineList.length
            ? { title: 'Disponible sin internet', subtitle: `${offlineList.length} canciones`, banner: CARD_BANNERS.relax, tracks: offlineList }
            : null,
          suggestions: offlineList.length ? [{ label: 'Reproducir todo', action: 'play_last_card' }] : []
        };
      }

      // 2. Direct playback controls (never needs external LLM)
      if (/^(pausa|pausar|deten|detener|para la musica|stop)\b/.test(q)) {
        if (this.app.audio && !this.app.audio.paused) {
          this.app.audio.pause();
          return { bulbyState: 'idle', text: 'Listo, pausé la música.', spokenText: 'Música pausada.', skipResumeAfterVoice: true };
        }
        return { bulbyState: 'idle', text: 'La música ya estaba en pausa.', skipResumeAfterVoice: true };
      }

      if (/^(reproduce|reanuda|continua|sigue|play)\s*(la musica|donde me quede)?$/.test(q)) {
        if (this.app.tracks.length) {
          await this.app.togglePlay();
          const cur = this.app.getCurrentTrack();
          return {
            bulbyState: 'playing',
            text: cur ? `Reproduciendo "${cur.title}" de ${cur.artist}.` : 'Reproduciendo tu música.',
            spokenText: cur ? `Reproduciendo ${cur.title}.` : 'Reproduciendo.'
          };
        }
      }

      if (/^(siguiente|otra|pon otra|cambia|salta|saltar|no me gusta esta)/.test(q)) {
        const prevTrack = this.app.getCurrentTrack();
        const isDislike = q.includes('no me gusta');
        if (isDislike && prevTrack && window.bulbyMemory) {
          window.bulbyMemory.recordSignal('explicit_dislike', prevTrack);
        }
        await this.app.nextTrack(true);
        const cur = this.app.getCurrentTrack();
        return {
          bulbyState: 'happy',
          text: isDislike
            ? `La salté. Ahora suena "${cur ? cur.title : 'la siguiente'}". La tendré menos en cuenta para tus recomendaciones.`
            : `Siguiente canción: "${cur ? cur.title : ''}"${cur ? ` de ${cur.artist}` : ''}.`,
          spokenText: isDislike ? 'La salto.' : 'Siguiente canción.'
        };
      }

      if (/^(anterior|regresa|regresar|cancion anterior)/.test(q)) {
        await this.app.prevTrack();
        const cur = this.app.getCurrentTrack();
        return { bulbyState: 'playing', text: cur ? `Volvimos a "${cur.title}".` : 'Canción anterior.' };
      }

      if (/^(empieza de nuevo|reinicia|desde el principio)/.test(q)) {
        if (this.app.audio) this.app.audio.currentTime = 0;
        return { bulbyState: 'playing', text: 'Reinicié la canción desde el principio.' };
      }

      const seekMatch = q.match(/(adelanta|avanza|retrocede|regresa)\s+(\d+)\s*(seg|segundos|s)?/);
      if (seekMatch && this.app.audio && isFinite(this.app.audio.duration)) {
        const secs = Number(seekMatch[2]) || 15;
        const dir = /(retrocede|regresa)/.test(seekMatch[1]) ? -1 : 1;
        this.app.audio.currentTime = Math.max(0, Math.min(this.app.audio.duration, (this.app.audio.currentTime || 0) + dir * secs));
        return { bulbyState: 'happy', text: `${dir > 0 ? 'Adelanté' : 'Retrocedí'} ${secs} segundos.` };
      }

      const speedMatch = q.match(/velocidad\s*(?:a\s*)?(\d+(?:\.\d+)?)/);
      if (speedMatch && this.app.playerUI) {
        const spd = parseFloat(speedMatch[1]);
        this.app.playerUI.applyPlaybackSpeed(spd, false);
        return { bulbyState: 'happy', text: `Velocidad ajustada a ${this.app.playerUI.playbackSpeed}×.` };
      }

      if (/(activa|pon|enciende).*aleatorio|modo aleatorio/.test(q)) {
        if (window.playbackQueue && !window.playbackQueue.shuffle) {
          window.playbackQueue.toggleShuffle();
          if (this.app.playerUI) this.app.playerUI.syncShuffleRepeatUI();
        }
        return { bulbyState: 'happy', text: 'Modo aleatorio activado.' };
      }

      if (/(repite esta cancion|repetir esta|repetir una)/.test(q)) {
        if (window.playbackQueue) {
          window.playbackQueue.repeatMode = 'one';
          window.playbackQueue.savePrefs();
          if (this.app.playerUI) this.app.playerUI.syncShuffleRepeatUI();
        }
        return { bulbyState: 'happy', text: 'Listo, repetiré esta canción.' };
      }

      // 3. Sleep timer commands
      if (/(cancela|apaga|quita).*temporizador/.test(q)) {
        if (window.sleepTimer) window.sleepTimer.cancel(true);
        return { bulbyState: 'idle', text: 'Temporizador cancelado.' };
      }
      if (/(al terminar esta cancion|al finalizar esta|fin de cancion)/.test(q)) {
        if (window.sleepTimer) window.sleepTimer.startEndOfTrack();
        return { bulbyState: 'happy', text: 'Pausaré la música al terminar esta canción.' };
      }
      const timerMatch = q.match(/(?:temporizador|apaga la musica en|deten.*en)\s*(?:de\s*)?(\d+)\s*(min|minutos)?/);
      if (timerMatch && window.sleepTimer) {
        const mins = Number(timerMatch[1]);
        window.sleepTimer.startMinutes(mins);
        return { bulbyState: 'happy', text: `Temporizador activado por ${mins} minutos.` };
      }

      // 4. Contextual ordinal references ("pon la tercera", "cambia la segunda", "agrega esa a favoritos")
      const ordIdx = this.findOrdinalIndex(q);
      if (ordIdx >= 0 && this.context.lastTracks.length > ordIdx) {
        const chosen = this.context.lastTracks[ordIdx];
        if (/(favorit|me gusta)/.test(q)) {
          if (!chosen.liked) this.app.toggleTrackLike(chosen.id);
          return { bulbyState: 'love', text: `Agregué "${chosen.title}" a tus favoritos.` };
        }
        this.context.lastTrack = chosen;
        await this.app.playFromList(this.context.lastTracks, ordIdx, { contextLabel: this.context.lastDraftTitle || 'Bulby' });
        return { bulbyState: 'playing', text: `Reproduciendo "${chosen.title}" de ${chosen.artist}.`, spokenText: `Reproduciendo ${chosen.title}.` };
      }

      if (/(agrega|anade|guarda).*(esta|esa).*favorit/.test(q)) {
        const target = this.context.lastTrack || this.app.getCurrentTrack();
        if (target) {
          if (!target.liked) this.app.toggleTrackLike(target.id);
          if (window.bulbyMemory) window.bulbyMemory.recordSignal('favorite', target);
          return { bulbyState: 'love', text: `"${target.title}" guardada en tus favoritos.` };
        }
      }

      if (/(quita|elimina).*(esta|esa).*favorit/.test(q)) {
        const target = this.app.getCurrentTrack();
        if (target && target.liked) {
          this.app.toggleTrackLike(target.id);
          return { bulbyState: 'idle', text: `Quité "${target.title}" de tus favoritos.` };
        }
      }

      // 5. Follow-up modifiers on last musical selection ("más animada", "más tranquila", "guardar playlist", "solo descargadas")
      if (/(guarda esta playlist|guardar playlist|guarda estas canciones)/.test(q)) {
        if (!this.context.lastTracks.length) {
          return { bulbyState: 'confused', text: 'Primero dime qué tipo de playlist quieres que prepare.' };
        }
        const plName = this.context.lastDraftTitle || `Mix de Bulby (${new Date().toLocaleDateString()})`;
        const ids = Array.from(new Set(this.context.lastTracks.filter((t) => !t.isPreview).map((t) => t.id)));
        if (!ids.length) {
          return { bulbyState: 'confused', text: 'Esas canciones son solo vistas previas en línea; guarda una selección de tu catálogo para crear la playlist.' };
        }
        this.app.playlists.unshift({
          id: `pl_${Date.now()}`,
          name: plName,
          description: 'Creada con Bulby',
          subtitle: `${ids.length} canciones`,
          createdAt: new Date().toISOString(),
          trackIds: ids
        });
        this.app.saveLocalState();
        this.app.renderLibrary();
        return { bulbyState: 'happy', text: `Guardé "${plName}" en tu Biblioteca con ${ids.length} canciones.` };
      }

      if (/(mas animada|mas energia|mas ritmo)/.test(q)) {
        return this.buildMoodSelection('energia', 'Más energía', CARD_BANNERS.energy, 'Subimos el ritmo con estas opciones:');
      }
      if (/(mas tranquila|mas suave|mas relax|para dormir|algo tranquilo)/.test(q)) {
        return this.buildMoodSelection('relax', 'Relax nocturno', CARD_BANNERS.relax, 'Bajamos las revoluciones. ¿Qué te parecen estas?');
      }

      // 6. Downloads & Library info commands
      if (/(cuanto espacio|espacio.*descarg)/.test(q) && window.downloadManager) {
        const st = await window.downloadManager.getStorageSummary();
        const mb = (st.usedBytes / (1024 * 1024)).toFixed(1);
        return { bulbyState: 'idle', text: `Tus descargas locales ocupan ${mb} MB en este dispositivo.` };
      }

      if (/(descarga esta cancion|descargar esta)/.test(q)) {
        const cur = this.app.getCurrentTrack();
        if (!cur || cur.isPreview) {
          return { bulbyState: 'confused', text: 'Solo puedo descargar canciones completas de tu catálogo.' };
        }
        if (window.downloadManager) {
          window.downloadManager.enqueue(cur);
          return { bulbyState: 'happy', text: `Empecé a descargar "${cur.title}" para escuchar sin internet.` };
        }
      }

      if (/(mis descargas|solo.*descargad|sin conexion)/.test(q)) {
        const list = this.getOfflineTracks();
        this.context.lastTracks = list;
        this.context.lastDraftTitle = 'Descargas offline';
        if (!list.length) {
          return { bulbyState: 'confused', text: 'Todavía no tienes canciones descargadas. Puedes guardar cualquiera desde el reproductor.' };
        }
        if (/reproduce/.test(q)) {
          await this.app.playFromList(list, 0, { contextLabel: 'Reproduciendo desde descargas' });
        }
        return {
          bulbyState: 'happy',
          text: `Tienes ${list.length} ${list.length === 1 ? 'canción lista' : 'canciones listas'} sin internet.`,
          card: { title: 'Tus descargas', subtitle: `${list.length} canciones`, banner: CARD_BANNERS.relax, tracks: list },
          suggestions: [{ label: 'Reproducir todo', action: 'play_last_card' }]
        };
      }

      if (/(cuantas canciones tengo|mis canciones|muestrame canciones flac)/.test(q)) {
        const onlyFlac = q.includes('flac');
        const list = onlyFlac
          ? this.app.tracks.filter((t) => window.audioMetadataInspector.detectFormatLabel(t) === 'FLAC')
          : this.app.tracks;
        this.context.lastTracks = list;
        this.context.lastDraftTitle = onlyFlac ? 'Colección FLAC' : 'Tu música';
        return {
          bulbyState: 'happy',
          text: onlyFlac
            ? `Encontré ${list.length} canciones FLAC en tu biblioteca.`
            : `Tienes ${list.length} ${list.length === 1 ? 'canción' : 'canciones'} en tu catálogo personal.`,
          card: list.length ? { title: this.context.lastDraftTitle, subtitle: `${list.length} canciones`, banner: CARD_BANNERS.study, tracks: list } : null,
          suggestions: [{ label: 'Reproducir todo', action: 'play_last_card' }, { label: 'Guardar playlist', action: 'save_playlist' }]
        };
      }

      if (/(mis favoritos|canciones favoritas)/.test(q)) {
        const favs = this.app.tracks.filter((t) => t.liked);
        this.context.lastTracks = favs;
        this.context.lastDraftTitle = 'Tus favoritos';
        if (!favs.length) {
          return { bulbyState: 'confused', text: 'Aún no tienes canciones en favoritos. Toca el corazón en las que más te gusten.' };
        }
        if (/reproduce/.test(q)) {
          await this.app.playFromList(favs, 0, { contextLabel: 'Tus favoritos' });
        }
        return {
          bulbyState: 'love',
          text: `Aquí tienes tus ${favs.length} favoritos.`,
          card: { title: 'Tus favoritos', subtitle: `${favs.length} canciones`, banner: CARD_BANNERS.energy, tracks: favs },
          suggestions: [{ label: 'Reproducir todo', action: 'play_last_card' }]
        };
      }

      // 7. Discovery: Top Mexico, Global Top, New Releases (reusing cached recommendationsEngine)
      if (/(top mexico|sonando en mexico|mas sonadas en mexico)/.test(q)) {
        const { tracks } = await window.recommendationsEngine.getMexicoTrends();
        this.context.lastTracks = tracks;
        this.context.lastDraftTitle = 'Top México';
        return {
          bulbyState: 'happy',
          text: tracks.length ? 'Esto es lo que más está sonando hoy en México:' : 'No pude consultar el ranking de México en este momento.',
          card: tracks.length ? { title: 'Top México', subtitle: 'Tendencias actuales', banner: CARD_BANNERS.charts, tracks } : null,
          suggestions: [{ label: 'Top mundial', prompt: 'Top mundial' }, { label: 'Estrenos', prompt: 'Estrenos recientes' }]
        };
      }

      if (/(top mundial|tendencias mundiales|global)/.test(q)) {
        const { tracks } = await window.recommendationsEngine.getInternationalTop();
        this.context.lastTracks = tracks;
        this.context.lastDraftTitle = 'Top mundial';
        return {
          bulbyState: 'happy',
          text: tracks.length ? 'Aquí tienes la selección internacional del momento:' : 'No pude cargar el ranking internacional ahora.',
          card: tracks.length ? { title: 'Top mundial', subtitle: 'Selección internacional', banner: CARD_BANNERS.charts, tracks } : null,
          suggestions: [{ label: 'Top México', prompt: 'Top México' }, { label: 'Estrenos', prompt: 'Estrenos recientes' }]
        };
      }

      if (/(estrenos|recien lanzado|nuevos lanzamientos|musica nueva)/.test(q)) {
        const hist = window.playbackHistory ? window.playbackHistory.entries : [];
        const { tracks } = await window.recommendationsEngine.getNewReleasesForUser(this.app.tracks, hist);
        this.context.lastTracks = tracks;
        this.context.lastDraftTitle = 'Estrenos para ti';
        return {
          bulbyState: 'happy',
          text: tracks.length ? 'Estos son los lanzamientos recientes que encontré:' : 'No encontré estrenos nuevos en este momento.',
          card: tracks.length ? { title: 'Recién lanzado', subtitle: 'Lanzamientos recientes', banner: CARD_BANNERS.night_road, tracks } : null,
          suggestions: [{ label: 'Top México', prompt: 'Top México' }, { label: 'Algo parecido', prompt: 'Recomiéndame algo parecido' }]
        };
      }

      // 8. Smart Playlist / Mood / Trip requests ("viaje de noche", "para estudiar", "40 minutos", etc.)
      const durMatch = q.match(/(\d+)\s*(minutos|min|hora|horas)/);
      const targetMins = durMatch ? (durMatch[2].startsWith('hora') ? Number(durMatch[1]) * 60 : Number(durMatch[1])) : 0;

      if (/(viaje de noche|manejar|carretera|ruta nocturna|noche)/.test(q)) {
        const pool = this.pickTracksByDuration(this.app.tracks, targetMins);
        this.context.lastTracks = pool;
        this.context.lastDraftTitle = 'Ruta nocturna';
        this.context.lastMood = 'calma';
        const durTxt = this.formatTotalDuration(pool);
        const trackWord = pool.length === 1 ? 'canción' : 'canciones';
        return {
          bulbyState: 'happy',
          text: `Empezamos suave y subimos el ritmo. ¿Qué te parecen estas${durTxt ? ` (${durTxt})` : ''}?`,
          card: { title: 'Ruta nocturna', subtitle: `${pool.length} ${trackWord}${durTxt ? ` · ${durTxt}` : ''}`, banner: CARD_BANNERS.night_road, tracks: pool },
          suggestions: [
            { label: 'Más animada', prompt: 'Más animada' },
            { label: 'Guardar playlist', action: 'save_playlist' }
          ]
        };
      }

      if (/(estudiar|concentrarme|trabajar|enfocado|lo-fi|lofi)/.test(q)) {
        return this.buildMoodSelection('enfocado', 'Modo estudio', CARD_BANNERS.study, 'Te armé esta selección para concentrarte:', targetMins);
      }

      if (/(ejercicio|entrenar|gym|motivarme|energia|alegre)/.test(q)) {
        return this.buildMoodSelection('energia', 'Energía total', CARD_BANNERS.energy, 'Vamos con todo el ritmo:', targetMins);
      }

      // 9. Explicit artist / track search in personal catalog first
      const cleanedQuery = text
        .replace(/^(pon|reproduce|busca|buscar|quiero escuchar|ponme|escuchar)\s+(musica de|música de|canciones de|la cancion|la canción)?\s*/i, '')
        .trim();

      if (cleanedQuery.length >= 2) {
        const cq = norm(cleanedQuery);
        const localMatches = this.app.tracks.filter((t) =>
          norm(`${t.title} ${t.artist} ${t.album || ''} ${t.genre || ''}`).includes(cq)
        );
        if (localMatches.length) {
          this.context.lastSearch = cleanedQuery;
          this.context.lastTracks = localMatches;
          this.context.lastTrack = localMatches[0];
          this.context.lastArtist = localMatches[0].artist;
          this.context.lastDraftTitle = cleanedQuery;

          const shouldAutoPlay = /^(pon|reproduce|ponme)\b/.test(q);
          if (shouldAutoPlay) {
            await this.app.playFromList(localMatches, 0, { contextLabel: cleanedQuery });
          }

          const reason = window.bulbyMemory ? window.bulbyMemory.getEvidenceReason(localMatches[0]) : '';
          return {
            bulbyState: shouldAutoPlay ? 'playing' : 'happy',
            text: shouldAutoPlay
              ? `Encontré ${localMatches.length} ${localMatches.length === 1 ? 'canción' : 'canciones'} en tu biblioteca. Vamos con "${localMatches[0].title}".`
              : `Encontré esto en tu biblioteca para "${cleanedQuery}".${reason ? ` ${reason}` : ''}`,
            card: { title: cleanedQuery, subtitle: `${localMatches.length} en tu biblioteca`, banner: CARD_BANNERS.night_road, tracks: localMatches },
            suggestions: [
              { label: 'Reproducir todo', action: 'play_last_card' },
              { label: 'Guardar playlist', action: 'save_playlist' }
            ]
          };
        }
      }

      // 10. Optional secure remote AI client ONLY when explicitly permitted by user privacy settings
      const allowExternalAI = Boolean(
        window.userPrefs && window.userPrefs.prefs && window.userPrefs.prefs.allowExternalAI === true &&
        window.bulbyMemory && window.bulbyMemory.getPrefs && window.bulbyMemory.getPrefs().allowExternalAI === true
      );
      if (!isOffline && allowExternalAI && window.bulbyAIClient) {
        const aiRes = await window.bulbyAIClient.ask(text, this.app.tracks.slice(0, 20), this.context);
        if (aiRes && aiRes.handled) {
          return aiRes;
        }
      }

      // 11. Smart local conversational fallback with real recommendations
      const fallbackTracks = this.app.tracks.slice(0, 6);
      this.context.lastTracks = fallbackTracks;
      this.context.lastDraftTitle = 'Sugerencias para ti';
      return {
        bulbyState: 'happy',
        text: fallbackTracks.length
          ? 'Te preparé estas opciones de tu música. También puedes pedirme un artista, el Top México, un temporizador o crear una playlist.'
          : 'Aún no veo canciones en tu catálogo local. Puedes tocar Top México, Top mundial o Estrenos arriba.',
        card: fallbackTracks.length
          ? { title: 'Sugerencias de Bulby', subtitle: `${fallbackTracks.length} canciones`, banner: CARD_BANNERS.night_road, tracks: fallbackTracks }
          : null,
        suggestions: [
          { label: 'Más animada', prompt: 'Más animada' },
          { label: 'Guardar playlist', action: 'save_playlist' }
        ]
      };
    }

    buildMoodSelection(moodId, title, banner, introText, targetMins = 0) {
      const sel = window.recommendationsEngine
        ? window.recommendationsEngine.getMoodSelection(moodId, this.app.tracks)
        : { tracks: this.app.tracks.slice(0, 6) };
      const tracks = this.pickTracksByDuration(sel.tracks || this.app.tracks, targetMins);
      this.context.lastTracks = tracks;
      this.context.lastDraftTitle = title;
      this.context.lastMood = moodId;
      const durTxt = this.formatTotalDuration(tracks);
      return {
        bulbyState: 'happy',
        text: `${introText}${durTxt ? ` (~${durTxt})` : ''}`,
        card: tracks.length
          ? { title, subtitle: `${tracks.length} canciones${durTxt ? ` · ${durTxt}` : ''}`, banner, tracks }
          : null,
        suggestions: [
          { label: moodId === 'energia' ? 'Más tranquila' : 'Más animada', prompt: moodId === 'energia' ? 'Más tranquila' : 'Más animada' },
          { label: 'Guardar playlist', action: 'save_playlist' }
        ]
      };
    }
  }

  window.BulbyCommandEngine = BulbyCommandEngine;
})();
