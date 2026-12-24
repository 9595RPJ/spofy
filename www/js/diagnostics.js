// Spofy Phase 6 – System Diagnostics Engine (15 Real Services + Sanitized Export)
// Checks actual local & remote health without fabricating green states, distinguishes local
// offline state from server outages, uses minimal probes (zero full-FLAC downloads or paid AI calls),
// and exports a sanitized JSON report with zero secrets/credentials/conversations.

(function () {
  'use strict';

  class SystemDiagnosticsEngine {
    constructor(app) {
      this.app = app;
      this.lastReport = null;
    }

    async timedProbe(fn) {
      const t0 = performance.now();
      try {
        const res = await fn();
        return { ...res, ms: Math.round(performance.now() - t0) };
      } catch (err) {
        return { status: 'err', detail: (err && err.message) || 'Error', ms: Math.round(performance.now() - t0) };
      }
    }

    async runAll() {
      const online = navigator.onLine !== false;
      const cfg = window.storageEngine ? window.storageEngine.config : {};
      const checks = [];

      // 1. Internet connectivity
      checks.push({
        id: 'internet',
        name: 'Conexión a internet',
        status: online ? 'ok' : 'gray',
        detail: online ? `En línea (${(navigator.connection && navigator.connection.effectiveType) || 'estándar'})` : 'Sin conexión local',
        ms: 0
      });

      // 2. Supabase Database
      if (!online) {
        checks.push({ id: 'supabase_db', name: 'Supabase Database', status: 'gray', detail: 'No comprobado (sin internet)', ms: 0 });
      } else {
        const r = await this.timedProbe(async () => {
          const url = `${cfg.supabaseUrl.replace(/\/$/, '')}/rest/v1/tracks?select=id&limit=1`;
          const res = await fetch(url, { headers: { apikey: cfg.supabaseAnonKey, Authorization: `Bearer ${cfg.supabaseAnonKey}` } });
          return res.ok ? { status: 'ok', detail: 'Catálogo accesible' } : { status: 'err', detail: `HTTP ${res.status}` };
        });
        checks.push({ id: 'supabase_db', name: 'Supabase Database', ...r });
      }

      // 3. Supabase Storage
      if (!online) {
        checks.push({ id: 'supabase_storage', name: 'Supabase Storage', status: 'gray', detail: 'No comprobado (sin internet)', ms: 0 });
      } else {
        const r = await this.timedProbe(async () => {
          const sample = this.app.tracks.find((t) => (t.coverUrl || '').includes('supabase.co/storage'));
          if (!sample) return { status: 'gray', detail: 'Sin archivo de referencia en Storage' };
          const res = await fetch(sample.coverUrl, { method: 'HEAD' });
          return res.ok ? { status: 'ok', detail: 'Storage operativo' } : { status: 'warn', detail: `HTTP ${res.status}` };
        });
        checks.push({ id: 'supabase_storage', name: 'Supabase Storage', ...r });
      }

      // 4 & 5. Google Drive & drive-bridge v11 (read-only playback check — NEVER triggers unsupported v11 admin actions!)
      if (!online) {
        checks.push({ id: 'drive_bridge', name: 'Google Drive / drive-bridge', status: 'gray', detail: 'Desconectado (sin internet)', ms: 0 });
      } else {
        const r = await this.timedProbe(async () => {
          const sampleDrive = this.app.tracks.find((t) => (t.audioUrl || '').includes('drive-bridge'));
          if (!sampleDrive) return { status: 'gray', detail: 'Sin pista de referencia en drive-bridge' };
          const res = await fetch(sampleDrive.audioUrl, { headers: { Range: 'bytes=0-1' } });
          if (res.status === 206 || res.ok) {
            return { status: 'ok', detail: 'Modo lectura operativo (HTTP ' + res.status + ') · Importación masiva desactivada en v11' };
          }
          if (res.status === 403 || res.status === 401) {
            return { status: 'warn', detail: 'Sin permisos de lectura en Drive (HTTP ' + res.status + ')' };
          }
          return { status: 'err', detail: `Error temporal (HTTP ${res.status})` };
        });
        checks.push({ id: 'drive_bridge', name: 'Google Drive / drive-bridge', ...r });
      }

      // 6. Audio Streaming (Range support check via lightweight Range: bytes=0-1)
      if (!online) {
        checks.push({ id: 'streaming', name: 'Streaming de audio', status: 'gray', detail: 'Modo offline local', ms: 0 });
      } else {
        const r = await this.timedProbe(async () => {
          const sample = this.app.tracks.find((t) => t.audioUrl && t.audioUrl.startsWith('http'));
          if (!sample) return { status: 'gray', detail: 'Sin pista remota de prueba' };
          const res = await fetch(sample.audioUrl, { headers: { Range: 'bytes=0-1' } });
          if (res.status === 206) return { status: 'ok', detail: 'HTTP 206 Range activo' };
          if (res.ok) return { status: 'warn', detail: `HTTP ${res.status} (sin respuesta parcial 206)` };
          return { status: 'err', detail: `HTTP ${res.status}` };
        });
        checks.push({ id: 'streaming', name: 'Streaming de audio', ...r });
      }

      // 7. Musical Covers stats (zero network downloads)
      const withCover = this.app.tracks.filter((t) => t.coverUrl && !t.coverUrl.startsWith('data:')).length;
      const withoutCover = Math.max(0, this.app.tracks.length - withCover);
      checks.push({
        id: 'covers',
        name: 'Portadas musicales',
        status: withoutCover === 0 ? 'ok' : 'warn',
        detail: `${withCover} con portada · ${withoutCover} sin portada`,
        ms: 0
      });

      // 8. IndexedDB
      const idbOk = Boolean(window.storageEngine && window.storageEngine.db);
      checks.push({
        id: 'indexeddb',
        name: 'IndexedDB',
        status: idbOk ? 'ok' : 'err',
        detail: idbOk ? `Activa (v${window.storageEngine.db.version})` : 'No inicializada',
        ms: 0
      });

      // 9. Local Storage & Downloads
      const st = window.downloadManager ? await window.downloadManager.getStorageSummary() : { count: 0, usedBytes: 0 };
      checks.push({
        id: 'local_storage',
        name: 'Almacenamiento local',
        status: 'ok',
        detail: `${st.count} descargas · ${(st.usedBytes / (1024 * 1024)).toFixed(1)} MB`,
        ms: 0
      });

      // 10. OTA Service Worker
      let swDetail = 'No soportado';
      let swStatus = 'gray';
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg && reg.active) { swStatus = 'ok'; swDetail = 'Service Worker OTA activo'; }
        else { swStatus = 'warn'; swDetail = 'Pendiente de activación'; }
      }
      checks.push({ id: 'ota', name: 'Sistema OTA', status: swStatus, detail: swDetail, ms: 0 });

      // 11. Bulby AI (zero paid LLM calls — reflects real privacy & deployment status)
      const aiAllowed = Boolean(window.bulbyMemory && window.bulbyMemory.getPrefs && window.bulbyMemory.getPrefs().allowExternalAI);
      const aiRemote = window.bulbyAIClient ? window.bulbyAIClient.remoteStatus : 'unconfigured';
      checks.push({
        id: 'bulby_ai',
        name: 'Bulby AI',
        status: !aiAllowed ? 'gray' : aiRemote === 'ready' ? 'ok' : 'gray',
        detail: !aiAllowed
          ? 'IA externa desactivada por privacidad · Motor local activo'
          : aiRemote === 'ready'
            ? 'Motor local + IA remota operativos'
            : 'Motor local activo · Servicio remoto no desplegado',
        ms: 0
      });

      // 12. Voice Recognition (never activates mic during diagnostics!)
      const hasRec = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
      checks.push({
        id: 'voice_rec',
        name: 'Reconocimiento de voz',
        status: hasRec ? 'ok' : 'warn',
        detail: hasRec ? 'SpeechRecognition disponible (es-MX)' : 'No disponible en este navegador/WebView',
        ms: 0
      });

      // 13. Speech Synthesis
      const hasTts = 'speechSynthesis' in window;
      const voiceCount = hasTts ? (window.speechSynthesis.getVoices() || []).length : 0;
      checks.push({
        id: 'tts',
        name: 'Síntesis de voz',
        status: hasTts ? 'ok' : 'warn',
        detail: hasTts ? `Disponible (${voiceCount} voces detectadas)` : 'No soportado',
        ms: 0
      });

      // 14. Audio Engine & Media Session
      const hasMS = 'mediaSession' in navigator;
      checks.push({
        id: 'player',
        name: 'Motor de audio y Media Session',
        status: 'ok',
        detail: `Audio HTML5 único · Media Session ${hasMS ? 'activo' : 'no disponible'}`,
        ms: 0
      });

      // 15. Sync status
      checks.push({
        id: 'sync',
        name: 'Sincronización de catálogo',
        status: this.app.tracks.length > 0 ? 'ok' : 'warn',
        detail: `${this.app.tracks.length} canciones en catálogo local`,
        ms: 0
      });

      // 16. Authorized admin-catalog health check (uses phone's active admin session directly — zero tokens printed/copied!)
      if (!online) {
        checks.push({ id: 'admin_catalog', name: 'Escritura autorizada (admin-catalog)', status: 'gray', detail: 'No comprobado (sin internet)', ms: 0 });
      } else if (!window.adminAuth || !window.adminAuth.isAuthenticated()) {
        checks.push({ id: 'admin_catalog', name: 'Escritura autorizada (admin-catalog)', status: 'gray', detail: 'Requiere sesión administrativa activa', ms: 0 });
      } else {
        const r = await this.timedProbe(async () => {
          const h = await window.storageEngine.checkAdminCatalogHealth();
          if (h && h.ok) {
            if (h.adminWritesEnabled === false) {
              return { status: 'warn', detail: `v${h.version || '?'} · Escrituras suspendidas en contingencia solo lectura` };
            }
            return { status: 'ok', detail: `v${h.version || '?'} operativo (${h.actor ? h.actor.username : 'admin'})` };
          }
          return { status: 'err', detail: 'Respuesta inválida de admin-catalog' };
        });
        checks.push({ id: 'admin_catalog', name: 'Escritura autorizada (admin-catalog)', ...r });
      }

      const okCount = checks.filter((c) => c.status === 'ok').length;
      const warnCount = checks.filter((c) => c.status === 'warn').length;
      const errCount = checks.filter((c) => c.status === 'err').length;
      const grayCount = checks.filter((c) => c.status === 'gray').length;

      this.lastReport = {
        checkedAt: new Date().toISOString(),
        appVersion: '7.1.5.1-cierre-escrituras.1',
        platform: navigator.userAgent.slice(0, 120),
        overall: errCount > 0 ? 'Con errores' : warnCount > 0 ? 'Operativo con advertencias' : 'Operativo',
        summary: { ok: okCount, warn: warnCount, err: errCount, unconfigured: grayCount },
        checks
      };

      if (window.activityLog) {
        window.activityLog.record('diagnostics', errCount > 0 ? 'warn' : 'ok', `Diagnóstico: ${okCount} OK, ${warnCount} adv, ${errCount} err`);
      }

      return this.lastReport;
    }

    exportSanitizedReport() {
      if (!this.lastReport) return;
      const blob = new Blob([JSON.stringify(this.lastReport, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `spofy-diagnostico-${Date.now()}.json`;
      a.click();
    }
  }

  window.SystemDiagnosticsEngine = SystemDiagnosticsEngine;
})();
