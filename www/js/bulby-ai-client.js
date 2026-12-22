// Spofy Phase 5 – Modular Secure AI Client (Connects to Supabase Edge Function `bulby-ai`)
// Never stores API keys in client code, never sends full catalogs/audio files/private URLs,
// validates all structured intents against an explicit allowlist, and falls back honestly when unconfigured.

(function () {
  'use strict';

  const ALLOWED_INTENTS = new Set([
    'chat_reply',
    'recommend_mood',
    'play_artist',
    'create_playlist',
    'show_charts'
  ]);

  class BulbyAIClient {
    constructor() {
      this.endpoint = 'https://jmtdskkkximvhbtxgunp.supabase.co/functions/v1/bulby-ai';
      this.remoteStatus = 'unconfigured'; // 'ready' | 'unconfigured' | 'offline'
      this.abortController = null;
    }

    cancelPending() {
      if (this.abortController) {
        try { this.abortController.abort(); } catch (_) {}
        this.abortController = null;
      }
    }

    async ask(message, sampleTracks, context) {
      // Hard privacy gate: NEVER send any request when allowExternalAI is disabled
      const aiAllowed = Boolean(
        window.bulbyMemory &&
        typeof window.bulbyMemory.getPrefs === 'function' &&
        window.bulbyMemory.getPrefs().allowExternalAI === true
      );
      if (!aiAllowed) {
        this.cancelPending();
        return { handled: false, blockedByPrivacy: true };
      }

      if (navigator.onLine === false) {
        this.remoteStatus = 'offline';
        return { handled: false };
      }

      // Send ONLY minimal public metadata (max 15 titles/artists, zero URLs, zero credentials)
      const minimalCatalog = (sampleTracks || []).slice(0, 15).map((t) => ({
        title: String(t.title || '').slice(0, 60),
        artist: String(t.artist || '').slice(0, 50),
        genre: String(t.genre || '').slice(0, 30)
      }));

      this.cancelPending();
      this.abortController = new AbortController();
      const timeoutId = setTimeout(() => this.cancelPending(), 7000);

      try {
        const res = await fetch(this.endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: this.abortController.signal,
          body: JSON.stringify({
            message: String(message || '').slice(0, 400),
            catalogSample: minimalCatalog,
            contextSummary: {
              lastArtist: context?.lastArtist || '',
              lastMood: context?.lastMood || ''
            }
          })
        });
        clearTimeout(timeoutId);

        if (!res.ok) {
          this.remoteStatus = 'unconfigured';
          return { handled: false };
        }

        const data = await res.json();
        if (!data || !data.configured || !ALLOWED_INTENTS.has(data.intent)) {
          this.remoteStatus = 'unconfigured';
          return { handled: false };
        }

        this.remoteStatus = 'ready';
        return {
          handled: true,
          bulbyState: 'happy',
          text: String(data.message || 'Aquí tienes una idea musical.'),
          suggestions: Array.isArray(data.suggestions) ? data.suggestions.slice(0, 3) : []
        };
      } catch (_) {
        clearTimeout(timeoutId);
        return { handled: false };
      }
    }
  }

  window.bulbyAIClient = new BulbyAIClient();
})();
