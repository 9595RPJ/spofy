// Spofy Phase 1 – Animated Bulby Welcome Controller
// Faithful integration of Spofy.html SVG requestAnimationFrame animation:
// - 0 to 400 ms: Bulby enters with soft bounce
// - 400 to 1200 ms: Paw waves & personalized greeting fades in
// - 1200 to 1600 ms: Both eyes blink while waving
// - 1600 to 2200 ms: Paw returns smoothly to rest
// - 2200 to 2500 ms: Smooth fade-out into Home screen
// - Total duration: 2500 ms, plays once per session, respects prefers-reduced-motion,
//   and includes an independent failsafe so the user is never stuck.

(function () {
  'use strict';

  const SESSION_KEY = 'spofy_welcome_shown';
  const TOTAL_MS = 2500;
  const FADE_START_MS = 2200;
  const FAILSAFE_MS = 3200;

  let rafId = null;
  let failsafeTimer = null;
  let reducedTimer = null;
  let fadeTimer = null;
  let finished = false;
  let started = false;

  const byId = (id) => document.getElementById(id);

  function resolveUserName() {
    // 1. Optional URL param for quick testing (?nombre=...)
    try {
      const paramName = new URLSearchParams(window.location.search).get('nombre');
      if (paramName !== null) {
        return String(paramName).trim();
      }
    } catch (_) {}

    // 2. Active storageEngine config
    try {
      if (window.storageEngine && window.storageEngine.config && typeof window.storageEngine.config.userName === 'string') {
        const cfgName = window.storageEngine.config.userName.trim();
        if (cfgName) return cfgName;
      }
    } catch (_) {}

    // 3. Direct localStorage fallback (ritmo_cloud_config)
    try {
      const raw = localStorage.getItem('ritmo_cloud_config');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.userName === 'string') {
          return parsed.userName.trim();
        }
      }
    } catch (_) {}

    // No default hardcoded name — returns empty string so greeting becomes "¡Hola!"
    return '';
  }

  function applyGreetingName(rawName) {
    const clean = String(rawName ?? '').trim().slice(0, 50);
    const saluteEl = byId('sw-salute');
    const personEl = byId('sw-person');
    const captionEl = byId('sw-caption');
    if (!saluteEl || !personEl || !captionEl) return;

    // Safe textContent insertion (no innerHTML)
    saluteEl.textContent = clean ? '¡Hola, ' : '¡Hola!';
    personEl.textContent = clean ? clean + '!' : '';

    // Auto-scale font size to fit within the 748px safe SVG width
    captionEl.style.fontSize = '84px';
    try {
      const len = captionEl.getComputedTextLength();
      if (len > 0) {
        const scaled = Math.min(84, (84 * 748) / Math.max(1, len));
        captionEl.style.fontSize = scaled + 'px';
      } else if (clean.length > 14) {
        // Fallback heuristic if SVG layout isn't measured yet
        const approx = Math.max(36, Math.min(84, Math.round(84 * (14 / (clean.length + 7)))));
        captionEl.style.fontSize = approx + 'px';
      }
    } catch (_) {
      if (clean.length > 14) {
        const approx = Math.max(36, Math.min(84, Math.round(84 * (14 / (clean.length + 7)))));
        captionEl.style.fontSize = approx + 'px';
      }
    }
  }

  function renderFrame(t) {
    const ease = (a, b) => {
      const f = Math.max(0, Math.min(1, (t - a) / (b - a)));
      return f * f * (3 - 2 * f);
    };
    const attr = (id, k, v) => {
      const node = byId(id);
      if (node) node.setAttribute(k, v);
    };
    const tr = (id, v) => attr(id, 'transform', v);

    // 0–390 ms: Bulby entrance with soft bounce
    const enter = ease(0, 0.39);
    const bounce = Math.sin(enter * Math.PI);
    attr('sw-bulby', 'opacity', ease(0, 0.22));
    attr('sw-shadow', 'opacity', 0.65 * enter);
    tr('sw-bulby', `translate(420 1155) scale(${0.88 + 0.12 * enter + 0.058 * bounce}) translate(-420 -1155)`);

    // 180–2120 ms: Paw wave & subtle head sway
    const lift = ease(0.18, 0.55) - ease(1.63, 2.12);
    const w = Math.sin((t - 0.55) * Math.PI * 3.6) * lift;
    tr('sw-paw', `translate(${lift * 34} ${-lift * 17}) rotate(${4 - 7 * lift - 23 * w} 563 1070)`);
    tr('sw-head', `translate(0 ${-8 * lift + 3 * w}) rotate(${-3 * lift + 1.3 * w} 467 998)`);

    // 1320–1560 ms: Both eyes blink smoothly
    const blink = ease(1.32, 1.404) - ease(1.446, 1.56);
    tr('sw-eyes', `translate(475 906) rotate(-13) scale(1 ${1 - blink}) rotate(13) translate(-475 -906)`);
    attr('sw-eyes', 'opacity', 1 - Math.min(1, Math.pow(blink, 6) * 2));
    attr('sw-shut', 'opacity', Math.pow(blink, 5));

    // Yellow expression rays
    const accent = ease(0.27, 0.49);
    attr('sw-rays', 'opacity', accent);
    tr('sw-rays', `translate(268 598) scale(${accent * (1 + 0.09 * w)}) translate(-268 -598)`);

    // 470–1140 ms: Greeting progressive reveal
    const show = ease(0.47, 0.89);
    const p = ease(0.63, 1.14);
    attr('sw-hello', 'opacity', show);
    attr('sw-person', 'opacity', p);
    tr('sw-hello', `translate(0 ${35 * (1 - show)})`);
  }

  function cleanupAndFinish() {
    if (finished) return;
    finished = true;

    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (failsafeTimer !== null) {
      clearTimeout(failsafeTimer);
      failsafeTimer = null;
    }
    if (reducedTimer !== null) {
      clearTimeout(reducedTimer);
      reducedTimer = null;
    }
    if (fadeTimer !== null) {
      clearTimeout(fadeTimer);
      fadeTimer = null;
    }

    try {
      sessionStorage.setItem(SESSION_KEY, '1');
    } catch (_) {}

    const screen = byId('spofy-welcome-screen');
    if (screen) {
      screen.classList.add('is-fading', 'is-done');
      if (screen.parentNode) {
        screen.parentNode.removeChild(screen);
      }
    }

    window.dispatchEvent(new CustomEvent('spofy:welcome-end'));
  }

  function startAnimation() {
    const screen = byId('spofy-welcome-screen');
    if (!screen || finished) return;

    const userName = resolveUserName();
    applyGreetingName(userName);

    const prefersReduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      // Static resting pose with full greeting for 2.2s, then 300ms smooth fade out
      renderFrame(2.2);
      fadeTimer = setTimeout(() => {
        if (!finished && screen) screen.classList.add('is-fading');
      }, FADE_START_MS);
      reducedTimer = setTimeout(cleanupAndFinish, TOTAL_MS);
      return;
    }

    const startTime = performance.now();
    let fadeTriggered = false;

    function tick(now) {
      if (finished) return;
      const elapsedMs = now - startTime;
      const t = Math.min(2.5, elapsedMs / 1000);

      renderFrame(t);

      if (!fadeTriggered && elapsedMs >= FADE_START_MS) {
        fadeTriggered = true;
        screen.classList.add('is-fading');
      }

      if (elapsedMs < TOTAL_MS) {
        rafId = requestAnimationFrame(tick);
      } else {
        cleanupAndFinish();
      }
    }

    rafId = requestAnimationFrame(tick);
  }

  function initWelcome() {
    if (started) return;
    started = true;

    const screen = byId('spofy-welcome-screen');
    if (!screen) {
      finished = true;
      window.dispatchEvent(new CustomEvent('spofy:welcome-end'));
      return;
    }

    // Play only once per cold app start / session (unless explicitly forced via ?nombre= for testing)
    let forcePreview = false;
    try {
      forcePreview = new URLSearchParams(window.location.search).has('nombre');
    } catch (_) {}

    let alreadyShown = false;
    try {
      alreadyShown = sessionStorage.getItem(SESSION_KEY) === '1';
    } catch (_) {}

    if (alreadyShown && !forcePreview) {
      cleanupAndFinish();
      return;
    }

    // Independent failsafe: guarantees Home is ALWAYS reachable even if fonts/SVG/rAF fail
    failsafeTimer = setTimeout(cleanupAndFinish, FAILSAFE_MS);

    try {
      renderFrame(0);
      const runOnce = () => {
        if (!finished && rafId === null && reducedTimer === null) {
          startAnimation();
        }
      };

      // Wait briefly for embedded font (max 150ms) so animation starts immediately with no stall
      if (document.fonts && document.fonts.ready) {
        Promise.race([
          document.fonts.ready,
          new Promise((resolve) => setTimeout(resolve, 150))
        ]).then(runOnce, runOnce);
      } else {
        runOnce();
      }
    } catch (_) {
      cleanupAndFinish();
    }
  }

  window.spofyWelcome = {
    init: initWelcome,
    finish: cleanupAndFinish,
    resolveUserName: resolveUserName
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initWelcome, { once: true });
  } else {
    initWelcome();
  }
})();
