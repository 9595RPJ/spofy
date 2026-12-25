// Spofy Phase 7.1.6 – Centralized Cover Manager (Unified Verification + Bounded LRU + Concurrency 4)
// Guarantees original cover art fidelity across every screen in Spofy:
// - Unified verification shared with diagnostics.js: validates HTTP status, post-redirect res.url,
//   Content-Type, binary image magic bytes (JPEG/PNG/WebP/GIF), exact SHA-256 vs generic Bulby fallback,
//   and real decodability (createImageBitmap / header dimensions) with timeout & byte caps.
// - Stable cache keys independent of rotating tokens (?mt= / ?t=): scope::trackId::v<coverVersion>.
// - Covers WITHOUT track ID also enter the bounded LRU verifiedBlobCache (zero untracked blob URLs!).
// - Global cover fetch concurrency limit = 4 with abortable queue & in-flight deduplication.
// - Never assigns unverified remote URLs directly to <img src> before verification.
// - Bounded LRU verifiedBlobCache (max 60 blobs / 24 MiB, auto-revoking evicted offscreen blob: URLs) +
//   bounded trackStates (2,000) & resolvedCache (1,000) for libraries with 7,000+ tracks.
// - Never mutates signed/tokenized/Worker URLs (no ?_r= query tampering).
// - Preserves verified cached blob bytes on later transient errors (even on the exact same URL).
// - Keeps pilot/Worker trial completely isolated with its own scope & zero Supabase fallback.

