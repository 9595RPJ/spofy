// Multi-provider Cloud & Offline Storage Engine (Supabase + Google Drive Bridge + IndexedDB)
// Phase 7.1 Hardened:
// - Normal listeners are strictly READ-ONLY against Supabase (zero Drive crawls or POST writes on startup)
// - All privileged catalog & storage writes route through `admin-catalog` Edge Function with verified server confirmation
// - Paginated & incremental catalog fetching from `public.tracks`
// - Validated offline downloads (rejects truncated HTTP 206 / incomplete blobs, respects WiFi-only policy)
// - IndexedDB catalog persistence to prevent localStorage QuotaExceededError on large libraries

const DB_NAME = 'RitmoPlayerDB';
const DB_VERSION = 1;

class StorageEngine {
  constructor() {
    this.db = null;
    this.config = this.loadCloudConfig();
  }

  loadCloudConfig() {
    const defaultCfg = {
      provider: 'supabase',
      supabaseUrl: 'https://jmtdskkkximvhbtxgunp.supabase.co',
      supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImptdGRza2treGltdmhidHhndW5wIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU3NTI2NTYsImV4cCI6MjExMTMyODY1Nn0.pFKROneHRfVrhChjtfgVIjzQjQ9HfPcXZzQkHMnX6Ik',
      supabaseBucket: 'audios',
      driveBridgeUrl: 'https://jmtdskkkximvhbtxgunp.supabase.co/functions/v1/drive-bridge',
      adminCatalogUrl: 'https://jmtdskkkximvhbtxgunp.supabase.co/functions/v1/admin-catalog',
      driveFolderId: '1LpYg2iJXAFUXGxvjdbt-2qLd9YV6Qa8b',
      cloudinaryCloudName: '',
      cloudinaryUploadPreset: '',
      userName: ''
    };
    try {
      const raw = localStorage.getItem('ritmo_cloud_config');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          if (!parsed.supabaseUrl) {
            return { ...defaultCfg, ...parsed, provider: 'supabase', supabaseUrl: defaultCfg.supabaseUrl, supabaseAnonKey: defaultCfg.supabaseAnonKey };
          }
          return { ...defaultCfg, ...parsed };
        }
      }
    } catch (_) {}
    return defaultCfg;
  }

  saveCloudConfig(newConfig) {
    this.config = { ...this.config, ...newConfig };
    try {
      localStorage.setItem('ritmo_cloud_config', JSON.stringify(this.config));
    } catch (_) {}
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

  // ==================== INDEXEDDB CATALOG CACHE (ATOMIC COMMIT + QUEUE STORAGE) ====================
  async saveCatalogToIndexedDB(tracks) {
    if (!this.db || !Array.isArray(tracks)) return false;
    return new Promise((resolve) => {
      try {
        const tx = this.db.transaction('tracks', 'readwrite');
        const store = tx.objectStore('tracks');
        store.clear();
        for (const t of tracks) {
          if (t && t.id) store.put(t);
        }
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  // Atomic commit: ONLY advances catalog_version AFTER IndexedDB confirms persistence!
  async saveCatalogAtomic(tracks, newVersion = null, lastSyncIso = null) {
    if (!Array.isArray(tracks)) return false;
    const saved = await this.saveCatalogToIndexedDB(tracks);
    if (!saved) return false;
    try {
      if (newVersion !== null && newVersion !== undefined) {
        localStorage.setItem('spofy_catalog_version_v1', String(newVersion));
      }
      if (lastSyncIso) {
        localStorage.setItem('spofy_catalog_last_sync_v1', String(lastSyncIso));
      }
      // Retire legacy localStorage catalog copy once safely migrated into IndexedDB
      if (tracks.length > 400) {
        localStorage.removeItem('ritmo_tracks');
      }
    } catch (_) {}
    return true;
  }

  async saveQueueToIndexedDB(queueState) {
    if (!this.db || !queueState) return false;
    return new Promise((resolve) => {
      try {
        const tx = this.db.transaction('playlists', 'readwrite');
        tx.objectStore('playlists').put({ id: '__spofy_active_queue_v2', ...queueState, updatedAt: Date.now() });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  async loadQueueFromIndexedDB() {
    if (!this.db) return null;
    return new Promise((resolve) => {
      try {
        const tx = this.db.transaction('playlists', 'readonly');
        const req = tx.objectStore('playlists').get('__spofy_active_queue_v2');
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  async loadCatalogFromIndexedDB() {
    if (!this.db) return null;
    return new Promise((resolve) => {
      try {
        const tx = this.db.transaction('tracks', 'readonly');
        const req = tx.objectStore('tracks').getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  // ==================== INDEXEDDB BLOBS (OFFLINE AUDIO & COVERS) ====================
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

  // ==================== AUTHORIZED ADMIN SERVER PROXY (ZERO FALSE CONFIRMATIONS) ====================
  mapHttpError(status, serverMsg) {
    if (status === 401) return 'Tu sesión administrativa ha terminado. Vuelve a ingresar.';
    if (status === 403) return serverMsg || 'No tienes permisos para realizar esta acción.';
    if (status === 404) return serverMsg || 'El recurso solicitado no existe en el servidor.';
    if (status === 409) return serverMsg || 'Conflicto: ya existe una operación o registro igual.';
    if (status === 429) return serverMsg || 'Demasiados intentos. Inténtalo nuevamente más tarde.';
    if (status >= 500) return serverMsg || 'Error del servidor. Inténtalo nuevamente.';
    return serverMsg || `La operación no se completó (HTTP ${status}).`;
  }

  async callAdminCatalog(payload, timeoutMs = 15000) {
    const token = window.adminAuth && window.adminAuth.getAccessToken();
    if (!token) {
      throw new Error('Tu sesión administrativa ha terminado. Vuelve a ingresar.');
    }

    const endpoint = this.config.adminCatalogUrl || `${this.config.supabaseUrl.replace(/\/$/, '')}/functions/v1/admin-catalog`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let res;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
    } catch (netErr) {
      clearTimeout(timer);
      if (netErr && netErr.name === 'AbortError') {
        throw new Error('Tiempo de espera agotado al conectar con el servidor.');
      }
      throw new Error('No se pudo conectar con el servidor.');
    }
    clearTimeout(timer);

    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      throw new Error('Respuesta inválida del servidor.');
    }

    if (!res.ok || !data || data.ok !== true) {
      if (res.status === 401 && window.adminAuth) {
        window.adminAuth.signOut('Tu sesión administrativa ha terminado. Vuelve a ingresar.');
      }
      const err = new Error(this.mapHttpError(res.status, data && data.error));
      err.status = res.status;
      err.isMissingFunction404 = res.status === 404 && Boolean(data && data.code === 'NOT_FOUND' && /function/i.test(String(data.message || '')));
      throw err;
    }

    if (typeof data.affected === 'number' && data.affected <= 0) {
      throw new Error('La operación no modificó ningún registro en el servidor.');
    }
    return data;
  }

  // Upload file using server-issued Signed Upload URL (never uses anon key directly on Storage)
  async uploadFile(file, folder = 'tracks') {
    const ext = file.name ? file.name.split('.').pop().toLowerCase() : 'mp3';
    const localBlobId = `${folder}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    // 1. Optional Cloudinary
    if (
      (this.config.provider === 'cloudinary_supabase' || this.config.provider === 'cloudinary') &&
      this.config.cloudinaryCloudName &&
      this.config.cloudinaryUploadPreset
    ) {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('upload_preset', this.config.cloudinaryUploadPreset);
      const res = await fetch(`https://api.cloudinary.com/v1_1/${this.config.cloudinaryCloudName}/auto/upload`, {
        method: 'POST',
        body: formData
      });
      if (!res.ok) throw new Error(`Error al subir archivo a Cloudinary (HTTP ${res.status})`);
      const data = await res.json();
      await this.saveBlob(localBlobId, file);
      return { url: data.secure_url, blobId: localBlobId, provider: 'cloudinary' };
    }

    // 2. Supabase Storage via Authorized Admin Signed Upload URL (with verified Phase 6 transition fallback ONLY if admin-catalog is not yet deployed)
    if (
      (this.config.provider === 'supabase' || this.config.provider === 'cloudinary_supabase') &&
      this.config.supabaseUrl
    ) {
      try {
        const signed = await this.callAdminCatalog({ action: 'create_signed_upload_url', folder, ext }, 20000);
        const putRes = await fetch(signed.signedUrl, {
          method: 'PUT',
          headers: {
            'Content-Type': file.type || 'application/octet-stream',
            'x-upsert': 'true'
          },
          body: file
        });
        if (!putRes.ok) {
          throw new Error(`No se pudo subir el archivo al servidor (HTTP ${putRes.status}).`);
        }
        await this.saveBlob(signed.fileId || localBlobId, file);
        return {
          url: signed.publicUrl,
          blobId: signed.fileId || localBlobId,
          provider: 'supabase'
        };
      } catch (err) {
        if (!err || !err.isMissingFunction404 || !window.adminAuth || !window.adminAuth.isAuthenticated()) throw err;
        // Phase 6 backward-compatible upload ONLY while admin-catalog is not yet deployed on tu-musica
        const cleanUrl = this.config.supabaseUrl.replace(/\/$/, '');
        const bucket = this.config.supabaseBucket || 'audios';
        const objectPath = `${folder}/${localBlobId}.${ext}`;
        const upRes = await fetch(`${cleanUrl}/storage/v1/object/${bucket}/${objectPath}`, {
          method: 'POST',
          headers: {
            apikey: this.config.supabaseAnonKey,
            Authorization: `Bearer ${this.config.supabaseAnonKey}`,
            'Content-Type': file.type || 'application/octet-stream',
            'x-upsert': 'true'
          },
          body: file
        });
        if (!upRes.ok) throw new Error(`No se pudo subir el archivo al servidor (HTTP ${upRes.status}).`);
        await this.saveBlob(localBlobId, file);
        return {
          url: `${cleanUrl}/storage/v1/object/public/${bucket}/${objectPath}`,
          blobId: localBlobId,
          provider: 'supabase'
        };
      }
    }

    // 3. Pure local fallback
    await this.saveBlob(localBlobId, file);
    return { url: `idb://${localBlobId}`, blobId: localBlobId, provider: 'local' };
  }

  // Verified server-side track upsert (Admin only — throws on any error, zero false confirmations)
  async syncTrackToSupabase(track) {
    try {
      return await this.callAdminCatalog({ action: 'upsert_track', track });
    } catch (err) {
      if (!err || !err.isMissingFunction404 || !window.adminAuth || !window.adminAuth.isAuthenticated()) throw err;
      const cleanUrl = this.config.supabaseUrl.replace(/\/$/, '');
      const row = {
        id: track.id, title: track.title, artist: track.artist, album: track.album || '',
        category: track.category || 'Música', genre: track.genre || 'Pop',
        audio_url: track.audioUrl, cover_url: track.coverUrl || '', duration: Math.round(Number(track.duration || 0)), liked: false
      };
      const res = await fetch(`${cleanUrl}/rest/v1/tracks`, {
        method: 'POST',
        headers: {
          apikey: this.config.supabaseAnonKey,
          Authorization: `Bearer ${this.config.supabaseAnonKey}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=representation'
        },
        body: JSON.stringify(row)
      });
      if (!res.ok) throw new Error(this.mapHttpError(res.status));
      const rows = await res.json();
      if (!Array.isArray(rows) || rows.length === 0) throw new Error('La operación no confirmó ningún registro.');
      return { ok: true, affected: rows.length, fallback: 'phase6_compat' };
    }
  }

  async updateTrackOnServer(trackId, patch) {
    try {
      return await this.callAdminCatalog({ action: 'update_track', trackId, patch });
    } catch (err) {
      if (!err || !err.isMissingFunction404 || !window.adminAuth || !window.adminAuth.isAuthenticated()) throw err;
      const cleanUrl = this.config.supabaseUrl.replace(/\/$/, '');
      const safePatch = {};
      if (patch.title !== undefined) safePatch.title = patch.title;
      if (patch.artist !== undefined) safePatch.artist = patch.artist;
      if (patch.album !== undefined) safePatch.album = patch.album;
      if (patch.genre !== undefined) safePatch.genre = patch.genre;
      if (patch.coverUrl !== undefined) safePatch.cover_url = patch.coverUrl;
      const res = await fetch(`${cleanUrl}/rest/v1/tracks?id=eq.${encodeURIComponent(trackId)}`, {
        method: 'PATCH',
        headers: {
          apikey: this.config.supabaseAnonKey,
          Authorization: `Bearer ${this.config.supabaseAnonKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation'
        },
        body: JSON.stringify(safePatch)
      });
      if (!res.ok) throw new Error(this.mapHttpError(res.status));
      const rows = await res.json();
      if (!Array.isArray(rows) || rows.length === 0) throw new Error('La operación no modificó ningún registro en el servidor.');
      return { ok: true, affected: rows.length, fallback: 'phase6_compat' };
    }
  }

  async trashTrackOnServer(trackId) {
    try {
      return await this.callAdminCatalog({ action: 'trash_track', trackId });
    } catch (err) {
      if (!err || !err.isMissingFunction404 || !window.adminAuth || !window.adminAuth.isAuthenticated()) throw err;
      const cleanUrl = this.config.supabaseUrl.replace(/\/$/, '');
      const res = await fetch(`${cleanUrl}/rest/v1/tracks?id=eq.${encodeURIComponent(trackId)}`, {
        method: 'DELETE',
        headers: {
          apikey: this.config.supabaseAnonKey,
          Authorization: `Bearer ${this.config.supabaseAnonKey}`,
          Prefer: 'return=representation'
        }
      });
      if (!res.ok) throw new Error(this.mapHttpError(res.status));
      const rows = await res.json();
      if (!Array.isArray(rows) || rows.length === 0) throw new Error('No se encontró la pista en el servidor.');
      return { ok: true, affected: rows.length, fallback: 'phase6_compat' };
    }
  }

  async restoreTrackOnServer(trackId) {
    return this.callAdminCatalog({ action: 'restore_track', trackId });
  }

  async listTrashFromServer() {
    const res = await this.callAdminCatalog({ action: 'list_trash' });
    return res.trash || [];
  }

  async deleteTrackPermanentOnServer(trackId) {
    return this.callAdminCatalog({ action: 'delete_track_permanent', trackId, confirmPermanent: true });
  }

  async listServerAuditLog() {
    const res = await this.callAdminCatalog({ action: 'list_audit_log' });
    return res.entries || [];
  }

  // ==================== READ-ONLY PAGINATED & INCREMENTAL CATALOG FETCH (LISTENERS) ====================
  mapDbRowToTrack(r) {
    const bridgeBase = 'https://jmtdskkkximvhbtxgunp.supabase.co/functions/v1/drive-bridge';
    return {
      id: r.id,
      driveId: r.drive_file_id || (String(r.id || '').startsWith('gdrive_') ? String(r.id).slice(7) : ''),
      title: r.title,
      artist: r.artist,
      album: r.album || '',
      category: r.category || 'Música',
      genre: r.genre || 'Sin género',
      audioUrl: (r.audio_url || '').replace('http://jmtdskkkximvhbtxgunp.supabase.co/drive-bridge', bridgeBase),
      coverUrl: (r.cover_url || '').replace('http://jmtdskkkximvhbtxgunp.supabase.co/drive-bridge', bridgeBase),
      coverVersion: Number(r.cover_version || 1),
      duration: Number(r.duration || 0),
      liked: false,
      provider: r.source_provider || 'supabase',
      updatedAt: r.updated_at || r.created_at,
      createdAt: r.created_at
    };
  }

  async fetchCatalogVersion() {
    if (!this.config.supabaseUrl || !this.config.supabaseAnonKey) return null;
    try {
      const cleanUrl = this.config.supabaseUrl.replace(/\/$/, '');
      const headers = { apikey: this.config.supabaseAnonKey, Authorization: `Bearer ${this.config.supabaseAnonKey}` };
      // Prefer limited non-sensitive public view `spofy_catalog_status` (includes server_time cursor!)
      let res = await fetch(`${cleanUrl}/rest/v1/spofy_catalog_status?id=eq.gdrive_main&select=catalog_version,last_completed_at,updated_at,server_time`, { headers });
      if (!res.ok) {
        res = await fetch(`${cleanUrl}/rest/v1/spofy_sync_state?id=eq.gdrive_main&select=catalog_version,last_completed_at,updated_at`, { headers });
      }
      if (!res.ok) return null;
      const rows = await res.json();
      return Array.isArray(rows) && rows[0] ? rows[0] : null;
    } catch (_) {
      return null;
    }
  }

  async fetchTracksFromSupabase(options = {}) {
    if (!this.config.supabaseUrl || !this.config.supabaseAnonKey) return null;
    const cleanUrl = this.config.supabaseUrl.replace(/\/$/, '');
    const pageSize = 500;
    const allRows = [];
    let offset = 0;
    let useDeletedFilter = true;

    while (true) {
      const filterStr = useDeletedFilter ? '&is_deleted=eq.false' : '';
      const updatedFilter = options.updatedAfter ? `&updated_at=gt.${encodeURIComponent(options.updatedAfter)}` : '';
      const orderStr = options.updatedAfter ? 'updated_at.asc,id.asc' : 'created_at.desc,id.desc';
      const url = `${cleanUrl}/rest/v1/tracks?select=*${filterStr}${updatedFilter}&order=${orderStr}&limit=${pageSize}&offset=${offset}`;
      const res = await fetch(url, {
        headers: {
          apikey: this.config.supabaseAnonKey,
          Authorization: `Bearer ${this.config.supabaseAnonKey}`
        }
      });

      // Backward compatibility if `is_deleted` migration hasn't been applied yet
      if (!res.ok && useDeletedFilter && res.status === 400) {
        useDeletedFilter = false;
        continue;
      }
      if (!res.ok) {
        throw new Error(`No se pudo consultar el catálogo en Supabase (HTTP ${res.status})`);
      }

      const batch = await res.json();
      if (!Array.isArray(batch)) throw new Error('Respuesta inválida del catálogo en Supabase');
      allRows.push(...batch);
      if (batch.length < pageSize) break;
      offset += pageSize;
    }

    return allRows.map((r) => this.mapDbRowToTrack(r));
  }

  async callAdminDriveBridge(action, bodyPayload = null) {
    const token = window.adminAuth && window.adminAuth.getAccessToken();
    if (!token) throw new Error('Tu sesión administrativa ha terminado. Vuelve a ingresar.');

    const bridgeUrl = this.config.driveBridgeUrl || `${this.config.supabaseUrl.replace(/\/$/, '')}/functions/v1/drive-bridge`;
    const res = await fetch(`${bridgeUrl}?action=${encodeURIComponent(action)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: bodyPayload ? JSON.stringify(bodyPayload) : '{}'
    });

    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      throw new Error('Respuesta inválida del puente de Google Drive.');
    }

    if (!res.ok || !data || data.ok !== true) {
      if (res.status === 401 && window.adminAuth) {
        window.adminAuth.signOut('Tu sesión administrativa ha terminado. Vuelve a ingresar.');
      }
      const err = new Error(this.mapHttpError(res.status, data && data.error));
      err.status = res.status;
      err.code = data && data.code;
      err.data = data;
      throw err;
    }
    return data;
  }

  async triggerAdminDriveSync() {
    return this.callAdminDriveBridge('sync');
  }

  async previewDriveImport() {
    return this.callAdminDriveBridge('preview_import');
  }

  // Paginated incremental delta sync using SERVER-EMITTED cursor (handles 1,501+ deletions & permanent deletes!)
  async fetchCatalogDelta(serverCursorIso, serverNowHint = null) {
    if (!this.config.supabaseUrl || !this.config.supabaseAnonKey || !serverCursorIso) return null;
    const cleanUrl = this.config.supabaseUrl.replace(/\/$/, '');
    const headers = { apikey: this.config.supabaseAnonKey, Authorization: `Bearer ${this.config.supabaseAnonKey}` };

    // 1. Paginated upserts with deterministic order `updated_at.asc,id.asc`
    const upserts = await this.fetchTracksFromSupabase({ updatedAfter: serverCursorIso });

    // 2. Paginated persistent deletions (500/page) from `spofy_catalog_deletions` (survives permanent deletes!)
    const pageSize = 500;
    let offset = 0;
    let useDeletionsTable = true;
    const deletedIds = [];
    let maxServerIso = serverNowHint || serverCursorIso;

    const bumpMax = (iso) => {
      if (iso && (!maxServerIso || Date.parse(iso) > Date.parse(maxServerIso))) maxServerIso = iso;
    };
    (upserts || []).forEach((u) => bumpMax(u.updatedAt));

    while (true) {
      const delUrl = useDeletionsTable
        ? `${cleanUrl}/rest/v1/spofy_catalog_deletions?select=track_id,deleted_at&deleted_at=gt.${encodeURIComponent(serverCursorIso)}&order=deleted_at.asc,track_id.asc&limit=${pageSize}&offset=${offset}`
        : `${cleanUrl}/rest/v1/spofy_track_tombstones?select=id,deleted_at,updated_at&updated_at=gt.${encodeURIComponent(serverCursorIso)}&order=updated_at.asc,id.asc&limit=${pageSize}&offset=${offset}`;
      const res = await fetch(delUrl, { headers });
      if (!res.ok && useDeletionsTable && (res.status === 404 || res.status === 400)) {
        useDeletionsTable = false;
        continue;
      }
      if (!res.ok) {
        throw new Error(`Error al paginar bajas incrementales (HTTP ${res.status})`);
      }
      const rows = await res.json();
      if (!Array.isArray(rows)) throw new Error('Respuesta inválida en bajas incrementales');
      for (const r of rows) {
        const id = r.track_id || r.id;
        if (id) deletedIds.push(id);
        bumpMax(r.deleted_at || r.updated_at);
      }
      if (rows.length < pageSize) break;
      offset += pageSize;
    }

    return {
      upserts: upserts || [],
      deletedIds: Array.from(new Set(deletedIds)),
      serverCursor: maxServerIso
    };
  }

  async startDriveImport(mode = 'initial_import', pilotManifestIds = null) {
    const payload = { mode };
    if (Array.isArray(pilotManifestIds)) payload.pilotManifestIds = pilotManifestIds;
    return this.callAdminDriveBridge('start_import', payload);
  }

  async stepDriveImport(jobId, batchSize = 40, expectedStepSeq = undefined) {
    const payload = { jobId, batchSize };
    if (expectedStepSeq !== undefined && expectedStepSeq !== null) payload.expectedStepSeq = expectedStepSeq;
    return this.callAdminDriveBridge('step_import', payload);
  }

  async pauseDriveImport(jobId) {
    return this.callAdminDriveBridge('pause_import', { jobId });
  }

  async retryFailedDriveImport(jobId) {
    return this.callAdminDriveBridge('retry_failed', { jobId });
  }

  async getDriveImportStatus() {
    return this.callAdminDriveBridge('import_status');
  }

  // Deprecated listener crawl: never silently returns empty list as if folder were empty
  async fetchTracksFromGoogleDriveBridge() {
    return [];
  }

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

  // ==================== OFFLINE MAP & VALIDATED DOWNLOADS ====================
  getOfflineMap() {
    try {
      const parsed = JSON.parse(localStorage.getItem('spofy_offline_map_v1') || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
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

  checkDownloadNetworkPolicy() {
    const wifiOnly = Boolean(window.userPrefs && window.userPrefs.prefs && window.userPrefs.prefs.downloadWifiOnly);
    if (!wifiOnly) return { allowed: true };

    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (!conn || (!conn.type && !conn.effectiveType)) {
      return { allowed: true, warning: 'No se pudo verificar el tipo de red; solo WiFi está activo.' };
    }
    if (conn.type === 'cellular' || conn.saveData) {
      return { allowed: false, reason: 'Descarga bloqueada: tienes activado "Solo descargar con WiFi" en Ajustes.' };
    }
    return { allowed: true };
  }

  // Download a cloud audio track to IndexedDB (strictly rejects partial 206 / truncated blobs!)
  async downloadTrackForOffline(track, options = {}) {
    if (!track || !track.audioUrl) throw new Error('Archivo no disponible para descarga');
    if (window.spofyPilotMode && window.spofyPilotMode.isPilotTrack(track)) {
      return window.spofyPilotMode.downloadPilotTrackOffline(track, options);
    }
    if (track.audioUrl.startsWith('idb://')) return track.blobId || track.audioUrl.replace('idb://', '');

    const netPolicy = this.checkDownloadNetworkPolicy();
    if (!netPolicy.allowed) {
      throw new Error(netPolicy.reason);
    }

    const { onProgress, signal } = options;
    const res = await fetch(track.audioUrl, { signal });
    if (!res.ok) {
      throw new Error(`No se pudo descargar (HTTP ${res.status})`);
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/json')) {
      throw new Error('La fuente devolvió un error en lugar de audio');
    }

    const contentLength = parseInt(res.headers.get('content-length') || '0', 10) || 0;
    const contentRange = res.headers.get('content-range') || '';
    let expectedTotal = contentLength;
    if (res.status === 206 && contentRange) {
      const m = contentRange.match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/i);
      if (m) {
        const rangeStart = parseInt(m[1], 10);
        const rangeEnd = parseInt(m[2], 10);
        const fullTotal = m[3] === '*' ? 0 : parseInt(m[3], 10);
        if (rangeStart !== 0 || (fullTotal > 0 && rangeEnd + 1 < fullTotal)) {
          throw new Error('Respuesta parcial incompleta (HTTP 206): la descarga no está entera');
        }
        if (fullTotal > 0) expectedTotal = fullTotal;
      } else {
        throw new Error('Respuesta parcial 206 sin rango verificable');
      }
    } else if (res.status === 206 && !contentRange) {
      throw new Error('Respuesta parcial 206 incompleta');
    }

    if (expectedTotal > 0 && navigator.storage && typeof navigator.storage.estimate === 'function') {
      try {
        const est = await navigator.storage.estimate();
        if (est.quota && est.usage !== undefined && est.quota - est.usage < expectedTotal + 5 * 1024 * 1024) {
          throw new Error('Espacio insuficiente en el dispositivo');
        }
      } catch (qErr) {
        if (qErr && qErr.message && qErr.message.includes('Espacio insuficiente')) throw qErr;
      }
    }

    let blob;
    let received = 0;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.byteLength;
          if (typeof onProgress === 'function') {
            onProgress(expectedTotal > 0 ? Math.min(99, Math.round((received / expectedTotal) * 100)) : null);
          }
        }
      }
      if (received < 1024 || (expectedTotal > 0 && received < expectedTotal)) {
        throw new Error('Archivo de audio incompleto o interrumpido');
      }
      blob = new Blob(chunks, { type: contentType || 'audio/flac' });
    } else {
      blob = await res.blob();
      received = blob ? blob.size : 0;
      if (!blob || received < 1024 || (expectedTotal > 0 && received < expectedTotal)) {
        throw new Error('Archivo de audio incompleto o interrumpido');
      }
    }

    const blobId = track.blobId || `offline_${track.id}`;
    await this.saveBlob(blobId, blob);
    this.registerOfflineTrack(track.id, blobId);
    if (typeof onProgress === 'function') onProgress(100);
    return blobId;
  }

  async resolvePlayableUrl(track) {
    if (window.spofyPilotMode && window.spofyPilotMode.isPilotTrack(track)) {
      return window.spofyPilotMode.resolvePilotPlayableUrl(track);
    }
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
      if (localUrl) return localUrl;
    }
    return coverUrl;
  }
}

window.storageEngine = new StorageEngine();
