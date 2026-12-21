// Multi-provider Cloud & Offline Storage Engine (Supabase + Cloudinary + IndexedDB)
// Allows starting locally or on Supabase, and migrating or switching storage providers anytime.

const DB_NAME = 'RitmoPlayerDB';
const DB_VERSION = 1;

class StorageEngine {
  constructor() {
    this.db = null;
    this.config = this.loadCloudConfig();
  }

  loadCloudConfig() {
    const defaultCfg = {
      provider: 'supabase', // 'local' | 'supabase' | 'cloudinary_supabase'
      supabaseUrl: 'https://jmtdskkkximvhbtxgunp.supabase.co',
      supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImptdGRza2treGltdmhidHhndW5wIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU3NTI2NTYsImV4cCI6MjExMTMyODY1Nn0.pFKROneHRfVrhChjtfgVIjzQjQ9HfPcXZzQkHMnX6Ik',
      supabaseBucket: 'audios',
      driveBridgeUrl: 'https://jmtdskkkximvhbtxgunp.supabase.co/functions/v1/drive-bridge',
      driveFolderId: '1LpYg2iJXAFUXGxvjdbt-2qLd9YV6Qa8b',
      cloudinaryCloudName: '',
      cloudinaryUploadPreset: '',
      userName: ''
    };
    const raw = localStorage.getItem('ritmo_cloud_config');
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (!parsed.supabaseUrl) {
          return { ...defaultCfg, ...parsed, provider: 'supabase', supabaseUrl: defaultCfg.supabaseUrl, supabaseAnonKey: defaultCfg.supabaseAnonKey };
        }
        return { ...defaultCfg, ...parsed };
      } catch (e) {}
    }
    return defaultCfg;
  }

  saveCloudConfig(newConfig) {
    this.config = { ...this.config, ...newConfig };
    localStorage.setItem('ritmo_cloud_config', JSON.stringify(this.config));
    return this.config;
  }

  async init() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('blobs')) {
          db.createObjectStore('blobs', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('tracks')) {
          db.createObjectStore('tracks', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('playlists')) {
          db.createObjectStore('playlists', { keyPath: 'id' });
        }
      };
      req.onsuccess = (e) => {
        this.db = e.target.result;
        resolve();
      };
      req.onerror = (e) => reject(e.target.error);
    });
  }

  // Save a raw binary Blob in IndexedDB (for offline cache or local uploads)
  async saveBlob(id, blob) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction('blobs', 'readwrite');
      tx.objectStore('blobs').put({ id, blob, updatedAt: Date.now() });
      tx.oncomplete = () => resolve(id);
      tx.onerror = (e) => reject(e.target.error);
    });
  }

  async getBlobUrl(id) {
    return new Promise((resolve) => {
      const tx = this.db.transaction('blobs', 'readonly');
      const req = tx.objectStore('blobs').get(id);
      req.onsuccess = () => {
        if (req.result && req.result.blob) {
          resolve(URL.createObjectURL(req.result.blob));
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    });
  }

  async hasBlob(id) {
    return new Promise((resolve) => {
      const tx = this.db.transaction('blobs', 'readonly');
      const req = tx.objectStore('blobs').getKey(id);
      req.onsuccess = () => resolve(Boolean(req.result));
      req.onerror = () => resolve(false);
    });
  }

  async deleteBlob(id) {
    return new Promise((resolve) => {
      const tx = this.db.transaction('blobs', 'readwrite');
      tx.objectStore('blobs').delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  }

  async getOfflineStorageStats() {
    if (!this.db) return { count: 0, totalBytes: 0 };
    return new Promise((resolve) => {
      let count = 0;
      let totalBytes = 0;
      const tx = this.db.transaction('blobs', 'readonly');
      const req = tx.objectStore('blobs').openCursor();
      req.onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor) {
          count++;
          if (cursor.value && cursor.value.blob && cursor.value.blob.size) {
            totalBytes += cursor.value.blob.size;
          }
          cursor.continue();
        } else {
          resolve({ count, totalBytes });
        }
      };
      req.onerror = () => resolve({ count: 0, totalBytes: 0 });
    });
  }

  // Upload file to active Cloud Provider (Supabase Storage or Cloudinary) + optional local cache
  async uploadFile(file, folder = 'tracks') {
    const fileId = `${folder}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const ext = file.name ? file.name.split('.').pop() : 'mp3';
    const fileName = `${fileId}.${ext}`;

    // Always store a local copy in IndexedDB so playback is instant
    await this.saveBlob(fileId, file);

    // 1. If Cloudinary is configured for media files
    if (
      (this.config.provider === 'cloudinary_supabase' || this.config.provider === 'cloudinary') &&
      this.config.cloudinaryCloudName &&
      this.config.cloudinaryUploadPreset
    ) {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('upload_preset', this.config.cloudinaryUploadPreset);
      const res = await fetch(
        `https://api.cloudinary.com/v1_1/${this.config.cloudinaryCloudName}/auto/upload`,
        { method: 'POST', body: formData }
      );
      if (!res.ok) throw new Error('Error al subir archivo a Cloudinary');
      const data = await res.json();
      return {
        url: data.secure_url,
        blobId: fileId,
        provider: 'cloudinary'
      };
    }

    // 2. If Supabase Storage is configured
    if (
      (this.config.provider === 'supabase' || this.config.provider === 'cloudinary_supabase') &&
      this.config.supabaseUrl &&
      this.config.supabaseAnonKey
    ) {
      const cleanUrl = this.config.supabaseUrl.replace(/\/$/, '');
      const bucket = this.config.supabaseBucket || 'audios';
      const uploadUrl = `${cleanUrl}/storage/v1/object/${bucket}/${fileName}`;
      const res = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          apikey: this.config.supabaseAnonKey,
          Authorization: `Bearer ${this.config.supabaseAnonKey}`,
          'Content-Type': file.type || 'application/octet-stream',
          'x-upsert': 'true'
        },
        body: file
      });
      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Error en Supabase Storage: ${errText}`);
      }
      const publicUrl = `${cleanUrl}/storage/v1/object/public/${bucket}/${fileName}`;
      return {
        url: publicUrl,
        blobId: fileId,
        provider: 'supabase'
      };
    }

    // 3. Fallback: 100% Local IndexedDB storage (works immediately without keys)
    return {
      url: `idb://${fileId}`,
      blobId: fileId,
      provider: 'local'
    };
  }

  // Sync metadata with Supabase Postgres REST API if configured
  async syncTrackToSupabase(track) {
    if (!this.config.supabaseUrl || !this.config.supabaseAnonKey) return;
    try {
      const cleanUrl = this.config.supabaseUrl.replace(/\/$/, '');
      const authToken = (window.adminAuth && window.adminAuth.getAccessToken()) || this.config.supabaseAnonKey;
      await fetch(`${cleanUrl}/rest/v1/tracks`, {
        method: 'POST',
        headers: {
          apikey: this.config.supabaseAnonKey,
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates'
        },
        body: JSON.stringify({
          id: track.id,
          title: track.title,
          artist: track.artist,
          album: track.album || '',
          category: track.category || 'Música',
          genre: track.genre || 'Rock',
          audio_url: track.audioUrl,
          cover_url: track.coverUrl,
          duration: track.duration || 0,
          liked: Boolean(track.liked),
          created_at: track.createdAt || new Date().toISOString()
        })
      });
    } catch (e) {
      console.warn('Supabase track sync skipped:', e.message);
    }
  }

  async fetchTracksFromSupabase() {
    if (!this.config.supabaseUrl || !this.config.supabaseAnonKey) return null;
    const cleanUrl = this.config.supabaseUrl.replace(/\/$/, '');
    const res = await fetch(`${cleanUrl}/rest/v1/tracks?select=*&order=created_at.desc`, {
      headers: {
        apikey: this.config.supabaseAnonKey,
        Authorization: `Bearer ${this.config.supabaseAnonKey}`
      }
    });
    if (!res.ok) throw new Error('No se pudo conectar a la tabla tracks de Supabase');
    const rows = await res.json();
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      artist: r.artist,
      album: r.album,
      category: r.category || 'Música',
      genre: r.genre || 'Rock',
      audioUrl: (r.audio_url || '').replace('http://jmtdskkkximvhbtxgunp.supabase.co/drive-bridge', 'https://jmtdskkkximvhbtxgunp.supabase.co/functions/v1/drive-bridge'),
      coverUrl: (r.cover_url || '').replace('http://jmtdskkkximvhbtxgunp.supabase.co/drive-bridge', 'https://jmtdskkkximvhbtxgunp.supabase.co/functions/v1/drive-bridge'),
      duration: r.duration || 210,
      liked: Boolean(r.liked),
      provider: 'supabase',
      createdAt: r.created_at
    }));
  }

  // Fetch and auto-sync tracks directly from the user's 1 TB Google Drive Folder via the Secure Supabase Bridge
  async fetchTracksFromGoogleDriveBridge() {
    const bridgeUrl = this.config.driveBridgeUrl || 'https://jmtdskkkximvhbtxgunp.supabase.co/functions/v1/drive-bridge';
    const folderId = this.config.driveFolderId || '1LpYg2iJXAFUXGxvjdbt-2qLd9YV6Qa8b';
    const res = await fetch(`${bridgeUrl}?action=list&folderId=${encodeURIComponent(folderId)}`);
    if (!res.ok) throw new Error('No se pudo consultar el puente de Google Drive');
    const data = await res.json();
    const driveTracks = data.tracks || [];

    // Also persist any newly discovered Drive track metadata into Supabase Postgres table
    for (const dt of driveTracks) {
      await this.syncTrackToSupabase(dt);
    }
    return driveTracks;
  }

  // Convert any pasted Google Drive file link or ID into a hidden Supabase Bridge streaming URL
  buildDriveBridgeTrackUrls(driveLinkOrId) {
    const bridgeUrl = this.config.driveBridgeUrl || 'https://jmtdskkkximvhbtxgunp.supabase.co/functions/v1/drive-bridge';
    let fileId = driveLinkOrId.trim();
    const matchD = fileId.match(/\/d\/([a-zA-Z0-9_-]{15,})/);
    const matchId = fileId.match(/[?&]id=([a-zA-Z0-9_-]{15,})/);
    if (matchD) fileId = matchD[1];
    else if (matchId) fileId = matchId[1];

    return {
      fileId,
      audioUrl: `${bridgeUrl}?action=stream&id=${encodeURIComponent(fileId)}`,
      coverUrl: `${bridgeUrl}?action=cover&id=${encodeURIComponent(fileId)}`
    };
  }

  // Persistent offline track-id -> blobId map (survives catalog syncs)
  getOfflineMap() {
    try {
      return JSON.parse(localStorage.getItem('spofy_offline_map_v1') || '{}');
    } catch (_) {
      return {};
    }
  }

  registerOfflineTrack(trackId, blobId) {
    if (!trackId || !blobId) return;
    try {
      const map = this.getOfflineMap();
      map[trackId] = blobId;
      localStorage.setItem('spofy_offline_map_v1', JSON.stringify(map));
    } catch (_) {}
  }

  unregisterOfflineTrack(trackId) {
    if (!trackId) return;
    try {
      const map = this.getOfflineMap();
      delete map[trackId];
      localStorage.setItem('spofy_offline_map_v1', JSON.stringify(map));
    } catch (_) {}
  }

  // Download a cloud audio track to IndexedDB for offline listening (validated + streaming progress + abort)
  async downloadTrackForOffline(track, options = {}) {
    if (!track || !track.audioUrl) throw new Error('Archivo no disponible para descarga');
    if (track.audioUrl.startsWith('idb://')) return track.blobId || track.audioUrl.replace('idb://', '');

    const { onProgress, signal } = options;
    const res = await fetch(track.audioUrl, { signal });
    if (!res.ok) {
      throw new Error(`No se pudo descargar (HTTP ${res.status})`);
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/json')) {
      throw new Error('La fuente devolvió un error en lugar de audio');
    }

    const totalBytes = parseInt(res.headers.get('content-length') || '0', 10) || 0;

    // Check available device storage quota if supported
    if (totalBytes > 0 && navigator.storage && typeof navigator.storage.estimate === 'function') {
      try {
        const est = await navigator.storage.estimate();
        if (est.quota && est.usage !== undefined && est.quota - est.usage < totalBytes + 5 * 1024 * 1024) {
          throw new Error('Espacio insuficiente en el dispositivo');
        }
      } catch (qErr) {
        if (qErr && qErr.message && qErr.message.includes('Espacio insuficiente')) throw qErr;
      }
    }

    let blob;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.byteLength;
          if (typeof onProgress === 'function') {
            onProgress(totalBytes > 0 ? Math.min(99, Math.round((received / totalBytes) * 100)) : null);
          }
        }
      }
      if (received < 1024) {
        throw new Error('Archivo de audio incompleto');
      }
      blob = new Blob(chunks, { type: contentType || 'audio/flac' });
    } else {
      blob = await res.blob();
      if (!blob || blob.size < 1024) {
        throw new Error('Archivo de audio incompleto');
      }
    }

    const blobId = track.blobId || `offline_${track.id}`;
    await this.saveBlob(blobId, blob);
    this.registerOfflineTrack(track.id, blobId);
    if (typeof onProgress === 'function') onProgress(100);
    return blobId;
  }

  // Resolve playable URL (prefers local cached IndexedDB blob first to save cloud bandwidth!)
  async resolvePlayableUrl(track) {
    const offlineMap = this.getOfflineMap();
    const mappedBlobId = track.blobId || offlineMap[track.id] || `offline_${track.id}`;
    if (mappedBlobId && this.db) {
      const localUrl = await this.getBlobUrl(mappedBlobId);
      if (localUrl) return localUrl;
    }
    if (track.audioUrl && track.audioUrl.startsWith('idb://')) {
      const id = track.audioUrl.replace('idb://', '');
      const localUrl = await this.getBlobUrl(id);
      if (localUrl) return localUrl;
    }
    return track.audioUrl;
  }

  async resolveCoverUrl(coverUrl) {
    if (!coverUrl) return '';
    if (coverUrl.startsWith('idb://')) {
      const id = coverUrl.replace('idb://', '');
      const localUrl = await this.getBlobUrl(id);
      return localUrl || '';
    }
    return coverUrl;
  }
}

window.storageEngine = new StorageEngine();
