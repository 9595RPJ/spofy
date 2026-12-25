// Spofy Phase 7.1.7 — Listener Access Manager (Código de escucha, sin NIP administrativo)
// Allows 3–5 trusted listeners to enter a single revocable Listening Code once per device,
// unlock the 101-track normal library (100 private refs + 1 Supabase Storage), and stream/download
// with short-lived renewable `?lt=` media tokens that are NEVER persisted in catalog, queue, or history.

(function () {
  'use strict';

  const SESSION_KEY = 'spofy_listener_session_v1';

  class SpofyListenerAuth {
    constructor() {
      this.session = this.loadSession();
      this._mediaToken = '';
      this._mediaExpiresAt = 0;
      this._refreshPromise = null;
      this._modalEl = null;
      this._onActivatedCb = null;
      this._hiddenForAdmin = false;
      this._lastRevoked = false;
    }

    loadSession() {
      try {
        const raw = localStorage.getItem(SESSION_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || !parsed.sessionToken) return null;
        if (parsed.sessionExpiresAt && Date.parse(parsed.sessionExpiresAt) <= Date.now()) {
          localStorage.removeItem(SESSION_KEY);
          return null;
        }
        return parsed;
      } catch (_) {
        return null;
      }
    }

    saveSession(data) {
      this.session = data;
      try {
        if (data) localStorage.setItem(SESSION_KEY, JSON.stringify(data));
        else localStorage.removeItem(SESSION_KEY);
      } catch (_) {}
    }

    hasActiveSession() {
      return Boolean(this.session && this.session.sessionToken &&
        (!this.session.sessionExpiresAt || Date.parse(this.session.sessionExpiresAt) > Date.now()));
    }

    getEndpointUrl() {
      const cfg = (window.storageEngine && window.storageEngine.config) || {};
      const base = String(cfg.supabaseUrl || '').replace(/\/$/, '');
      return cfg.listenerCatalogUrl || `${base}/functions/v1/listener-catalog`;
    }

    async callEndpoint(action, body = null, requireListenerAuth = false) {
      const headers = { 'Content-Type': 'application/json' };
      if (requireListenerAuth) {
        if (!this.hasActiveSession()) {
          throw Object.assign(new Error('Ingresa tu código de escucha para continuar.'), { status: 401 });
        }
        headers.Authorization = `Bearer ${this.session.sessionToken}`;
      }
      const res = await fetch(`${this.getEndpointUrl()}?action=${encodeURIComponent(action)}`, {
        method: 'POST',
        headers,
        body: body ? JSON.stringify(body) : '{}'
      });
      let data = null;
      try { data = await res.json(); } catch (_) {
        throw Object.assign(new Error('Respuesta inválida del servidor.'), { status: res.status });
      }
      if (!res.ok || !data || data.ok !== true) {
        if (res.status === 401 && requireListenerAuth) {
          this.clearLocalSession();
          this._lastRevoked = true;
        }
        const err = new Error((data && data.error) || `Error HTTP ${res.status}`);
        err.status = res.status;
        err.code = data && data.code;
        err.revoked = res.status === 401 && requireListenerAuth;
        err.transient = res.status >= 500 || res.status === 429;
        throw err;
      }
      return data;
    }

    clearLocalSession() {
      this.saveSession(null);
      this._mediaToken = '';
      this._mediaExpiresAt = 0;
    }

    setMediaToken(token, expiresAtIso) {
      this._mediaToken = String(token || '');
      this._mediaExpiresAt = expiresAtIso ? Date.parse(expiresAtIso) : (Date.now() + 14 * 60 * 1000);
    }

    isMediaTokenExpiring(marginMs = 45000) {
      return !this._mediaToken || (this._mediaExpiresAt - Date.now()) <= marginMs;
    }

    async activateCode(code, deviceLabel = 'Android') {
      const data = await this.callEndpoint('listener_activate', { code, deviceLabel }, false);
      this._lastRevoked = false;
      this._hiddenForAdmin = false;
      if (window.spofyApp) {
        window.spofyApp._activationEpoch = (window.spofyApp._activationEpoch || 0) + 1;
      }
      this.saveSession({
        sessionToken: data.sessionToken,
        sessionExpiresAt: data.sessionExpiresAt,
        deviceLabel
      });
      this.setMediaToken(data.mediaToken, data.mediaTokenExpiresAt);
      return data;
    }

    async signOut() {
      if (this.hasActiveSession()) {
        try { await this.callEndpoint('listener_logout', {}, true); } catch (_) {}
      }
      this.clearLocalSession();
    }

    async ensureFreshMediaToken(force = false) {
      if (!this.hasActiveSession()) return '';
      if (!force && !this.isMediaTokenExpiring()) return this._mediaToken;
      if (this._refreshPromise) return this._refreshPromise;
      this._refreshPromise = (async () => {
        try {
          const data = await this.callEndpoint('listener_refresh', {}, true);
          if (data.sessionExpiresAt && this.session) {
            this.saveSession({ ...this.session, sessionExpiresAt: data.sessionExpiresAt });
          }
          this.setMediaToken(data.mediaToken, data.mediaTokenExpiresAt);
          return this._mediaToken;
        } catch (err) {
          if (err && err.revoked) {
            this.clearLocalSession();
            this._lastRevoked = true;
          }
          return '';
        } finally {
          this._refreshPromise = null;
        }
      })();
      return this._refreshPromise;
    }

    async fetchAuthorizedCatalog() {
      const data = await this.callEndpoint('listener_catalog', {}, true);
      if (data.sessionExpiresAt && this.session) {
        this.saveSession({ ...this.session, sessionExpiresAt: data.sessionExpiresAt });
      }
      if (data.mediaToken) {
        this.setMediaToken(data.mediaToken, data.mediaTokenExpiresAt);
      } else if (data.mediaTokenExpiresAt) {
        const firstPrivate = (data.tracks || []).find((t) => t.provider === 'spofy_private' && t.audioUrl && t.audioUrl.includes('lt='));
        if (firstPrivate) {
          try {
            const u = new URL(firstPrivate.audioUrl);
            const lt = u.searchParams.get('lt');
            if (lt) this.setMediaToken(lt, data.mediaTokenExpiresAt);
          } catch (_) {}
        }
      }
      return data;
    }

    // Attach current valid `?lt=` dynamically at play/cover time (NEVER persisted in DB/localStorage!)
    async decoratePrivateMediaUrl(track, kind = 'stream', forceRefresh = false) {
      if (!track || track.provider !== 'spofy_private') {
        return kind === 'cover' ? (track && track.coverUrl) || '' : (track && track.audioUrl) || '';
      }
      const lt = await this.ensureFreshMediaToken(forceRefresh);
      if (!lt) return '';
      const base = this.getEndpointUrl();
      if (kind === 'cover') {
        if (!track.hasEmbeddedCover) return '';
        return `${base}?action=cover&id=${encodeURIComponent(track.id)}&v=${Number(track.coverVersion || 1)}&lt=${encodeURIComponent(lt)}`;
      }
      return `${base}?action=stream&id=${encodeURIComponent(track.id)}&lt=${encodeURIComponent(lt)}`;
    }

    // Owner-only admin helpers (calls listener-catalog with Jaasiel's admin session token)
    async callAdminAction(action) {
      const admToken = window.adminAuth && window.adminAuth.getAccessToken();
      if (!admToken) throw new Error('Inicia sesión como propietario para gestionar el código de escucha.');
      const res = await fetch(`${this.getEndpointUrl()}?action=${encodeURIComponent(action)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admToken}` },
        body: '{}'
      });
      const data = await res.json();
      if (!res.ok || !data || data.ok !== true) throw new Error((data && data.error) || `Error HTTP ${res.status}`);
      return data;
    }

    restoreFromAdminIfNeeded() {
      if (!this._hiddenForAdmin) return;
      this._hiddenForAdmin = false;
      if (!this.hasActiveSession() && this._modalEl && document.body.contains(this._modalEl)) {
        this._modalEl.style.display = 'flex';
        const inp = this._modalEl.querySelector('#listener-code-inp');
        if (inp) setTimeout(() => inp.focus(), 60);
      }
    }

    returnToActivationAfterCode() {
      this._hiddenForAdmin = false;
      const subModal = document.getElementById('p4-subview-modal');
      if (subModal) subModal.classList.remove('open');
      const cb = this._onActivatedCb || (() => {
        if (window.spofyApp && typeof window.spofyApp.syncFromSupabaseOnStartup === 'function') {
          window.spofyApp.syncFromSupabaseOnStartup().then((ok) => { if (ok) window.spofyApp.renderAll(); });
        }
      });
      this.openActivationModal(cb);
      if (this._modalEl) {
        const errEl = this._modalEl.querySelector('#listener-code-err');
        if (errEl) {
          errEl.style.color = '#C5F542';
          errEl.textContent = 'Ingresa tu código recién generado para activar este dispositivo.';
        }
        const inp = this._modalEl.querySelector('#listener-code-inp');
        if (inp) setTimeout(() => inp.focus(), 80);
      }
    }

    // Minimal one-time code activation modal for listeners (independent of admin NIP!)
    openActivationModal(onActivated) {
      if (typeof document === 'undefined') return;
      if (typeof onActivated === 'function') this._onActivatedCb = onActivated;
      if (this._hiddenForAdmin) return;
      if (this._modalEl && document.body.contains(this._modalEl)) {
        this._modalEl.style.display = 'flex';
        return;
      }
      const wrap = document.createElement('div');
      wrap.id = 'spofy-listener-code-modal';
      wrap.className = 'modal-overlay open';
      wrap.style.cssText = 'position:fixed;inset:0;z-index:10050;background:rgba(4,24,19,0.88);display:flex;align-items:center;justify-content:center;padding:20px;';
      wrap.innerHTML = `
        <div style="width:100%;max-width:340px;background:linear-gradient(160deg,#0E3D32,#07231C);border:1px solid rgba(169,232,108,0.35);border-radius:22px;padding:22px;color:#FFFBEF;font-family:Nunito,sans-serif;box-shadow:0 18px 40px rgba(0,0,0,0.45);">
          <h3 style="margin:0 0 6px;font-size:19px;font-weight:900;color:#C5F542;">Acceso a Spofy</h3>
          <p style="margin:0 0 14px;font-size:13px;color:#CFF2D8;line-height:1.4;">Introduce tu código de escucha una sola vez para abrir tu biblioteca privada. Mientras el código siga activo, tu dispositivo se renueva automáticamente.</p>
          <input id="listener-code-inp" type="text" autocomplete="off" placeholder="SPOFY-XXXX-XXXX-XXXX" style="width:100%;box-sizing:border-box;padding:12px 14px;border-radius:12px;border:1px solid rgba(169,232,108,0.4);background:#05201A;color:#FFFBEF;font-size:15px;font-weight:800;letter-spacing:1px;text-transform:uppercase;margin-bottom:8px;" />
          <div id="listener-code-err" style="min-height:18px;font-size:12px;color:#FF8C94;margin-bottom:8px;"></div>
          <button type="button" id="listener-code-submit" style="width:100%;height:44px;border:none;border-radius:999px;background:#C5F542;color:#06231C;font-size:14.5px;font-weight:900;cursor:pointer;">Entrar a mi música</button>
          <button type="button" id="listener-admin-access-btn" style="width:100%;height:38px;margin-top:10px;border:1px solid rgba(169,232,108,0.35);border-radius:999px;background:transparent;color:#CFF2D8;font-size:13px;font-weight:800;cursor:pointer;">Administrar acceso</button>
        </div>
      `;
      document.body.appendChild(wrap);
      this._modalEl = wrap;

      const inp = wrap.querySelector('#listener-code-inp');
      const errEl = wrap.querySelector('#listener-code-err');
      const btn = wrap.querySelector('#listener-code-submit');
      const admBtn = wrap.querySelector('#listener-admin-access-btn');

      btn.addEventListener('click', async () => {
        errEl.style.color = '#FF8C94';
        errEl.textContent = '';
        btn.disabled = true;
        btn.textContent = 'Verificando...';
        try {
          await this.activateCode(inp.value, navigator.userAgent && navigator.userAgent.includes('Android') ? 'Android' : 'Web');
          wrap.style.display = 'none';
          const cb = this._onActivatedCb;
          if (typeof cb === 'function') await cb();
        } catch (err) {
          errEl.textContent = (err && err.message) || 'Código incorrecto.';
        } finally {
          btn.disabled = false;
          btn.textContent = 'Entrar a mi música';
        }
      });

      admBtn.addEventListener('click', () => {
        this._hiddenForAdmin = true;
        wrap.style.display = 'none';
        if (window.spofyApp && window.spofyApp.adminController && typeof window.spofyApp.adminController.requestAdminAccess === 'function') {
          window.spofyApp.adminController.requestAdminAccess();
        } else {
          this.restoreFromAdminIfNeeded();
        }
      });
    }
  }

  window.listenerAuth = new SpofyListenerAuth();
})();
