// Spofy Phase 6 – Administrative Activity Log
// Tracks admin events (login, logout, uploads, metadata edits, sync, backups, service errors)
// with retention cap and zero secrets/tokens stored.

(function () {
  'use strict';

  const LOG_KEY = 'spofy_admin_activity_log_v1';
  const MAX_ENTRIES = 150;

  class ActivityLogManager {
    constructor() {
      this.entries = this.load();
    }

    load() {
      try {
        const raw = localStorage.getItem(LOG_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
      } catch (_) {
        return [];
      }
    }

    save() {
      try {
        localStorage.setItem(LOG_KEY, JSON.stringify(this.entries.slice(0, MAX_ENTRIES)));
      } catch (_) {}
    }

    record(type, status, summary, service = 'spofy') {
      const entry = {
        id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        type: String(type || 'system'),
        status: status || 'ok', // 'ok' | 'warn' | 'err'
        service: String(service || 'spofy'),
        summary: String(summary || '').slice(0, 220),
        actor: window.adminAuth && window.adminAuth.session ? window.adminAuth.session.email : 'sistema'
      };
      this.entries.unshift(entry);
      if (this.entries.length > MAX_ENTRIES) this.entries = this.entries.slice(0, MAX_ENTRIES);
      this.save();
      return entry;
    }

    query({ type = 'all', status = 'all' } = {}) {
      return this.entries.filter((e) => {
        if (type !== 'all' && e.type !== type) return false;
        if (status !== 'all' && e.status !== status) return false;
        return true;
      });
    }

    clear() {
      this.entries = [];
      this.save();
    }
  }

  window.activityLog = new ActivityLogManager();
})();
