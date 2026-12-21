// Spofy Phase 3 – Media Session API Integration
// Syncs lock-screen / Bluetooth / Android notification controls with the active track,
// real original cover art, playback state, duration, and position.

(function () {
  'use strict';

  class MediaSessionBridge {
    constructor() {
      this.supported = typeof navigator !== 'undefined' && 'mediaSession' in navigator;
    }

    bindActions(handlers) {
      if (!this.supported) return;
      const safeSet = (action, fn) => {
        try {
          navigator.mediaSession.setActionHandler(action, fn);
        } catch (_) {}
      };

      safeSet('play', () => handlers.onPlay && handlers.onPlay());
      safeSet('pause', () => handlers.onPause && handlers.onPause());
      safeSet('previoustrack', () => handlers.onPrev && handlers.onPrev());
      safeSet('nexttrack', () => handlers.onNext && handlers.onNext());
      safeSet('seekbackward', (details) => handlers.onSeekRelative && handlers.onSeekRelative(-(details.seekOffset || 10)));
      safeSet('seekforward', (details) => handlers.onSeekRelative && handlers.onSeekRelative(details.seekOffset || 10));
      safeSet('seekto', (details) => {
        if (typeof details.seekTime === 'number' && handlers.onSeekTo) {
          handlers.onSeekTo(details.seekTime);
        }
      });
    }

    updateMetadata(track, resolvedCoverUrl) {
      if (!this.supported || !track || typeof MediaMetadata === 'undefined') return;
      try {
        const artwork = [];
        if (resolvedCoverUrl && !resolvedCoverUrl.startsWith('data:image/svg')) {
          artwork.push({ src: resolvedCoverUrl, sizes: '512x512', type: 'image/jpeg' });
        }
        navigator.mediaSession.metadata = new MediaMetadata({
          title: track.title || 'Spofy',
          artist: track.artist || '',
          album: track.album || '',
          artwork
        });
      } catch (_) {}
    }

    updatePlaybackState(isPlaying) {
      if (!this.supported) return;
      try {
        navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
      } catch (_) {}
    }

    updatePositionState(duration, playbackRate, position) {
      if (!this.supported || typeof navigator.mediaSession.setPositionState !== 'function') return;
      if (!duration || isNaN(duration) || !isFinite(duration) || duration <= 0) return;
      try {
        navigator.mediaSession.setPositionState({
          duration,
          playbackRate: playbackRate || 1,
          position: Math.max(0, Math.min(position || 0, duration))
        });
      } catch (_) {}
    }
  }

  window.mediaSessionBridge = new MediaSessionBridge();
})();
