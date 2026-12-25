// Spofy Phase 6 – Exclusive Editor Administration Controller (Administración – Right Reference)
// Accessible ONLY after real server-validated Supabase Auth (`adminAuth.isAuthenticated()`).
// Implements: Dynamic Catálogo musical stats, Subir audio (multi-file queue), Sincronizar (incremental/full),
// Honest Multi-cloud Storage panel, Gestionar canciones (with Cover Review & Duplicate Detector),
// Copias de seguridad, Registro de actividad, Diagnóstico del sistema, Playlists oficiales,
// Bulby Admin, Logical Trash & Restore, and Salir del modo editor.

(function () {
  'use strict';

  const TRASH_KEY = 'spofy_admin_trash_v1';

  class AdminController {
    constructor(app) {
      this.app = app;
      this.isOpen = false;
      this.diagnostics = null;
      this.trash = this.loadTrash();
      this.nipBuffer = '';
      this._bound = false;
    }

    loadTrash() {
      try {
        return JSON.parse(localStorage.getItem(TRASH_KEY) || '[]');
      } catch (_) {
        return [];
      }
    }

    saveTrash() {
      try {
        localStorage.setItem(TRASH_KEY, JSON.stringify(this.trash));
      } catch (_) {}
    }

    esc(str) {
      return this.app.escapeHtml(str);
    }

    init() {
      if (this._bound) return;
      this._bound = true;

      if (window.SystemDiagnosticsEngine) {
        this.diagnostics = new window.SystemDiagnosticsEngine(this.app);
      }

      const authBulby = document.getElementById('adm-auth-bulby');
      if (authBulby && typeof window.buildBulbyMarkup === 'function') {
        authBulby.innerHTML = window.buildBulbyMarkup('bsec');
      }

      if (window.adminAuth) {
        window.adminAuth.onLockCallback = (reason) => {
          if (window.spofyPilotMode && window.spofyPilotMode.isActive) {
            window.spofyPilotMode.exitPilotView(true);
          }
          this.close(false);
          if (reason) this.app.showToast(reason);
        };
      }

      this.bindEvents();
    }

    // Alias used by Settings 5-tap trigger on Bulby
    openAuthOrPanel() {
      return this.requestAdminAccess();
    }

    // Triggered by 5 taps within 3s on Bulby in Home -> ALWAYS opens NIP login modal first!
    requestAdminAccess() {
      if (window.adminAuth && window.adminAuth.isAuthenticated()) {
        this.open();
        return;
      }
      this.nipBuffer = '';
      this.updateNipDots();
      const modal = document.getElementById('admin-auth-modal');
      if (modal) {
        const errEl = document.getElementById('adm-auth-error');
        if (errEl) errEl.textContent = '';
        modal.classList.add('open');
        const userInp = document.getElementById('adm-auth-username');
        if (userInp && !userInp.value) setTimeout(() => userInp.focus(), 100);
      }
    }

    updateNipDots() {
      const dots = document.querySelectorAll('#adm-nip-dots .adm-nip-dot');
      dots.forEach((d, idx) => d.classList.toggle('filled', idx < this.nipBuffer.length));
    }

    open() {
      if (!window.adminAuth || !window.adminAuth.isAuthenticated()) {
        this.requestAdminAccess();
        return;
      }
      const screen = document.getElementById('admin-screen');
      if (!screen) return;
      this.isOpen = true;
      document.body.classList.remove('listener-mode');
      document.body.classList.add('admin-open');
      screen.classList.add('open');

      // Show "Administradores" management ONLY to principal owner (Jaasiel)
      const adminsRow = document.getElementById('adm-row-admins');
      if (adminsRow) {
        adminsRow.style.display = window.adminAuth.isOwner() ? 'flex' : 'none';
      }

      this.refreshStats();
      this.mountListeningCodeCard(screen);
    }

    mountListeningCodeCard(screen) {
      if (!window.listenerAuth || !screen || !window.adminAuth.isOwner()) return;
      if (screen.querySelector('#adm-listener-code-card')) return;
      const anchor = screen.querySelector('#adm-row-admins');
      if (!anchor || !anchor.parentNode) return;
      const card = document.createElement('button');
      card.type = 'button';
      card.id = 'adm-listener-code-card';
      card.className = anchor.className || 'set-row';
      card.style.cssText = 'width:100%; display:flex; align-items:center; justify-content:space-between; margin:6px 0;';
      card.innerHTML = '<span>Código de escucha (3–5 oyentes)</span><span style="color:#C5F542;font-weight:800;">Gestionar ›</span>';
      card.addEventListener('click', () => this.openListeningCodePanel());
      anchor.parentNode.insertBefore(card, anchor.nextSibling);
    }

    openListeningCodePanel() {
      this.openSubpanel('Código de escucha', 'Acceso independiente de tu NIP administrativo (3–5 personas)', async (body) => {
        body.innerHTML = `
          <div class="diag-card">
            <div class="diag-row"><span>Estado</span><b id="lc-status">Consultando...</b></div>
            <div class="diag-row"><span>Versión del código</span><b id="lc-ver">-</b></div>
            <div class="diag-row"><span>Dispositivos activos</span><b id="lc-sess">0</b></div>
          </div>
          <div id="lc-new-code-box" style="display:none; margin-bottom:10px;" class="diag-card">
            <div style="font-size:12px; color:#C5F542; font-weight:800; margin-bottom:4px;">Nuevo código (guárdalo ahora, solo se muestra una vez):</div>
            <div id="lc-new-code-val" style="font-size:20px; font-weight:900; letter-spacing:1.5px; color:#FFFBEF; user-select:all; margin-bottom:10px;"></div>
            <button type="button" class="pill" id="lc-btn-return-activate" style="width:100%; padding:9px; color:#C5F542; border-color:rgba(197,245,66,0.45);">Volver a activar este dispositivo</button>
          </div>
          <button type="button" class="fav-play-btn" id="lc-btn-gen" style="width:100%; margin-bottom:8px;">Generar / cambiar código</button>
          <button type="button" class="pill" id="lc-btn-rev" style="width:100%; padding:10px; color:#FF9082; border-color:rgba(255,107,122,0.45);">Revocar acceso a todos los oyentes</button>
        `;
        const refresh = async () => {
          try {
            const st = await window.listenerAuth.callAdminAction('admin_code_status');
            body.querySelector('#lc-status').textContent = st.status?.is_enabled ? 'Activo' : 'Desactivado';
            body.querySelector('#lc-ver').textContent = String(st.status?.code_version || 1);
            body.querySelector('#lc-sess').textContent = String(st.activeSessions || 0);
          } catch (err) {
            body.querySelector('#lc-status').textContent = err.message || 'Sin conexión';
          }
        };
        await refresh();
        body.querySelector('#lc-btn-gen').addEventListener('click', async () => {
          if (!window.confirm('¿Generar un nuevo código? Los dispositivos con el código anterior deberán ingresar el nuevo.')) return;
          try {
            const r = await window.listenerAuth.callAdminAction('admin_generate_code');
            if (!r || r.ok !== true || !r.code) throw new Error('El servidor no confirmó el nuevo código.');
            body.querySelector('#lc-new-code-box').style.display = 'block';
            body.querySelector('#lc-new-code-val').textContent = r.code;
            await refresh();
          } catch (err) {
            this.app.showToast(err.message || 'No se pudo generar el código.');
          }
        });
        body.querySelector('#lc-btn-return-activate').addEventListener('click', () => {
          this.close(false);
          if (window.listenerAuth && typeof window.listenerAuth.returnToActivationAfterCode === 'function') {
            window.listenerAuth.returnToActivationAfterCode();
          }
        });
        body.querySelector('#lc-btn-rev').addEventListener('click', async () => {
          if (!window.confirm('¿Desactivar el código de escucha y cerrar todas las sesiones de oyentes? Tu NIP administrativo no se afecta.')) return;
          try {
            const r = await window.listenerAuth.callAdminAction('admin_revoke_code');
            if (!r || r.ok !== true || r.revoked !== true) throw new Error('El servidor no confirmó la revocación.');
            body.querySelector('#lc-new-code-box').style.display = 'none';
            await refresh();
            this.app.showToast('Acceso de escucha revocado.');
          } catch (err) {
            this.app.showToast(err.message || 'No se pudo revocar.');
          }
        });
      });
    }

    close(signOutToo = false) {
      const screen = document.getElementById('admin-screen');
      this.isOpen = false;
      if (screen) screen.classList.remove('open');
      document.body.classList.remove('admin-open');
      if (signOutToo && window.adminAuth) {
        if (window.spofyPilotMode && window.spofyPilotMode.isActive) {
          window.spofyPilotMode.exitPilotView(true);
        }
        window.adminAuth.signOut('Saliste del modo editor');
        this.app.switchScreen('screen-home');
      }
      if (window.listenerAuth && typeof window.listenerAuth.restoreFromAdminIfNeeded === 'function') {
        window.listenerAuth.restoreFromAdminIfNeeded();
      }
    }

    refreshStats() {
      const tracks = this.app.tracks || [];
      const albums = new Set(tracks.map((t) => `${(t.album || 'Sencillo').toLowerCase()}::${(t.artist || '').toLowerCase()}`));
      const artists = new Set(tracks.map((t) => (t.artist || 'Artista').toLowerCase()));

      const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
      setTxt('adm-stat-songs', tracks.length.toLocaleString());
      setTxt('adm-stat-albums', albums.size.toLocaleString());
      setTxt('adm-stat-artists', artists.size.toLocaleString());

      // Honest storage labels (never invent fake "128 GB" or "320 MB"!)
      const driveTracksCount = tracks.filter((t) => t.driveId || (t.audioUrl || '').includes('drive-bridge')).length;
      const sbTracksCount = tracks.filter((t) => (t.audioUrl || '').includes('supabase.co/storage')).length;

      setTxt('adm-drive-label', `${driveTracksCount} pistas indexadas · Cuota Drive API no consultada`);
      setTxt('adm-sb-label', `${sbTracksCount} archivos en Storage · Estimación local`);

      const driveFill = document.getElementById('adm-drive-bar');
      const sbFill = document.getElementById('adm-sb-bar');
      if (driveFill) driveFill.style.width = `${Math.min(100, Math.max(4, driveTracksCount * 2))}%`;
      if (sbFill) sbFill.style.width = `${Math.min(100, Math.max(4, sbTracksCount * 5))}%`;
    }

    openSubpanel(title, subtitle, renderFn) {
      if (this.app.libraryController) {
        this.app.libraryController.openSubview('admin_sub', title, subtitle, renderFn);
      }
    }

    // ==================== MANAGE SONGS + COVER REVIEW + DUPLICATES ====================
    openManageSongs() {
      this.openSubpanel('Gestionar canciones', `${this.app.tracks.length} canciones en el catálogo`, (body) => {
        let filter = 'all';
        let query = '';

        const renderList = () => {
          let list = [...this.app.tracks];
          if (query.trim()) {
            const q = query.trim().toLowerCase();
            list = list.filter((t) => `${t.title} ${t.artist} ${t.album || ''}`.toLowerCase().includes(q));
          }
          if (filter === 'drive') list = list.filter((t) => t.driveId || (t.audioUrl || '').includes('drive-bridge'));
          else if (filter === 'supabase') list = list.filter((t) => (t.audioUrl || '').includes('supabase.co/storage'));
          else if (filter === 'flac') list = list.filter((t) => window.audioMetadataInspector.detectFormatLabel(t) === 'FLAC');
          else if (filter === 'nocover') list = list.filter((t) => !t.coverUrl || t.coverUrl.startsWith('data:'));
          else if (filter === 'incomplete') list = list.filter((t) => !t.artist || !t.album || !t.duration);

          const wrap = body.querySelector('#adm-songs-list');
          if (!wrap) return;
          wrap.innerHTML = '';

          list.slice(0, 60).forEach((t) => {
            const cover = window.coverManager.getImmediateCoverUrl(t);
            const row = document.createElement('div');
            row.className = 'queue-drag-row';
            row.innerHTML = `
              <div class="collection-row-left" style="min-width:0;">
                <img class="collection-thumb" src="${this.esc(cover)}" alt="${this.esc(t.title)}" />
                <div class="collection-meta">
                  <div class="collection-title">${this.esc(t.title)}</div>
                  <div class="collection-sub">${this.esc(t.artist)} · ${this.esc(t.album || 'Sin álbum')}</div>
                </div>
              </div>
              <div style="display:flex; gap:4px;">
                <button type="button" class="icon-btn btn-edit-t" title="Editar metadatos">✎</button>
                <button type="button" class="icon-btn btn-trash-t" title="Mover a papelera" style="color:#FF9082;">🗑</button>
              </div>
            `;
            window.coverManager.bindImageFallback(row.querySelector('img'), cover, t);

            row.querySelector('.btn-edit-t').addEventListener('click', async () => {
              const newTitle = window.prompt('Título:', t.title);
              if (newTitle === null) return;
              const newArtist = window.prompt('Artista:', t.artist);
              if (newArtist === null) return;
              const newAlbum = window.prompt('Álbum:', t.album || '');
              if (newAlbum === null) return;
              const patch = {
                title: newTitle.trim() || t.title,
                artist: newArtist.trim() || t.artist,
                album: newAlbum.trim()
              };
              try {
                await window.storageEngine.updateTrackOnServer(t.id, patch);
                t.title = patch.title;
                t.artist = patch.artist;
                t.album = patch.album;
                this.app.saveLocalState();
                if (window.activityLog) window.activityLog.record('metadata_edit', 'ok', `Metadatos editados: ${t.title}`);
                renderList();
                this.app.renderAll();
                this.app.showToast('Cambios guardados.');
              } catch (err) {
                if (window.activityLog) window.activityLog.record('metadata_edit', 'err', err.message);
                this.app.showToast(err.message || 'No se pudieron guardar los cambios.');
              }
            });

            row.querySelector('.btn-trash-t').addEventListener('click', async () => {
              if (!window.confirm(`¿Mover "${t.title}" a la papelera del catálogo? (Reversible, no borra el archivo original de Drive)`)) return;
              try {
                await window.storageEngine.trashTrackOnServer(t.id);
                this.trash.unshift({ ...t, deletedAt: new Date().toISOString() });
                this.saveTrash();
                this.app.tracks = this.app.tracks.filter((x) => x.id !== t.id);
                this.app.saveLocalState();
                if (window.activityLog) window.activityLog.record('catalog_trash', 'warn', `Movida a papelera: ${t.title}`);
                this.refreshStats();
                renderList();
                this.app.renderAll();
                this.app.showToast('Canción eliminada (enviada a la papelera).');
              } catch (err) {
                if (window.activityLog) window.activityLog.record('catalog_trash', 'err', err.message);
                this.app.showToast(err.message || 'No se pudieron guardar los cambios.');
              }
            });

            wrap.appendChild(row);
          });
        };

        body.innerHTML = `
          <div class="p4-search-capsule" style="height:42px; margin-bottom:10px;">
            <input type="search" id="adm-song-search" placeholder="Buscar por título, artista o álbum..." />
          </div>
          <div class="p4-filter-row" id="adm-song-filters">
            <button type="button" class="p4-filter-pill active" data-af="all">Todas</button>
            <button type="button" class="p4-filter-pill" data-af="drive">Google Drive</button>
            <button type="button" class="p4-filter-pill" data-af="supabase">Supabase</button>
            <button type="button" class="p4-filter-pill" data-af="flac">FLAC</button>
            <button type="button" class="p4-filter-pill" data-af="nocover">Sin portada</button>
            <button type="button" class="p4-filter-pill" data-af="incomplete">Incompletos</button>
            <button type="button" class="p4-filter-pill" id="adm-btn-dupes">Duplicados</button>
          </div>
          <div id="adm-songs-list"></div>
        `;

        body.querySelector('#adm-song-search').addEventListener('input', (e) => { query = e.target.value; renderList(); });
        body.querySelectorAll('#adm-song-filters [data-af]').forEach((b) => {
          b.addEventListener('click', () => {
            body.querySelectorAll('#adm-song-filters [data-af]').forEach((x) => x.classList.remove('active'));
            b.classList.add('active');
            filter = b.dataset.af;
            renderList();
          });
        });
        body.querySelector('#adm-btn-dupes').addEventListener('click', () => this.openDuplicatesView());

        renderList();
      });
    }

    openDuplicatesView() {
      const groups = new Map();
      this.app.tracks.forEach((t) => {
        const key = `${(t.title || '').toLowerCase().trim()}::${(t.artist || '').toLowerCase().trim()}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(t);
      });
      const dupes = Array.from(groups.values()).filter((arr) => arr.length > 1);

      this.openSubpanel('Detector de duplicados', `${dupes.length} grupos encontrados`, (body) => {
        if (!dupes.length) {
          body.innerHTML = '<div class="p4-empty-state"><div class="p4-empty-title">Sin duplicados detectados</div><div class="p4-empty-sub">Tu catálogo no presenta coincidencias repetidas de título y artista.</div></div>';
          return;
        }
        body.innerHTML = dupes
          .map(
            (arr) => `
          <div class="diag-card">
            <div style="font-size:14px; font-weight:900; color:#C5F542; margin-bottom:6px;">${this.esc(arr[0].title)} – ${this.esc(arr[0].artist)} (${arr.length})</div>
            ${arr.map((t) => `<div class="diag-row"><span>${this.esc(t.album || 'Sin álbum')} · ${window.audioMetadataInspector.detectFormatLabel(t) || 'Audio'}</span><span class="diag-badge gray">${this.esc(t.provider || 'catálogo')}</span></div>`).join('')}
          </div>`
          )
          .join('');
      });
    }

    // ==================== SMART SYNC & RESUMABLE 7,000+ BATCH IMPORT PANEL ====================
    openSyncPanel() {
      this.openSubpanel('Sincronización e importación', 'Google Drive → Catálogo Supabase', async (body) => {
        body.innerHTML = `
          <div class="diag-card">
            <div class="diag-row"><span>Canciones actuales</span><b>${this.app.tracks.length}</b></div>
            <div class="diag-row"><span>Estado de red</span><span class="diag-badge ${navigator.onLine === false ? 'gray' : 'ok'}">${navigator.onLine === false ? 'Sin conexión' : 'Listo'}</span></div>
            <div class="diag-row"><span>Estado de importación</span><span id="adm-imp-status" class="diag-badge gray">Sin trabajo activo</span></div>
          </div>
          <div id="adm-imp-preview-box" style="margin-bottom:10px;"></div>
          <button type="button" class="pill" id="adm-btn-preview" style="width:100%; padding:10px; margin-bottom:8px; text-align:center;">Vista previa de solo lectura (contar archivos)</button>
          <button type="button" class="fav-play-btn" id="adm-btn-batch-import" style="width:100%; margin-bottom:8px;">Iniciar / Reanudar importación en lotes</button>
          <button type="button" class="pill" id="adm-btn-batch-pause" style="width:100%; padding:9px; margin-bottom:8px; text-align:center; display:none;">Pausar importación</button>
          <button type="button" class="pill" id="adm-btn-retry-failed" style="width:100%; padding:9px; margin-bottom:10px; text-align:center; color:#FF9082; border-color:rgba(255,107,122,0.5); display:none;">Reintentar solo archivos fallidos</button>
          <button type="button" class="pill" id="adm-sync-inc" style="width:100%; padding:10px; margin-bottom:10px; text-align:center; color:#C5F542; border-color:rgba(197,245,66,0.45);">Sincronización incremental rápida</button>
          <p style="font-size:12px; color:#9ED1BC; line-height:1.4;">
            Para bibliotecas grandes (7,000+ canciones), usa la importación en lotes reanudable. Conserva favoritos, playlists, descargas locales, pistas solo locales y portadas manuales.
          </p>
        `;

        const statusEl = body.querySelector('#adm-imp-status');
        const previewBox = body.querySelector('#adm-imp-preview-box');
        const btnBatch = body.querySelector('#adm-btn-batch-import');
        const btnPause = body.querySelector('#adm-btn-batch-pause');
        const btnRetryFailed = body.querySelector('#adm-btn-retry-failed');
        const btnQuickSync = body.querySelector('#adm-sync-inc');
        let activeJobId = null;
        let activeStepSeq = 0;
        let activeScope = 'main';
        let confirmedPilotManifest = null;
        let pauseRequested = false;

        const mergeRemotePreservingLocal = async (remoteTracks, newVersion = null) => {
          const userLiked = new Set(JSON.parse(localStorage.getItem('spofy_user_liked_ids') || '[]'));
          const offlineMap = window.storageEngine.getOfflineMap();
          const byId = new Map();
          remoteTracks.forEach((rt) => {
            byId.set(rt.id, { ...rt, liked: userLiked.has(rt.id), blobId: offlineMap[rt.id] || rt.blobId });
          });
          this.app.tracks.forEach((lt) => {
            if (!byId.has(lt.id) && lt.audioUrl && lt.audioUrl.startsWith('idb://')) {
              byId.set(lt.id, { ...lt, liked: userLiked.has(lt.id) });
            }
          });
          this.app.tracks = Array.from(byId.values());
          await window.storageEngine.saveCatalogAtomic(this.app.tracks, newVersion);
          await this.app.renderAll();
          this.refreshStats();
        };

        const restoreJobStateFromServer = async () => {
          try {
            const st = await window.storageEngine.getDriveImportStatus();
            if (st && st.scope) activeScope = st.scope;
            const j = st && st.job;
            if (!j) return null;
            const totalErrs = Number(j.total_error_count || j.error_count || 0);
            const hasFailedIds = Array.isArray(j.failed_file_ids) && j.failed_file_ids.length > 0;
            if (['running', 'paused', 'publish_failed'].includes(j.status)) {
              activeJobId = j.id;
              activeStepSeq = Number(j.step_seq || 0);
              statusEl.textContent = `${j.status} (paso ${activeStepSeq} · ${j.processed_count || 0}/${j.total_discovered || '?'} · errores: ${totalErrs})`;
              statusEl.className = 'diag-badge warn';
              btnRetryFailed.style.display = 'none';
            } else if (j.status === 'completed_with_errors' && hasFailedIds) {
              activeJobId = j.id;
              activeStepSeq = Number(j.step_seq || 0);
              statusEl.textContent = `Parcial: ${j.upserted_count || 0} publicadas · ${totalErrs} con error`;
              statusEl.className = 'diag-badge err';
              btnRetryFailed.style.display = 'block';
            } else if (j.status === 'pilot_mismatch') {
              activeJobId = null;
              activeStepSeq = 0;
              confirmedPilotManifest = null;
              statusEl.textContent = 'Piloto detenido por discrepancia (repetir vista previa)';
              statusEl.className = 'diag-badge err';
            }
            return j;
          } catch (_) {
            return null;
          }
        };

        const driveImportEnabled = Boolean(window.storageEngine && window.storageEngine.config && window.storageEngine.config.driveImportEnabled === true);
        if (!driveImportEnabled) {
          statusEl.textContent = 'Desactivado en 7.1.5.1 (drive-bridge v11 solo lectura)';
          statusEl.className = 'diag-badge warn';
          previewBox.innerHTML = `
            <div class="diag-card" style="border-color:rgba(255,193,7,0.45);">
              <div style="font-size:12.5px; color:#FFFBEF; font-weight:800; margin-bottom:4px;">Importación masiva pausada en esta fase</div>
              <div style="font-size:11.5px; color:#9ED1BC; line-height:1.4;">
                El servicio actual <b>drive-bridge v11</b> opera solo en modo lectura/reproducción. La escucha habitual, las altas/ediciones manuales vía <b>admin-catalog</b> y el <b>Piloto de 100 canciones</b> siguen activos.
              </div>
            </div>
          `;
          ['#adm-btn-preview', '#adm-btn-batch-import', '#adm-sync-inc'].forEach((sel) => {
            const el = body.querySelector(sel);
            if (el) {
              el.disabled = true;
              el.style.opacity = '0.45';
              el.title = 'Desactivado mientras drive-bridge v11 opere solo en modo lectura';
            }
          });
        } else {
          await restoreJobStateFromServer();
        }

        // Mount isolated "Piloto de 100 canciones" entry ONLY when server enables & authorizes this admin
        if (window.spofyPilotMode && typeof window.spofyPilotMode.mountEntryInSyncPanel === 'function') {
          window.spofyPilotMode.mountEntryInSyncPanel(body, this);
        }

        body.querySelector('#adm-btn-preview').addEventListener('click', async (e) => {
          const b = e.currentTarget;
          b.disabled = true;
          b.textContent = 'Analizando carpeta (solo lectura)...';
          confirmedPilotManifest = null;
          try {
            const res = await window.storageEngine.previewDriveImport();
            const p = res.preview || {};
            activeScope = p.scope || 'main';
            const isPilot = activeScope === 'pilot';
            const uniqueIds = Array.isArray(p.eligibleIds) ? Array.from(new Set(p.eligibleIds)) : [];
            const pilotReady = isPilot && uniqueIds.length === 100 && Number(p.errorCount || 0) === 0;

            previewBox.innerHTML = `
              <div class="diag-card">
                <div class="diag-row"><span>Alcance autorizado</span><b>${isPilot ? 'Piloto aislado' : 'Biblioteca principal'}</b></div>
                <div class="diag-row"><span>Elegibles en Drive</span><b>${p.eligible || 0}</b></div>
                <div class="diag-row"><span>Nuevas por importar</span><b style="color:#C5F542;">${p.newCount || 0}</b></div>
                <div class="diag-row"><span>Ya registradas (sin cambios)</span><b>${p.existingCount || 0}</b></div>
                <div class="diag-row"><span>Modificadas</span><b>${p.modifiedCount || 0}</b></div>
                <div class="diag-row"><span>En papelera (omitidas)</span><b>${p.skippedDeleted || 0}</b></div>
                <div class="diag-row"><span>Errores de listado</span><b style="color:${p.errorCount ? '#FF9082' : '#9ED1BC'};">${p.errorCount || 0}</b></div>
                ${isPilot ? (pilotReady
                  ? `<label style="display:flex; gap:8px; align-items:center; margin-top:10px; font-size:12px; color:#C5F542; cursor:pointer;">
                       <input type="checkbox" id="adm-pilot-confirm" />
                       <span>Confirmo el manifiesto exacto de 100 IDs distintos para este piloto aislado.</span>
                     </label>`
                  : `<p style="margin-top:8px; font-size:12px; color:#FF9082;">Piloto bloqueado: se requieren exactamente 100 IDs distintos y 0 errores de listado (actual: ${uniqueIds.length} IDs, ${p.errorCount || 0} errores). Ajusta la carpeta piloto y repite la vista previa.</p>`
                ) : ''}
              </div>
            `;

            const chk = previewBox.querySelector('#adm-pilot-confirm');
            if (chk) {
              chk.addEventListener('change', () => {
                confirmedPilotManifest = chk.checked ? uniqueIds : null;
              });
            }
          } catch (err) {
            this.app.showToast(err.message || 'No se pudo obtener la vista previa.');
          } finally {
            b.disabled = false;
            b.textContent = 'Vista previa de solo lectura (contar archivos)';
          }
        });

        btnPause.addEventListener('click', async () => {
          pauseRequested = true;
          btnPause.disabled = true;
          if (!activeJobId) {
            btnPause.disabled = false;
            return;
          }
          try {
            const pRes = await window.storageEngine.pauseDriveImport(activeJobId);
            if (pRes && pRes.ok && pRes.job) {
              activeStepSeq = Number(pRes.job.step_seq || activeStepSeq);
              statusEl.textContent = `Pausada y confirmada (paso ${activeStepSeq})`;
              statusEl.className = 'diag-badge warn';
              this.app.showToast('Importación pausada de forma segura.');
            }
          } catch (err) {
            pauseRequested = false;
            statusEl.textContent = `Error al pausar: ${err.message}`;
            statusEl.className = 'diag-badge err';
            this.app.showToast(err.message || 'El servidor no confirmó la pausa.');
          } finally {
            btnPause.disabled = false;
          }
        });

        const runStepLoop = async (mode = 'initial_import') => {
          pauseRequested = false;
          btnBatch.disabled = true;
          if (btnQuickSync) btnQuickSync.disabled = true;
          btnPause.style.display = 'block';
          btnRetryFailed.style.display = 'none';
          try {
            if (!activeJobId) {
              if (activeScope === 'pilot' && (!Array.isArray(confirmedPilotManifest) || confirmedPilotManifest.length !== 100)) {
                throw new Error('Ejecuta la vista previa y confirma el manifiesto de 100 IDs distintos antes de iniciar el piloto.');
              }
              const started = await window.storageEngine.startDriveImport(mode, activeScope === 'pilot' ? confirmedPilotManifest : null);
              activeJobId = started.job.id;
              activeStepSeq = Number(started.job.step_seq || 0);
            }

            while (!pauseRequested) {
              let step;
              try {
                step = await window.storageEngine.stepDriveImport(activeJobId, 40, activeStepSeq);
              } catch (stepErr) {
                // Re-sync stale step_seq on 409 without duplicating writes!
                if (stepErr && stepErr.status === 409 && stepErr.data && typeof stepErr.data.currentStepSeq === 'number') {
                  const driveImportEnabled = Boolean(window.storageEngine && window.storageEngine.config && window.storageEngine.config.driveImportEnabled === true);
        if (!driveImportEnabled) {
          statusEl.textContent = 'Desactivado en 7.1.5.1 (drive-bridge v11 solo lectura)';
          statusEl.className = 'diag-badge warn';
          previewBox.innerHTML = `
            <div class="diag-card" style="border-color:rgba(255,193,7,0.45);">
              <div style="font-size:12.5px; color:#FFFBEF; font-weight:800; margin-bottom:4px;">Importación masiva pausada en esta fase</div>
              <div style="font-size:11.5px; color:#9ED1BC; line-height:1.4;">
                El servicio actual <b>drive-bridge v11</b> opera solo en modo lectura/reproducción. La escucha habitual, las altas/ediciones manuales vía <b>admin-catalog</b> y el <b>Piloto de 100 canciones</b> siguen activos.
              </div>
            </div>
          `;
          ['#adm-btn-preview', '#adm-btn-batch-import', '#adm-sync-inc'].forEach((sel) => {
            const el = body.querySelector(sel);
            if (el) {
              el.disabled = true;
              el.style.opacity = '0.45';
              el.title = 'Desactivado mientras drive-bridge v11 opere solo en modo lectura';
            }
          });
        } else {
          await restoreJobStateFromServer();
        }

        // Mount isolated "Piloto de 100 canciones" entry ONLY when server enables & authorizes this admin
        if (window.spofyPilotMode && typeof window.spofyPilotMode.mountEntryInSyncPanel === 'function') {
          window.spofyPilotMode.mountEntryInSyncPanel(body, this);
        }
                  step = await window.storageEngine.stepDriveImport(activeJobId, 40, activeStepSeq);
                } else {
                  throw stepErr;
                }
              }

              const j = step.job || {};
              activeStepSeq = Number(j.step_seq || activeStepSeq + 1);
              const totalErrs = Number(j.total_error_count || j.error_count || 0);
              statusEl.textContent = `Procesadas: ${j.processed_count || 0} · En staging: ${j.staged_count || 0} · Errores: ${totalErrs}`;

              if (step.done) {
                const isPilotRes = Boolean(step.isPilot || activeScope === 'pilot');
                const confirmedTotal = isPilotRes ? Number(step.pilotConfirmedTotal ?? step.publishedCount ?? 0) : null;
                const hasErrors = Boolean(
                  step.hasErrors ||
                  totalErrs > 0 ||
                  step.finalStatus !== 'completed' ||
                  (isPilotRes && confirmedTotal !== 100)
                );
                const validVersion = step.catalogVersion !== undefined && step.catalogVersion !== null;
                const remoteTracks = await window.storageEngine.fetchTracksFromSupabase();
                if (Array.isArray(remoteTracks)) await mergeRemotePreservingLocal(remoteTracks, validVersion ? step.catalogVersion : null);

                if (hasErrors || !validVersion) {
                  statusEl.textContent = isPilotRes
                    ? `Parcial: ${confirmedTotal} de 100 confirmadas · ${totalErrs} con error`
                    : `Parcial: ${step.publishedCount || 0} publicadas · ${totalErrs} con error`;
                  statusEl.className = 'diag-badge err';
                  if (Array.isArray(j.failed_file_ids) && j.failed_file_ids.length > 0) {
                    btnRetryFailed.style.display = 'block';
                  }
                  this.app.showToast(`Importación parcial: ${totalErrs} archivos fallaron. Puedes reintentar solo los fallidos.`);
                } else {
                  activeJobId = null;
                  activeStepSeq = 0;
                  confirmedPilotManifest = null;
                  if (isPilotRes) {
                    const opCount = Number(step.publishedCount || 0);
                    const opLabel = step.wasRetry
                      ? `${opCount} ${opCount === 1 ? 'recuperada' : 'recuperadas'}`
                      : `${opCount} ${opCount === 1 ? 'publicada' : 'publicadas'} en esta operación`;
                    statusEl.textContent = `Piloto completo · ${confirmedTotal} de 100 · ${opLabel}`;
                    this.app.showToast(`Piloto completo · ${confirmedTotal} de 100 (${opLabel}).`);
                  } else {
                    statusEl.textContent = `Completado (${step.publishedCount || 0} publicadas · v${step.catalogVersion} · 0 errores)`;
                    this.app.showToast(`Sincronización completada sin errores (${step.publishedCount || 0} actualizadas).`);
                  }
                  statusEl.className = 'diag-badge ok';
                }
                break;
              } else {
                statusEl.className = 'diag-badge warn';
              }
            }
          } catch (err) {
            if (err && err.code === 'PILOT_MISMATCH') {
              activeJobId = null;
              activeStepSeq = 0;
              confirmedPilotManifest = null;
              statusEl.textContent = 'Piloto detenido por discrepancia (repite vista previa)';
            } else {
              statusEl.textContent = 'Detenida con error (reanudable)';
            }
            statusEl.className = 'diag-badge err';
            this.app.showToast(err.message || 'Importación detenida (puedes reanudar sin perder progreso).');
          } finally {
            btnBatch.disabled = false;
            if (btnQuickSync) btnQuickSync.disabled = false;
            btnPause.style.display = 'none';
          }
        };

        btnBatch.addEventListener('click', () => runStepLoop('initial_import'));
        btnRetryFailed.addEventListener('click', async () => {
          if (!activeJobId) return;
          try {
            const retried = await window.storageEngine.retryFailedDriveImport(activeJobId);
            activeStepSeq = Number(retried.job.step_seq || 0);
            await runStepLoop('initial_import');
          } catch (err) {
            this.app.showToast(err.message || 'No se pudo reintentar los archivos fallidos.');
          }
        });

        btnQuickSync.addEventListener('click', async () => {
          if (activeJobId) {
            // Do NOT launch a second job when one is already active/paused — continue the existing job!
            await runStepLoop('incremental_sync');
            return;
          }
          btnQuickSync.disabled = true;
          btnQuickSync.textContent = 'Sincronizando...';
          try {
            const syncRes = await window.storageEngine.triggerAdminDriveSync();
            if (syncRes.done === false && syncRes.job) {
              // Continue automatically in bounded batches until terminal state or confirmed pause!
              activeJobId = syncRes.job.id;
              activeStepSeq = Number(syncRes.job.step_seq || 0);
              statusEl.textContent = `En curso (${syncRes.job.processed_count || 0}/${syncRes.job.total_discovered || '?'})...`;
              statusEl.className = 'diag-badge warn';
              await runStepLoop('incremental_sync');
              return;
            }
            const summary = syncRes.summary || {};
            const hasErrors = Boolean(syncRes.hasErrors || Number(summary.errors || 0) > 0 || syncRes.finalStatus !== 'completed');
            const remoteTracks = await window.storageEngine.fetchTracksFromSupabase();
            if (Array.isArray(remoteTracks)) await mergeRemotePreservingLocal(remoteTracks, syncRes.catalogVersion || null);
            if (hasErrors) {
              activeJobId = syncRes.job ? syncRes.job.id : null;
              activeStepSeq = syncRes.job ? Number(syncRes.job.step_seq || 0) : 0;
              statusEl.textContent = `Parcial: ${summary.upserted || 0} actualizadas · ${summary.errors || 0} errores`;
              statusEl.className = 'diag-badge err';
              if (syncRes.job && Array.isArray(syncRes.job.failed_file_ids) && syncRes.job.failed_file_ids.length > 0) {
                btnRetryFailed.style.display = 'block';
              }
              this.app.showToast(`Sincronización parcial con ${summary.errors || 0} errores.`);
            } else {
              const msg = `Sincronizado sin errores: ${summary.upserted || 0} actualizadas (${summary.discovered || 0} en Drive)`;
              statusEl.textContent = `Completado (v${syncRes.catalogVersion || '?'} · 0 errores)`;
              statusEl.className = 'diag-badge ok';
              if (window.activityLog) window.activityLog.record('sync', 'ok', msg, 'drive-bridge');
              this.app.showToast(msg);
            }
          } catch (err) {
            if (window.activityLog) window.activityLog.record('sync', 'err', err.message, 'drive-bridge');
            this.app.showToast(err.message || 'No se pudo completar la sincronización.');
          } finally {
            btnQuickSync.disabled = false;
            btnQuickSync.textContent = 'Sincronización incremental rápida';
          }
        });
      });
    }

    // ==================== SYSTEM DIAGNOSTICS UI ====================
    openDiagnosticsView() {
      this.openSubpanel('Diagnóstico del sistema', 'Estado en tiempo real de los 15 servicios', (body) => {
        const renderReport = (rep) => {
          const badgeMap = { ok: 'Operativo', warn: 'Advertencia', err: 'Error', gray: 'Sin configurar' };
          body.innerHTML = `
            <div class="diag-card">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
                <b style="font-size:15px; color:#FFFBEF;">Estado general: ${this.esc(rep.overall)}</b>
                <span class="diag-badge ${rep.summary.err ? 'err' : rep.summary.warn ? 'warn' : 'ok'}">${rep.summary.ok}/${rep.checks.length} OK</span>
              </div>
              <div style="font-size:12px; color:#9ED1BC;">
                ${rep.summary.ok} operativos · ${rep.summary.warn} advertencias · ${rep.summary.err} errores · ${rep.summary.unconfigured} sin configurar
              </div>
            </div>
            <div style="display:flex; gap:8px; margin-bottom:12px;">
              <button type="button" class="fav-play-btn" id="diag-rerun" style="flex:1; height:40px; font-size:13px;">Ejecutar diagnóstico</button>
              <button type="button" class="fav-shuffle-btn" id="diag-export" style="flex:1; height:40px; font-size:13px;">Exportar informe</button>
            </div>
            <div class="diag-card">
              ${rep.checks
                .map(
                  (c) => `
                <div class="diag-row">
                  <div style="min-width:0;">
                    <div style="font-size:13.5px; font-weight:800; color:#FFFBEF;">${this.esc(c.name)}</div>
                    <div style="font-size:11.5px; color:#9ED1BC;">${this.esc(c.detail)}${c.ms ? ` · ${c.ms} ms` : ''}</div>
                  </div>
                  <span class="diag-badge ${c.status}">${badgeMap[c.status] || c.status}</span>
                </div>`
                )
                .join('')}
            </div>
          `;
          body.querySelector('#diag-rerun').addEventListener('click', run);
          body.querySelector('#diag-export').addEventListener('click', () => {
            this.diagnostics.exportSanitizedReport();
            this.app.showToast('Informe exportado (sin credenciales ni secretos)');
          });
        };

        const run = async () => {
          body.innerHTML = '<p class="subtle-empty-note">Comprobando servicios de Spofy...</p>';
          const rep = await this.diagnostics.runAll();
          renderReport(rep);
        };
        run();
      });
    }

    // ==================== ADMIN BACKUPS, ACTIVITY LOG & TRASH ====================
    openAdminBackups() {
      this.openSubpanel('Copias de seguridad', 'Respaldo de metadatos del catálogo (JSON)', (body) => {
        body.innerHTML = `
          <div class="diag-card">
            <p style="font-size:12.5px; color:#CFF2D8; line-height:1.4; margin-bottom:10px;">
              Este respaldo guarda títulos, artistas, álbumes, duraciones, referencias de portadas y playlists oficiales en JSON versionado. <b>No equivale a una copia física de los archivos FLAC/MP3 originales</b> ni incluye claves privadas.
            </p>
            <button type="button" class="fav-play-btn" id="adm-bk-export" style="width:100%;">Crear y descargar respaldo del catálogo</button>
          </div>
        `;
        body.querySelector('#adm-bk-export').addEventListener('click', () => {
          const payload = {
            schema: 'spofy_admin_catalog_backup_v1',
            exportedAt: new Date().toISOString(),
            tracksCount: this.app.tracks.length,
            tracks: this.app.tracks,
            playlists: this.app.playlists
          };
          const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `spofy-catalogo-backup-${Date.now()}.json`;
          a.click();
          if (window.activityLog) window.activityLog.record('backup', 'ok', `Respaldo de catálogo exportado (${this.app.tracks.length} pistas)`);
          this.app.showToast('Respaldo del catálogo descargado');
        });
      });
    }

    openActivityLogView() {
      this.openSubpanel('Registro de actividad', 'Eventos administrativos recientes', (body) => {
        const entries = window.activityLog ? window.activityLog.entries : [];
        if (!entries.length) {
          body.innerHTML = '<p class="subtle-empty-note">Aún no hay eventos registrados.</p>';
          return;
        }
        body.innerHTML = `
          <div class="diag-card">
            ${entries
              .slice(0, 40)
              .map(
                (e) => `
              <div class="diag-row">
                <div style="min-width:0;">
                  <div style="font-size:13px; font-weight:800; color:#FFFBEF;">${this.esc(e.summary)}</div>
                  <div style="font-size:11px; color:#9ED1BC;">${new Date(e.timestamp).toLocaleString()} · ${this.esc(e.actor)}</div>
                </div>
                <span class="diag-badge ${e.status}">${this.esc(e.type)}</span>
              </div>`
              )
              .join('')}
          </div>
        `;
      });
    }

    openTrashView() {
      this.openSubpanel('Papelera y recuperación', 'Cargando papelera del servidor...', async (body) => {
        let items = [...this.trash];
        try {
          const remoteTrash = await window.storageEngine.listTrashFromServer();
          if (Array.isArray(remoteTrash)) {
            items = remoteTrash.map((r) => ({
              id: r.id,
              title: r.title,
              artist: r.artist,
              album: r.album || '',
              genre: r.genre || '',
              coverUrl: r.cover_url || '',
              deletedAt: r.deleted_at || new Date().toISOString()
            }));
            this.trash = items;
            this.saveTrash();
          }
        } catch (_) {}

        if (!items.length) {
          body.innerHTML = '<div class="p4-empty-state"><div class="p4-empty-title">Papelera vacía</div><div class="p4-empty-sub">Los registros eliminados del catálogo aparecerán aquí para poder restaurarlos. Los archivos originales de Google Drive nunca se borran automáticamente.</div></div>';
          return;
        }
        body.innerHTML = '';
        const isOwner = Boolean(window.adminAuth && window.adminAuth.isOwner());
        items.forEach((t) => {
          const row = document.createElement('div');
          row.className = 'queue-drag-row';
          row.innerHTML = `
            <div style="min-width:0; flex:1;">
              <div class="p4-track-title">${this.esc(t.title)}</div>
              <div class="p4-track-sub">${this.esc(t.artist)} · Eliminada ${new Date(t.deletedAt).toLocaleDateString()}</div>
            </div>
            <div style="display:flex; gap:6px;">
              <button type="button" class="pill btn-restore" style="padding:5px 10px; font-size:11.5px; color:#C5F542; border-color:#C5F542;">Restaurar</button>
              ${isOwner ? '<button type="button" class="pill btn-del-perm" style="padding:5px 8px; font-size:11.5px; color:#FF9082; border-color:rgba(255,107,122,0.45);">Definitivo</button>' : ''}
            </div>
          `;
          row.querySelector('.btn-restore').addEventListener('click', async () => {
            try {
              const res = await window.storageEngine.restoreTrackOnServer(t.id);
              const restored = res.track ? window.storageEngine.mapDbRowToTrack(res.track) : { ...t };
              delete restored.deletedAt;
              if (!this.app.tracks.some((x) => x.id === restored.id)) {
                this.app.tracks.unshift(restored);
              }
              this.trash = this.trash.filter((x) => x.id !== t.id);
              this.saveTrash();
              this.app.saveLocalState();
              this.refreshStats();
              this.app.renderAll();
              this.openTrashView();
              this.app.showToast('Canción restaurada.');
            } catch (err) {
              this.app.showToast(err.message || 'No se pudo restaurar la canción.');
            }
          });
          const permBtn = row.querySelector('.btn-del-perm');
          if (permBtn) {
            permBtn.addEventListener('click', async () => {
              if (!window.confirm(`¿Eliminar definitivamente el registro "${t.title}" de la base de datos? (Esta acción es irreversible; el archivo original en Google Drive NO se eliminará).`)) return;
              try {
                await window.storageEngine.deleteTrackPermanentOnServer(t.id);
                this.trash = this.trash.filter((x) => x.id !== t.id);
                this.saveTrash();
                this.openTrashView();
                this.app.showToast('Registro eliminado definitivamente.');
              } catch (err) {
                this.app.showToast(err.message || 'No se pudo eliminar el registro.');
              }
            });
          }
          body.appendChild(row);
        });
      });
    }

    // ==================== OWNER-ONLY ADMINISTRATORS MANAGEMENT ====================
    openAdminsManager() {
      if (!window.adminAuth || !window.adminAuth.isOwner()) {
        this.app.showToast('Solo el administrador principal puede gestionar administradores.');
        return;
      }

      this.openSubpanel('Administradores', 'Solo el administrador principal puede gestionar accesos', async (body) => {
        const loadAndRender = async () => {
          body.innerHTML = '<p class="subtle-empty-note">Cargando administradores...</p>';
          try {
            const admins = await window.adminAuth.listAdmins();
            body.innerHTML = `
              <div class="diag-card">
                <div style="font-size:13.5px; font-weight:900; color:#C5F542; margin-bottom:8px;">Crear nuevo administrador</div>
                <div class="form-group" style="margin-bottom:8px;">
                  <input type="text" id="new-adm-user" class="form-input" placeholder="Nombre de usuario" />
                </div>
                <div class="form-group" style="margin-bottom:10px;">
                  <input type="password" id="new-adm-nip" inputmode="numeric" maxlength="4" class="form-input" placeholder="NIP de 4 dígitos" />
                </div>
                <button type="button" class="fav-play-btn" id="btn-create-sec-admin" style="width:100%; height:40px; font-size:13px;">+ Crear administrador</button>
              </div>
              <div id="adm-users-list"></div>
            `;

            body.querySelector('#btn-create-sec-admin').addEventListener('click', async () => {
              const u = body.querySelector('#new-adm-user').value.trim();
              const n = body.querySelector('#new-adm-nip').value.trim();
              try {
                await window.adminAuth.createAdmin(u, n);
                if (window.activityLog) window.activityLog.record('admin_create', 'ok', `Administrador creado: ${u}`);
                this.app.showToast(`Administrador "${u}" creado`);
                loadAndRender();
              } catch (err) {
                this.app.showToast(err.message);
              }
            });

            const listEl = body.querySelector('#adm-users-list');
            admins.forEach((a) => {
              const isOwner = a.role === 'owner';
              const card = document.createElement('div');
              card.className = 'diag-card';
              card.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
                  <div>
                    <div style="font-size:15px; font-weight:900; color:#FFFBEF;">${this.esc(a.username)}</div>
                    <div style="font-size:11.5px; color:#9ED1BC;">${isOwner ? 'Administrador principal' : 'Administrador secundario'} · ${a.is_active ? 'Activo' : 'Desactivado'}</div>
                  </div>
                  <span class="diag-badge ${a.is_active ? 'ok' : 'err'}">${isOwner ? 'Principal' : (a.is_active ? 'Activo' : 'Inactivo')}</span>
                </div>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                  <button type="button" class="pill btn-adm-reset-nip" style="padding:5px 10px; font-size:11.5px;">Cambiar NIP</button>
                  ${!isOwner ? `<button type="button" class="pill btn-adm-toggle" style="padding:5px 10px; font-size:11.5px;">${a.is_active ? 'Desactivar' : 'Activar'}</button>` : ''}
                  ${!isOwner ? `<button type="button" class="pill btn-adm-del" style="padding:5px 10px; font-size:11.5px; color:#FF9082; border-color:rgba(255,107,122,0.45);">Eliminar</button>` : ''}
                </div>
              `;

              card.querySelector('.btn-adm-reset-nip').addEventListener('click', async () => {
                const newNip = window.prompt(`Nuevo NIP de 4 dígitos para ${a.username}:`);
                if (!newNip) return;
                try {
                  await window.adminAuth.resetAdminNip(a.id, newNip.trim());
                  if (window.activityLog) window.activityLog.record('admin_nip_reset', 'ok', `NIP actualizado para ${a.username}`);
                  this.app.showToast('NIP actualizado correctamente');
                } catch (err) {
                  this.app.showToast(err.message);
                }
              });

              const togBtn = card.querySelector('.btn-adm-toggle');
              if (togBtn) {
                togBtn.addEventListener('click', async () => {
                  try {
                    await window.adminAuth.updateAdmin(a.id, { is_active: !a.is_active });
                    if (window.activityLog) window.activityLog.record('admin_update', 'ok', `${a.username} ${!a.is_active ? 'activado' : 'desactivado'}`);
                    loadAndRender();
                  } catch (err) {
                    this.app.showToast(err.message);
                  }
                });
              }

              const delBtn = card.querySelector('.btn-adm-del');
              if (delBtn) {
                delBtn.addEventListener('click', async () => {
                  if (!window.confirm(`¿Eliminar definitivamente el acceso administrativo de "${a.username}"?`)) return;
                  try {
                    await window.adminAuth.deleteAdmin(a.id);
                    if (window.activityLog) window.activityLog.record('admin_delete', 'warn', `Acceso eliminado: ${a.username}`);
                    this.app.showToast('Administrador eliminado');
                    loadAndRender();
                  } catch (err) {
                    this.app.showToast(err.message);
                  }
                });
              }

              listEl.appendChild(card);
            });
          } catch (err) {
            body.innerHTML = `<p class="subtle-empty-note" style="color:#FF9082;">${this.esc(err.message)}</p>`;
          }
        };
        loadAndRender();
      });
    }

    bindEvents() {
      const backBtn = document.getElementById('admin-back-btn');
      if (backBtn) backBtn.addEventListener('click', () => this.close(false));

      const exitBtn = document.getElementById('adm-exit-editor-btn');
      if (exitBtn) exitBtn.addEventListener('click', () => this.close(true));

      // Stats clicks
      const sSongs = document.getElementById('adm-stat-btn-songs');
      if (sSongs) sSongs.addEventListener('click', () => this.openManageSongs());
      const sAlb = document.getElementById('adm-stat-btn-albums');
      if (sAlb) sAlb.addEventListener('click', () => { this.close(false); this.app.switchScreen('screen-library'); this.app.libraryController.setTab('albums'); });
      const sArt = document.getElementById('adm-stat-btn-artists');
      if (sArt) sArt.addEventListener('click', () => { this.close(false); this.app.switchScreen('screen-library'); this.app.libraryController.setTab('artists'); });

      // Primary actions
      const upBtn = document.getElementById('adm-btn-upload');
      if (upBtn) {
        upBtn.addEventListener('click', () => {
          this.close(false);
          this.app.switchScreen('screen-library');
          if (this.app.libraryController) this.app.libraryController.setTab('upload');
        });
      }
      const syncBtn = document.getElementById('adm-btn-sync');
      if (syncBtn) syncBtn.addEventListener('click', () => this.openSyncPanel());

      // Tool rows
      const bindRow = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
      bindRow('adm-row-admins', () => this.openAdminsManager());
      bindRow('adm-row-manage-songs', () => this.openManageSongs());
      bindRow('adm-row-backups', () => this.openAdminBackups());
      bindRow('adm-row-activity', () => this.openActivityLogView());
      bindRow('adm-row-diagnostics', () => this.openDiagnosticsView());
      bindRow('adm-row-trash', () => this.openTrashView());
      bindRow('adm-row-bulby-admin', () => {
        this.openSubpanel('Administración de Bulby', 'Estado del motor local e IA remota', (body) => {
          const st = window.bulbyAIClient ? window.bulbyAIClient.remoteStatus : 'unconfigured';
          body.innerHTML = `
            <div class="diag-card">
              <div class="diag-row"><span>Motor local de comandos</span><span class="diag-badge ok">Activo</span></div>
              <div class="diag-row"><span>Edge Function bulby-ai</span><span class="diag-badge ${st === 'ready' ? 'ok' : 'gray'}">${st === 'ready' ? 'Configurada' : 'Sin GEMINI_API_KEY'}</span></div>
              <div class="diag-row"><span>Privacidad</span><span class="diag-badge ok">Conversaciones privadas aisladas</span></div>
            </div>
            <p style="font-size:12px; color:#9ED1BC;">Las claves del proveedor de IA se configuran exclusivamente en Supabase Secrets, nunca en el cliente.</p>
          `;
        });
      });

      // Custom Spofy Username + 4-Digit NIP Auth Modal & Keypad
      const closeAuth = document.getElementById('btn-close-admin-auth');
      if (closeAuth) {
        closeAuth.addEventListener('click', () => {
          this.nipBuffer = '';
          this.updateNipDots();
          document.getElementById('admin-auth-modal').classList.remove('open');
          if (window.listenerAuth && typeof window.listenerAuth.restoreFromAdminIfNeeded === 'function') {
            window.listenerAuth.restoreFromAdminIfNeeded();
          }
        });
      }

      document.querySelectorAll('#adm-nip-keypad [data-digit]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (this.nipBuffer.length >= 4) return;
          this.nipBuffer += btn.dataset.digit;
          this.updateNipDots();
        });
      });

      const clearKey = document.getElementById('adm-key-clear');
      if (clearKey) {
        clearKey.addEventListener('click', () => {
          this.nipBuffer = '';
          this.updateNipDots();
        });
      }

      const backKey = document.getElementById('adm-key-back');
      if (backKey) {
        backKey.addEventListener('click', () => {
          this.nipBuffer = this.nipBuffer.slice(0, -1);
          this.updateNipDots();
        });
      }

      // Allow physical keyboard digits while modal is open (when not typing in username input)
      window.addEventListener('keydown', (e) => {
        const modal = document.getElementById('admin-auth-modal');
        if (!modal || !modal.classList.contains('open')) return;
        if (document.activeElement && document.activeElement.id === 'adm-auth-username') return;
        if (/^\d$/.test(e.key) && this.nipBuffer.length < 4) {
          this.nipBuffer += e.key;
          this.updateNipDots();
        } else if (e.key === 'Backspace') {
          this.nipBuffer = this.nipBuffer.slice(0, -1);
          this.updateNipDots();
        } else if (e.key === 'Enter' && this.nipBuffer.length === 4) {
          document.getElementById('btn-submit-admin-auth')?.click();
        }
      });

      const submitAuth = document.getElementById('btn-submit-admin-auth');
      if (submitAuth) {
        submitAuth.addEventListener('click', async () => {
          const username = document.getElementById('adm-auth-username')?.value || '';
          const errEl = document.getElementById('adm-auth-error');
          if (!username.trim()) {
            if (errEl) errEl.textContent = 'Ingresa tu nombre de usuario.';
            return;
          }
          if (this.nipBuffer.length !== 4) {
            if (errEl) errEl.textContent = 'Ingresa tu NIP de 4 dígitos.';
            return;
          }
          submitAuth.disabled = true;
          submitAuth.textContent = 'Verificando...';
          if (errEl) errEl.textContent = '';
          try {
            await window.adminAuth.signInWithNip(username, this.nipBuffer);
            this.nipBuffer = '';
            this.updateNipDots();
            document.getElementById('admin-auth-modal').classList.remove('open');
            this.open();
            this.app.showToast('Acceso administrativo verificado');
          } catch (err) {
            this.nipBuffer = '';
            this.updateNipDots();
            if (errEl) errEl.textContent = err.message;
          } finally {
            submitAuth.disabled = false;
            submitAuth.textContent = 'Ingresar';
          }
        });
      }

      const lockSel = document.getElementById('adm-lock-timeout');
      if (lockSel && window.adminAuth) {
        lockSel.value = String(window.adminAuth.lockMinutes);
        lockSel.addEventListener('change', (e) => {
          window.adminAuth.setLockMinutes(Number(e.target.value));
          this.app.showToast(`Bloqueo por inactividad: ${e.target.value} min`);
        });
      }
    }
  }

  window.AdminController = AdminController;
})();
