// Spofy Phase 3 – Wall-Clock Sleep Timer with Gentle Fade-Out
// Uses an actual deadline timestamp (Date.now() + ms) and checks it on visibilitychange
// so background timer throttling never breaks the timer. Restores normal volume after pausing.

(function () {
  'use strict';

  class SleepTimerManager {
    constructor() {
      this.deadlineMs = null;
      this.endOfTrackMode = false;
      this.tickInterval = null;
      this.onExpire = null;
      this.onTick = null;
      this.fading = false;
      this.savedVolume = 1;

      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) this.checkDeadline();
      });
    }

    setHandlers({ onTick, onExpire }) {
      this.onTick = onTick;
      this.onExpire = onExpire;
    }

    isActive() {
      return Boolean(this.deadlineMs !== null || this.endOfTrackMode);
    }

    startMinutes(minutes) {
      const mins = Number(minutes);
      if (!mins || mins <= 0) return;
      this.cancel(false);
      this.endOfTrackMode = false;
      this.deadlineMs = Date.now() + mins * 60 * 1000;
      this.startTicker();
      this.emitTick();
    }

    startEndOfTrack() {
      this.cancel(false);
      this.deadlineMs = null;
      this.endOfTrackMode = true;
      this.emitTick();
    }

    cancel(notify = true) {
      this.deadlineMs = null;
      this.endOfTrackMode = false;
      this.fading = false;
      if (this.tickInterval) {
        clearInterval(this.tickInterval);
        this.tickInterval = null;
      }
      if (notify) this.emitTick();
    }

    getRemainingLabel() {
      if (this.endOfTrackMode) return 'Al finalizar canción';
      if (this.deadlineMs === null) return '';
      const remSec = Math.max(0, Math.ceil((this.deadlineMs - Date.now()) / 1000));
      const m = Math.floor(remSec / 60);
      const s = remSec % 60;
      return `${m}:${s < 10 ? '0' : ''}${s}`;
    }

    startTicker() {
      if (this.tickInterval) clearInterval(this.tickInterval);
      this.tickInterval = setInterval(() => this.checkDeadline(), 1000);
    }

    checkDeadline(audioEl) {
      if (this.deadlineMs === null) return;
      const remainingMs = this.deadlineMs - Date.now();
      this.emitTick();

      // Gentle 5-second volume fade-out before pausing
      const audio = audioEl || (window.spofyApp && window.spofyApp.audio);
      if (remainingMs > 0 && remainingMs <= 5000 && audio) {
        if (!this.fading) {
          this.fading = true;
          this.savedVolume = audio.volume || 1;
        }
        audio.volume = Math.max(0.05, (remainingMs / 5000) * this.savedVolume);
      }

      if (remainingMs <= 0) {
        this.triggerExpire(audio);
      }
    }

    handleTrackEnded(audioEl) {
      if (!this.endOfTrackMode) return false;
      this.triggerExpire(audioEl);
      return true;
    }

    triggerExpire(audioEl) {
      const audio = audioEl || (window.spofyApp && window.spofyApp.audio);
      const restoreVol = this.fading ? this.savedVolume : (audio ? audio.volume : 1);
      this.cancel(true);
      if (audio) {
        audio.pause();
        // Restore volume cleanly for next playback
        setTimeout(() => {
          audio.volume = Math.max(0.1, restoreVol || 1);
        }, 120);
      }
      if (typeof this.onExpire === 'function') {
        this.onExpire();
      }
    }

    emitTick() {
      if (typeof this.onTick === 'function') {
        this.onTick({
          active: this.isActive(),
          endOfTrack: this.endOfTrackMode,
          label: this.getRemainingLabel()
        });
      }
    }
  }

  window.sleepTimer = new SleepTimerManager();
})();