(function () {
  'use strict';

  const LEGACY_BRIDGE_PREFIX = 'http://jmtdskkkximvhbtxgunp.supabase.co/drive-bridge';
  const VALID_BRIDGE_PREFIX = 'https://jmtdskkkximvhbtxgunp.supabase.co/functions/v1/drive-bridge';

  const GENERIC_BULBY_SHA256 = '93b8bbf04e5655cff26e7a1e43ba5740e8bc4bab180d10e2db6afa1f944c3dc9';
  const GENERIC_FALLBACK_URL_RE = /(?:^|\/)bulby-tree-cover\.png(?:$|[?#])/i;

  const MAX_COVER_CLIENT_BYTES = 10 * 1024 * 1024; // 10 MiB hard ceiling per cover fetch
  const COVER_FETCH_TIMEOUT_MS = 10000;
  const MAX_CONCURRENT_COVER_FETCHES = 4;
  const MAX_VERIFIED_BLOB_ENTRIES = 60;
  const MAX_VERIFIED_BLOB_BYTES = 24 * 1024 * 1024;
  const MAX_TRACK_STATES = 2000;
  const MAX_RESOLVED_CACHE = 1000;

  const SIGNED_URL_PATTERNS = [
    /[?&](?:token|signature|sig|lt|mt|t|expires|googleaccessid|x-amz-signature|x-goog-signature)=/i,
    /\/storage\/v1\/object\/sign\//i,
    /\/storage\/v1\/upload\/sign\//i,
    /\/functions\/v1\/pilot-bridge/i,
    /\/functions\/v1\/listener-catalog/i,
    /\/functions\/v1\/drive-private-bridge/i,
    /\.workers\.dev(?:\/|$|\?)/i
  ];

  const PLACEHOLDER_SVG =
    'data:image/svg+xml;charset=UTF-8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300">' +
        '<defs>' +
          '<radialGradient id="bg" cx="55%" cy="40%" r="72%">' +
            '<stop offset="0%" stop-color="#177557"/>' +
            '<stop offset="55%" stop-color="#0B4739"/>' +
            '<stop offset="100%" stop-color="#052A22"/>' +
          '</radialGradient>' +
          '<radialGradient id="glow" cx="50%" cy="50%" r="50%">' +
            '<stop offset="0%" stop-color="#57F2A7" stop-opacity="0.34"/>' +
            '<stop offset="100%" stop-color="#57F2A7" stop-opacity="0"/>' +
          '</radialGradient>' +
        '</defs>' +
        '<rect width="300" height="300" fill="url(#bg)"/>' +
        '<circle cx="150" cy="150" r="105" fill="url(#glow)"/>' +
        '<path d="M198 86v96c0 16.5-14 29-31 29s-30-11.5-30-26 13.5-26 30-26c5.8 0 11.2 1.3 15.8 3.6V117l-56 15.5v70.5c0 16.5-14 29-31 29s-30-11.5-30-26 13.5-26 30-26c5.8 0 11.2 1.3 15.8 3.6V109c0-6.8 4.5-12.7 11-14.5l59-16.5C190.4 75.5 198 80 198 86z" fill="#9AFAC0"/>' +
      '</svg>'
    );

  // Bounded caches separated by scope (main:: vs pilot::)
  const resolvedCache = new Map();
  const verifiedBlobCache = new Map(); // stableKey -> { blobUrl, sourceUrl, stableKey, bytesLen, width, height, sha256, verifiedAt, isPilot }
  const trackStates = new Map();       // stateKey -> { trackId, isPilot, status, reason, httpStatus, width, height, hasVerifiedCache, updatedAt }
  const inFlightVerifications = new Map(); // dedupKey -> Promise<verifyResult>
  const blobUrlPool = new Set();
  const imgBindState = new WeakMap();  // imgEl -> { timerId, controller, bindSeq, trackId, isPilot, stableKey, originalUrl, retries, queuedTask }

  // Global concurrency limiter (max 4 simultaneous cover fetches)
  let activeCoverFetches = 0;
  const coverFetchQueue = [];

  let verifiedBlobTotalBytes = 0;
  let globalBindSeq = 0;

  function drainCoverQueue() {
    while (activeCoverFetches < MAX_CONCURRENT_COVER_FETCHES && coverFetchQueue.length > 0) {
      const task = coverFetchQueue.shift();
      if (!task || task.canceled) continue;
      activeCoverFetches++;
      task.started = true;
      Promise.resolve()
        .then(task.run)
        .then(task.resolve, task.reject)
        .finally(() => {
          activeCoverFetches = Math.max(0, activeCoverFetches - 1);
          drainCoverQueue();
        });
    }
  }

  function scheduleCoverFetch(run, signal) {
    return new Promise((resolve, reject) => {
      const task = { run, resolve, reject, canceled: false, started: false };
      if (signal) {
        if (signal.aborted) {
          resolve({ ok: false, aborted: true, status: 'unverified', category: 'error', httpStatus: 0, reason: 'Cancelado' });
          return;
        }
        const onAbort = () => {
          if (!task.started) {
            task.canceled = true;
            const idx = coverFetchQueue.indexOf(task);
            if (idx >= 0) coverFetchQueue.splice(idx, 1);
            resolve({ ok: false, aborted: true, status: 'unverified', category: 'error', httpStatus: 0, reason: 'Cancelado' });
          }
        };
        signal.addEventListener('abort', onAbort, { once: true });
      }
      coverFetchQueue.push(task);
      drainCoverQueue();
    });
  }

  function safeRevokeObjectUrl(u) {
    if (!u || typeof u !== 'string' || !u.startsWith('blob:')) return;
    try {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(u);
      }
    } catch (_) {}
  }

  function stripTokenQuery(url) {
    if (!url || typeof url !== 'string') return '';
    try {
      const u = new URL(url, typeof location !== 'undefined' ? location.href : 'https://local.invalid');
      ['lt', 'mt', 't', 'token', 'signature', 'sig', 'expires', '_r', 'googleaccessid', 'x-amz-signature', 'x-goog-signature'].forEach((k) => {
        u.searchParams.delete(k);
      });
      return u.toString();
    } catch (_) {
      return url.replace(/[?&](?:mt|t|token|signature|sig|expires|_r)=[^&]*/gi, '').replace(/[?&]$/, '');
    }
  }

  function setBoundedMap(map, key, val, maxEntries) {
    if (map.has(key)) map.delete(key);
    map.set(key, val);
    while (map.size > maxEntries) {
      const oldestKey = map.keys().next().value;
      map.delete(oldestKey);
    }
  }

  function isPilotTrackOrUrl(trackOrMeta, url) {
    if (trackOrMeta && typeof trackOrMeta === 'object') {
      if (trackOrMeta.isPilot === true || trackOrMeta.provider === 'pilot_private' || trackOrMeta.provider === 'cloudflare_worker_trial') return true;
      if (typeof trackOrMeta.id === 'string' && /^pilot_/i.test(trackOrMeta.id)) return true;
      if (typeof trackOrMeta.trackId === 'string' && /^pilot_/i.test(trackOrMeta.trackId)) return true;
    }
    return typeof url === 'string' && (/\/functions\/v1\/pilot-bridge/i.test(url) || /\/functions\/v1\/drive-private-bridge/i.test(url) || /[?&]t=/i.test(url));
  }

  function isSignedOrTokenizedUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return SIGNED_URL_PATTERNS.some((re) => re.test(url));
  }

  function isPrivateListenerTrack(trackOrMeta, url) {
    if (trackOrMeta && typeof trackOrMeta === 'object' && trackOrMeta.provider === 'spofy_private') {
      return true;
    }
    return typeof url === 'string' && /\/functions\/v1\/listener-catalog/i.test(url);
  }

  function canFetchPrivateCover(trackOrMeta, url) {
    if (!isPrivateListenerTrack(trackOrMeta, url)) return false;
    if (trackOrMeta && typeof trackOrMeta === 'object' && trackOrMeta.hasEmbeddedCover === false) return false;
    return Boolean(
      trackOrMeta &&
      typeof trackOrMeta === 'object' &&
      (trackOrMeta.id || trackOrMeta.trackId) &&
      typeof window !== 'undefined' &&
      window.listenerAuth &&
      typeof window.listenerAuth.decoratePrivateMediaUrl === 'function'
    );
  }

  function isGenericFallbackUrl(url) {
    if (!url || typeof url !== 'string') return false;
    if (url === PLACEHOLDER_SVG) return true;
    return GENERIC_FALLBACK_URL_RE.test(url);
  }

  function isGenericFallbackHash(sha256Hex) {
    return typeof sha256Hex === 'string' && sha256Hex.toLowerCase() === GENERIC_BULBY_SHA256;
  }

  function extractTrackMeta(trackOrMeta, url) {
    if (!trackOrMeta) {
      return { trackId: '', isPilot: isPilotTrackOrUrl(null, url), coverVersion: 1 };
    }
    if (typeof trackOrMeta === 'string') {
      return { trackId: trackOrMeta, isPilot: /^pilot_/i.test(trackOrMeta) || isPilotTrackOrUrl(null, url), coverVersion: 1 };
    }
    const trackId = String(trackOrMeta.id || trackOrMeta.trackId || '');
    const coverVersion = Number(trackOrMeta.coverVersion || 1) || 1;
    return { trackId, isPilot: isPilotTrackOrUrl(trackOrMeta, url), coverVersion };
  }

  function makeStateKey(trackId, isPilot) {
    if (!trackId) return '';
    return `${isPilot ? 'pilot' : 'main'}::${trackId}`;
  }

  // Stable key independent of rotating tokens (?mt= / ?t=) AND bounded even when trackId is absent!
  function makeStableBlobKey(trackId, isPilot, coverVersion, url) {
    const scope = isPilot ? 'pilot' : 'main';
    if (trackId) return `${scope}::${trackId}::v${coverVersion || 1}`;
    const cleaned = stripTokenQuery(url);
    return cleaned ? `${scope}::anon::${cleaned}` : '';
  }

  function putVerifiedBlob(stableKey, entry) {
    if (!stableKey || !entry) return;
    const prev = verifiedBlobCache.get(stableKey);
    if (prev) {
      verifiedBlobTotalBytes = Math.max(0, verifiedBlobTotalBytes - (prev.bytesLen || 0));
      if (prev.blobUrl && prev.blobUrl !== entry.blobUrl) {
        blobUrlPool.delete(prev.blobUrl);
        safeRevokeObjectUrl(prev.blobUrl);
      }
      verifiedBlobCache.delete(stableKey);
    }
    verifiedBlobCache.set(stableKey, entry);
    verifiedBlobTotalBytes += entry.bytesLen || 0;
    if (entry.blobUrl) blobUrlPool.add(entry.blobUrl);

    while (
      verifiedBlobCache.size > MAX_VERIFIED_BLOB_ENTRIES ||
      (verifiedBlobTotalBytes > MAX_VERIFIED_BLOB_BYTES && verifiedBlobCache.size > 1)
    ) {
      const oldestKey = verifiedBlobCache.keys().next().value;
      const evicted = verifiedBlobCache.get(oldestKey);
      verifiedBlobCache.delete(oldestKey);
      if (evicted) {
        verifiedBlobTotalBytes = Math.max(0, verifiedBlobTotalBytes - (evicted.bytesLen || 0));
        if (evicted.blobUrl) {
          blobUrlPool.delete(evicted.blobUrl);
          safeRevokeObjectUrl(evicted.blobUrl);
        }
      }
    }
  }

  function getVerifiedBlob(stableKey) {
    if (!stableKey || !verifiedBlobCache.has(stableKey)) return null;
    const entry = verifiedBlobCache.get(stableKey);
    verifiedBlobCache.delete(stableKey);
    verifiedBlobCache.set(stableKey, entry);
    return entry;
  }

  function findVerifiedBlobForTrack(trackId, isPilot, coverVersion, url) {
    const stableKey = makeStableBlobKey(trackId, isPilot, coverVersion, url);
    if (stableKey) {
      const exact = getVerifiedBlob(stableKey);
      if (exact) return exact;
    }
    if (trackId) {
      const prefix = `${isPilot ? 'pilot' : 'main'}::${trackId}::`;
      for (const [k, v] of verifiedBlobCache.entries()) {
        if (k.startsWith(prefix)) return v;
      }
    }
    return null;
  }

  function recordTrackState(trackId, isPilot, status, details = {}) {
    const key = makeStateKey(trackId, isPilot);
    if (!key) return;
    const prev = trackStates.get(key);
    let hasVerifiedCache = false;
    const prefix = `${isPilot ? 'pilot' : 'main'}::${trackId}::`;
    for (const k of verifiedBlobCache.keys()) {
      if (k.startsWith(prefix)) { hasVerifiedCache = true; break; }
    }
    setBoundedMap(trackStates, key, {
      trackId,
      isPilot: Boolean(isPilot),
      status,
      reason: details.reason || '',
      httpStatus: details.httpStatus || null,
      width: details.width || (prev ? prev.width : 0),
      height: details.height || (prev ? prev.height : 0),
      hasVerifiedCache,
      updatedAt: Date.now()
    }, MAX_TRACK_STATES);
  }

  function getTrackCoverState(trackOrMeta) {
    const { trackId, isPilot } = extractTrackMeta(trackOrMeta, trackOrMeta && trackOrMeta.coverUrl);
    const key = makeStateKey(trackId, isPilot);
    if (!key) return { status: 'unverified', reason: '', hasVerifiedCache: false };
    return trackStates.get(key) || { status: 'unverified', reason: '', hasVerifiedCache: false };
  }

  function inspectImageBinary(bytes) {
    if (!bytes || bytes.length < 12) return { ok: false, format: null, mime: null, width: 0, height: 0 };

    if (bytes.length >= 24 &&
        bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
        bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const w = view.getUint32(16, false);
      const h = view.getUint32(20, false);
      if (w > 0 && h > 0 && w <= 20000 && h <= 20000) {
        return { ok: true, format: 'PNG', mime: 'image/png', width: w, height: h };
      }
      return { ok: false, format: 'PNG', mime: 'image/png', width: 0, height: 0 };
    }

    if (bytes.length >= 16 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      let i = 2;
      let width = 0;
      let height = 0;
      let validMarkerFound = false;
      while (i + 4 <= bytes.length) {
        if (bytes[i] !== 0xff) break;
        const marker = bytes[i + 1];
        if (marker === 0xd9 || marker === 0xda) { validMarkerFound = true; break; }
        if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8)) { i += 2; continue; }
        const len = view.getUint16(i + 2, false);
        if (len < 2 || i + 2 + len > bytes.length) break;
        validMarkerFound = true;
        if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) ||
            (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
          if (i + 9 <= bytes.length) {
            height = view.getUint16(i + 5, false);
            width = view.getUint16(i + 7, false);
          }
          break;
        }
        i += 2 + len;
      }
      const hasEoi = bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
      if (validMarkerFound || hasEoi) {
        return { ok: true, format: 'JPEG', mime: 'image/jpeg', width, height };
      }
      return { ok: false, format: 'JPEG', mime: 'image/jpeg', width: 0, height: 0 };
    }

    if (bytes.length >= 16 &&
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
      return { ok: true, format: 'WEBP', mime: 'image/webp', width: 0, height: 0 };
    }

    if (bytes.length >= 14 &&
        bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38 &&
        (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return { ok: true, format: 'GIF', mime: 'image/gif', width: view.getUint16(6, true), height: view.getUint16(8, true) };
    }

    return { ok: false, format: null, mime: null, width: 0, height: 0 };
  }

  async function sha256HexBuffer(buf) {
    if (typeof crypto === 'undefined' || !crypto.subtle || typeof crypto.subtle.digest !== 'function') return '';
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function readBoundedResponseBytes(res, maxBytes) {
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks = [];
      let total = 0;
      let exceeded = false;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          if (total + value.byteLength > maxBytes) {
            exceeded = true;
            break;
          }
          chunks.push(value);
          total += value.byteLength;
        }
      } finally {
        try { await reader.cancel(); } catch (_) {}
      }
      if (exceeded) return { ok: false, exceeded: true, bytes: null };
      const merged = new Uint8Array(total);
      let pos = 0;
      for (const c of chunks) { merged.set(c, pos); pos += c.byteLength; }
      return { ok: true, exceeded: false, bytes: merged };
    }
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) return { ok: false, exceeded: true, bytes: null };
    return { ok: true, exceeded: false, bytes: new Uint8Array(ab) };
  }

  async function verifyBrowserDecodable(blob, binaryInfo) {
    if (typeof createImageBitmap === 'function') {
      try {
        const bmp = await createImageBitmap(blob);
        const w = bmp.width || binaryInfo.width || 0;
        const h = bmp.height || binaryInfo.height || 0;
        try { bmp.close(); } catch (_) {}
        return { ok: w > 0 && h > 0, width: w, height: h };
      } catch (_) {
        return { ok: false, width: 0, height: 0 };
      }
    }
    return { ok: binaryInfo.ok, width: binaryInfo.width || 0, height: binaryInfo.height || 0 };
  }

  // UNIFIED ORIGINAL-COVER VERIFIER (single source of truth for BOTH viewer AND diagnostics.js!)
  async function verifyCoverUrl(url, trackOrMeta, options = {}) {
    const cleanUrl = typeof url === 'string' ? url.trim() : '';
    const { trackId, isPilot, coverVersion } = extractTrackMeta(trackOrMeta, cleanUrl);
    const timeoutMs = Number(options.timeoutMs || COVER_FETCH_TIMEOUT_MS);
    const maxBytes = Number(options.maxBytes || MAX_COVER_CLIENT_BYTES);
    const allowDedup = options.dedupe !== false && !options.signal;
    const useQueue = options.bypassQueue !== true;

    if (!cleanUrl || cleanUrl === PLACEHOLDER_SVG) {
      return { ok: false, status: 'missing', category: 'marcador', httpStatus: null, reason: 'Sin enlace de portada' };
    }
    if (isGenericFallbackUrl(cleanUrl)) {
      return { ok: false, status: 'placeholder', category: 'marcador', httpStatus: 200, reason: 'Enlace apunta a imagen genérica de marcador' };
    }

    const executeFetch = async () => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      let externalAbortHandler = null;
      if (controller && options.signal) {
        if (options.signal.aborted) {
          return { ok: false, aborted: true, status: 'unverified', category: 'error', httpStatus: 0, reason: 'Cancelado' };
        }
        externalAbortHandler = () => controller.abort();
        options.signal.addEventListener('abort', externalAbortHandler, { once: true });
      }
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

      try {
        const fetchOpts = { method: 'GET' };
        if (controller) fetchOpts.signal = controller.signal;
        if (options.headers) fetchOpts.headers = options.headers;

        const res = await fetch(cleanUrl, fetchOpts);
        const bridgeStatus = (res.headers && res.headers.get('X-Spofy-Cover-Status')) || '';
        const ct = ((res.headers && res.headers.get('Content-Type')) || '').toLowerCase();
        const finalUrl = String(res.url || '');

        if (res.status === 404) {
          try { if (res.body && res.body.cancel) await res.body.cancel(); } catch (_) {}
          const isNoCover = bridgeStatus === 'no_embedded_cover';
          return {
            ok: false,
            status: isNoCover ? 'missing' : 'temp_error',
            category: isNoCover ? 'marcador' : 'error',
            httpStatus: 404,
            reason: isNoCover
              ? 'HTTP 404 (sin portada incrustada)'
              : bridgeStatus === 'drive_file_not_found_or_private'
                ? 'HTTP 404 (archivo privado o no encontrado en Drive)'
                : 'HTTP 404'
          };
        }
        if (res.status === 401 || res.status === 403) {
          try { if (res.body && res.body.cancel) await res.body.cancel(); } catch (_) {}
          return {
            ok: false,
            status: 'expired',
            category: 'error',
            httpStatus: res.status,
            reason: `HTTP ${res.status} (sin permisos o referencia caducada)`
          };
        }
        if (!res.ok) {
          try { if (res.body && res.body.cancel) await res.body.cancel(); } catch (_) {}
          return {
            ok: false,
            status: 'temp_error',
            category: 'error',
            httpStatus: res.status,
            reason: `HTTP ${res.status}${bridgeStatus ? ` (${bridgeStatus})` : ''}`
          };
        }

        if (finalUrl && isGenericFallbackUrl(finalUrl)) {
          try { if (res.body && res.body.cancel) await res.body.cancel(); } catch (_) {}
          return {
            ok: false,
            status: 'placeholder',
            category: 'marcador',
            httpStatus: 200,
            reason: 'HTTP 200 redirigido a imagen genérica de marcador'
          };
        }

        if (ct && !ct.startsWith('image/')) {
          try { if (res.body && res.body.cancel) await res.body.cancel(); } catch (_) {}
          return {
            ok: false,
            status: 'temp_error',
            category: 'error',
            httpStatus: 200,
            reason: `HTTP 200 tipo no imagen (${ct.split(';')[0]})`
          };
        }

        const clRaw = res.headers && res.headers.get('Content-Length');
        if (clRaw && Number(clRaw) > maxBytes) {
          try { if (res.body && res.body.cancel) await res.body.cancel(); } catch (_) {}
          return {
            ok: false,
            status: 'temp_error',
            category: 'error',
            httpStatus: 200,
            reason: `Imagen excede límite de verificación (${Math.round(Number(clRaw) / (1024 * 1024))} MB)`
          };
        }

        const bounded = await readBoundedResponseBytes(res, maxBytes);
        if (bounded.exceeded) {
          return { ok: false, status: 'temp_error', category: 'error', httpStatus: 200, reason: 'Imagen excede límite máximo permitido' };
        }
        const bytes = bounded.bytes;
        if (!bytes || bytes.length === 0) {
          return { ok: false, status: 'temp_error', category: 'error', httpStatus: 200, reason: 'HTTP 200 imagen vacía (0 bytes)' };
        }

        const binInfo = inspectImageBinary(bytes);
        if (!binInfo.ok) {
          return {
            ok: false,
            status: 'temp_error',
            category: 'error',
            httpStatus: 200,
            reason: 'HTTP 200 contenido dañado o no decodificable como imagen'
          };
        }

        const sha256 = await sha256HexBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
        if (sha256 && isGenericFallbackHash(sha256)) {
          return {
            ok: false,
            status: 'placeholder',
            category: 'marcador',
            httpStatus: 200,
            reason: 'HTTP 200 devolvió imagen genérica (Bulby) en lugar de portada original'
          };
        }

        const blob = typeof Blob !== 'undefined' ? new Blob([bytes], { type: binInfo.mime || ct.split(';')[0] || 'image/jpeg' }) : null;
        if (blob) {
          const dec = await verifyBrowserDecodable(blob, binInfo);
          if (!dec.ok) {
            return {
              ok: false,
              status: 'temp_error',
              category: 'error',
              httpStatus: 200,
              reason: 'HTTP 200 imagen dañada (no decodificable en navegador)'
            };
          }
          return {
            ok: true,
            status: 'valid',
            category: 'valid',
            httpStatus: 200,
            blob,
            bytesLen: bytes.length,
            contentType: binInfo.mime || ct.split(';')[0] || 'image/jpeg',
            width: dec.width,
            height: dec.height,
            sha256,
            reason: `HTTP 200 imagen válida (${Math.max(1, Math.round(bytes.length / 1024))} KB)`
          };
        }

        return {
          ok: true,
          status: 'valid',
          category: 'valid',
          httpStatus: 200,
          blob: null,
          bytesLen: bytes.length,
          contentType: binInfo.mime || ct.split(';')[0] || 'image/jpeg',
          width: binInfo.width,
          height: binInfo.height,
          sha256,
          reason: `HTTP 200 imagen válida (${Math.max(1, Math.round(bytes.length / 1024))} KB)`
        };
      } catch (err) {
        if (err && err.name === 'AbortError') {
          if (options.signal && options.signal.aborted) {
            return { ok: false, aborted: true, status: 'unverified', category: 'error', httpStatus: 0, reason: 'Cancelado' };
          }
          return { ok: false, status: 'temp_error', category: 'error', httpStatus: 0, reason: 'Tiempo de espera agotado al comprobar portada' };
        }
        return {
          ok: false,
          networkError: true,
          status: 'temp_error',
          category: 'error',
          httpStatus: 0,
          reason: `Error de red (${(err && err.message) || 'sin respuesta'})`
        };
      } finally {
        if (timer) clearTimeout(timer);
        if (externalAbortHandler && options.signal) {
          options.signal.removeEventListener('abort', externalAbortHandler);
        }
      }
    };

    const runWithConcurrency = () => (useQueue ? scheduleCoverFetch(executeFetch, options.signal) : executeFetch());

    if (allowDedup) {
      const dedupKey = makeStableBlobKey(trackId, isPilot, coverVersion, cleanUrl) || `${isPilot ? 'pilot' : 'main'}::${cleanUrl}`;
      if (inFlightVerifications.has(dedupKey)) {
        return inFlightVerifications.get(dedupKey);
      }
      const p = runWithConcurrency().finally(() => inFlightVerifications.delete(dedupKey));
      inFlightVerifications.set(dedupKey, p);
      return p;
    }

    return runWithConcurrency();
  }

  function normalizeCoverUrl(rawUrl, trackOrMeta) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('blob:')) return '';
    if (isPilotTrackOrUrl(trackOrMeta, trimmed)) return trimmed;
    if (trimmed.startsWith(LEGACY_BRIDGE_PREFIX)) {
      return trimmed.replace(LEGACY_BRIDGE_PREFIX, VALID_BRIDGE_PREFIX);
    }
    return trimmed;
  }

  function makeCacheKey(track, raw) {
    if (!track) return '';
    const isPilot = isPilotTrackOrUrl(track, raw);
    return makeStableBlobKey(track.id, isPilot, track.coverVersion || 1, raw || track.driveId || '');
  }

  async function resolveTrackCover(track) {
    if (!track) return PLACEHOLDER_SVG;

    const isPilot = isPilotTrackOrUrl(track, track.coverUrl);
    let raw = normalizeCoverUrl(track.coverUrl, track);
    if (track.provider === 'spofy_private' && track.hasEmbeddedCover && window.listenerAuth && typeof window.listenerAuth.decoratePrivateMediaUrl === 'function') {
      const decorated = await window.listenerAuth.decoratePrivateMediaUrl(track, 'cover', false);
      if (decorated) raw = decorated;
    }
    const cacheKey = makeCacheKey(track, raw);

    const cachedBlob = findVerifiedBlobForTrack(track.id, isPilot, track.coverVersion || 1, raw);
    if (cachedBlob && cachedBlob.blobUrl) {
      return cachedBlob.blobUrl;
    }

    const isTokenized = isSignedOrTokenizedUrl(raw);
    if (cacheKey && !isTokenized && resolvedCache.has(cacheKey)) {
      return resolvedCache.get(cacheKey);
    }

    if (!raw && !isPilot && track.driveId) {
      const bridgeUrl = `${VALID_BRIDGE_PREFIX}?action=cover&id=${encodeURIComponent(track.driveId)}`;
      if (cacheKey) setBoundedMap(resolvedCache, cacheKey, bridgeUrl, MAX_RESOLVED_CACHE);
      return bridgeUrl;
    }

    if (!raw) {
      const wasBlob = typeof track.coverUrl === 'string' && track.coverUrl.trim().startsWith('blob:');
      recordTrackState(track.id, isPilot, wasBlob ? 'expired' : 'missing', {
        reason: wasBlob ? 'expired_blob_url' : 'no_cover_url'
      });
      return PLACEHOLDER_SVG;
    }

    if (raw.startsWith('idb://')) {
      try {
        if (window.storageEngine && typeof window.storageEngine.resolveCoverUrl === 'function') {
          const blobUrl = await window.storageEngine.resolveCoverUrl(raw);
          if (blobUrl) {
            blobUrlPool.add(blobUrl);
            if (cacheKey) setBoundedMap(resolvedCache, cacheKey, blobUrl, MAX_RESOLVED_CACHE);
            return blobUrl;
          }
        }
      } catch (_) {}
      recordTrackState(track.id, isPilot, 'missing', { reason: 'idb_blob_unavailable' });
      return PLACEHOLDER_SVG;
    }

    // NEVER cache signed/tokenized URLs (e.g., pilot mt=old) under a token-independent key!
    if (cacheKey && !isTokenized) {
      setBoundedMap(resolvedCache, cacheKey, raw, MAX_RESOLVED_CACHE);
    }
    return raw;
  }

  function getImmediateCoverUrl(track) {
    if (!track) return PLACEHOLDER_SVG;
    const isPilot = isPilotTrackOrUrl(track, track.coverUrl);
    const raw = normalizeCoverUrl(track.coverUrl, track);

    const cachedBlob = findVerifiedBlobForTrack(track.id, isPilot, track.coverVersion || 1, raw);
    if (cachedBlob && cachedBlob.blobUrl) {
      return cachedBlob.blobUrl;
    }

    // Private listener tracks MUST NEVER expose unauthenticated/expired links directly in <img src>
    if (isPrivateListenerTrack(track, raw)) {
      return PLACEHOLDER_SVG;
    }

    const cacheKey = makeCacheKey(track, raw);
    if (cacheKey && !isSignedOrTokenizedUrl(raw) && resolvedCache.has(cacheKey)) {
      return resolvedCache.get(cacheKey);
    }
    if (!raw) {
      if (!isPilot && track.driveId) {
        return `${VALID_BRIDGE_PREFIX}?action=cover&id=${encodeURIComponent(track.driveId)}`;
      }
      return PLACEHOLDER_SVG;
    }
    if (raw.startsWith('idb://')) {
      return PLACEHOLDER_SVG;
    }
    return raw;
  }

  function cancelPendingRetry(imgEl) {
    if (!imgEl) return;
    const prev = imgBindState.get(imgEl);
    if (!prev) return;
    if (prev.timerId !== null && prev.timerId !== undefined) {
      clearTimeout(prev.timerId);
      prev.timerId = null;
    }
    if (prev.controller) {
      try { prev.controller.abort(); } catch (_) {}
      prev.controller = null;
    }
  }

  function bindImageFallback(imgEl, originalUrl, trackOrMeta) {
    if (!imgEl) return;
    const url = typeof originalUrl === 'string' ? originalUrl.trim() : '';
    const { trackId, isPilot, coverVersion } = extractTrackMeta(trackOrMeta, url);

    const isPrivateCover = isPrivateListenerTrack(trackOrMeta, url);
    const privateFetchable = canFetchPrivateCover(trackOrMeta, url);
    const cachedValid = findVerifiedBlobForTrack(trackId, isPilot, coverVersion, url);

    // Avoid aborting & restarting an identical in-flight fetch on the same <img> (e.g., loadTrack immediate -> resolveTrackCover)
    const existingBind = imgBindState.get(imgEl);
    if (
      existingBind &&
      existingBind.trackId === trackId &&
      existingBind.isPilot === isPilot &&
      (existingBind.originalUrl === url || (isPrivateCover && existingBind.isPrivateCover)) &&
      existingBind.inFlight
    ) {
      return;
    }

    cancelPendingRetry(imgEl);

    const bindSeq = ++globalBindSeq;
    const stableKey = makeStableBlobKey(trackId, isPilot, coverVersion, url);

    const state = {
      timerId: null,
      controller: null,
      bindSeq,
      trackId,
      isPilot,
      isPrivateCover,
      inFlight: false,
      privateRenewed: false,
      stableKey,
      originalUrl: url,
      retries: 0
    };
    imgBindState.set(imgEl, state);

    if (imgEl.dataset) {
      imgEl.dataset.retryCount = '0';
      imgEl.dataset.originalCover = isPrivateCover ? '' : url;
      imgEl.dataset.coverTrackId = trackId;
      imgEl.dataset.coverBindSeq = String(bindSeq);
    }

    const isStale = () => {
      const cur = imgBindState.get(imgEl);
      return !cur || cur.bindSeq !== bindSeq;
    };

    const fallbackToCacheOrPlaceholder = (status, reason, httpStatus = null) => {
      state.inFlight = false;
      if (isStale()) return;
      const preserved = findVerifiedBlobForTrack(trackId, isPilot, coverVersion, url);
      if (status === 'temp_error' && preserved && preserved.blobUrl) {
        recordTrackState(trackId, isPilot, 'valid', {
          width: preserved.width,
          height: preserved.height,
          httpStatus,
          reason: 'preserved_verified_blob_after_temp_error'
        });
        imgEl.onload = null;
        imgEl.onerror = null;
        if (imgEl.src !== preserved.blobUrl) imgEl.src = preserved.blobUrl;
        return;
      }
      recordTrackState(trackId, isPilot, status, { reason, httpStatus });
      imgEl.onload = null;
      imgEl.onerror = null;
      if (imgEl.src !== PLACEHOLDER_SVG) imgEl.src = PLACEHOLDER_SVG;
    };

    // Fast path: stable cached verified blob (ZERO network re-fetch on re-render or token rotation!)
    if (cachedValid && cachedValid.blobUrl && (
      url === cachedValid.blobUrl ||
      stripTokenQuery(url) === stripTokenQuery(cachedValid.sourceUrl) ||
      (trackId && cachedValid.stableKey === stableKey)
    )) {
      if (imgEl.src !== cachedValid.blobUrl) {
        imgEl.onload = null;
        imgEl.onerror = null;
        imgEl.src = cachedValid.blobUrl;
      }
      recordTrackState(trackId, isPilot, 'valid', {
        width: cachedValid.width,
        height: cachedValid.height,
        reason: 'verified_lru_blob_cache_hit'
      });
      return;
    }

    if ((!url || url === PLACEHOLDER_SVG) && !privateFetchable) {
      fallbackToCacheOrPlaceholder('missing', 'empty_or_placeholder_url');
      return;
    }

    if ((url.startsWith('blob:') || url.startsWith('data:')) && !privateFetchable) {
      imgEl.onload = () => {
        if (isStale()) return;
        if (imgEl.naturalWidth > 0 && url !== PLACEHOLDER_SVG) {
          recordTrackState(trackId, isPilot, 'valid', {
            width: imgEl.naturalWidth,
            height: imgEl.naturalHeight || 0,
            reason: 'local_blob_or_data_loaded'
          });
        }
      };
      imgEl.onerror = () => fallbackToCacheOrPlaceholder('expired', 'local_blob_failed');
      if (imgEl.complete) {
        if (imgEl.naturalWidth === 0) imgEl.onerror();
        else imgEl.onload();
      }
      return;
    }

    const canVerifyViaFetch = typeof fetch === 'function' && (privateFetchable || /^https?:\/\//i.test(url)) &&
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';

    if (canVerifyViaFetch) {
      // NEVER assign unverified remote URL to <img src> before verification!
      state.inFlight = true;
      imgEl.onload = null;
      imgEl.onerror = null;
      imgEl.src = (cachedValid && cachedValid.blobUrl) ? cachedValid.blobUrl : PLACEHOLDER_SVG;

      const attemptVerifiedFetch = async (targetUrl, isRetryAfter401 = false) => {
        if (isStale()) { state.inFlight = false; return; }
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        state.controller = ctrl;

        const res = await verifyCoverUrl(targetUrl, { id: trackId, isPilot, coverVersion }, {
          signal: ctrl ? ctrl.signal : undefined,
          dedupe: state.retries === 0 && !isRetryAfter401
        });
        if (isStale() || res.aborted) { state.inFlight = false; return; }

        if (res.ok && res.blob) {
          state.inFlight = false;
          // Reuse existing verified blob URL if another consumer already cached the exact same stable key!
          const already = stableKey ? getVerifiedBlob(stableKey) : null;
          let blobUrl;
          if (already && already.blobUrl) {
            blobUrl = already.blobUrl;
          } else {
            blobUrl = URL.createObjectURL(res.blob);
            if (isStale()) {
              safeRevokeObjectUrl(blobUrl);
              return;
            }
            if (stableKey) {
              putVerifiedBlob(stableKey, {
                blobUrl,
                sourceUrl: stripTokenQuery(targetUrl),
                stableKey,
                bytesLen: res.bytesLen || res.blob.size || 0,
                width: res.width || 0,
                height: res.height || 0,
                sha256: res.sha256 || '',
                verifiedAt: Date.now(),
                isPilot
              });
            } else {
              // Fallback safety cap: even without any key, never leak untracked blob URLs!
              safeRevokeObjectUrl(blobUrl);
              fallbackToCacheOrPlaceholder('temp_error', 'unkeyed_cover_skipped');
              return;
            }
          }

          imgEl.onload = null;
          imgEl.onerror = () => {
            if (isStale()) return;
            fallbackToCacheOrPlaceholder('temp_error', 'blob_render_failed');
          };
          imgEl.src = blobUrl;
          recordTrackState(trackId, isPilot, 'valid', {
            width: res.width || 0,
            height: res.height || 0,
            httpStatus: 200,
            reason: 'verified_original_cover'
          });
          return;
        }

        // Centralized single HTTP 401 token renewal & retry for private listener covers!
        if (res.httpStatus === 401 && privateFetchable && !state.privateRenewed) {
          state.privateRenewed = true;
          try {
            const renewedUrl = await window.listenerAuth.decoratePrivateMediaUrl(trackOrMeta, 'cover', true);
            if (isStale()) { state.inFlight = false; return; }
            if (renewedUrl && renewedUrl !== targetUrl) {
              await attemptVerifiedFetch(renewedUrl, true);
              return;
            }
          } catch (_) {}
          fallbackToCacheOrPlaceholder('expired', 'private_cover_renewal_failed', 401);
          return;
        }

        if (res.status === 'placeholder' || res.status === 'missing' || res.status === 'expired') {
          fallbackToCacheOrPlaceholder(res.status, res.reason, res.httpStatus);
          return;
        }

        if (isSignedOrTokenizedUrl(targetUrl)) {
          const isTransient = Boolean(res.networkError || res.httpStatus === 429 || (res.httpStatus >= 500 && res.httpStatus < 600));
          const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
          fallbackToCacheOrPlaceholder((offline || isTransient) ? 'temp_error' : 'expired', res.reason, res.httpStatus);
          return;
        }

        const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
        const retryable = res.networkError || res.httpStatus === 429 || (res.httpStatus >= 500 && res.httpStatus < 600);
        if (retryable && state.retries < 1 && isOnline) {
          state.retries += 1;
          if (imgEl.dataset) imgEl.dataset.retryCount = String(state.retries);
          recordTrackState(trackId, isPilot, 'temp_error', { reason: 'retrying_transient_cover_load', httpStatus: res.httpStatus });
          const sep = targetUrl.includes('?') ? '&' : '?';
          state.timerId = setTimeout(() => {
            state.timerId = null;
            if (isStale()) { state.inFlight = false; return; }
            attemptVerifiedFetch(`${targetUrl}${sep}_r=${Date.now()}`);
          }, 450);
          return;
        }

        fallbackToCacheOrPlaceholder(res.status || 'temp_error', res.reason, res.httpStatus);
      };

      if (privateFetchable) {
        (async () => {
          // Obtain fresh `?lt=` BEFORE fetching so expired tokens never hit the cover endpoint!
          const freshUrl = await window.listenerAuth.decoratePrivateMediaUrl(trackOrMeta, 'cover', false);
          if (isStale()) { state.inFlight = false; return; }
          if (!freshUrl) {
            const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
            fallbackToCacheOrPlaceholder(offline ? 'temp_error' : 'expired', offline ? 'offline_private_cover' : 'private_session_required', offline ? 0 : 401);
            return;
          }
          await attemptVerifiedFetch(freshUrl, false);
        })();
      } else {
        attemptVerifiedFetch(url, false);
      }
      return;
    }

    // Pure DOM fallback (when fetch/createObjectURL are unavailable, e.g., minimal unit sandbox)
    const handleFailure = () => {
      if (isStale()) return;
      if (isSignedOrTokenizedUrl(url)) {
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        fallbackToCacheOrPlaceholder(offline ? 'temp_error' : 'expired', offline ? 'offline_signed_url' : 'signed_url_failed');
        return;
      }
      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (!url.startsWith('data:') && !url.startsWith('blob:') && state.retries < 1 && isOnline) {
        state.retries += 1;
        if (imgEl.dataset) imgEl.dataset.retryCount = String(state.retries);
        recordTrackState(trackId, isPilot, 'temp_error', { reason: 'retrying_transient_cover_load' });
        const sep = url.includes('?') ? '&' : '?';
        state.timerId = setTimeout(() => {
          state.timerId = null;
          if (isStale()) return;
          imgEl.src = `${url}${sep}_r=${Date.now()}`;
        }, 450);
        return;
      }
      fallbackToCacheOrPlaceholder('temp_error', isOnline ? 'cover_load_failed' : 'offline_cover_unavailable');
    };

    const handleSuccess = () => {
      if (isStale()) return;
      const effectiveSrc = (typeof imgEl.currentSrc === 'string' && imgEl.currentSrc) || imgEl.src || '';
      if (!effectiveSrc || effectiveSrc === PLACEHOLDER_SVG) {
        recordTrackState(trackId, isPilot, url ? 'placeholder' : 'missing', { reason: 'ui_placeholder' });
        return;
      }
      if (isGenericFallbackUrl(effectiveSrc)) {
        fallbackToCacheOrPlaceholder('placeholder', 'generic_bulby_fallback_detected');
        return;
      }
      if (imgEl.naturalWidth > 0) {
        recordTrackState(trackId, isPilot, 'valid', {
          width: imgEl.naturalWidth,
          height: imgEl.naturalHeight || 0,
          reason: 'loaded_original_cover'
        });
      }
    };

    imgEl.onload = handleSuccess;
    imgEl.onerror = handleFailure;
    if (imgEl.complete) {
      if (imgEl.naturalWidth === 0) handleFailure();
      else handleSuccess();
    }
  }

  function applyCoverToImage(imgEl, targetUrl, trackOrMeta) {
    if (!imgEl) return;
    const url = (typeof targetUrl === 'string' && targetUrl.trim()) ? targetUrl.trim() : '';
    const { trackId, isPilot } = extractTrackMeta(trackOrMeta, url);
    const isPrivateCover = isPrivateListenerTrack(trackOrMeta, url);
    const privateFetchable = canFetchPrivateCover(trackOrMeta, url);
    const existingBind = imgBindState.get(imgEl);
    if (
      existingBind &&
      existingBind.trackId === trackId &&
      existingBind.isPilot === isPilot &&
      (existingBind.originalUrl === url || (isPrivateCover && existingBind.isPrivateCover)) &&
      existingBind.inFlight
    ) {
      return;
    }
    cancelPendingRetry(imgEl);
    if ((!url || url === PLACEHOLDER_SVG) && !privateFetchable) {
      imgEl.onload = null;
      imgEl.onerror = null;
      imgEl.src = PLACEHOLDER_SVG;
      bindImageFallback(imgEl, '', trackOrMeta);
      return;
    }
    const canVerifyViaFetch = typeof fetch === 'function' && (privateFetchable || /^https?:\/\//i.test(url)) &&
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
    if (!canVerifyViaFetch && !isPrivateCover && imgEl.src !== url) {
      imgEl.onload = null;
      imgEl.onerror = null;
      imgEl.src = url;
    }
    bindImageFallback(imgEl, url, trackOrMeta);
  }

  function getTelemetrySummary(tracks = [], options = {}) {
    const isPilotScope = Boolean(options.isPilot);
    const list = Array.isArray(tracks) ? tracks : [];
    const counts = {
      total: list.length,
      conEnlace: 0,
      imagenValidaComprobada: 0,
      marcador: 0,
      error: 0,
      sinComprobar: 0,
      expired: 0,
      missing: 0
    };

    for (const t of list) {
      if (!t) continue;
      const trackPilot = isPilotTrackOrUrl(t, t.coverUrl);
      if (trackPilot !== isPilotScope) continue;
      const normalized = normalizeCoverUrl(t.coverUrl, t);
      const hasLink = Boolean(normalized && !normalized.startsWith('data:') && !isGenericFallbackUrl(normalized));
      if (hasLink) counts.conEnlace++;

      const st = getTrackCoverState(t);
      if (st.status === 'valid') {
        counts.imagenValidaComprobada++;
      } else if (st.status === 'placeholder') {
        counts.marcador++;
      } else if (st.status === 'temp_error' || st.status === 'error') {
        counts.error++;
      } else if (st.status === 'expired') {
        counts.expired++;
        counts.error++;
      } else if (st.status === 'missing') {
        counts.missing++;
        if (!hasLink) counts.marcador++;
        else counts.error++;
      } else {
        counts.sinComprobar++;
      }
    }
    return counts;
  }

  function getMemoryStats() {
    return {
      verifiedBlobEntries: verifiedBlobCache.size,
      verifiedBlobBytes: verifiedBlobTotalBytes,
      maxVerifiedBlobEntries: MAX_VERIFIED_BLOB_ENTRIES,
      maxVerifiedBlobBytes: MAX_VERIFIED_BLOB_BYTES,
      trackStatesSize: trackStates.size,
      maxTrackStates: MAX_TRACK_STATES,
      resolvedCacheSize: resolvedCache.size,
      maxResolvedCache: MAX_RESOLVED_CACHE,
      activeCoverFetches,
      queuedCoverFetches: coverFetchQueue.length
    };
  }

  function clearMemoryBlobs() {
    blobUrlPool.forEach((u) => safeRevokeObjectUrl(u));
    blobUrlPool.clear();
    verifiedBlobCache.clear();
    verifiedBlobTotalBytes = 0;
    resolvedCache.clear();
    trackStates.clear();
    inFlightVerifications.clear();
    coverFetchQueue.length = 0;
  }

  function invalidateTrackCover(trackId) {
    if (!trackId) return;
    for (const k of Array.from(resolvedCache.keys())) {
      if (k.includes(`::${trackId}::`)) resolvedCache.delete(k);
    }
    for (const scope of ['main', 'pilot']) {
      const prefix = `${scope}::${trackId}::`;
      for (const k of Array.from(verifiedBlobCache.keys())) {
        if (k.startsWith(prefix)) {
          const old = verifiedBlobCache.get(k);
          verifiedBlobTotalBytes = Math.max(0, verifiedBlobTotalBytes - (old.bytesLen || 0));
          if (old.blobUrl) {
            blobUrlPool.delete(old.blobUrl);
            safeRevokeObjectUrl(old.blobUrl);
          }
          verifiedBlobCache.delete(k);
        }
      }
      trackStates.delete(`${scope}::${trackId}`);
    }
  }

  window.coverManager = {
    PLACEHOLDER_SVG,
    GENERIC_BULBY_SHA256,
    MAX_COVER_CLIENT_BYTES,
    MAX_CONCURRENT_COVER_FETCHES,
    MAX_VERIFIED_BLOB_ENTRIES,
    MAX_VERIFIED_BLOB_BYTES,
    isSignedOrTokenizedUrl,
    isGenericFallbackUrl,
    isGenericFallbackHash,
    inspectImageBinary,
    verifyCoverUrl,
    normalizeCoverUrl,
    resolveTrackCover,
    getImmediateCoverUrl,
    bindImageFallback,
    applyCoverToImage,
    cancelPendingRetry,
    recordTrackState,
    getTrackCoverState,
    getTelemetrySummary,
    getMemoryStats,
    invalidateTrackCover,
    clearMemoryBlobs
  };

  window.resolveTrackCover = resolveTrackCover;
})();
