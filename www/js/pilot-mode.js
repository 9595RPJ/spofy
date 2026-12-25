// Spofy 7.1.3 — Isolated 100-Track OTA Pilot Controller (Client)
//
// STRICT ISOLATION GUARANTEES:
// 1. ZERO startup network calls for normal listeners.
// 2. Entry ("Piloto de 100 canciones") is ONLY mounted inside Administración → Sincronización e importación
//    when the server (`pilot-bridge?action=pilot_capability`) confirms `enabled=true` AND `authorized=true`.
// 3. Pilot tracks live in private `spofy_pilot_tracks` on the server and use IDs `pilot_gdrive_<fileId>`.
// 4. Pilot downloads live in a SEPARATE IndexedDB (`SpofyPilotOfflineDB`), NEVER touching `RitmoPlayerDB`.
// 5. Pilot playback snapshots the normal catalog/queue/position on entry and restores it cleanly on exit
//    or admin sign-out, without polluting normal playback history, favorites, playlists, or localStorage.

(function () {
  'use strict';

  const PILOT_DB_NAME = 'SpofyPilotOfflineDB';
  const PILOT_DB_VER = 1;
  const PILOT_OFFLINE_MAP_KEY = 'spofy_pilot_offline_map_v1';
  const PILOT_QUEUE_KEY = 'spofy_pilot_queue_v1';

  class PilotOfflineStore {
    constructor() {
      this.db = null;
    }

    async open() {
      if (this.db) return this.db;
      return new Promise((resolve, reject) => {
        const req = indexedDB.open(PILOT_DB_NAME, PILOT_DB_VER);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains('blobs')) {
            db.createObjectStore('blobs', { keyPath: 'id' });
          }
        };
        req.onsuccess = (e) => {
          this.db = e.target.result;
          resolve(this.db);
        };
        req.onerror = (e) => reject(e.target.error);
      });
    }

    async saveBlob(id, blob) {
      await this.open();
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction('blobs', 'readwrite');
        tx.objectStore('blobs').put({ id, blob, updatedAt: Date.now() });
        tx.oncomplete = () => resolve(id);
        tx.onerror = (e) => reject(e.target.error);
      });
    }

    async getBlobUrl(id) {
      await this.open();
      return new Promise((resolve) => {
        const tx = this.db.transaction('blobs', 'readonly');
        const req = tx.objectStore('blobs').get(id);
        req.onsuccess = () => resolve(req.result && req.result.blob ? URL.createObjectURL(req.result.blob) : null);
        req.onerror = () => resolve(null);
      });
    }

    async hasBlob(id) {
      await this.open();
      return new Promise((resolve) => {
        const tx = this.db.transaction('blobs', 'readonly');
        const req = tx.objectStore('blobs').getKey(id);
        req.onsuccess = () => resolve(Boolean(req.result));
        req.onerror = () => resolve(false);
      });
    }

    async clearAll() {
      try {
        await this.open();
        await new Promise((resolve) => {
          const tx = this.db.transaction('blobs', 'readwrite');
          tx.objectStore('blobs').clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      } catch (_) {}
      try {
        localStorage.removeItem(PILOT_OFFLINE_MAP_KEY);
        localStorage.removeItem(PILOT_QUEUE_KEY);
      } catch (_) {}
    }

    getOfflineMap() {
      try {
        const raw = JSON.parse(localStorage.getItem(PILOT_OFFLINE_MAP_KEY) || '{}');
        return raw && typeof raw === 'object' ? raw : {};
      } catch (_) {
        return {};
      }
    }

    registerOffline(trackId, blobId) {
      try {
        const m = this.getOfflineMap();
        m[trackId] = blobId;
        localStorage.setItem(PILOT_OFFLINE_MAP_KEY, JSON.stringify(m));
      } catch (_) {}
    }
  }

  class SpofyPilotModeController {
    constructor() {
      this.isActive = false;
      this.workerTrialActive = false;
      this.workerTrialAvailable = false;
      this.workerTrialTtlSec = 120;
      this.pilotTracks = [];
      this.normalSnapshot = null;
      this.offlineStore = new PilotOfflineStore();
      this._bannerEl = null;
      this._mediaRefreshTimer = null;
      this._inFlightDownloads = new Set();
      this._ticketRefreshPromises = new Map();
      this._exitAbort = null;
      this.trialMetrics = this.createEmptyMetrics();
    }

    createEmptyMetrics() {
      return {
        supabase: { controlBytes: 0, controlRequests: 0, mediaBytes: 0, mediaRequests: 0 },
        worker: { audioBytes: 0, coverBytes: 0, downloadBytes: 0, requests: 0 },
        renewals: 0,
        errors: 0
      };
    }

    recordMediaTraffic(provider, kind, bytes) {
      const n = Math.max(0, Number(bytes) || 0);
      if (provider === 'supabase') {
        if (kind === 'control') { this.trialMetrics.supabase.controlRequests++; this.trialMetrics.supabase.controlBytes += n; }
        else { this.trialMetrics.supabase.mediaRequests++; this.trialMetrics.supabase.mediaBytes += n; }
      } else if (provider === 'worker') {
        this.trialMetrics.worker.requests++;
        if (kind === 'audio') this.trialMetrics.worker.audioBytes += n;
        else if (kind === 'cover') this.trialMetrics.worker.coverBytes += n;
        else if (kind === 'download') this.trialMetrics.worker.downloadBytes += n;
      }
    }

    getTrialMetricsSummary() {
      return JSON.parse(JSON.stringify(this.trialMetrics));
    }

    getBridgeUrl() {
      const cfg = (window.storageEngine && window.storageEngine.config) || {};
      const base = String(cfg.supabaseUrl || '').replace(/\/$/, '');
      return cfg.pilotBridgeUrl || `${base}/functions/v1/pilot-bridge`;
    }

    async callPilotBridge(action, payload = null) {
      const token = window.adminAuth && window.adminAuth.getAccessToken();
      if (!token) {
        throw Object.assign(new Error('Tu sesión administrativa ha terminado. Vuelve a ingresar.'), { status: 401 });
      }
      const res = await fetch(`${this.getBridgeUrl()}?action=${encodeURIComponent(action)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: payload ? JSON.stringify(payload) : '{}',
        signal: this._exitAbort ? this._exitAbort.signal : undefined
      });
      let text = '';
      let data = null;
      try {
        text = await res.text();
        this.recordMediaTraffic('supabase', 'control', text ? text.length : 0);
        data = JSON.parse(text);
      } catch (_) {
        throw Object.assign(new Error('Respuesta inválida del servidor del piloto.'), { status: res.status });
      }
      if (!res.ok || !data || data.ok !== true) {
        if (res.status === 401 && window.adminAuth) {
          this.exitPilotView(true);
          window.adminAuth.signOut('Tu sesión administrativa ha terminado. Vuelve a ingresar.');
        }
        const err = new Error((data && data.error) || `Error del servidor del piloto (HTTP ${res.status})`);
        err.status = res.status;
        err.code = data && data.code;
        err.data = data;
        throw err;
      }
      return data;
    }

    isPilotTrack(track) {
      return Boolean(track && (track.isPilot || track.provider === 'cloudflare_worker_trial' || String(track.id || '').startsWith('pilot_gdrive_')));
    }

    isTicketExpiringSoon(track, marginMs = 15000) {
      if (!track || track.mediaMode !== 'worker_trial') return false;
      const expMs = track.ticketExpiresAt ? Date.parse(track.ticketExpiresAt) : NaN;
      if (!Number.isFinite(expMs)) return false;
      return (expMs - Date.now()) <= marginMs;
    }

    // Renew a track's Worker ticket proactively or once on error (cancelable on exit, ZERO Supabase fallback!)
    async refreshWorkerTicketOnce(track, force = false) {
      if (!track || track.mediaMode !== 'worker_trial' || !track.driveId) return null;
      if (!force && !this.isTicketExpiringSoon(track)) return track;
      if (this._ticketRefreshPromises.has(track.id)) {
        return this._ticketRefreshPromises.get(track.id);
      }
      const p = (async () => {
        try {
          const refreshed = await this.callPilotBridge('pilot_refresh_ticket', { driveFileId: track.driveId });
          if (this._exitAbort && this._exitAbort.signal.aborted) return null;
          if (!refreshed || !refreshed.audioUrl) return null;
          track.audioUrl = refreshed.audioUrl;
          track.downloadUrl = refreshed.downloadUrl || refreshed.audioUrl;
          if (refreshed.coverUrl) track.coverUrl = refreshed.coverUrl;
          if (refreshed.mediaTokenExpiresAt) track.ticketExpiresAt = refreshed.mediaTokenExpiresAt;
          this.trialMetrics.renewals++;
          return track;
        } catch (_) {
          this.trialMetrics.errors++;
          return null;
        } finally {
          this._ticketRefreshPromises.delete(track.id);
        }
      })();
      this._ticketRefreshPromises.set(track.id, p);
      return p;
    }

    async resolvePilotPlayableUrl(track) {
      if (!this.isPilotTrack(track)) return null;
      const map = this.offlineStore.getOfflineMap();
      const blobId = track.blobId || map[track.id] || `pilot_blob_${track.id}`;
      const localUrl = await this.offlineStore.getBlobUrl(blobId);
      if (localUrl) return localUrl;
      if (track.mediaMode === 'worker_trial' && this.isTicketExpiringSoon(track)) {
        const refreshed = await this.refreshWorkerTicketOnce(track, false);
        if (!refreshed) return '';
        return refreshed.audioUrl || '';
      }
      return track.audioUrl || '';
    }

    // Tracked fetch helper for Worker/pilot media (positive control capable, zero URL/token logging!)
    async fetchPilotMediaTracked(url, fetchOpts = {}, kind = 'audio') {
      const provider = (/\.workers\.dev(?:\/|$|\?)/i.test(String(url)) || fetchOpts._forceProvider === 'worker')
        ? 'worker'
        : 'supabase';
      const cleanOpts = { ...fetchOpts };
      delete cleanOpts._forceProvider;
      const res = await fetch(url, cleanOpts);
      const cl = parseInt((res.headers && res.headers.get && res.headers.get('content-length')) || '0', 10) || 0;
      if (cl > 0) this.recordMediaTraffic(provider, kind, cl);
      return res;
    }

    async downloadPilotTrackOffline(track, options = {}) {
      const targetUrl = (track && (track.downloadUrl || track.audioUrl)) || '';
      if (!this.isPilotTrack(track) || !targetUrl) {
        throw new Error('Pista del piloto no disponible para descarga.');
      }
      if (this._inFlightDownloads.has(track.id)) {
        throw new Error('Esta pista ya se está descargando.');
      }
      this._inFlightDownloads.add(track.id);
      try {
        // Check available device storage before downloading (never deletes existing downloads!)
        const expectedMinBytes = Math.max(Number(track.fileSize || 0), 0);
        if (expectedMinBytes > 0 && typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.estimate === 'function') {
          try {
            const est = await navigator.storage.estimate();
            if (est.quota && est.usage !== undefined && est.quota - est.usage < expectedMinBytes + 5 * 1024 * 1024) {
              throw new Error('Espacio insuficiente en el dispositivo para guardar esta pista.');
            }
          } catch (qErr) {
            if (qErr && qErr.message && qErr.message.includes('Espacio insuficiente')) throw qErr;
          }
        }

        let res = await fetch(targetUrl, { signal: options.signal });
        // On 401 in Worker trial mode, attempt AT MOST ONE ticket refresh (NEVER fallback to Supabase!)
        if (res.status === 401 && track.mediaMode === 'worker_trial') {
          const refreshed = await this.refreshWorkerTicketOnce(track);
          if (!refreshed) throw new Error('Permiso temporal caducado. Vuelve a abrir el piloto.');
          res = await fetch(refreshed.downloadUrl || refreshed.audioUrl, { signal: options.signal });
        }
        if (res.status === 429 || res.status === 503) {
          const ra = res.headers && res.headers.get('Retry-After');
          throw new Error(`Límite temporal de descargas${ra ? ` (reintenta en ${ra} s)` : ''}.`);
        }
        if (!res.ok) throw new Error(`No se pudo descargar pista de prueba (HTTP ${res.status})`);
        if (res.status === 206) throw new Error('Respuesta parcial incompleta (HTTP 206): descarga cancelada.');

        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('text/html') || ct.includes('application/json')) {
          throw new Error('La fuente devolvió un error en lugar de audio.');
        }
        const expectedLen = parseInt(res.headers.get('content-length') || '0', 10) || 0;
        const blob = await res.blob();
        if (!blob || blob.size < 1024 || (expectedLen > 0 && blob.size < expectedLen)) {
          throw new Error('Audio de prueba incompleto o interrumpido.');
        }
        const blobId = `pilot_blob_${track.id}`;
        await this.offlineStore.saveBlob(blobId, blob);
        this.offlineStore.registerOffline(track.id, blobId);
        track.blobId = blobId;
        if (typeof options.onProgress === 'function') options.onProgress(100);
        return blobId;
      } finally {
        this._inFlightDownloads.delete(track.id);
      }
    }

    // Mount single entry ONLY inside Administración → Sincronización e importación when server authorizes it
    async mountEntryInSyncPanel(container, adminCtrl) {
      if (!container || !window.adminAuth || !window.adminAuth.isAuthenticated()) return;
      try {
        const cap = await this.callPilotBridge('pilot_capability');
        if (!cap || !cap.enabled || !cap.authorized) return;
        this.workerTrialAvailable = Boolean(cap.workerTrialAvailable);
        this.workerTrialTtlSec = Number(cap.workerTrialTtlSec || 120);

        const existing = container.querySelector('#adm-pilot-entry-card');
        if (existing) existing.remove();

        const card = document.createElement('div');
        card.id = 'adm-pilot-entry-card';
        card.className = 'diag-card';
        card.style.borderColor = 'rgba(197,245,66,0.45)';
        card.style.marginBottom = '12px';
        const jobHint = cap.job
          ? `Estado: ${cap.job.status} (${cap.job.processed_count || 0}/100)`
          : (cap.trackCount > 0 ? `${cap.trackCount} pistas privadas listas` : 'Sin ejecución iniciada');
        card.innerHTML = `
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;">
            <b style="font-size:13.5px; color:#C5F542;">Piloto de 100 canciones</b>
            <span class="diag-badge ${this.isActive ? 'ok' : 'warn'}">${this.isActive ? 'Activo' : 'Aislado'}</span>
          </div>
          <div style="font-size:11.5px; color:#9ED1BC; margin-bottom:8px;">${adminCtrl.esc(jobHint)} · Fuera del catálogo habitual</div>
          <button type="button" class="fav-play-btn" id="adm-open-pilot-panel" style="width:100%; height:40px; font-size:13px;">Abrir Piloto de 100 canciones</button>
        `;
        container.insertBefore(card, container.firstChild);
        card.querySelector('#adm-open-pilot-panel').addEventListener('click', () => {
          this.openPilotPanel(adminCtrl);
        });
      } catch (_) {
        // Silently hide entry if pilot-bridge is not deployed or disabled
      }
    }

    ensureFloatingBanner() {
      if (this._bannerEl && document.body.contains(this._bannerEl)) return this._bannerEl;
      const bar = document.createElement('div');
      bar.id = 'spofy-pilot-banner';
      bar.setAttribute('role', 'status');
      bar.style.cssText = 'position:fixed; top:env(safe-area-inset-top, 0px); left:0; right:0; z-index:9999; display:flex; align-items:center; justify-content:space-between; gap:8px; padding:6px 12px; background:linear-gradient(90deg,#123F33,#0B2E28); border-bottom:1px solid #C5F542; color:#FFFBEF; font-family:Nunito,sans-serif; font-size:12px; font-weight:800;';
      bar.innerHTML = `
        <span>MODO PILOTO (100) · Vista aislada</span>
        <button type="button" id="spofy-pilot-exit-btn" style="background:#FF6B7A; color:#06231C; border:none; border-radius:999px; padding:4px 10px; font-size:11px; font-weight:900; cursor:pointer;">Salir del piloto</button>
      `;
      document.body.appendChild(bar);
      bar.querySelector('#spofy-pilot-exit-btn').addEventListener('click', () => this.exitPilotView(false));
      this._bannerEl = bar;
      return bar;
    }

    removeFloatingBanner() {
      if (this._bannerEl && this._bannerEl.parentNode) {
        this._bannerEl.parentNode.removeChild(this._bannerEl);
      }
      this._bannerEl = null;
    }

    async enterPilotView(app, options = {}) {
      const targetApp = app || window.spofyApp;
      if (!targetApp) return;
      const useWorkerTrial = Boolean(options.useWorkerTrial && this.workerTrialAvailable);
      if (options.useWorkerTrial && !useWorkerTrial) {
        targetApp.showToast('El ensayo Worker Free no está habilitado en el servidor.');
        return;
      }
      this._exitAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
      this.trialMetrics = this.createEmptyMetrics();
      const res = await this.callPilotBridge('pilot_tracks', useWorkerTrial ? { useWorkerTrial: true } : null);
      // NEVER accept legacy pilot_bridge silently when the user explicitly requested Worker Free!
      if (useWorkerTrial && res.mediaMode !== 'worker_trial') {
        targetApp.showToast('El servidor no confirmó el modo Worker Free. Prueba cancelada.');
        return;
      }
      const tracks = Array.isArray(res.tracks) ? res.tracks : [];
      if (!tracks.length) {
        targetApp.showToast('Aún no hay pistas importadas en el piloto.');
        return;
      }
      this.workerTrialActive = res.mediaMode === 'worker_trial';

      if (!this.isActive) {
        this.normalSnapshot = {
          tracks: [...targetApp.tracks],
          queue: window.playbackQueue ? [...window.playbackQueue.activeQueue] : [...targetApp.queue],
          currentIndex: window.playbackQueue ? window.playbackQueue.currentIndex : targetApp.currentIndex,
          contextLabel: window.playbackQueue ? window.playbackQueue.contextLabel : 'Tu música',
          currentTime: targetApp.audio ? targetApp.audio.currentTime || 0 : 0,
          wasPlaying: Boolean(targetApp.isPlaying)
        };
      }

      if (targetApp.audio) targetApp.audio.pause();
      this.isActive = true;
      this.pilotTracks = tracks;
      document.body.classList.add('pilot-mode-active');

      // Attach pilot offline map
      const offMap = this.offlineStore.getOfflineMap();
      this.pilotTracks.forEach((t) => {
        if (offMap[t.id]) t.blobId = offMap[t.id];
      });

      // Switch in-memory library & player view ONLY (never writes to normal IndexedDB/localStorage!)
      targetApp.tracks = this.pilotTracks;
      if (window.playbackQueue) {
        window.playbackQueue.setQueue(this.pilotTracks, 0, 'Piloto de 100 canciones (Aislado)');
        targetApp.queue = window.playbackQueue.activeQueue;
        targetApp.currentIndex = 0;
      } else {
        targetApp.queue = [...this.pilotTracks];
        targetApp.currentIndex = 0;
      }

      this.ensureFloatingBanner();
      const subModal = document.getElementById('p4-subview-modal');
      if (subModal) subModal.classList.remove('open');
      if (targetApp.adminController) targetApp.adminController.close(false);
      targetApp.switchScreen('screen-library');
      await targetApp.renderAll();
      await targetApp.loadTrack(0, false);
      targetApp.showToast(`Vista aislada del piloto activa (${tracks.length} pistas)`);
    }

    async exitPilotView(silent = false) {
      if (!this.isActive) return;
      const app = window.spofyApp;
      this.isActive = false;
      this.workerTrialActive = false;
      this.pilotTracks = [];
      if (this._exitAbort) {
        try { this._exitAbort.abort(); } catch (_) {}
        this._exitAbort = null;
      }
      this._ticketRefreshPromises.clear();
      document.body.classList.remove('pilot-mode-active');
      this.removeFloatingBanner();

      // Revoke short-lived media tokens immediately on server
      this.callPilotBridge('pilot_revoke_media').catch(() => {});

      if (app) {
        if (app.audio) app.audio.pause();
        if (this.normalSnapshot) {
          const snap = this.normalSnapshot;
          this.normalSnapshot = null;
          app.tracks = snap.tracks;
          if (window.playbackQueue && snap.queue.length) {
            window.playbackQueue.setQueue(snap.queue, snap.currentIndex, snap.contextLabel);
            app.queue = window.playbackQueue.activeQueue;
            app.currentIndex = snap.currentIndex;
          } else {
            app.queue = snap.queue;
            app.currentIndex = snap.currentIndex;
          }
          await app.renderAll();
          if (app.queue.length) {
            await app.loadTrack(app.currentIndex, false);
          }
        }
        if (!silent) app.showToast('Saliste del piloto · Catálogo normal restaurado');
      }
    }

    openPilotPanel(adminCtrl) {
      const app = adminCtrl.app;
      adminCtrl.openSubpanel('Piloto de 100 canciones', 'Alcance aislado · Spofy_Piloto_100 (privado)', async (body) => {
        body.innerHTML = `
          <div class="diag-card">
            <div class="diag-row"><span>Alcance</span><b style="color:#C5F542;">Piloto aislado (fuera de tracks)</b></div>
            <div class="diag-row"><span>Estado del trabajo</span><span id="plt-status" class="diag-badge gray">Consultando...</span></div>
            <div class="diag-row"><span>Pistas privadas importadas</span><b id="plt-track-count">0</b></div>
          </div>
          <div id="plt-preview-box" style="margin-bottom:10px;"></div>
          <button type="button" class="pill" id="plt-btn-preview" style="width:100%; padding:10px; margin-bottom:8px; text-align:center;">Vista previa de solo lectura (Spofy_Piloto_100)</button>
          <button type="button" class="fav-play-btn" id="plt-btn-start" style="width:100%; margin-bottom:8px;" disabled>Iniciar piloto</button>
          <button type="button" class="pill" id="plt-btn-resume" style="width:100%; padding:9px; margin-bottom:8px; text-align:center; display:none;">Reanudar trabajo del piloto</button>
          <button type="button" class="pill" id="plt-btn-pause" style="width:100%; padding:9px; margin-bottom:8px; text-align:center; display:none;">Pausar piloto</button>
          <button type="button" class="pill" id="plt-btn-retry" style="width:100%; padding:9px; margin-bottom:8px; text-align:center; color:#FF9082; border-color:rgba(255,107,122,0.5); display:none;">Reintentar solo pistas fallidas</button>
          <button type="button" class="pill" id="plt-btn-open-view" style="width:100%; padding:10px; margin-bottom:8px; text-align:center; color:#C5F542; border-color:rgba(197,245,66,0.45); display:none;">Abrir vista temporal del piloto (Biblioteca y Reproductor)</button>
          <button type="button" class="pill" id="plt-btn-open-worker" style="width:100%; padding:10px; margin-bottom:8px; text-align:center; color:#57F2A7; border-color:rgba(87,242,167,0.45); display:${this.workerTrialAvailable ? 'block' : 'none'};">Abrir ensayo ahorro (Worker Free · 0 bytes audio Supabase)</button>
          <button type="button" class="pill" id="plt-btn-exit-view" style="width:100%; padding:9px; margin-bottom:8px; text-align:center; color:#FF9082; display:${this.isActive ? 'block' : 'none'};">Salir del piloto / Volver al modo habitual</button>
          <button type="button" class="pill" id="plt-btn-cleanup" style="width:100%; padding:9px; margin-bottom:10px; text-align:center; color:#FF9082; border-color:rgba(255,107,122,0.35);">Limpiar datos privados del piloto</button>
          <p style="font-size:11.5px; color:#9ED1BC; line-height:1.4;">
            El piloto nunca escribe en tu catálogo habitual ni modifica archivos originales de Google Drive. Solo tu cuenta administrativa habilitada puede verlo.
          </p>
        `;

        const statusEl = body.querySelector('#plt-status');
        const countEl = body.querySelector('#plt-track-count');
        const previewBox = body.querySelector('#plt-preview-box');
        const btnPreview = body.querySelector('#plt-btn-preview');
        const btnStart = body.querySelector('#plt-btn-start');
        const btnResume = body.querySelector('#plt-btn-resume');
        const btnPause = body.querySelector('#plt-btn-pause');
        const btnRetry = body.querySelector('#plt-btn-retry');
        const btnOpenView = body.querySelector('#plt-btn-open-view');
        const btnExitView = body.querySelector('#plt-btn-exit-view');
        const btnCleanup = body.querySelector('#plt-btn-cleanup');

        let activeJobId = null;
        let activeStepSeq = 0;
        let confirmedManifestIds = null;
        let autoPause40 = true;
        let pauseRequested = false;

        const syncStatusUI = async () => {
          try {
            const st = await this.callPilotBridge('pilot_status');
            countEl.textContent = String(st.trackCount || 0);
            btnOpenView.style.display = st.trackCount > 0 ? 'block' : 'none';
            const j = st.job;
            if (!j) {
              statusEl.textContent = 'Sin trabajo activo';
              statusEl.className = 'diag-badge gray';
              btnResume.style.display = 'none';
              btnRetry.style.display = 'none';
              return null;
            }
            const errs = Number(j.total_error_count || 0);
            const hasFailed = Array.isArray(j.failed_file_ids) && j.failed_file_ids.length > 0;
            if (['running', 'paused', 'publish_failed'].includes(j.status)) {
              activeJobId = j.id;
              activeStepSeq = Number(j.step_seq || 0);
              statusEl.textContent = `${j.status === 'paused' ? 'Pausado' : j.status} · paso ${activeStepSeq} · ${j.processed_count || 0}/100`;
              statusEl.className = 'diag-badge warn';
              btnResume.style.display = 'block';
              btnRetry.style.display = 'none';
            } else if (j.status === 'completed_with_errors' && hasFailed) {
              activeJobId = j.id;
              activeStepSeq = Number(j.step_seq || 0);
              statusEl.textContent = `Parcial · ${st.trackCount || 0} de 100 · ${errs} pendiente${errs === 1 ? '' : 's'}`;
              statusEl.className = 'diag-badge err';
              btnRetry.style.display = 'block';
              btnResume.style.display = 'none';
            } else if (j.status === 'completed') {
              activeJobId = null;
              activeStepSeq = 0;
              statusEl.textContent = `Piloto completo · ${st.trackCount || 100} de 100`;
              statusEl.className = 'diag-badge ok';
              btnResume.style.display = 'none';
              btnRetry.style.display = 'none';
            } else if (j.status === 'pilot_mismatch') {
              activeJobId = null;
              activeStepSeq = 0;
              statusEl.textContent = 'Detenido por discrepancia (repite vista previa)';
              statusEl.className = 'diag-badge err';
              btnResume.style.display = 'none';
              btnRetry.style.display = 'none';
            }
            return j;
          } catch (err) {
            statusEl.textContent = err.message || 'Error consultando piloto';
            statusEl.className = 'diag-badge err';
            return null;
          }
        };

        await syncStatusUI();

        btnPreview.addEventListener('click', async () => {
          btnPreview.disabled = true;
          btnPreview.textContent = 'Leyendo carpeta piloto (solo lectura)...';
          confirmedManifestIds = null;
          btnStart.disabled = true;
          try {
            const res = await this.callPilotBridge('pilot_preview');
            const p = res.preview || {};
            const ids = Array.isArray(p.eligibleIds) ? p.eligibleIds : [];
            const fmts = p.formatCounts || {};
            const items = Array.isArray(p.items) ? p.items : [];
            const ready = Boolean(p.readyToStart && ids.length === 100 && Number(p.errorCount || 0) === 0);

            previewBox.innerHTML = `
              <div class="diag-card">
                <div class="diag-row"><span>Carpeta</span><b>${adminCtrl.esc(p.folderName || 'Spofy_Piloto_100')}</b></div>
                <div class="diag-row"><span>Alcance</span><b>${adminCtrl.esc(p.scope || 'Piloto')}</b></div>
                <div class="diag-row"><span>Archivos únicos</span><b style="color:${ready ? '#C5F542' : '#FF9082'};">${p.uniqueCount || 0} / 100</b></div>
                <div class="diag-row"><span>Formatos</span><b>FLAC: ${fmts.flac || 0} · MP3: ${fmts.mp3 || 0} · Otros: ${fmts.other || 0}</b></div>
                <div class="diag-row"><span>Errores de listado</span><b style="color:${p.errorCount ? '#FF9082' : '#9ED1BC'};">${p.errorCount || 0}</b></div>
                <details style="margin-top:8px;">
                  <summary style="cursor:pointer; font-size:12px; color:#C5F542; font-weight:800;">Revisar lista (${items.length} archivos)</summary>
                  <div style="max-height:170px; overflow:auto; margin-top:6px; font-size:11px; color:#CFF2D8;">
                    ${items.map((it, i) => `<div style="padding:3px 0; border-bottom:1px solid rgba(255,255,255,0.06);">${i + 1}. <b>${adminCtrl.esc(it.title || it.name)}</b> — ${adminCtrl.esc(it.artist || 'Sin artista')} <span style="color:#9ED1BC;">(${adminCtrl.esc((it.ext || '').toUpperCase())}${it.folder ? ` · ${adminCtrl.esc(it.folder)}` : ''})</span></div>`).join('')}
                  </div>
                </details>
                ${ready ? `
                  <label style="display:flex; gap:8px; align-items:center; margin-top:10px; font-size:12px; color:#C5F542; cursor:pointer;">
                    <input type="checkbox" id="plt-confirm-chk" />
                    <span>Confirmo iniciar el piloto aislado con estos 100 IDs exactos.</span>
                  </label>
                  <label style="display:flex; gap:8px; align-items:center; margin-top:6px; font-size:11.5px; color:#CFF2D8; cursor:pointer;">
                    <input type="checkbox" id="plt-autopause-chk" checked />
                    <span>Pausa automática confirmada tras 40 canciones (para probar cierre real y reanudación).</span>
                  </label>
                ` : `
                  <p style="margin-top:8px; font-size:12px; color:#FF9082;">Inicio bloqueado: se requieren exactamente 100 IDs distintos y 0 errores de listado (detectados: ${p.uniqueCount || 0}).</p>
                `}
              </div>
            `;

            const chk = previewBox.querySelector('#plt-confirm-chk');
            const apChk = previewBox.querySelector('#plt-autopause-chk');
            if (apChk) {
              apChk.addEventListener('change', () => { autoPause40 = apChk.checked; });
            }
            if (chk) {
              chk.addEventListener('change', () => {
                confirmedManifestIds = chk.checked ? ids : null;
                btnStart.disabled = !chk.checked;
              });
            }
          } catch (err) {
            app.showToast(err.message || 'No se pudo obtener la vista previa del piloto.');
          } finally {
            btnPreview.disabled = false;
            btnPreview.textContent = 'Vista previa de solo lectura (Spofy_Piloto_100)';
          }
        });

        const runPilotLoop = async (startNew = false) => {
          pauseRequested = false;
          btnStart.disabled = true;
          btnResume.style.display = 'none';
          btnRetry.style.display = 'none';
          btnPause.style.display = 'block';
          try {
            if (startNew) {
              if (!Array.isArray(confirmedManifestIds) || confirmedManifestIds.length !== 100) {
                throw new Error('Confirma primero la vista previa de 100 IDs distintos.');
              }
              const started = await this.callPilotBridge('pilot_start', {
                confirmed: true,
                manifestIds: confirmedManifestIds,
                autoPauseAfter: autoPause40 ? 40 : null
              });
              activeJobId = started.job.id;
              activeStepSeq = Number(started.job.step_seq || 0);
            }

            while (!pauseRequested) {
              let step;
              try {
                step = await this.callPilotBridge('pilot_step', {
                  jobId: activeJobId,
                  batchSize: 40,
                  expectedStepSeq: activeStepSeq
                });
              } catch (stepErr) {
                if (stepErr && stepErr.status === 409 && stepErr.data && typeof stepErr.data.currentStepSeq === 'number') {
                  await syncStatusUI();
                  step = await this.callPilotBridge('pilot_step', {
                    jobId: activeJobId,
                    batchSize: 40,
                    expectedStepSeq: activeStepSeq
                  });
                } else {
                  throw stepErr;
                }
              }

              const j = step.job || {};
              activeStepSeq = Number(j.step_seq || activeStepSeq + 1);
              const errs = Number(j.total_error_count || 0);
              statusEl.textContent = `Procesadas: ${j.processed_count || 0}/100 · En staging: ${j.staged_count || 0} · Errores: ${errs}`;
              statusEl.className = 'diag-badge warn';

              if (step.autoPaused) {
                statusEl.textContent = `Pausa confirmada en ${j.processed_count || 40}/100 (paso ${activeStepSeq}) · Puedes cerrar y reabrir Spofy`;
                statusEl.className = 'diag-badge warn';
                btnResume.style.display = 'block';
                app.showToast('Pausa automática confirmada tras 40 canciones. Puedes cerrar Spofy y reanudar.');
                break;
              }

              if (step.done) {
                const confirmedTotal = Number(step.pilotConfirmedTotal ?? 0);
                countEl.textContent = String(confirmedTotal);
                btnOpenView.style.display = confirmedTotal > 0 ? 'block' : 'none';
                if (step.hasErrors || step.finalStatus !== 'completed' || confirmedTotal !== 100) {
                  statusEl.textContent = `Parcial · ${confirmedTotal} de 100 · ${errs} pendiente${errs === 1 ? '' : 's'}`;
                  statusEl.className = 'diag-badge err';
                  if (Array.isArray(j.failed_file_ids) && j.failed_file_ids.length > 0) {
                    btnRetry.style.display = 'block';
                  }
                  app.showToast(`Piloto parcial: ${confirmedTotal} de 100 confirmadas · ${errs} pendiente(s).`);
                } else {
                  activeJobId = null;
                  activeStepSeq = 0;
                  confirmedManifestIds = null;
                  const opCount = Number(step.publishedCount || 0);
                  const suffix = step.wasRetry
                    ? `${opCount} ${opCount === 1 ? 'recuperada' : 'recuperadas'}`
                    : `${opCount} ${opCount === 1 ? 'publicada' : 'publicadas'}`;
                  statusEl.textContent = `Piloto completo · ${confirmedTotal} de 100 · ${suffix}`;
                  statusEl.className = 'diag-badge ok';
                  app.showToast(`Piloto completo · ${confirmedTotal} de 100 (${suffix}).`);
                }
                break;
              }
            }
          } catch (err) {
            statusEl.textContent = err.code === 'PILOT_MISMATCH'
              ? 'Detenido por discrepancia (repite vista previa)'
              : (err.message || 'Piloto detenido');
            statusEl.className = 'diag-badge err';
            if (activeJobId && err.code !== 'PILOT_MISMATCH') btnResume.style.display = 'block';
            app.showToast(err.message || 'Error en el piloto.');
          } finally {
            btnPause.style.display = 'none';
            btnStart.disabled = !(Array.isArray(confirmedManifestIds) && confirmedManifestIds.length === 100);
          }
        };

        btnStart.addEventListener('click', () => runPilotLoop(true));
        btnResume.addEventListener('click', () => runPilotLoop(false));
        btnPause.addEventListener('click', async () => {
          pauseRequested = true;
          if (!activeJobId) return;
          try {
            const pRes = await this.callPilotBridge('pilot_pause', { jobId: activeJobId });
            activeStepSeq = Number((pRes.job && pRes.job.step_seq) || activeStepSeq);
            statusEl.textContent = `Pausado y confirmado (paso ${activeStepSeq})`;
            statusEl.className = 'diag-badge warn';
            btnResume.style.display = 'block';
            app.showToast('Piloto pausado de forma segura.');
          } catch (err) {
            pauseRequested = false;
            app.showToast(err.message || 'No se confirmó la pausa.');
          }
        });
        btnRetry.addEventListener('click', async () => {
          if (!activeJobId) return;
          try {
            const r = await this.callPilotBridge('pilot_retry_failed', { jobId: activeJobId });
            activeStepSeq = Number((r.job && r.job.step_seq) || 0);
            await runPilotLoop(false);
          } catch (err) {
            app.showToast(err.message || 'No se pudo reintentar las pistas fallidas.');
          }
        });
        btnOpenView.addEventListener('click', () => this.enterPilotView(app, { useWorkerTrial: false }));
        const btnOpenWorker = body.querySelector('#plt-btn-open-worker');
        if (btnOpenWorker) {
          btnOpenWorker.addEventListener('click', () => this.enterPilotView(app, { useWorkerTrial: true }));
        }
        btnExitView.addEventListener('click', async () => {
          await this.exitPilotView(false);
          btnExitView.style.display = 'none';
        });
        btnCleanup.addEventListener('click', async () => {
          if (!window.confirm('¿Limpiar SOLO los datos privados del piloto (tablas privadas y descargas de prueba)? Tu catálogo habitual y tus archivos originales de Google Drive NO se tocarán.')) return;
          try {
            await this.exitPilotView(true);
            await this.callPilotBridge('pilot_cleanup', { confirmCleanup: true });
            await this.offlineStore.clearAll();
            activeJobId = null;
            activeStepSeq = 0;
            confirmedManifestIds = null;
            await syncStatusUI();
            app.showToast('Datos del piloto limpiados. Catálogo habitual y Drive intactos.');
          } catch (err) {
            app.showToast(err.message || 'No se pudieron limpiar los datos del piloto.');
          }
        });
      });
    }
  }

  window.spofyPilotMode = new SpofyPilotModeController();
})();
