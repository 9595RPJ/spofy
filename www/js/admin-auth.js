// Spofy Phase 6 – Custom Username + 4-Digit NIP Server-Backed Admin Auth Client
// Validates credentials exclusively through the `admin-auth` Supabase Edge Function.
// Never stores NIPs in JS, HTML, APK, or localStorage. Enforces 5-min inactivity & background lock.

(function () {
  'use strict';

  const SESSION_KEY = 'spofy_admin_session_v2';
  const LOCK_MINS_KEY = 'spofy_admin_lock_mins_v1';
  const AUTH_ENDPOINT = 'https://jmtdskkkximvhbtxgunp.supabase.co/functions/v1/admin-auth';

  class AdminAuthManager {
    constructor() {
      this.session = null; // { token, username, id, role: 'owner'|'editor', permissions, expiresAt }
      this.lockMinutes = Number(localStorage.getItem(LOCK_MINS_KEY)) || 15;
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
        if (parsed && parsed.token && parsed.expiresAt > Date.now()) {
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
      return Boolean(this.session.token);
    }

    isOwner() {
      return this.isAuthenticated() && this.session.role === 'owner';
    }

    getAccessToken() {
      return this.isAuthenticated() ? this.session.token : null;
    }

    setLockMinutes(mins) {
      this.lockMinutes = [1, 5, 10, 15, 30].includes(Number(mins)) ? Number(mins) : 15;
      try {
        localStorage.setItem(LOCK_MINS_KEY, String(this.lockMinutes));
      } catch (_) {}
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
            this.signOut('Tu sesión administrativa ha terminado. Vuelve a ingresar.');
          }
        }
      });

      this.inactivityInterval = setInterval(() => {
        if (!this.isAuthenticated()) return;
        if (Date.now() - this.lastActivityMs >= this.lockMinutes * 60 * 1000) {
          this.signOut('Tu sesión administrativa ha terminado. Vuelve a ingresar.');
        }
      }, 15000);
    }

    async callEndpoint(payload, requireAuth = false) {
      const headers = { 'Content-Type': 'application/json' };
      if (requireAuth) {
        const token = this.getAccessToken();
        if (!token) throw new Error('Sesión administrativa expirada.');
        headers.Authorization = `Bearer ${token}`;
      }

      const res = await fetch(AUTH_ENDPOINT, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload)
      });

      let data = {};
      try {
        data = await res.json();
      } catch (_) {}

      if (!res.ok) {
        if (res.status === 401 && requireAuth) {
          this.signOut('Tu sesión administrativa ha terminado. Vuelve a ingresar.');
        }
        throw new Error(data.error || `Error del servidor (${res.status})`);
      }
      return data;
    }

    async signInWithNip(username, nip) {
      const cleanUser = String(username || '').trim();
      const cleanNip = String(nip || '').trim();
      if (!cleanUser) throw new Error('Ingresa tu nombre de usuario.');
      if (!/^\d{4}$/.test(cleanNip)) throw new Error('El NIP debe tener exactamente 4 dígitos.');

      const data = await this.callEndpoint({ action: 'login', username: cleanUser, nip: cleanNip }, false);
      if (!data.token || !data.admin) throw new Error('Respuesta de autenticación inválida.');

      this.session = {
        token: data.token,
        id: data.admin.id,
        username: data.admin.username,
        role: data.admin.role,
        permissions: data.admin.permissions || {},
        expiresAt: Date.parse(data.expiresAt) || Date.now() + 3600000
      };
      this.touchActivity();
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(this.session));

      if (window.activityLog) {
        window.activityLog.record('auth_login', 'ok', `Inicio de sesión administrativo (${this.session.username})`);
      }
      return this.session;
    }

    async listAdmins() {
      const res = await this.callEndpoint({ action: 'list_admins' }, true);
      return res.admins || [];
    }

    async createAdmin(username, nip, permissions) {
      return this.callEndpoint({ action: 'create_admin', username, nip, permissions }, true);
    }

    async resetAdminNip(targetId, nip) {
      return this.callEndpoint({ action: 'reset_nip', targetId, nip }, true);
    }

    async updateAdmin(targetId, patch) {
      return this.callEndpoint({ action: 'update_admin', targetId, ...patch }, true);
    }

    async deleteAdmin(targetId) {
      return this.callEndpoint({ action: 'delete_admin', targetId }, true);
    }

    async signOut(reason = 'Sesión administrativa cerrada') {
      const prevToken = this.session ? this.session.token : null;
      const prevUser = this.session ? this.session.username : '';
      this.session = null;
      sessionStorage.removeItem(SESSION_KEY);
      document.body.classList.add('listener-mode');
      document.body.classList.remove('admin-open');

      if (prevToken) {
        fetch(AUTH_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${prevToken}` },
          body: JSON.stringify({ action: 'logout' })
        }).catch(() => {});
        if (window.activityLog) {
          window.activityLog.record('auth_logout', 'ok', `${reason}${prevUser ? ` (${prevUser})` : ''}`);
        }
      }
      if (typeof this.onLockCallback === 'function') {
        this.onLockCallback(reason);
      }
    }
  }

  window.adminAuth = new AdminAuthManager();
})();
