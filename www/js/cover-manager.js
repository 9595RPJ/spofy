// Spofy Phase 2 – Centralized Cover Manager
// Guarantees original cover art fidelity across every screen in Spofy.
// Never overwrites original track.coverUrl, never fetches fake covers by title/artist,
// repairs legacy http:// drive-bridge URLs on the fly, resolves idb:// blobs with memory cleanup,
// and provides a neutral temporary visual placeholder on missing/unreachable art.

(function () {
  'use strict';

  const LEGACY_BRIDGE_PREFIX = 'http://jmtdskkkximvhbtxgunp.supabase.co/drive-bridge';
  const VALID_BRIDGE_PREFIX = 'https://jmtdskkkximvhbtxgunp.supabase.co/functions/v1/drive-bridge';

  // Neutral Spofy SVG placeholder matching Phase 3 Option A green glowing music note (visual only — never saved as real cover)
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

  // Cache resolved blob URLs and cover URLs so images stay instant and consistent
  const resolvedCache = new Map();
  const blobUrlPool = new Set();

  function normalizeCoverUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed) return '';
    // Never accept expired/temporary blob: URLs from previous sessions
    if (trimmed.startsWith('blob:')) return '';
    if (trimmed.startsWith(LEGACY_BRIDGE_PREFIX)) {
      return trimmed.replace(LEGACY_BRIDGE_PREFIX, VALID_BRIDGE_PREFIX);
    }
    return trimmed;
  }

  function makeCacheKey(track, raw) {
    if (!track) return '';
    return `${track.id || ''}::v${track.coverVersion || 1}::${raw || track.driveId || ''}`;
  }

  async function resolveTrackCover(track) {
    if (!track) return PLACEHOLDER_SVG;

    const raw = normalizeCoverUrl(track.coverUrl);
    const cacheKey = makeCacheKey(track, raw);
    if (cacheKey && resolvedCache.has(cacheKey)) {
      return resolvedCache.get(cacheKey);
    }

    // If driveId is known and coverUrl was missing/broken, build canonical drive-bridge cover URL
    if (!raw && track.driveId) {
      const bridgeUrl = `${VALID_BRIDGE_PREFIX}?action=cover&id=${encodeURIComponent(track.driveId)}`;
      if (cacheKey) resolvedCache.set(cacheKey, bridgeUrl);
      return bridgeUrl;
    }

    if (!raw) {
      return PLACEHOLDER_SVG;
    }

    // Resolve IndexedDB stored cover blobs (idb://...)
    if (raw.startsWith('idb://')) {
      try {
        if (window.storageEngine && typeof window.storageEngine.resolveCoverUrl === 'function') {
          const blobUrl = await window.storageEngine.resolveCoverUrl(raw);
          if (blobUrl) {
            blobUrlPool.add(blobUrl);
            if (cacheKey) resolvedCache.set(cacheKey, blobUrl);
            return blobUrl;
          }
        }
      } catch (_) {}
      return PLACEHOLDER_SVG;
    }

    if (cacheKey) resolvedCache.set(cacheKey, raw);
    return raw;
  }

  // Synchronous best-effort URL for initial render (before async idb:// resolution completes)
  function getImmediateCoverUrl(track) {
    if (!track) return PLACEHOLDER_SVG;
    const raw = normalizeCoverUrl(track.coverUrl);
    const cacheKey = makeCacheKey(track, raw);
    if (cacheKey && resolvedCache.has(cacheKey)) {
      return resolvedCache.get(cacheKey);
    }
    if (!raw) {
      if (track.driveId) {
        return `${VALID_BRIDGE_PREFIX}?action=cover&id=${encodeURIComponent(track.driveId)}`;
      }
      return PLACEHOLDER_SVG;
    }
    if (raw.startsWith('idb://')) {
      return PLACEHOLDER_SVG;
    }
    return raw;
  }

  // Reusable resilient <img> error handler with retry (preserves original cover reference)
  function bindImageFallback(imgEl, originalUrl) {
    if (!imgEl) return;
    imgEl.dataset.retryCount = '0';
    imgEl.dataset.originalCover = originalUrl || '';

    imgEl.onerror = function () {
      const retries = Number(this.dataset.retryCount || '0');
      const src = this.dataset.originalCover || '';
      if (src && !src.startsWith('data:') && retries < 1 && navigator.onLine !== false) {
        this.dataset.retryCount = String(retries + 1);
        const sep = src.includes('?') ? '&' : '?';
        setTimeout(() => {
          this.src = `${src}${sep}_r=${Date.now()}`;
        }, 400);
        return;
      }
      this.onerror = null;
      this.src = PLACEHOLDER_SVG;
    };

    // If image already failed before error handler attached, immediately show neutral placeholder
    if (imgEl.complete && imgEl.naturalWidth === 0) {
      imgEl.src = PLACEHOLDER_SVG;
    }
  }

  function clearMemoryBlobs() {
    blobUrlPool.forEach((u) => {
      try {
        URL.revokeObjectURL(u);
      } catch (_) {}
    });
    blobUrlPool.clear();
    resolvedCache.clear();
  }

  function invalidateTrackCover(trackId) {
    if (!trackId) return;
    const prefix = `${trackId}::`;
    for (const k of Array.from(resolvedCache.keys())) {
      if (k.startsWith(prefix)) resolvedCache.delete(k);
    }
  }

  window.coverManager = {
    PLACEHOLDER_SVG,
    normalizeCoverUrl,
    resolveTrackCover,
    getImmediateCoverUrl,
    bindImageFallback,
    invalidateTrackCover,
    clearMemoryBlobs
  };

  window.resolveTrackCover = resolveTrackCover;
})();
