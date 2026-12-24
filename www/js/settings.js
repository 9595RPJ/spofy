// Spofy Phase 6 – Full-Screen Personal Settings Controller (Ajustes – Left Reference)
// Provides complete user-facing configuration: Profile Editor, Playback, Downloads, Appearance,
// Bulby Voice & Personality, Memory & Privacy, Catalog & App OTA Updates, Storage & Cache,
// Data Saver, Personal JSON Backup/Restore, Help & About, and Selective Reset.

(function () {
  'use strict';

  const APP_WEB_VERSION = '7.1.5.1-cierre-escrituras.1';
  const EXPECTED_SW_CACHE = 'spofy-ui-shell-v15';
  const APK_BASE_VERSION = '1.0 (Capacitor 6)';

  function svgUri(svg) {
    return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
  }

  const FOREST_BANNER_SVG = svgUri(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 220">' +
      '<defs><linearGradient id="fb" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0C4F3E"/><stop offset="50%" stop-color="#1A7D60"/><stop offset="100%" stop-color="#072D25"/></linearGradient></defs>' +
      '<rect width="600" height="220" fill="url(#fb)"/>' +
      '<circle cx="430" cy="40" r="85" fill="#A9E86C" opacity="0.16"/>' +
      '<path d="M0 150 L95 85 L195 135 L315 68 L440 128 L535 76 L600 115 L600 220 L0 220 Z" fill="#0A4135"/>' +
      '<path d="M0 175 L60 130 L110 170 L170 118 L245 178 L340 125 L430 170 L515 112 L600 165 L600 220 L0 220 Z" fill="#062B23"/>' +
    '</svg>'
  );

  class SettingsController {
    constructor(app) {
      this.app = app;
      this.isOpen = false;
      this.bulby = null;
      this._bound = false;
    }

    esc(str) {
      return this.app.escapeHtml(str);
    }

    init() {
      if (this._bound) return;
      this._bound = true;

      if (window.userPrefs) window.userPrefs.applyToDOM();

      const bannerImg = document.getElementById('settings-profile-banner-img');
      if (bannerImg) bannerImg.src = FOREST_BANNER_SVG;

      const stage = document.getElementById('settings-bulby-stage');
      if (stage && window.BulbyAvatarController) {
        this.bulby = new window.BulbyAvatarController(stage, 'bp');
        this.bulby.setVisible(false);
        // Support 5 consecutive taps on Bulby in Settings (≤ 3s) to open Admin Auth modal
        let settingsTapTs = [];
        stage.addEventListener('click', (e) => {
          const now = Date.now();
          settingsTapTs = settingsTapTs.filter((ts) => now - ts <= 3000);
          settingsTapTs.push(now);
          if (settingsTapTs.length >= 5) {
            e.preventDefault();
            e.stopPropagation();
            settingsTapTs = [];
            if (this.app && this.app.adminController) {
              this.app.adminController.openAuthOrPanel();
            }
          }
        });
      }

      this.bindEvents();
    }

    async open() {
      const screen = document.getElementById('settings-screen');
      if (!screen) return;
      this.isOpen = true;
      screen.classList.add('open');
      document.body.classList.add('settings-open');

      this.refreshMainSummary();
      if (this.bulby) {
        this.bulby.setVisible(true);
        this.bulby.triggerTapReaction();
      }
    }

    close() {
      const screen = document.getElementById('settings-screen');
      if (!screen) return;
      this.isOpen = false;
      screen.classList.remove('open');
      document.body.classList.remove('settings-open');
      if (this.bulby) this.bulby.setVisible(false);
    }

    async refreshMainSummary() {
      const cfg = window.storageEngine ? window.storageEngine.config : {};
      const name = (cfg.userName || '').trim();
      const nameEl = document.getElementById('settings-profile-name');
      if (nameEl) nameEl.textContent = name || 'Tu perfil';

      // Sync Bulby spoken replies toggle
      const voiceChk = document.getElementById('settings-bulby-voice-toggle');
      if (voiceChk && window.bulbyMemory) {
        voiceChk.checked = Boolean(window.bulbyMemory.prefs.spokenReplies);
      }

      // Real dynamic downloads size
      const dlVal = document.getElementById('settings-downloads-size');
      if (dlVal && window.downloadManager) {
        const stats = await window.downloadManager.getStorageSummary();
        const bytes = stats.usedBytes || 0;
        dlVal.textContent = bytes >= 1024 * 1024 * 1024
          ? `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
          : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
      }

      // Avatar mode (Bulby vs Photo)
      const stage = document.getElementById('settings-bulby-stage');
      const photo = document.getElementById('settings-profile-photo');
      const p = window.userPrefs ? window.userPrefs.prefs : {};
      if (p.avatarType === 'photo' && p.avatarPhotoDataUrl && photo && stage) {
        photo.src = p.avatarPhotoDataUrl;
        photo.style.display = 'block';
        stage.style.display = 'none';
      } else if (photo && stage) {
        photo.style.display = 'none';
        stage.style.display = 'block';
      }
    }

    openSubpanel(title, subtitle, renderFn) {
      if (this.app.libraryController) {
        this.app.libraryController.openSubview('settings_sub', title, subtitle, renderFn);
      }
    }

    // ==================== 3.2 EDIT PROFILE ====================
    openProfileEditor() {
      const cfg = window.storageEngine ? window.storageEngine.config : {};
      const p = window.userPrefs.prefs;
      this.openSubpanel('Editar perfil', 'Tu nombre y apariencia en Spofy', (body) => {
        body.innerHTML = `
          <div class="form-group">
            <label class="form-label">Tu nombre personal</label>
            <input type="text" id="ep-name" class="form-input" placeholder="Ej. María, Carlos..." value="${this.esc(cfg.userName || '')}" />
          </div>
          <div class="form-group">
            <label class="form-label">Avatar del perfil</label>
            <select id="ep-avatar-type" class="form-select">
              <option value="bulby" ${p.avatarType === 'bulby' ? 'selected' : ''}>Bulby animado</option>
              <option value="photo" ${p.avatarType === 'photo' ? 'selected' : ''}>Fotografía personalizada</option>
              <option value="default" ${p.avatarType === 'default' ? 'selected' : ''}>Predeterminado</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Subir fotografía (opcional)</label>
            <input type="file" id="ep-photo-file" accept="image/*" class="form-input" />
          </div>
          <label class="fp-sheet-option"><span>Mostrar mi nombre en Inicio</span><input type="checkbox" id="ep-show-home" ${p.showNameOnHome ? 'checked' : ''} style="width:18px;height:18px;accent-color:#C5F542;" /></label>
          <button type="button" class="btn-primary-emerald" id="ep-save-btn" style="margin-top:12px;">Guardar perfil</button>
        `;

        let pendingPhoto = p.avatarPhotoDataUrl || '';
        body.querySelector('#ep-photo-file').addEventListener('change', (e) => {
          const f = e.target.files[0];
          if (!f) return;
          const r = new FileReader();
          r.onload = (ev) => {
            pendingPhoto = ev.target.result;
            body.querySelector('#ep-avatar-type').value = 'photo';
          };
          r.readAsDataURL(f);
        });

        body.querySelector('#ep-save-btn').addEventListener('click', () => {
          const newName = body.querySelector('#ep-name').value.trim();
          window.storageEngine.saveCloudConfig({ userName: newName });
          window.userPrefs.save({
            avatarType: body.querySelector('#ep-avatar-type').value,
            avatarPhotoDataUrl: pendingPhoto,
            showNameOnHome: body.querySelector('#ep-show-home').checked
          });
          this.app.applyUserConfigToUI();
          this.refreshMainSummary();
          document.getElementById('p4-subview-modal').classList.remove('open');
          this.app.showToast('Perfil actualizado');
        });
      });
    }

    // ==================== 4. PLAYBACK SETTINGS ====================
    openPlaybackSettings() {
      const p = window.userPrefs.prefs;
      this.openSubpanel('Reproducción', 'Calidad, continuidad, fundido y fondo', (body) => {
        body.innerHTML = `
          <div class="diag-card">
            <div style="font-size:13px; font-weight:900; color:#C5F542; margin-bottom:6px;">Calidad de audio</div>
            <p style="font-size:12px; color:#9ED1BC; margin-bottom:10px; line-height:1.4;">
              Spofy reproduce tus archivos en su formato original (FLAC/MP3) sin conversiones ni recodificación.
            </p>
            <div class="form-group">
              <label class="form-label">Calidad en WiFi</label>
              <select id="pb-wifi-q" class="form-select">
                <option value="original" ${p.wifiQuality === 'original' ? 'selected' : ''}>Calidad original (FLAC/MP3)</option>
                <option value="auto" ${p.wifiQuality === 'auto' ? 'selected' : ''}>Automática</option>
              </select>
            </div>
            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label">Calidad en datos móviles</label>
              <select id="pb-mob-q" class="form-select">
                <option value="original" ${p.mobileQuality === 'original' ? 'selected' : ''}>Calidad original</option>
                <option value="auto" ${p.mobileQuality === 'auto' ? 'selected' : ''}>Automática (prioriza descargas)</option>
              </select>
            </div>
          </div>

          <div class="diag-card">
            <div style="font-size:13px; font-weight:900; color:#C5F542; margin-bottom:6px;">Reproducción continua</div>
            <label class="fp-sheet-option"><span>Continuar donde lo dejé</span><input type="checkbox" id="pb-resume" ${p.resumeWhereLeft ? 'checked' : ''} style="width:18px;height:18px;accent-color:#C5F542;" /></label>
            <label class="fp-sheet-option"><span>Reproducir siguiente automáticamente</span><input type="checkbox" id="pb-auto" ${p.autoplayNext ? 'checked' : ''} style="width:18px;height:18px;accent-color:#C5F542;" /></label>
            <label class="fp-sheet-option"><span>Mostrar etiqueta de formato (FLAC/MP3)</span><input type="checkbox" id="pb-fmt" ${window.audioMetadataInspector.showFormatBadge ? 'checked' : ''} style="width:18px;height:18px;accent-color:#C5F542;" /></label>
            <div class="form-group" style="margin-top:8px;">
              <label class="form-label">Fundido entre canciones (Crossfade): <b id="pb-cf-val" style="color:#C5F542;">${p.crossfadeSec ? `${p.crossfadeSec} s` : 'Desactivado'}</b></label>
              <input type="range" id="pb-cf" min="0" max="12" step="1" value="${p.crossfadeSec || 0}" style="width:100%; accent-color:#C5F542;" />
            </div>
            <p style="font-size:11.5px; color:#9ED1BC;">Normalización de volumen (ReplayGain): No disponible aún sin lectura de etiquetas ReplayGain en el motor web.</p>
          </div>

          <div class="diag-card">
            <div style="font-size:13px; font-weight:900; color:#C5F542; margin-bottom:8px;">Fondo del reproductor</div>
            <select id="pb-bg" class="form-select">
              <option value="dynamic" ${p.playerBgMode === 'dynamic' ? 'selected' : ''}>Fondo dinámico según portada</option>
              <option value="forest" ${p.playerBgMode === 'forest' ? 'selected' : ''}>Verde bosque original</option>
              <option value="dark" ${p.playerBgMode === 'dark' ? 'selected' : ''}>Fondo oscuro</option>
              <option value="amoled" ${p.playerBgMode === 'amoled' ? 'selected' : ''}>Fondo negro AMOLED</option>
            </select>
          </div>
        `;

        const sync = () => {
          const cf = Number(body.querySelector('#pb-cf').value);
          body.querySelector('#pb-cf-val').textContent = cf ? `${cf} s` : 'Desactivado';
          window.userPrefs.save({
            wifiQuality: body.querySelector('#pb-wifi-q').value,
            mobileQuality: body.querySelector('#pb-mob-q').value,
            resumeWhereLeft: body.querySelector('#pb-resume').checked,
            autoplayNext: body.querySelector('#pb-auto').checked,
            crossfadeSec: cf,
            playerBgMode: body.querySelector('#pb-bg').value
          });
          window.audioMetadataInspector.setShowFormatBadge(body.querySelector('#pb-fmt').checked);
        };
        body.querySelectorAll('select, input').forEach((el) => el.addEventListener('change', sync));
        body.querySelector('#pb-cf').addEventListener('input', sync);
      });
    }

    // ==================== 5. DOWNLOADS SETTINGS ====================
    openDownloadsSettings() {
      const p = window.userPrefs.prefs;
      this.openSubpanel('Descargas', 'Calidad, red y almacenamiento local', async (body) => {
        const stats = await window.downloadManager.getStorageSummary();
        const mb = (stats.usedBytes / (1024 * 1024)).toFixed(1);
        const freeGB = stats.freeBytes ? (stats.freeBytes / (1024 * 1024 * 1024)).toFixed(1) : 'No disponible';

        body.innerHTML = `
          <div class="diag-card">
            <div style="font-size:14px; font-weight:900; color:#FFFBEF;">${mb} MB utilizados · ${freeGB} GB libres</div>
            <div style="font-size:12px; color:#9ED1BC; margin-top:3px;">Ubicación actual: Almacenamiento privado local (IndexedDB)</div>
            <button type="button" class="fav-play-btn" id="ds-open-mgr" style="width:100%; height:40px; margin-top:10px; font-size:13px;">Ver y administrar canciones descargadas</button>
          </div>
          <div class="diag-card">
            <label class="fp-sheet-option"><span>Descargar solo con WiFi</span><input type="checkbox" id="ds-wifi" ${p.downloadWifiOnly ? 'checked' : ''} style="width:18px;height:18px;accent-color:#C5F542;" /></label>
            <label class="fp-sheet-option"><span>Confirmar descargas grandes</span><input type="checkbox" id="ds-conf" ${p.confirmLargeDownloads ? 'checked' : ''} style="width:18px;height:18px;accent-color:#C5F542;" /></label>
            <label class="fp-sheet-option"><span>Conservar calidad original (FLAC/MP3)</span><input type="checkbox" checked disabled style="width:18px;height:18px;accent-color:#C5F542;" /></label>
            <div class="form-group" style="margin-top:8px;">
              <label class="form-label">Descargas simultáneas máximas</label>
              <select id="ds-max" class="form-select">
                <option value="1" ${p.maxConcurrentDownloads === 1 ? 'selected' : ''}>1 descarga a la vez</option>
                <option value="2" ${p.maxConcurrentDownloads === 2 ? 'selected' : ''}>2 descargas simultáneas (Recomendado)</option>
                <option value="3" ${p.maxConcurrentDownloads === 3 ? 'selected' : ''}>3 descargas simultáneas</option>
              </select>
            </div>
          </div>
        `;
        body.querySelector('#ds-open-mgr').addEventListener('click', () => {
          this.app.libraryController.openDownloadsView();
        });
        const save = () => window.userPrefs.save({
          downloadWifiOnly: body.querySelector('#ds-wifi').checked,
          confirmLargeDownloads: body.querySelector('#ds-conf').checked,
          maxConcurrentDownloads: Number(body.querySelector('#ds-max').value)
        });
        body.querySelectorAll('input, select').forEach((el) => el.addEventListener('change', save));
      });
    }

    // ==================== 6. APPEARANCE SETTINGS ====================
    openAppearanceSettings() {
      const p = window.userPrefs.prefs;
      const accents = [
        { id: 'lime', hex: '#C5F542', label: 'Lima' },
        { id: 'emerald', hex: '#1FB678', label: 'Esmeralda' },
        { id: 'mint', hex: '#57C7A3', label: 'Menta' },
        { id: 'blue', hex: '#38BDF8', label: 'Azul' },
        { id: 'violet', hex: '#A78BFA', label: 'Violeta' },
        { id: 'coral', hex: '#FF6B7A', label: 'Coral' }
      ];
      const homeSections = [
        ['sec-continue-listening', 'Sigue escuchando'],
        ['sec-made-for-you', 'Hecho para ti'],
        ['sec-moods', '¿Cómo te sientes hoy?'],
        ['sec-trends-mx', 'Tendencias en México'],
        ['sec-trends-global', 'Top mundial'],
        ['sec-new-releases', 'Recién lanzado'],
        ['sec-collection', 'Tu música'],
        ['sec-bulby-recs', 'Bulby te recomienda']
      ];

      this.openSubpanel('Apariencia', 'Tema, acento, texto y secciones de Inicio', (body) => {
        body.innerHTML = `
          <div class="diag-card">
            <div class="form-group">
              <label class="form-label">Tema principal</label>
              <select id="ap-theme" class="form-select">
                <option value="forest" ${p.theme === 'forest' ? 'selected' : ''}>Bosque original (Predeterminado)</option>
                <option value="deep" ${p.theme === 'deep' ? 'selected' : ''}>Verde profundo</option>
                <option value="amoled" ${p.theme === 'amoled' ? 'selected' : ''}>Negro AMOLED</option>
              </select>
            </div>
            <label class="form-label">Color de acento</label>
            <div class="p6-swatch-row">
              ${accents.map((a) => `<button type="button" class="p6-swatch ${p.accent === a.id ? 'active' : ''}" data-acc="${a.id}" title="${a.label}" style="background:${a.hex};"></button>`).join('')}
            </div>
            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label">Tamaño de texto</label>
              <select id="ap-text" class="form-select">
                <option value="small" ${p.textSize === 'small' ? 'selected' : ''}>Pequeño</option>
                <option value="normal" ${p.textSize === 'normal' ? 'selected' : ''}>Normal</option>
                <option value="large" ${p.textSize === 'large' ? 'selected' : ''}>Grande</option>
              </select>
            </div>
          </div>

          <div class="diag-card">
            <div style="font-size:13px; font-weight:900; color:#C5F542; margin-bottom:6px;">Secciones visibles en Inicio</div>
            ${homeSections.map(([id, lbl]) => `
              <label class="fp-sheet-option" style="padding:7px 0;">
                <span>${lbl}</span>
                <input type="checkbox" class="ap-sec-chk" data-sec="${id}" ${p.homeSections[id] !== false ? 'checked' : ''} style="width:18px;height:18px;accent-color:#C5F542;" />
              </label>
            `).join('')}
          </div>
          <button type="button" class="pill" id="ap-reset-btn" style="width:100%; text-align:center;">Restaurar apariencia original</button>
        `;

        body.querySelector('#ap-theme').addEventListener('change', (e) => window.userPrefs.save({ theme: e.target.value }));
        body.querySelector('#ap-text').addEventListener('change', (e) => window.userPrefs.save({ textSize: e.target.value }));
        body.querySelectorAll('.p6-swatch').forEach((sw) => {
          sw.addEventListener('click', () => {
            body.querySelectorAll('.p6-swatch').forEach((s) => s.classList.remove('active'));
            sw.classList.add('active');
            window.userPrefs.save({ accent: sw.dataset.acc });
          });
        });
        body.querySelectorAll('.ap-sec-chk').forEach((chk) => {
          chk.addEventListener('change', () => {
            window.userPrefs.save({ homeSections: { [chk.dataset.sec]: chk.checked } });
          });
        });
        body.querySelector('#ap-reset-btn').addEventListener('click', () => {
          window.userPrefs.resetCategory('appearance');
          this.openAppearanceSettings();
          this.app.showToast('Apariencia original restaurada');
        });
      });
    }

    // ==================== 8. PRIVACY & MEMORY ====================
    openPrivacyAndMemory() {
      const p = window.userPrefs.prefs;
      const bm = window.bulbyMemory;
      this.openSubpanel('Memoria y privacidad', 'Control total de tus datos locales', (body) => {
        body.innerHTML = `
          <div class="diag-card">
            <label class="fp-sheet-option"><span>Autorizar memoria musical de Bulby</span><input type="checkbox" id="pr-mem" ${bm && bm.prefs.memoryConsent === 'granted' ? 'checked' : ''} style="width:18px;height:18px;accent-color:#C5F542;" /></label>
            <label class="fp-sheet-option"><span>Guardar historial de reproducción</span><input type="checkbox" id="pr-ph" ${p.savePlaybackHistory ? 'checked' : ''} style="width:18px;height:18px;accent-color:#C5F542;" /></label>
            <label class="fp-sheet-option"><span>Guardar historial de búsquedas</span><input type="checkbox" id="pr-sh" ${p.saveSearchHistory ? 'checked' : ''} style="width:18px;height:18px;accent-color:#C5F542;" /></label>
            <label class="fp-sheet-option"><span>Modo conversación privada</span><input type="checkbox" id="pr-priv" ${bm && bm.prefs.privateMode ? 'checked' : ''} style="width:18px;height:18px;accent-color:#C5F542;" /></label>
            <label class="fp-sheet-option"><span>Permitir IA externa (cuando esté activa)</span><input type="checkbox" id="pr-ai" ${p.allowExternalAI ? 'checked' : ''} style="width:18px;height:18px;accent-color:#C5F542;" /></label>
          </div>
          <div class="diag-card">
            <div style="font-size:13px; font-weight:900; color:#C5F542; margin-bottom:8px;">Acciones separadas de borrado</div>
            <button type="button" class="fp-sheet-option" id="pr-clr-mem"><span>Borrar memoria musical de Bulby</span><span style="color:#FF9082;">Borrar</span></button>
            <button type="button" class="fp-sheet-option" id="pr-clr-chat"><span>Borrar conversaciones de Bulby</span><span style="color:#FF9082;">Borrar</span></button>
            <button type="button" class="fp-sheet-option" id="pr-clr-ph"><span>Borrar historial de reproducción</span><span style="color:#FF9082;">Borrar</span></button>
            <button type="button" class="fp-sheet-option" id="pr-clr-sh"><span>Borrar historial de búsquedas</span><span style="color:#FF9082;">Borrar</span></button>
          </div>
          <p style="font-size:11.5px; color:#9ED1BC;">Ninguna de estas acciones borra tus canciones, descargas, favoritos ni playlists.</p>
        `;

        body.querySelector('#pr-mem').addEventListener('change', (e) => bm && bm.setMemoryConsent(e.target.checked));
        body.querySelector('#pr-priv').addEventListener('change', (e) => bm && bm.savePrefs({ privateMode: e.target.checked }));
        body.querySelector('#pr-ph').addEventListener('change', (e) => window.userPrefs.save({ savePlaybackHistory: e.target.checked }));
        body.querySelector('#pr-sh').addEventListener('change', (e) => window.userPrefs.save({ saveSearchHistory: e.target.checked }));
        body.querySelector('#pr-ai').addEventListener('change', (e) => {
          const allowed = Boolean(e.target.checked);
          window.userPrefs.save({ allowExternalAI: allowed });
          if (bm) bm.savePrefs({ allowExternalAI: allowed });
          if (!allowed && window.bulbyAIClient) window.bulbyAIClient.cancelPending();
        });

        body.querySelector('#pr-clr-mem').addEventListener('click', () => {
          if (window.confirm('¿Borrar la memoria musical de Bulby?')) { bm.clearAllMemory(); this.app.showToast('Memoria borrada'); }
        });
        body.querySelector('#pr-clr-chat').addEventListener('click', () => {
          if (window.confirm('¿Borrar las conversaciones guardadas?')) { bm.clearAllConversations(); this.app.showToast('Conversaciones borradas'); }
        });
        body.querySelector('#pr-clr-ph').addEventListener('click', () => {
          if (window.confirm('¿Borrar el historial de reproducción?')) {
            if (window.playbackHistory) window.playbackHistory.clearAll();
            else localStorage.removeItem('spofy_playback_history_v1');
            if (this.app.homeController) this.app.homeController.render();
            this.app.showToast('Historial borrado');
          }
        });
        body.querySelector('#pr-clr-sh').addEventListener('click', () => {
          if (window.confirm('¿Borrar el historial de búsquedas?')) { window.searchHistory.clear(); this.app.showToast('Búsquedas borradas'); }
        });
      });
    }

    // ==================== 9. CATALOG & APP OTA UPDATES ====================
    async runUserCatalogUpdate() {
      this.app.showToast('Consultando catálogo publicado...');
      const beforeIds = new Set(this.app.tracks.map((t) => t.id));
      try {
        // User-level catalog update reads published Supabase catalog (never scans full Google Drive!)
        const remote = await window.storageEngine.fetchTracksFromSupabase();
        if (!remote || !remote.length) {
          this.app.showToast('Catálogo al día (0 cambios)');
          return;
        }
        const userLiked = new Set(JSON.parse(localStorage.getItem('spofy_user_liked_ids') || '[]'));
        const offlineMap = window.storageEngine.getOfflineMap();
        let added = 0, updated = 0;
        const byId = new Map(this.app.tracks.map((t) => [t.id, t]));
        remote.forEach((rt) => {
          rt.liked = userLiked.has(rt.id);
          if (offlineMap[rt.id]) rt.blobId = offlineMap[rt.id];
          if (!beforeIds.has(rt.id)) added++;
          else updated++;
          byId.set(rt.id, rt);
        });
        this.app.tracks = Array.from(byId.values());
        this.app.saveLocalState();
        await this.app.renderAll();
        this.app.showToast(`Catálogo actualizado: ${added} nuevas, ${updated} actualizadas`);
      } catch (_) {
        this.app.showToast('Sin conexión para actualizar el catálogo ahora');
      }
    }

    async queryActiveServiceWorkerInfo() {
      if (!('serviceWorker' in navigator)) return { supported: false, cacheName: 'Sin SW', scope: '' };
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        const active = (reg && reg.active) || navigator.serviceWorker.controller;
        if (!active) return { supported: true, cacheName: 'Sin activar aún', scope: reg ? reg.scope : '' };
        return await new Promise((resolve) => {
          const ch = new MessageChannel();
          const timer = setTimeout(() => resolve({ supported: true, cacheName: 'SW activo (sin respuesta de versión)', scope: reg ? reg.scope : '' }), 1200);
          ch.port1.onmessage = (ev) => {
            clearTimeout(timer);
            const d = ev.data || {};
            resolve({ supported: true, cacheName: d.cacheName || 'Desconocida', scope: d.scope || (reg ? reg.scope : '') });
          };
          active.postMessage({ type: 'GET_SW_VERSION' }, [ch.port2]);
        });
      } catch (_) {
        return { supported: true, cacheName: 'No disponible', scope: '' };
      }
    }

    openVersionAndOTA() {
      this.openSubpanel('Versión de Spofy', 'Actualizaciones web OTA y verificación de origen', async (body) => {
        const swInfo = await this.queryActiveServiceWorkerInfo();
        const matchesCache = swInfo.cacheName === EXPECTED_SW_CACHE;
        const pendingFlag = sessionStorage.getItem('spofy_ota_pending_apply');
        const verifiedNotice = pendingFlag
          ? (swInfo.cacheName === EXPECTED_SW_CACHE
            ? `<div style="margin-top:8px; font-size:12px; color:#C5F542; font-weight:800;">Actualización verificada activa: ${this.esc(APP_WEB_VERSION)} (${this.esc(swInfo.cacheName)}).</div>`
            : `<div style="margin-top:8px; font-size:12px; color:#FFD43B; font-weight:800;">La caché activa reporta ${this.esc(swInfo.cacheName)} (esperada: ${this.esc(EXPECTED_SW_CACHE)}). Si persiste, repite la comprobación con red estable.</div>`)
          : '';
        if (pendingFlag) sessionStorage.removeItem('spofy_ota_pending_apply');

        body.innerHTML = `
          <div class="diag-card">
            <div class="diag-row"><span>Versión APK base</span><b>${APK_BASE_VERSION}</b></div>
            <div class="diag-row"><span>Versión web (OTA)</span><b style="color:#C5F542;">${APP_WEB_VERSION}</b></div>
            <div class="diag-row"><span>Caché SW activa</span><b id="ota-sw-cache">${this.esc(swInfo.cacheName)}</b></div>
            <div class="diag-row"><span>Origen WebView</span><b style="font-size:11px;">${this.esc(window.location.origin)}</b></div>
            <div class="diag-row"><span>Alcance SW</span><b style="font-size:11px;">${this.esc(swInfo.scope || window.location.pathname)}</b></div>
            <div class="diag-row"><span>Estado</span><span id="ota-status-badge" class="diag-badge ${navigator.onLine === false ? 'gray' : matchesCache ? 'ok' : 'warn'}">${navigator.onLine === false ? 'Sin conexión' : matchesCache ? 'Verificado' : 'Por verificar'}</span></div>
            ${verifiedNotice}
          </div>
          <div id="ota-action-box" style="margin-bottom:10px;"></div>
          <button type="button" class="fav-play-btn" id="ota-check-btn" style="width:100%; margin-bottom:10px;">Buscar y aplicar actualización OTA</button>
          <p style="font-size:12px; color:#9ED1BC; line-height:1.4;">
            Las actualizaciones OTA conservan tus canciones descargadas, favoritos, playlists e historial. Solo los cambios nativos de Android requieren instalar un nuevo APK.
          </p>
        `;

        const actionBox = body.querySelector('#ota-action-box');
        const statusBadge = body.querySelector('#ota-status-badge');
        const checkBtn = body.querySelector('#ota-check-btn');

        const activateWaitingWorker = (worker) => {
          if (this.app.isPlaying) {
            actionBox.innerHTML = `
              <div class="diag-card" style="border-color:rgba(197,245,66,0.5);">
                <div style="font-size:12.5px; color:#FFFBEF; font-weight:800; margin-bottom:8px;">Hay una nueva versión OTA lista y tienes música reproduciéndose.</div>
                <div style="display:flex; gap:8px;">
                  <button type="button" class="fav-play-btn" id="ota-apply-now" style="flex:1; height:38px; font-size:12px;">Aplicar ahora</button>
                  <button type="button" class="pill" id="ota-postpone" style="flex:1; height:38px; font-size:12px;">Posponer</button>
                </div>
              </div>
            `;
            actionBox.querySelector('#ota-postpone').addEventListener('click', () => {
              actionBox.innerHTML = '';
              statusBadge.textContent = 'Pospuesta (lista)';
              statusBadge.className = 'diag-badge warn';
              this.app.showToast('Actualización pospuesta. Tu reproducción continúa sin interrupciones.');
            });
            actionBox.querySelector('#ota-apply-now').addEventListener('click', () => {
              actionBox.innerHTML = '';
              commitReloadWithWorker(worker);
            });
            return;
          }
          commitReloadWithWorker(worker);
        };

        const commitReloadWithWorker = (worker) => {
          sessionStorage.setItem('spofy_ota_pending_apply', '1');
          let reloaded = false;
          const finishReload = () => {
            if (reloaded) return;
            reloaded = true;
            window.location.reload();
          };
          if ('serviceWorker' in navigator) {
            navigator.serviceWorker.addEventListener('controllerchange', finishReload, { once: true });
          }
          if (worker) {
            worker.postMessage({ type: 'SKIP_WAITING' });
          }
          // Safety fallback only after worker had time to activate (never blind 400ms!)
          setTimeout(finishReload, 2500);
        };

        checkBtn.addEventListener('click', async () => {
          if (navigator.onLine === false) {
            this.app.showToast('Sin conexión. Se mantiene tu versión actual sin cambios.');
            return;
          }
          checkBtn.disabled = true;
          checkBtn.textContent = 'Verificando nueva versión OTA...';
          statusBadge.textContent = 'Buscando...';
          statusBadge.className = 'diag-badge warn';
          try {
            if (!('serviceWorker' in navigator)) {
              throw new Error('Este entorno no soporta Service Worker para OTA.');
            }
            const reg = await navigator.serviceWorker.getRegistration();
            if (!reg) {
              throw new Error('Service Worker no registrado en este origen.');
            }

            const waitForInstalling = (inst) => new Promise((resolve) => {
              if (!inst) return resolve(null);
              const onChange = () => {
                if (inst.state === 'installed') resolve(inst);
                else if (inst.state === 'redundant') resolve(null);
              };
              inst.addEventListener('statechange', onChange);
              setTimeout(() => resolve(inst.state === 'installed' ? inst : null), 12000);
            });

            let waitingWorker = reg.waiting || null;
            if (!waitingWorker) {
              let foundWorker = null;
              const onFound = () => { foundWorker = reg.installing; };
              reg.addEventListener('updatefound', onFound, { once: true });
              await reg.update();
              const inst = reg.installing || foundWorker;
              if (inst) {
                waitingWorker = await waitForInstalling(inst);
              } else if (reg.waiting) {
                waitingWorker = reg.waiting;
              }
            }

            if (waitingWorker) {
              statusBadge.textContent = 'Nueva versión lista';
              statusBadge.className = 'diag-badge ok';
              activateWaitingWorker(waitingWorker);
            } else {
              const refreshed = await this.queryActiveServiceWorkerInfo();
              const cacheEl = body.querySelector('#ota-sw-cache');
              if (cacheEl) cacheEl.textContent = refreshed.cacheName;
              if (refreshed.cacheName !== EXPECTED_SW_CACHE) {
                statusBadge.textContent = 'Por verificar';
                statusBadge.className = 'diag-badge warn';
                this.app.showToast('No se pudo confirmar la versión activa. Vuelve a intentarlo con conexión estable.');
                return;
              }
              statusBadge.textContent = 'Al día';
              statusBadge.className = 'diag-badge ok';
              this.app.showToast(`Ya tienes la versión más reciente (${APP_WEB_VERSION}).`);
            }
          } catch (err) {
            statusBadge.textContent = 'Sin cambios';
            statusBadge.className = 'diag-badge warn';
            this.app.showToast((err && err.message) || 'No se pudo verificar la actualización ahora. Tu versión actual sigue intacta.');
          } finally {
            checkBtn.disabled = false;
            checkBtn.textContent = 'Buscar y aplicar actualización OTA';
          }
        });
      });
    }

    // ==================== 10. STORAGE, BACKUP, HELP & RESET ====================
    openStorageAndCache() {
      this.openSubpanel('Almacenamiento y caché', 'Uso real en este dispositivo', async (body) => {
        const st = await window.downloadManager.getStorageSummary();
        const dlMB = (st.usedBytes / (1024 * 1024)).toFixed(1);
        const freeGB = st.freeBytes ? `${(st.freeBytes / (1024 * 1024 * 1024)).toFixed(1)} GB` : 'No disponible';
        body.innerHTML = `
          <div class="diag-card">
            <div class="diag-row"><span>Música descargada (IndexedDB)</span><b>${dlMB} MB (${st.count} archivos)</b></div>
            <div class="diag-row"><span>Espacio libre estimado</span><b>${freeGB}</b></div>
          </div>
          <button type="button" class="pill" id="st-clr-cache" style="width:100%; text-align:center; margin-bottom:10px;">Limpiar caché temporal regenerable</button>
          <p style="font-size:12px; color:#9ED1BC;">Limpiar la caché temporal nunca elimina tus canciones descargadas, favoritos, playlists ni historial.</p>
        `;
        body.querySelector('#st-clr-cache').addEventListener('click', async () => {
          if (window.coverManager) window.coverManager.clearMemoryBlobs();
          // El Service Worker retira las versiones anteriores durante la activación.
          this.app.showToast('Caché temporal de portadas limpiada. Se conservan la interfaz y las descargas.');
        });
      });
    }

    openPersonalBackup() {
      this.openSubpanel('Respaldo personal', 'Exportar e importar tus preferencias y playlists', (body) => {
        body.innerHTML = `
          <div class="diag-card">
            <p style="font-size:12.5px; color:#CFF2D8; margin-bottom:10px; line-height:1.4;">
              Exporta tu perfil, favoritos, playlists y preferencias en JSON seguro (sin contraseñas, tokens ni credenciales).
            </p>
            <label class="fp-sheet-option"><span>Incluir conversaciones de Bulby</span><input type="checkbox" id="bk-inc-chat" style="width:18px;height:18px;accent-color:#C5F542;" /></label>
            <button type="button" class="fav-play-btn" id="bk-export-btn" style="width:100%; margin-top:10px;">Exportar respaldo personal (.json)</button>
          </div>
          <div class="diag-card">
            <label class="pill" style="display:block; text-align:center; cursor:pointer; padding:11px;">
              Importar respaldo personal (.json)
              <input type="file" id="bk-import-file" accept=".json" hidden />
            </label>
          </div>
        `;
        body.querySelector('#bk-export-btn').addEventListener('click', () => {
          const data = window.userPrefs.exportPersonalBackup(body.querySelector('#bk-inc-chat').checked);
          const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `spofy-respaldo-personal-${Date.now()}.json`;
          a.click();
          this.app.showToast('Respaldo personal exportado');
        });
        body.querySelector('#bk-import-file').addEventListener('change', (e) => {
          const f = e.target.files[0];
          if (!f) return;
          const r = new FileReader();
          r.onload = (ev) => {
            try {
              const parsed = JSON.parse(ev.target.result);
              const check = window.userPrefs.validatePersonalBackup(parsed);
              if (!check.ok) { this.app.showToast(check.error); return; }
              const s = check.summary;
              if (!window.confirm(`Respaldo válido (${s.favoritesCount} favoritos, ${s.playlistsCount} playlists). ¿Combinar con tus datos actuales?`)) return;
              window.userPrefs.applyPersonalBackup(parsed, true);
              this.refreshMainSummary();
              this.app.showToast('Respaldo restaurado correctamente');
            } catch (_) {
              this.app.showToast('Archivo JSON inválido');
            }
          };
          r.readAsText(f);
        });
      });
    }

    openHelpAndAbout() {
      this.openSubpanel('Ayuda y Acerca de Spofy', `Spofy · ${APP_WEB_VERSION}`, (body) => {
        body.innerHTML = `
          <div class="diag-card">
            <div style="font-size:14px; font-weight:900; color:#C5F542; margin-bottom:6px;">Guía rápida</div>
            <p style="font-size:12.5px; color:#CFF2D8; line-height:1.5;">
              • <b>Descargar sin internet:</b> Abre el reproductor y pulsa <b>Descargar</b> en la barra inferior.<br/>
              • <b>Gestos del reproductor:</b> Desliza abajo para minimizar, arriba para la Cola, izquierda/derecha para cambiar canción, doble toque para Favoritos.<br/>
              • <b>Bulby:</b> Pídele artistas, playlists, temporizadores o tendencias por texto o voz.<br/>
              • <b>Actualizar Spofy:</b> Entra a Ajustes → Versión de Spofy para aplicar mejoras OTA sin reinstalar el APK.
            </p>
          </div>
          <div class="diag-card">
            <div class="diag-row"><span>Aplicación</span><b>Spofy – Tu Asistente Musical</b></div>
            <div class="diag-row"><span>Versión web</span><b>${APP_WEB_VERSION}</b></div>
            <div class="diag-row"><span>Plataforma</span><b>HTML5 · Capacitor 6 · IndexedDB</b></div>
          </div>
        `;
      });
    }

    openResetOptions() {
      this.openSubpanel('Restablecer configuración', 'Tus canciones, descargas, favoritos y playlists se conservarán', (body) => {
        body.innerHTML = `
          <div class="diag-card">
            <button type="button" class="fp-sheet-option" data-rst="appearance"><span>Restablecer apariencia</span><span style="color:#FFD43B;">Restaurar</span></button>
            <button type="button" class="fp-sheet-option" data-rst="playback"><span>Restablecer reproducción</span><span style="color:#FFD43B;">Restaurar</span></button>
            <button type="button" class="fp-sheet-option" data-rst="bulby"><span>Restablecer configuración de Bulby</span><span style="color:#FFD43B;">Restaurar</span></button>
            <button type="button" class="fp-sheet-option" data-rst="all"><span>Restablecer todas las preferencias</span><span style="color:#FF6B7A;">Restaurar</span></button>
          </div>
        `;
        body.querySelectorAll('[data-rst]').forEach((btn) => {
          btn.addEventListener('click', () => {
            if (!window.confirm('¿Restablecer estas preferencias a sus valores predeterminados? No se borrarán canciones ni favoritos.')) return;
            window.userPrefs.resetCategory(btn.dataset.rst);
            this.refreshMainSummary();
            this.app.showToast('Preferencias restablecidas');
          });
        });
      });
    }

    bindEvents() {
      const backBtn = document.getElementById('settings-back-btn');
      if (backBtn) backBtn.addEventListener('click', () => this.close());

      const profCard = document.getElementById('settings-profile-card');
      if (profCard) profCard.addEventListener('click', () => this.openProfileEditor());

      const rowBind = (id, fn) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('click', fn);
      };

      rowBind('set-row-playback', () => this.openPlaybackSettings());
      rowBind('set-row-downloads', () => this.openDownloadsSettings());
      rowBind('set-row-appearance', () => this.openAppearanceSettings());
      rowBind('set-row-privacy', () => this.openPrivacyAndMemory());
      rowBind('set-row-catalog', () => this.runUserCatalogUpdate());
      rowBind('set-row-version', () => this.openVersionAndOTA());
      rowBind('set-row-storage', () => this.openStorageAndCache());
      rowBind('set-row-backup', () => this.openPersonalBackup());
      rowBind('set-row-help', () => this.openHelpAndAbout());
      rowBind('set-row-reset', () => this.openResetOptions());

      const voiceToggle = document.getElementById('settings-bulby-voice-toggle');
      if (voiceToggle) {
        voiceToggle.addEventListener('change', (e) => {
          if (window.bulbyMemory) {
            window.bulbyMemory.savePrefs({ spokenReplies: e.target.checked });
            this.app.showToast(e.target.checked ? 'Respuestas por voz activadas' : 'Respuestas por voz desactivadas');
          }
        });
      }
    }
  }

  window.SettingsController = SettingsController;
})();
