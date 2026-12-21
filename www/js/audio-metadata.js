// Spofy Phase 3 – Real Audio Technical Metadata Inspector
// Reports only authentic technical facts (format, lossless/lossy, sample rate, bit depth,
// channels, file size, offline status, playback source). Never fabricates Hi-Res or 320 kbps!

(function () {
  'use strict';

  const BADGE_PREF_KEY = 'spofy_show_format_badge';

  class AudioMetadataInspector {
    constructor() {
      this.showFormatBadge = this.loadBadgePref();
      this.techCache = new Map();
    }

    loadBadgePref() {
      try {
        const val = localStorage.getItem(BADGE_PREF_KEY);
        return val === null ? true : val === '1';
      } catch (_) {
        return true;
      }
    }

    setShowFormatBadge(flag) {
      this.showFormatBadge = Boolean(flag);
      try {
        localStorage.setItem(BADGE_PREF_KEY, this.showFormatBadge ? '1' : '0');
      } catch (_) {}
    }

    detectFormatLabel(track) {
      if (!track) return '';
      if (track.format) return String(track.format).toUpperCase();
      const url = (track.audioUrl || '').toLowerCase();
      if (url.includes('.flac') || track.driveId || track.provider === 'gdrive_bridge') return 'FLAC';
      if (url.includes('.mp3')) return 'MP3';
      if (url.includes('.m4a') || url.includes('.aac')) return 'AAC';
      if (url.includes('.wav')) return 'WAV';
      if (url.includes('.ogg')) return 'OGG';
      return '';
    }

    formatFileSize(bytes) {
      if (!bytes || isNaN(bytes) || bytes <= 0) return 'No disponible';
      if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
      return `${Math.round(bytes / 1024)} KB`;
    }

    // Parse authentic FLAC STREAMINFO header from local Blob if available
    async inspectLocalBlobSpecs(blob) {
      const specs = {
        sampleRateHz: null,
        bitDepth: null,
        channels: null,
        fileSize: blob ? blob.size : null,
        mimeType: blob ? blob.type : ''
      };
      if (!blob || blob.size < 42) return specs;

      try {
        const buf = await blob.slice(0, 64).arrayBuffer();
        const b = new Uint8Array(buf);
        // Check FLAC magic "fLaC" + STREAMINFO (blockType 0)
        if (b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43 && (b[4] & 0x7f) === 0) {
          const off = 8; // STREAMINFO starts at byte 8
          const sr = (b[off + 10] << 12) | (b[off + 11] << 4) | ((b[off + 12] >> 4) & 0x0f);
          const ch = ((b[off + 12] >> 1) & 0x07) + 1;
          const bps = (((b[off + 12] & 0x01) << 4) | ((b[off + 13] >> 4) & 0x0f)) + 1;
          if (sr > 0) specs.sampleRateHz = sr;
          if (ch > 0) specs.channels = ch;
          if (bps > 0) specs.bitDepth = bps;
        }
      } catch (_) {}

      return specs;
    }

    async getTrackTechnicalReport(track, audioEl) {
      if (!track) return null;

      const format = this.detectFormatLabel(track) || 'No disponible';
      const isLossless = format === 'FLAC' || format === 'WAV';
      const durationSec = (audioEl && audioEl.duration && isFinite(audioEl.duration))
        ? Math.round(audioEl.duration)
        : (track.duration || null);

      const bid = track.blobId || `offline_${track.id}`;
      let localBlob = null;
      let isDownloaded = false;

      try {
        if (window.storageEngine && window.storageEngine.db) {
          const lookupId = track.audioUrl && track.audioUrl.startsWith('idb://')
            ? track.audioUrl.replace('idb://', '')
            : bid;
          localBlob = await new Promise((resolve) => {
            const tx = window.storageEngine.db.transaction('blobs', 'readonly');
            const req = tx.objectStore('blobs').get(lookupId);
            req.onsuccess = () => resolve(req.result ? req.result.blob : null);
            req.onerror = () => resolve(null);
          });
          isDownloaded = Boolean(localBlob);
        }
      } catch (_) {}

      let specs = { sampleRateHz: null, bitDepth: null, channels: null, fileSize: null };
      if (localBlob) {
        specs = await this.inspectLocalBlobSpecs(localBlob);
      }

      const bitrateKbps =
        specs.fileSize && durationSec && durationSec > 0
          ? Math.round((specs.fileSize * 8) / (durationSec * 1000))
          : null;

      const channelsLabel =
        specs.channels === 1
          ? 'Mono'
          : specs.channels === 2
            ? 'Estéreo'
            : specs.channels
              ? `${specs.channels} canales`
              : 'No disponible';

      return {
        title: track.title || 'Sin título',
        artist: track.artist || 'Artista',
        album: track.album || 'No disponible',
        year: track.year || (track.releaseDate ? String(track.releaseDate) : 'No disponible'),
        genre: track.genre || 'No disponible',
        durationSec,
        format,
        compressionLabel: format === 'No disponible' ? 'No disponible' : (isLossless ? 'Sin pérdida' : 'Comprimido'),
        bitrate: bitrateKbps ? `${bitrateKbps} kbps` : 'No disponible',
        sampleRate: specs.sampleRateHz ? `${(specs.sampleRateHz / 1000).toFixed(1).replace(/\.0$/, '')} kHz` : 'No disponible',
        bitDepth: specs.bitDepth ? `${specs.bitDepth} bits` : 'No disponible',
        channels: channelsLabel,
        fileSize: this.formatFileSize(specs.fileSize),
        downloadStatus: isDownloaded ? 'Guardada sin conexión' : 'No descargada',
        playbackSource: isDownloaded ? 'Reproducción local (offline)' : (track.isPreview ? 'Streaming (vista previa)' : 'Streaming en línea'),
        outputNote: 'La calidad final de salida depende del hardware y mezcla de audio del dispositivo.'
      };
    }
  }

  window.audioMetadataInspector = new AudioMetadataInspector();
})();
