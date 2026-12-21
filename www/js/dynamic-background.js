// Spofy Phase 3 – Dynamic Cover Background Extractor
// Extracts 1–2 dominant tones from a small offscreen canvas downscale of the track cover,
// blends them softly over Spofy's deep forest base (#00251F) to preserve contrast & brand identity,
// caches results per track, falls back cleanly on CORS errors, and respects the user's Settings toggle.

(function () {
  'use strict';

  const PREF_KEY = 'spofy_dynamic_bg_enabled';
  const DEFAULT_BG = 'radial-gradient(ellipse at 50% 24%, #0E5844 0%, #073329 52%, #00251F 100%)';

  class DynamicBackgroundManager {
    constructor() {
      this.colorCache = new Map();
      this.enabled = this.loadPreference();
    }

    loadPreference() {
      try {
        const val = localStorage.getItem(PREF_KEY);
        return val === null ? true : val === '1';
      } catch (_) {
        return true;
      }
    }

    setEnabled(flag) {
      this.enabled = Boolean(flag);
      try {
        localStorage.setItem(PREF_KEY, this.enabled ? '1' : '0');
      } catch (_) {}
    }

    getDefaultGradient() {
      return DEFAULT_BG;
    }

    buildGradientFromRgb(r, g, b) {
      // Darken and desaturate slightly so Spofy's dark forest elegance & text contrast are always preserved
      const r1 = Math.round(r * 0.42 + 6);
      const g1 = Math.round(g * 0.42 + 24);
      const b1 = Math.round(b * 0.42 + 19);

      const r2 = Math.round(r * 0.22 + 3);
      const g2 = Math.round(g * 0.22 + 18);
      const b2 = Math.round(b * 0.22 + 15);

      return `radial-gradient(ellipse at 50% 22%, rgb(${r1}, ${g1}, ${b1}) 0%, rgb(${r2}, ${g2}, ${b2}) 56%, #00251F 100%)`;
    }

    async computeForTrack(trackId, coverUrl) {
      if (!this.enabled || !coverUrl || coverUrl.startsWith('data:image/svg')) {
        return DEFAULT_BG;
      }
      if (trackId && this.colorCache.has(trackId)) {
        return this.colorCache.get(trackId);
      }

      return new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        const timer = setTimeout(() => resolve(DEFAULT_BG), 1800);

        img.onload = () => {
          clearTimeout(timer);
          try {
            const canvas = document.createElement('canvas');
            const size = 24;
            canvas.width = size;
            canvas.height = size;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0, size, size);
            const data = ctx.getImageData(0, 0, size, size).data;

            let rSum = 0, gSum = 0, bSum = 0, count = 0;
            for (let i = 0; i < data.length; i += 4) {
              const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
              if (a < 128) continue;
              const max = Math.max(r, g, b);
              const min = Math.min(r, g, b);
              const weight = 1 + (max - min) / 140; // Favor richer hues over pure gray/black
              if (max < 25) continue;
              rSum += r * weight;
              gSum += g * weight;
              bSum += b * weight;
              count += weight;
            }

            if (count < 1) {
              resolve(DEFAULT_BG);
              return;
            }

            const grad = this.buildGradientFromRgb(rSum / count, gSum / count, bSum / count);
            if (trackId) this.colorCache.set(trackId, grad);
            resolve(grad);
          } catch (_) {
            resolve(DEFAULT_BG);
          }
        };

        img.onerror = () => {
          clearTimeout(timer);
          resolve(DEFAULT_BG);
        };

        img.src = coverUrl;
      });
    }

    async applyToElement(el, trackId, coverUrl) {
      if (!el) return;
      if (!this.enabled) {
        el.style.background = DEFAULT_BG;
        return;
      }
      const grad = await this.computeForTrack(trackId, coverUrl);
      el.style.background = grad;
    }
  }

  window.dynamicBackground = new DynamicBackgroundManager();
})();
