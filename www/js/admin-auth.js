// Spofy Phase 6 – Server-Backed Administrative Authentication & Session Lock
// Eliminates hardcoded client-side PINs! Authenticates administrators via Supabase Auth
// (email + password) and verifies server-side `user_roles` (`role = 'admin'`).
// Enforces inactivity timeout (1 / 5 / 10 / 15 min) & background lock without stopping music.

(function () {
  'use strict';

  const SESSION_KEY = 'spofy_admin_session_v1';
  const LOCK_MINS_KEY = 'spofy_admin_lock_mins_v1';

  class AdminAuthManager {
    constructor() {
      this.session = null; // { accessToken, email, userId, role, expiresAt }
      this.lockMinutes = Number(localStorage.getItem(LOCK_MINS_KEY)) || 5;
      this.lastActivityMs = Date.now();
      this.hiddenAtMs = null;
      this.inactivityInterval = null;
      this.onLockCallback = null;
      this.restoreSession();
      this.bindSecurityListeners();
    }

    restoreSession() {
      try {
        const raw = sessionStorage.getItem(SESSION_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (parsed && parsed.accessToken && parsed.role === 'admin' && parsed.expiresAt > Date.now()) {
          this.session = parsed;
        } else {
          sessionStorage.removeItem(SESSION_KEY);
        }
      } catch (_) {}
    }

    isAuthenticated() {
      if (!this.session) return false;
      if (this.session.expiresAt <= Date.now()) {
        this.signOut('Sesión administrativa expirada');
        return false;
      }
      return this.session.role === 'admin';
    }

    getAccessToken() {
      return this.isAuthenticated() ? this.session.accessToken : null;
    }

    setLockMinutes(mins) {
      this.lockMinutes = [1, 5, 10, 15].includes(Number(mins)) ? Number(mins) : 5;
      localStorage.setItem(LOCK_MINS_KEY, String(this.lockMinutes));
    }

    touchActivity() {
      this.lastActivityMs = Date.now();
    }

    bindSecurityListeners() {
      ['pointerdown', 'keydown'].forEach((ev) => {
        window.addEventListener(ev, () => this.touchActivity(), { passive: true });
      });

      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          this.hiddenAtMs = Date.now();
        } else if (this.hiddenAtMs && this.isAuthenticated()) {
          const awayMs = Date.now() - this.hiddenAtMs;
          this.hiddenAtMs = null;
          if (awayMs >= this.lockMinutes * 60 * 1000) {
            this.signOut('Sesión bloqueada por inactividad en segundo plano');
          }
        }
      });

      this.inactivityInterval = setInterval(() => {
        if (!this.isAuthenticated()) return;
        if (Date.now() - this.lastActivityMs >= this.lockMinutes * 60 * 1000) {
          this.signOut('Sesión administrativa bloqueada por inactividad');
        }
      }, 15000);
    }

    // Authenticate via Supabase Auth REST API + Verify server-side role in `public.user_roles`
    async signInWithSupabase(email, password) {
      const cfg = window.storageEngine ? window.storageEngine.config : {};
      const sbUrl = (cfg.supabaseUrl || '').replace(/\/$/, '');
      const sbKey = cfg.supabaseAnonKey || '';
      if (!sbUrl || !sbKey) {
        throw new Error('Supabase no está configurado en este dispositivo.');
      }

      const authRes = await fetch(`${sbUrl}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: {
          apikey: sbKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email: String(email || '').trim(), password: String(password || '') })
      });

      const authData = await authRes.json();
      if (!authRes.ok || !authData.access_token || !authData.user) {
        throw new Error(authData.error_description || authData.msg || 'Credenciales inválidas.');
      }

      // Verify server-side admin role (never trust client-editable user_metadata!)
      let isAdmin = false;
      try {
        const roleRes = await fetch(
          `${sbUrl}/rest/v1/user_roles?select=role&user_id=eq.${encodeURIComponent(authData.user.id)}`,
          {
            headers: {
              apikey: sbKey,
              Authorization: `Bearer ${authData.access_token}`
            }
          }
        );
        if (roleRes.ok) {
          const rows = await roleRes.json();
          isAdmin = Array.isArray(rows) && rows.some((r) => r.role === 'admin');
        }
      } catch (_) {}

      if (!isAdmin) {
        throw new Error('Tu cuenta no tiene rol de administrador autorizado en el servidor (tabla user_roles).');
      }

      const expiresInMs = (Number(authData.expires_in) || 3600) * 1000;
      this.session = {
        accessToken: authData.access_token,
        email: authData.user.email,
        userId: authData.user.id,
        role: 'admin',
        expiresAt: Date.now() + expiresInMs
      };
      this.touchActivity();
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(this.session));

      if (window.activityLog) {
        window.activityLog.record('auth_login', 'ok', `Inicio de sesión administrativo (${this.session.email})`);
      }
      return this.session;
    }

    async sendPasswordReset(email) {
      const cfg = window.storageEngine ? window.storageEngine.config : {};
      const sbUrl = (cfg.supabaseUrl || '').replace(/\/$/, '');
      const sbKey = cfg.supabaseAnonKey || '';
      const res = await fetch(`${sbUrl}/auth/v1/recover`, {
        method: 'POST',
        headers: { apikey: sbKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: String(email || '').trim() })
      });
      if (!res.ok) throw new Error('No se pudo enviar el correo de recuperación.');
      return true;
    }

    signOut(reason = 'Sesión administrativa cerrada') {
      const wasAuthed = Boolean(this.session);
      this.session = null;
      sessionStorage.removeItem(SESSION_KEY);
      document.body.classList.add('listener-mode');
      document.body.classList.remove('admin-open');

      if (wasAuthed && window.activityLog) {
        window.activityLog.record('auth_logout', 'ok', reason);
      }
      if (typeof this.onLockCallback === 'function') {
        this.onLockCallback(reason);
      }
    }
  }

  window.adminAuth = new AdminAuthManager();
})();
