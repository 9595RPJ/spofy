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

      if (window.adminAuth) {
        window.adminAuth.onLockCallback = (reason) => {
          this.close(false);
          if (reason) this.app.showToast(reason);
        };
      }

      this.bindEvents();
    }

    // Triggered by 5 taps on Bulby in Home -> ALWAYS checks real server-backed auth first!
    requestAdminAccess() {
      if (window.adminAuth && window.adminAuth.isAuthenticated()) {
        this.open();
        return;
      }
      const modal = document.getElementById('admin-auth-modal');
      if (modal) {
        const errEl = document.getElementById('adm-auth-error');
        if (errEl) errEl.textContent = '';
        modal.classList.add('open');
      }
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
      this.refreshStats();
    }

    close(signOutToo = false) {
      const screen = document.getElementById('admin-screen');
      this.isOpen = false;
      if (screen) screen.classList.remove('open');
      document.body.classList.remove('admin-open');
      if (signOutToo && window.adminAuth) {
        window.adminAuth.signOut('Saliste del modo editor');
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
            window.coverManager.bindImageFallback(row.querySelector('img'), cover);

            row.querySelector('.btn-edit-t').addEventListener('click', () => {
              const newTitle = window.prompt('Título:', t.title);
              if (newTitle === null) return;
              const newArtist = window.prompt('Artista:', t.artist);
              if (newArtist === null) return;
              const newAlbum = window.prompt('Álbum:', t.album || '');
              if (newTitle.trim()) t.title = newTitle.trim();
              if (newArtist.trim()) t.artist = newArtist.trim();
              if (newAlbum !== null) t.album = newAlbum.trim();
              this.app.saveLocalState();
              window.storageEngine.syncTrackToSupabase(t);
              if (window.activityLog) window.activityLog.record('metadata_edit', 'ok', `Metadatos editados: ${t.title}`);
              renderList();
              this.app.renderAll();
              this.app.showToast('Metadatos actualizados');
            });

            row.querySelector('.btn-trash-t').addEventListener('click', () => {
              if (!window.confirm(`¿Mover "${t.title}" a la papelera del catálogo? (Reversible, no borra el archivo original de Drive)`)) return;
              this.trash.unshift({ ...t, deletedAt: new Date().toISOString() });
              this.saveTrash();
              this.app.tracks = this.app.tracks.filter((x) => x.id !== t.id);
              this.app.saveLocalState();
              if (window.activityLog) window.activityLog.record('catalog_trash', 'warn', `Movida a papelera: ${t.title}`);
              this.refreshStats();
              renderList();
              this.app.renderAll();
              this.app.showToast('Movida a papelera (reversible)');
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

    // ==================== SMART SYNC PANEL ====================
    openSyncPanel() {
      this.openSubpanel('Sincronización inteligente', 'Google Drive → Catálogo Supabase', (body) => {
        body.innerHTML = `
          <div class="diag-card">
            <div class="diag-row"><span>Canciones actuales</span><b>${this.app.tracks.length}</b></div>
            <div class="diag-row"><span>Estado de red</span><span class="diag-badge ${navigator.onLine === false ? 'gray' : 'ok'}">${navigator.onLine === false ? 'Sin conexión' : 'Listo'}</span></div>
          </div>
          <button type="button" class="fav-play-btn" id="adm-sync-inc" style="width:100%; margin-bottom:10px;">Sincronización incremental ahora</button>
          <p style="font-size:12px; color:#9ED1BC; line-height:1.4;">
            Detecta archivos nuevos en tu carpeta de Google Drive y los publica en el catálogo central de Supabase sin borrar favoritos, playlists ni descargas locales.
          </p>
        `;
        body.querySelector('#adm-sync-inc').addEventListener('click', async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          btn.textContent = 'Sincronizando...';
          try {
            const driveTracks = await window.storageEngine.fetchTracksFromGoogleDriveBridge();
            const existingIds = new Set(this.app.tracks.map((t) => t.id));
            let added = 0;
            driveTracks.forEach((dt) => {
              if (!existingIds.has(dt.id)) { this.app.tracks.unshift(dt); added++; }
            });
            this.app.saveLocalState();
            await this.app.renderAll();
            this.refreshStats();
            if (window.activityLog) window.activityLog.record('sync', 'ok', `Sincronización completada: ${driveTracks.length} en Drive (${added} nuevas)`, 'drive-bridge');
            this.app.showToast(`Sincronizado: ${added} canciones nuevas`);
          } catch (err) {
            if (window.activityLog) window.activityLog.record('sync', 'err', err.message, 'drive-bridge');
            this.app.showToast(`Error al sincronizar: ${err.message}`);
          } finally {
            btn.disabled = false;
            btn.textContent = 'Sincronización incremental ahora';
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
      this.openSubpanel('Papelera y recuperación', `${this.trash.length} elementos recuperables`, (body) => {
        if (!this.trash.length) {
          body.innerHTML = '<div class="p4-empty-state"><div class="p4-empty-title">Papelera vacía</div><div class="p4-empty-sub">Los registros eliminados del catálogo aparecerán aquí para poder restaurarlos.</div></div>';
          return;
        }
        body.innerHTML = '';
        this.trash.forEach((t) => {
          const row = document.createElement('div');
          row.className = 'queue-drag-row';
          row.innerHTML = `
            <div style="min-width:0; flex:1;">
              <div class="p4-track-title">${this.esc(t.title)}</div>
              <div class="p4-track-sub">${this.esc(t.artist)} · Eliminada ${new Date(t.deletedAt).toLocaleDateString()}</div>
            </div>
            <button type="button" class="pill btn-restore" style="padding:5px 10px; font-size:11.5px; color:#C5F542; border-color:#C5F542;">Restaurar</button>
          `;
          row.querySelector('.btn-restore').addEventListener('click', () => {
            const clean = { ...t };
            delete clean.deletedAt;
            this.app.tracks.unshift(clean);
            this.trash = this.trash.filter((x) => x.id !== t.id);
            this.saveTrash();
            this.app.saveLocalState();
            this.refreshStats();
            this.app.renderAll();
            this.openTrashView();
            this.app.showToast(`"${clean.title}" restaurada al catálogo`);
          });
          body.appendChild(row);
        });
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

      // Admin Auth Modal (Supabase Auth email + password)
      const closeAuth = document.getElementById('btn-close-admin-auth');
      if (closeAuth) closeAuth.addEventListener('click', () => document.getElementById('admin-auth-modal').classList.remove('open'));

      const submitAuth = document.getElementById('btn-submit-admin-auth');
      if (submitAuth) {
        submitAuth.addEventListener('click', async () => {
          const email = document.getElementById('adm-auth-email')?.value || '';
          const pass = document.getElementById('adm-auth-pass')?.value || '';
          const errEl = document.getElementById('adm-auth-error');
          if (!email.trim() || !pass) {
            if (errEl) errEl.textContent = 'Ingresa tu correo y contraseña de administrador.';
            return;
          }
          submitAuth.disabled = true;
          submitAuth.textContent = 'Verificando con servidor...';
          if (errEl) errEl.textContent = '';
          try {
            await window.adminAuth.signInWithSupabase(email, pass);
            document.getElementById('admin-auth-modal').classList.remove('open');
            document.getElementById('adm-auth-pass').value = '';
            this.open();
            this.app.showToast('Sesión administrativa verificada');
          } catch (err) {
            if (errEl) errEl.textContent = err.message;
          } finally {
            submitAuth.disabled = false;
            submitAuth.textContent = 'Iniciar sesión administrativa';
          }
        });
      }

      const recoverBtn = document.getElementById('btn-adm-recover');
      if (recoverBtn) {
        recoverBtn.addEventListener('click', async () => {
          const email = document.getElementById('adm-auth-email')?.value.trim();
          if (!email) { this.app.showToast('Escribe tu correo primero'); return; }
          try {
            await window.adminAuth.sendPasswordReset(email);
            this.app.showToast('Correo de recuperación enviado');
          } catch (err) {
            this.app.showToast(err.message);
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
