// Spofy Phase 2 – Centralized Cover Manager
// Guarantees original cover art fidelity across every screen in Spofy.
// Never overwrites original track.coverUrl, never fetches fake covers by title/artist,
// repairs legacy http:// drive-bridge URLs on the fly, resolves idb:// blobs with memory cleanup,
// and provides a neutral temporary visual placeholder on missing/unreachable art.

(function () {
  'use strict';

  const LEGACY_BRIDGE_PREFIX = 'http://jmtdskkkximvhbtxgunp.supabase.co/drive-bridge';
  const VALID_BRIDGE_PREFIX = 'https://jmtdskkkximvhbtxgunp.supabase.co/functions/v1/drive-bridge';

  // Neutral Spofy SVG placeholder (visual only — never saved as real cover)
  const PLACEHOLDER_SVG =
    'data:image/svg+xml;charset=UTF-8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">' +
        '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
        '<stop offset="0%" stop-color="#134C3E"/><stop offset="100%" stop-color="#07221C"/>' +
        '</linearGradient></defs>' +
        '<rect width="200" height="200" fill="url(#g)"/>' +
        '<circle cx="100" cy="100" r="46" fill="rgba(169,232,108,0.12)" stroke="#57C7A3" stroke-opacity="0.35" stroke-width="2"/>' +
        '<path d="M114 72v44.5a13.5 13.5 0 1 1-8-12.3V84l-24 6v33.5a13.5 13.5 0 1 1-8-12.3V79.5a5 5 0 0 1 3.8-4.85l30-7.5A5 5 0 0 1 114 72z" fill="#A9E86C"/>' +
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

  async function resolveTrackCover(track) {
    if (!track) return PLACEHOLDER_SVG;

    const cacheKey = track.id || track.coverUrl || '';
    if (cacheKey && resolvedCache.has(cacheKey)) {
      return resolvedCache.get(cacheKey);
    }

    const raw = normalizeCoverUrl(track.coverUrl);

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
    const cacheKey = track.id || track.coverUrl || '';
    if (cacheKey && resolvedCache.has(cacheKey)) {
      return resolvedCache.get(cacheKey);
    }
    const raw = normalizeCoverUrl(track.coverUrl);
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

  window.coverManager = {
    PLACEHOLDER_SVG,
    normalizeCoverUrl,
    resolveTrackCover,
    getImmediateCoverUrl,
    bindImageFallback,
    clearMemoryBlobs
  };

  window.resolveTrackCover = resolveTrackCover;
})();
