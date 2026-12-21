// Spofy Phase 3 – Full-Screen Player Touch Gestures
// Supports:
// - Swipe down on player -> follow finger & minimize smoothly
// - Swipe up on artwork -> open Playback Queue
// - Swipe left/right on artwork -> next / previous track
// - Single tap on artwork -> toggle synchronized Lyrics
// - Double tap on artwork -> add to Favorites with coral heart burst
// Never interferes with buttons, progress bar, lyrics scroll, or bottom sheets.

(function () {
  'use strict';

  class PlayerGestureController {
    constructor(playerModalEl, artworkStageEl, callbacks) {
      this.modal = playerModalEl;
      this.artwork = artworkStageEl;
      this.cb = callbacks || {};
      this.lastTapTime = 0;
      this.singleTapTimer = null;
      this.bindModalSwipe();
      this.bindArtworkGestures();
    }

    isInteractiveTarget(target) {
      if (!target) return false;
      return Boolean(
        target.closest('button, input, a, .fp-progress-touch-zone, .fp-lyrics-view, .modal-sheet')
      );
    }

    bindModalSwipe() {
      if (!this.modal) return;
      let startX = 0;
      let startY = 0;
      let startTime = 0;
      let deltaY = 0;
      let trackingDown = false;
      let lockedAxis = null;

      const onStart = (x, y, target) => {
        if (this.isInteractiveTarget(target)) return;
        // Let artwork handle its own horizontal/upward gestures
        const onArt = Boolean(target && target.closest('#fp-artwork-stage'));
        startX = x;
        startY = y;
        startTime = performance.now();
        deltaY = 0;
        lockedAxis = null;
        trackingDown = !onArt || true;
      };

      const onMove = (x, y) => {
        if (!trackingDown) return;
        const dx = x - startX;
        const dy = y - startY;

        if (!lockedAxis && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
          lockedAxis = Math.abs(dy) >= Math.abs(dx) ? 'y' : 'x';
        }

        if (lockedAxis === 'y' && dy > 0) {
          deltaY = dy;
          this.modal.classList.add('dragging');
          this.modal.style.transform = `translateY(${dy}px)`;
        }
      };

      const onEnd = () => {
        if (!trackingDown) return;
        trackingDown = false;
        this.modal.classList.remove('dragging');
        const dt = Math.max(1, performance.now() - startTime);
        const velocity = deltaY / dt; // px/ms

        if (lockedAxis === 'y' && (deltaY > 95 || (deltaY > 45 && velocity > 0.45))) {
          this.modal.style.transform = '';
          if (this.cb.onMinimize) this.cb.onMinimize();
        } else {
          this.modal.style.transform = '';
        }
        deltaY = 0;
        lockedAxis = null;
      };

      this.modal.addEventListener('touchstart', (e) => {
        if (e.touches.length === 1) onStart(e.touches[0].clientX, e.touches[0].clientY, e.target);
      }, { passive: true });

      this.modal.addEventListener('touchmove', (e) => {
        if (trackingDown && e.touches.length === 1) onMove(e.touches[0].clientX, e.touches[0].clientY);
      }, { passive: true });

      this.modal.addEventListener('touchend', onEnd);
      this.modal.addEventListener('touchcancel', onEnd);
    }

    bindArtworkGestures() {
      if (!this.artwork) return;
      let startX = 0;
      let startY = 0;
      let startTime = 0;
      let moved = false;

      this.artwork.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) return;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        startTime = performance.now();
        moved = false;
      }, { passive: true });

      this.artwork.addEventListener('touchmove', (e) => {
        if (e.touches.length !== 1) return;
        const dx = e.touches[0].clientX - startX;
        const dy = e.touches[0].clientY - startY;
        if (Math.abs(dx) > 12 || Math.abs(dy) > 12) moved = true;
      }, { passive: true });

      this.artwork.addEventListener('touchend', (e) => {
        if (!e.changedTouches || !e.changedTouches.length) return;
        const endX = e.changedTouches[0].clientX;
        const endY = e.changedTouches[0].clientY;
        const dx = endX - startX;
        const dy = endY - startY;
        const dt = Math.max(1, performance.now() - startTime);

        // Horizontal swipe on cover -> Next / Previous track
        if (Math.abs(dx) > 58 && Math.abs(dx) > Math.abs(dy) * 1.4 && dt < 650) {
          if (dx < 0 && this.cb.onNext) this.cb.onNext();
          else if (dx > 0 && this.cb.onPrev) this.cb.onPrev();
          return;
        }

        // Upward swipe on cover -> Open Playback Queue
        if (dy < -65 && Math.abs(dy) > Math.abs(dx) * 1.4 && dt < 650) {
          if (this.cb.onOpenQueue) this.cb.onOpenQueue();
          return;
        }

        // Tap detection (distinguishing single tap vs double tap)
        if (!moved && dt < 320) {
          this.handleTap();
        }
      });

      // Desktop mouse click support for single/double tap on artwork
      this.artwork.addEventListener('click', (e) => {
        if (e.pointerType === 'touch') return;
        if (this.isInteractiveTarget(e.target)) return;
        this.handleTap();
      });
    }

    handleTap() {
      const now = performance.now();
      if (now - this.lastTapTime < 280) {
        // Double tap -> Favorite + coral heart pop
        clearTimeout(this.singleTapTimer);
        this.singleTapTimer = null;
        this.lastTapTime = 0;
        if (this.cb.onDoubleTapFavorite) this.cb.onDoubleTapFavorite();
      } else {
        this.lastTapTime = now;
        this.singleTapTimer = setTimeout(() => {
          this.singleTapTimer = null;
          if (this.cb.onSingleTapLyrics) this.cb.onSingleTapLyrics();
        }, 290);
      }
    }
  }

  window.PlayerGestureController = PlayerGestureController;
})();
