// Spofy Phase 7.1.5.2 – System Diagnostics Engine (Strict Verification, Deduplication & Playback Provenance)
// - Unified cover verification with cover-manager.js (rejects 302->Bulby, SHA-256 Bulby, corrupt/text JPEG,
//   HTML, empty bodies, and non-decodable images) with bounded sample <= 4 and strict timeout/byte caps.
// - Strict audio Range probe: rejects HTML/JSON/text/empty bodies, validates coherent Content-Range (0-1)
//   on HTTP 206, immediately cancels body on ignored Range (HTTP 200) without downloading full songs,
//   and uses AbortController timeouts on EVERY probe.
// - Deduplicates audio probes per track, never declares "caída general" from 2 tracks, surfaces sanitized
//   real playback provenance (local-idb / supabase-storage / drive-private-bridge / drive-bridge / pilot-bridge)
//   without exposing raw URLs, tokens, or private IDs, and never resets or alters the pilot.

(function () {
  'use strict';

  const MAX_COVER_SAMPLE = 4;
  const PROBE_TIMEOUT_MS = 8000;
  const FORBIDDEN_AUDIO_MIME_RE = /^(?:text\/|application\/(?:json|xml|javascript|xhtml\+xml)|image\/)/i;
  const ALLOWED_AUDIO_MIME_RE = /^(?:audio\/|application\/octet-stream|binary\/octet-stream)/i;

  function detectAudioSource(track) {
    const url = String((track && track.audioUrl) || '');
    if (!url) return 'sin-enlace';
    if (track && track.provider === 'cloudflare_worker_trial') return 'cloudflare-worker-trial';
    if (/\.workers\.dev(?:\/|$|\?)/i.test(url)) return 'cloudflare-worker-trial';
    if (url.includes('/functions/v1/pilot-bridge')) return 'pilot-bridge';
    if (url.includes('/functions/v1/drive-private-bridge')) return 'drive-private-bridge';
    if (url.includes('/functions/v1/drive-bridge')) return 'drive-bridge';
    if (url.includes('/storage/v1/object/')) return 'supabase-storage';
    if (url.startsWith('idb://') || url.startsWith('blob:')) return 'local-idb';
    return 'remoto';
  }

  function detectCoverSource(track) {
    const url = String((track && track.coverUrl) || '');
    if (!url) return 'sin-enlace';
    if (track && track.provider === 'cloudflare_worker_trial') return 'cloudflare-worker-trial';
    if (/\.workers\.dev(?:\/|$|\?)/i.test(url)) return 'cloudflare-worker-trial';
    if (url.includes('/functions/v1/pilot-bridge')) return 'pilot-bridge';
    if (url.includes('/functions/v1/drive-private-bridge')) return 'drive-private-bridge';
    if (url.includes('/functions/v1/drive-bridge')) return 'drive-bridge';
    if (url.includes('/storage/v1/object/')) return 'supabase-storage';
    if (url.startsWith('idb://')) return 'indexeddb';
    if (url.startsWith('data:')) return 'marcador';
    return 'remoto';
  }

  function safeTrackLabel(track) {
    if (!track) return 'Pista desconocida';
    const title = String(track.title || 'Sin título').trim().slice(0, 60);
    const artist = String(track.artist || '').trim().slice(0, 40);
    return artist ? `${title} — ${artist}` : title;
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = PROBE_TIMEOUT_MS) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const merged = controller ? { ...options, signal: controller.signal } : options;
      const res = await fetch(url, merged);
      return { res, controller };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function cancelResponseQuietly(res, controller) {
    try {
      if (res && res.body && typeof res.body.cancel === 'function') {
        await res.body.cancel();
      }
    } catch (_) {}
    try {
      if (controller) controller.abort();
    } catch (_) {}
  }

  // Read at most `maxBytes` from a response body then cancel immediately (NEVER downloads full song!)
  async function peekNonEmptyBounded(res, maxBytes, controller) {
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      let got = 0;
      try {
        while (got < maxBytes) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          got += value.byteLength;
          if (got > 0) break;
        }
      } finally {
        try { await reader.cancel(); } catch (_) {}
        try { if (controller) controller.abort(); } catch (_) {}
      }
      return got;
    }
    const cl = res.headers && res.headers.get('Content-Length');
    if (cl !== null && cl !== undefined && cl !== '') {
      const n = Number(cl);
      if (Number.isFinite(n)) return Math.min(n, maxBytes);
    }
    const ab = await res.arrayBuffer();
    return ab ? ab.byteLength : 0;
  }

  // Validate Content-Range coherence against requested `bytes=0-1`
  function isCoherentRange01(contentRangeHeader) {
    const cr = String(contentRangeHeader || '').trim();
    if (!cr) return false;
    // Matches `bytes 0-1/12345`, `bytes 0-1/*`, or `bytes 0-0/1` (1-byte file)
    const m = cr.match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
    if (!m) return false;
    const start = Number(m[1]);
    const end = Number(m[2]);
    const total = m[3] === '*' ? null : Number(m[3]);
    if (start !== 0) return false;
    if (end !== 1 && !(end === 0 && total === 1)) return false;
    if (total !== null && total <= end) return false;
    return true;
  }

  class SystemDiagnosticsEngine {
    constructor(app) {
      this.app = app;
      this.lastReport = null;
    }

    async timedProbe(fn) {
      const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      try {
        const res = await fn();
        const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        return { ...res, ms: Math.round(t1 - t0) };
      } catch (err) {
        const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const msg = err && err.name === 'AbortError' ? 'Tiempo de espera agotado' : ((err && err.message) || 'Error de red');
        return { status: 'err', detail: msg, ms: Math.round(t1 - t0) };
      }
    }

    pickCoverSampleTracks(tracks, maxCount = MAX_COVER_SAMPLE) {
      const remoteTracks = (tracks || []).filter((t) => {
        if (!t || !t.coverUrl || t.coverUrl.startsWith('data:') || t.coverUrl.startsWith('idb://')) return false;
        return /^https?:\/\//i.test(t.coverUrl);
      });
      if (!remoteTracks.length) return [];

      const picked = [];
      const usedIds = new Set();
      const usedAlbums = new Set();
      const addTrack = (t) => {
        if (!t || usedIds.has(t.id) || picked.length >= maxCount) return;
        usedIds.add(t.id);
        if (t.album) usedAlbums.add(String(t.album).toLowerCase());
        picked.push(t);
      };

      addTrack(remoteTracks.find((t) => detectCoverSource(t) === 'supabase-storage'));
      for (const t of remoteTracks) {
        if (picked.length >= maxCount) break;
        const albKey = String(t.album || '').toLowerCase();
        if (albKey && usedAlbums.has(albKey)) continue;
        addTrack(t);
      }
      for (const t of remoteTracks) {
        if (picked.length >= maxCount) break;
        addTrack(t);
      }
      return picked;
    }

    // Unified with cover-manager.js: identical check for 302->Bulby, SHA-256 Bulby, corrupt JPEG, timeout & byte limit!
    async probeSingleCover(track) {
      const source = detectCoverSource(track);
      const label = safeTrackLabel(track);
      const url = window.coverManager
        ? window.coverManager.normalizeCoverUrl(track.coverUrl, track)
        : String(track.coverUrl || '');

      if (!url || url.startsWith('data:')) {
        return { trackId: track.id, track: label, source, category: 'marcador', httpStatus: null, reason: 'Sin enlace de portada' };
      }

      if (window.coverManager && typeof window.coverManager.verifyCoverUrl === 'function') {
        const res = await window.coverManager.verifyCoverUrl(url, track, {
          timeoutMs: PROBE_TIMEOUT_MS,
          dedupe: false
        });
        window.coverManager.recordTrackState(track.id, track.isPilot, res.status, {
          httpStatus: res.httpStatus,
          width: res.width || 0,
          height: res.height || 0,
          reason: res.reason
        });
        return {
          trackId: track.id,
          track: label,
          source,
          category: res.category,
          httpStatus: res.httpStatus,
          bytes: res.bytesLen || 0,
          contentType: res.contentType || null,
          reason: res.reason
        };
      }

      return { trackId: track.id, track: label, source, category: 'error', httpStatus: 0, reason: 'Verificador de portadas no disponible' };
    }

    // Strict, deduplicated, timeout-protected 2-byte Range probe (NEVER accepts HTML, bad Content-Range, or empty body,
    // and cancels response body immediately if server ignores Range on HTTP 200!)
    async probeAudioTrackOnce(track, probeCache) {
      if (!track || !track.id) return null;
      if (probeCache && probeCache.has(track.id)) return probeCache.get(track.id);

      const source = detectAudioSource(track);
      const label = safeTrackLabel(track);
      const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      let result;

      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS) : null;

      try {
        const fetchOpts = { headers: { Range: 'bytes=0-1' } };
        if (controller) fetchOpts.signal = controller.signal;
        const res = await fetch(track.audioUrl, fetchOpts);
        const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const drvStatus = (res.headers && res.headers.get('X-Spofy-Drive-Status')) || '';
        const ctRaw = (res.headers && res.headers.get('Content-Type')) || '';
        const ct = ctRaw.split(';')[0].trim().toLowerCase();
        const clRaw = res.headers && res.headers.get('Content-Length');
        const crRaw = (res.headers && res.headers.get('Content-Range')) || '';

        if (!res.ok && res.status !== 206) {
          await cancelResponseQuietly(res, controller);
          result = {
            trackId: track.id, track: label, source, ok: false, rangeSupported: false,
            httpStatus: res.status, driveStatus: drvStatus || null, contentType: ct, ms: Math.round(t1 - t0),
            detail: `${label} (${source}): HTTP ${res.status}${res.status === 403 ? ' sin permisos' : res.status === 404 ? ' no encontrado o privado' : ''}`
          };
        } else if (ct && (FORBIDDEN_AUDIO_MIME_RE.test(ct) || !ALLOWED_AUDIO_MIME_RE.test(ct))) {
          // Reject HTML / JSON / plain text / unexpected MIME even on HTTP 200/206!
          await cancelResponseQuietly(res, controller);
          result = {
            trackId: track.id, track: label, source, ok: false, rangeSupported: false,
            httpStatus: res.status, contentType: ct, ms: Math.round(t1 - t0),
            detail: `${label} (${source}): HTTP ${res.status} devolvió tipo no audio (${ct})`
          };
        } else if (clRaw !== null && clRaw !== undefined && clRaw !== '' && Number(clRaw) === 0) {
          await cancelResponseQuietly(res, controller);
          result = {
            trackId: track.id, track: label, source, ok: false, rangeSupported: false,
            httpStatus: res.status, contentType: ct, ms: Math.round(t1 - t0),
            detail: `${label} (${source}): HTTP ${res.status} cuerpo vacío (0 bytes)`
          };
        } else if (res.status === 206) {
          // Strictly validate Content-Range coherence with requested bytes=0-1!
          if (!isCoherentRange01(crRaw)) {
            await cancelResponseQuietly(res, controller);
            result = {
              trackId: track.id, track: label, source, ok: false, rangeSupported: false,
              httpStatus: 206, contentType: ct, ms: Math.round(t1 - t0),
              detail: `${label} (${source}): HTTP 206 con Content-Range incoherente (${crRaw || 'ausente'}; esperado 0-1)`
            };
          } else {
            const gotBytes = await peekNonEmptyBounded(res, 2, controller);
            if (gotBytes <= 0) {
              result = {
                trackId: track.id, track: label, source, ok: false, rangeSupported: false,
                httpStatus: 206, contentType: ct, ms: Math.round(t1 - t0),
                detail: `${label} (${source}): HTTP 206 cuerpo vacío`
              };
            } else {
              result = {
                trackId: track.id, track: label, source, ok: true, rangeSupported: true,
                httpStatus: 206, contentType: ct, ms: Math.round(t1 - t0),
                detail: `${label} (${source}): HTTP 206 Range activo`
              };
            }
          }
        } else {
          // HTTP 200 (server ignored Range!): peek minimal bytes and CANCEL BODY IMMEDIATELY so song is NOT downloaded!
          const gotBytes = await peekNonEmptyBounded(res, 16, controller);
          if (gotBytes <= 0) {
            result = {
              trackId: track.id, track: label, source, ok: false, rangeSupported: false,
              httpStatus: res.status, contentType: ct, ms: Math.round(t1 - t0),
              detail: `${label} (${source}): HTTP ${res.status} cuerpo vacío`
            };
          } else {
            result = {
              trackId: track.id, track: label, source, ok: true, rangeSupported: false, bodyCanceled: true,
              httpStatus: res.status, contentType: ct, ms: Math.round(t1 - t0),
              detail: `${label} (${source}): HTTP ${res.status} sin soporte parcial 206 (cuerpo cancelado sin descargar)`
            };
          }
        }
      } catch (err) {
        const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const isTimeout = err && err.name === 'AbortError';
        result = {
          trackId: track.id, track: label, source, ok: false, rangeSupported: false,
          httpStatus: 0, ms: Math.round(t1 - t0),
          detail: `${label} (${source}): ${isTimeout ? 'tiempo de espera agotado' : `error de red (${(err && err.message) || 'sin conexión'})`}`
        };
      } finally {
        if (timer) clearTimeout(timer);
      }

      if (probeCache) probeCache.set(track.id, result);
      return result;
    }

    collectPlaybackEvidence() {
      const list = Array.isArray(this.app && this.app._playbackProvenance) ? this.app._playbackProvenance : [];
      return list.slice(-5).map((e) => ({
        track: String(e.trackTitle || 'Sin título').slice(0, 60),
        source: String(e.source || 'unknown'),
        event: String(e.event || 'load'),
        isOfflineBlob: Boolean(e.isOfflineBlob),
        at: e.at || null
      }));
    }

    async runAll() {
      const online = typeof navigator === 'undefined' || navigator.onLine !== false;
      const cfg = window.storageEngine ? window.storageEngine.config : {};
      const checks = [];
      const tracks = Array.isArray(this.app && this.app.tracks) ? this.app.tracks : [];
      const isPilotView = Boolean(window.pilotController && window.pilotController.isActive);
      const audioProbeCache = new Map();

      // 1. Internet connectivity
      checks.push({
        id: 'internet',
        name: 'Conexión a internet',
        status: online ? 'ok' : 'gray',
        detail: online ? `En línea (${(navigator.connection && navigator.connection.effectiveType) || 'estándar'})` : 'Sin conexión local',
        ms: 0
      });

      // 2. Supabase Database (with timeout)
      if (!online) {
        checks.push({ id: 'supabase_db', name: 'Supabase Database', status: 'gray', detail: 'No comprobado (sin internet)', ms: 0 });
      } else {
        const r = await this.timedProbe(async () => {
          const url = `${cfg.supabaseUrl.replace(/\/$/, '')}/rest/v1/tracks?select=id&limit=1`;
          const { res } = await fetchWithTimeout(url, { headers: { apikey: cfg.supabaseAnonKey, Authorization: `Bearer ${cfg.supabaseAnonKey}` } });
          return res.ok ? { status: 'ok', detail: 'Catálogo accesible' } : { status: 'err', detail: `HTTP ${res.status}` };
        });
        checks.push({ id: 'supabase_db', name: 'Supabase Database', ...r });
      }

      // 3. Supabase Storage (with timeout)
      if (!online) {
        checks.push({ id: 'supabase_storage', name: 'Supabase Storage', status: 'gray', detail: 'No comprobado (sin internet)', ms: 0 });
      } else {
        const r = await this.timedProbe(async () => {
          const sample = tracks.find((t) => detectCoverSource(t) === 'supabase-storage');
          if (!sample) return { status: 'gray', detail: 'Sin archivo de referencia en Storage' };
          const { res } = await fetchWithTimeout(sample.coverUrl, { method: 'HEAD' });
          return res.ok
            ? { status: 'ok', detail: `Storage operativo (${safeTrackLabel(sample)} · HTTP ${res.status})` }
            : { status: 'err', detail: `${safeTrackLabel(sample)} (supabase-storage): HTTP ${res.status}` };
        });
        checks.push({ id: 'supabase_storage', name: 'Supabase Storage', ...r });
      }

      // 4. Google Drive / drive-bridge (deduplicated; never extrapolates 2 sampled tracks into "caída general")
      const driveTracks = tracks.filter((t) => detectAudioSource(t) === 'drive-bridge');
      const driveProbes = [];
      if (!online) {
        checks.push({ id: 'drive_bridge', name: 'Google Drive / drive-bridge', status: 'gray', detail: 'Desconectado (sin internet)', ms: 0 });
      } else if (!driveTracks.length) {
        checks.push({ id: 'drive_bridge', name: 'Google Drive / drive-bridge', status: 'gray', detail: 'Sin pistas de referencia en drive-bridge', ms: 0 });
      } else {
        const firstProbe = await this.probeAudioTrackOnce(driveTracks[0], audioProbeCache);
        driveProbes.push(firstProbe);
        if (!firstProbe.ok && driveTracks.length > 1) {
          const secondProbe = await this.probeAudioTrackOnce(driveTracks[1], audioProbeCache);
          driveProbes.push(secondProbe);
        }

        const okDrives = driveProbes.filter((p) => p.ok);
        const failDrives = driveProbes.filter((p) => !p.ok);
        const totalMs = driveProbes.reduce((acc, p) => acc + (p.ms || 0), 0);

        let drvStatus = 'ok';
        let drvDetail = '';
        if (okDrives.length === driveProbes.length) {
          drvStatus = okDrives[0].rangeSupported ? 'ok' : 'warn';
          drvDetail = `${okDrives[0].detail} · Muestra ${driveProbes.length}/${driveTracks.length}`;
        } else if (okDrives.length > 0 && failDrives.length > 0) {
          drvStatus = 'warn';
          drvDetail = `Fallo parcial en muestra drive-bridge (${okDrives.length}/${driveProbes.length} OK de ${driveTracks.length}): ${failDrives[0].detail} | OK: ${okDrives[0].detail}`;
        } else {
          const codes = Array.from(new Set(failDrives.map((p) => (p.httpStatus ? `HTTP ${p.httpStatus}` : 'red')))).join(', ');
          drvStatus = 'err';
          drvDetail = `Fallo en muestra drive-bridge (${failDrives.length}/${driveProbes.length} probadas de ${driveTracks.length}: ${codes}) · ${failDrives.map((p) => p.detail).join(' ; ')}`;
        }

        checks.push({
          id: 'drive_bridge',
          name: 'Google Drive / drive-bridge',
          status: drvStatus,
          detail: drvDetail,
          ms: totalMs,
          samples: driveProbes.map(({ track, source, httpStatus, ok, rangeSupported, ms }) => ({ track, source, httpStatus, ok, rangeSupported, ms }))
        });
      }

      // 5. Audio Streaming (distinct sources without duplicating Drive probes + real playback provenance!)
      const localStats = window.downloadManager ? await window.downloadManager.getStorageSummary() : { count: 0, usedBytes: 0 };
      const playbackEvidence = this.collectPlaybackEvidence();
      const lastPlayNote = playbackEvidence.length
        ? ` · Última reproducción confirmada: ${playbackEvidence[playbackEvidence.length - 1].track} (${playbackEvidence[playbackEvidence.length - 1].source})`
        : '';

      if (!online) {
        checks.push({
          id: 'streaming',
          name: 'Streaming de audio',
          status: 'gray',
          detail: (localStats.count > 0 ? `Modo offline local (${localStats.count} descargas locales)` : 'Modo offline local') + lastPlayNote,
          ms: 0,
          playbackEvidence
        });
      } else {
        const storageAudioTrack = tracks.find((t) => detectAudioSource(t) === 'supabase-storage');
        const otherRemoteTrack = tracks.find((t) => {
          const s = detectAudioSource(t);
          return s === 'cloudflare-worker-trial' || s === 'remoto' || s === 'pilot-bridge' || s === 'drive-private-bridge';
        });

        const streamSamples = [];
        if (storageAudioTrack) {
          streamSamples.push(await this.probeAudioTrackOnce(storageAudioTrack, audioProbeCache));
        }
        for (const dp of driveProbes) streamSamples.push(dp);
        if (!streamSamples.length && otherRemoteTrack) {
          streamSamples.push(await this.probeAudioTrackOnce(otherRemoteTrack, audioProbeCache));
        }

        if (!streamSamples.length) {
          checks.push({ id: 'streaming', name: 'Streaming de audio', status: 'gray', detail: 'Sin pista remota de prueba' + lastPlayNote, ms: 0, playbackEvidence });
        } else {
          const okAll = streamSamples.filter((s) => s.ok);
          const okRange = streamSamples.filter((s) => s.ok && s.rangeSupported);
          const failed = streamSamples.filter((s) => !s.ok);
          const msSum = streamSamples.reduce((a, s) => a + (s.ms || 0), 0);
          const offlineNote = localStats.count > 0 ? ` · ${localStats.count} pistas en caché offline local` : '';

          let stStatus = 'ok';
          let stDetail = '';
          if (failed.length === 0 && okRange.length === streamSamples.length) {
            stStatus = 'ok';
            stDetail = `HTTP 206 Range activo (${streamSamples.map((s) => s.detail).join(' | ')})${offlineNote}${lastPlayNote}`;
          } else if (failed.length === 0) {
            stStatus = 'warn';
            stDetail = `Sin soporte parcial 206 en alguna fuente (${streamSamples.map((s) => s.detail).join(' | ')})${offlineNote}${lastPlayNote}`;
          } else if (okAll.length > 0) {
            stStatus = 'warn';
            stDetail = `Fallo parcial en muestra de streaming (${okAll.length}/${streamSamples.length} OK): ${streamSamples.map((s) => s.detail).join(' | ')}${offlineNote}${lastPlayNote}`;
          } else {
            stStatus = 'err';
            stDetail = `Fallo en todas las pistas muestreadas (${failed.length}/${streamSamples.length} fallaron): ${failed.map((s) => s.detail).join(' | ')}${offlineNote}${lastPlayNote}`;
          }

          checks.push({
            id: 'streaming',
            name: 'Streaming de audio',
            status: stStatus,
            detail: stDetail,
            ms: msSum,
            samples: streamSamples.map(({ track, source, httpStatus, ok, rangeSupported, ms }) => ({ track, source, httpStatus, ok, rangeSupported, ms })),
            playbackEvidence
          });
        }
      }

      // 6. Musical Covers — Unified 5-category breakdown + bounded live sample (<= 4)
      const coverSampleTracks = online ? this.pickCoverSampleTracks(tracks, MAX_COVER_SAMPLE) : [];
      const coverSamples = [];
      const tCov0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      for (const sampleTrack of coverSampleTracks) {
        coverSamples.push(await this.probeSingleCover(sampleTrack));
      }
      const coverMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - tCov0);

      const covCounts = window.coverManager
        ? window.coverManager.getTelemetrySummary(tracks, { isPilot: isPilotView })
        : {
            total: tracks.length,
            conEnlace: tracks.filter((t) => t.coverUrl && !t.coverUrl.startsWith('data:')).length,
            imagenValidaComprobada: coverSamples.filter((s) => s.category === 'valid').length,
            marcador: coverSamples.filter((s) => s.category === 'marcador').length,
            error: coverSamples.filter((s) => s.category === 'error').length,
            sinComprobar: Math.max(0, tracks.length - coverSamples.length)
          };

      const checkedTotal = covCounts.imagenValidaComprobada + covCounts.marcador + covCounts.error;
      let covStatus = 'gray';
      if (tracks.length === 0) covStatus = 'gray';
      else if (checkedTotal === 0) covStatus = 'warn';
      else if (covCounts.imagenValidaComprobada === 0 && (covCounts.marcador > 0 || covCounts.error > 0)) covStatus = 'err';
      else if (covCounts.marcador > 0 || covCounts.error > 0) covStatus = 'warn';
      else covStatus = 'ok';

      const sampleSummaryText = coverSamples.length
        ? ` · Muestra comprobada (${coverSamples.length}/${tracks.length}): ${coverSamples.map((s) => `${s.track} [${s.source}: ${s.reason}]`).join(' ; ')}`
        : ` · Muestra comprobada: 0/${tracks.length}`;

      checks.push({
        id: 'covers',
        name: 'Portadas musicales',
        status: covStatus,
        detail: `Con enlace: ${covCounts.conEnlace} · Imagen válida comprobada: ${covCounts.imagenValidaComprobada} · Marcador: ${covCounts.marcador} · Error: ${covCounts.error} · Sin comprobar: ${covCounts.sinComprobar}${sampleSummaryText}`,
        ms: coverMs,
        metrics: {
          total: covCounts.total,
          conEnlace: covCounts.conEnlace,
          imagenValidaComprobada: covCounts.imagenValidaComprobada,
          marcador: covCounts.marcador,
          error: covCounts.error,
          sinComprobar: covCounts.sinComprobar,
          sampleCoverage: `${coverSamples.length}/${tracks.length}`
        },
        samples: coverSamples.map(({ track, source, category, httpStatus, reason }) => ({ track, source, category, httpStatus, reason }))
      });

      // 7. IndexedDB
      const idbOk = Boolean(window.storageEngine && window.storageEngine.db);
      checks.push({
        id: 'indexeddb',
        name: 'IndexedDB',
        status: idbOk ? 'ok' : 'err',
        detail: idbOk ? `Activa (v${window.storageEngine.db.version})` : 'No inicializada',
        ms: 0
      });

      // 8. Local Storage & Downloads
      checks.push({
        id: 'local_storage',
        name: 'Almacenamiento local',
        status: 'ok',
        detail: `${localStats.count} descargas · ${(localStats.usedBytes / (1024 * 1024)).toFixed(1)} MB`,
        ms: 0
      });

      // 9. OTA Service Worker
      let swDetail = 'No soportado';
      let swStatus = 'gray';
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg && reg.active) { swStatus = 'ok'; swDetail = 'Service Worker OTA activo'; }
        else { swStatus = 'warn'; swDetail = 'Pendiente de activación'; }
      }
      checks.push({ id: 'ota', name: 'Sistema OTA', status: swStatus, detail: swDetail, ms: 0 });

      // 10. Bulby AI
      const aiAllowed = Boolean(window.bulbyMemory && window.bulbyMemory.getPrefs && window.bulbyMemory.getPrefs().allowExternalAI);
      const aiRemote = window.bulbyAIClient ? window.bulbyAIClient.remoteStatus : 'unconfigured';
      checks.push({
        id: 'bulby_ai',
        name: 'Bulby AI',
        status: !aiAllowed ? 'gray' : aiRemote === 'ready' ? 'ok' : 'gray',
        detail: !aiAllowed
          ? 'IA externa desactivada por privacidad · Motor local activo'
          : aiRemote === 'ready'
            ? 'Motor local + IA remota operativos'
            : 'Motor local activo · Servicio remoto no desplegado',
        ms: 0
      });

      // 11. Voice Recognition
      const hasRec = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
      checks.push({
        id: 'voice_rec',
        name: 'Reconocimiento de voz',
        status: hasRec ? 'ok' : 'warn',
        detail: hasRec ? 'SpeechRecognition disponible (es-MX)' : 'No disponible en este navegador/WebView',
        ms: 0
      });

      // 12. Speech Synthesis
      const hasTts = 'speechSynthesis' in window;
      const voiceCount = hasTts ? (window.speechSynthesis.getVoices() || []).length : 0;
      checks.push({
        id: 'tts',
        name: 'Síntesis de voz',
        status: hasTts ? 'ok' : 'warn',
        detail: hasTts ? `Disponible (${voiceCount} voces detectadas)` : 'No soportado',
        ms: 0
      });

      // 13. Audio Engine, Media Session & Sanitized Playback Provenance
      const hasMS = typeof navigator !== 'undefined' && 'mediaSession' in navigator;
      checks.push({
        id: 'player',
        name: 'Motor de audio y Media Session',
        status: 'ok',
        detail: `Audio HTML5 único · Media Session ${hasMS ? 'activo' : 'no disponible'}${lastPlayNote}`,
        ms: 0,
        playbackEvidence
      });

      // 14. Sync status
      checks.push({
        id: 'sync',
        name: 'Sincronización de catálogo',
        status: tracks.length > 0 ? 'ok' : 'warn',
        detail: `${tracks.length} canciones en catálogo local`,
        ms: 0
      });

      // 15. Authorized admin-catalog health check
      if (!online) {
        checks.push({ id: 'admin_catalog', name: 'Escritura autorizada (admin-catalog)', status: 'gray', detail: 'No comprobado (sin internet)', ms: 0 });
      } else if (!window.adminAuth || !window.adminAuth.isAuthenticated()) {
        checks.push({ id: 'admin_catalog', name: 'Escritura autorizada (admin-catalog)', status: 'gray', detail: 'Requiere sesión administrativa activa', ms: 0 });
      } else {
        const r = await this.timedProbe(async () => {
          const h = await window.storageEngine.checkAdminCatalogHealth();
          if (h && h.ok) {
            if (h.adminWritesEnabled === false) {
              return { status: 'warn', detail: `v${h.version || '?'} · Escrituras suspendidas en contingencia solo lectura` };
            }
            return { status: 'ok', detail: `v${h.version || '?'} operativo (${h.actor ? h.actor.username : 'admin'})` };
          }
          return { status: 'err', detail: 'Respuesta inválida de admin-catalog' };
        });
        checks.push({ id: 'admin_catalog', name: 'Escritura autorizada (admin-catalog)', ...r });
      }

      const okCount = checks.filter((c) => c.status === 'ok').length;
      const warnCount = checks.filter((c) => c.status === 'warn').length;
      const errCount = checks.filter((c) => c.status === 'err').length;
      const grayCount = checks.filter((c) => c.status === 'gray').length;

      this.lastReport = {
        checkedAt: new Date().toISOString(),
        appVersion: '7.1.5.2-portadas-diagnostico.1',
        platform: (typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : '').slice(0, 120),
        overall: errCount > 0 ? 'Con errores' : warnCount > 0 ? 'Operativo con advertencias' : 'Operativo',
        summary: { ok: okCount, warn: warnCount, err: errCount, unconfigured: grayCount },
        checks
      };

      if (window.activityLog) {
        window.activityLog.record('diagnostics', errCount > 0 ? 'warn' : 'ok', `Diagnóstico: ${okCount} OK, ${warnCount} adv, ${errCount} err`);
      }

      return this.lastReport;
    }

    exportSanitizedReport() {
      if (!this.lastReport) return;
      const blob = new Blob([JSON.stringify(this.lastReport, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `spofy-diagnostico-${Date.now()}.json`;
      a.click();
    }
  }

  window.SystemDiagnosticsEngine = SystemDiagnosticsEngine;
})();
