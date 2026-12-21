// Spofy Phase 2 – Reusable Interactive Bulby Avatar Component
// Renders the exact full-body Bulby SVG from Phase 1 (Spofy.html) with unique `ba-` IDs,
// supporting idle breathing/blinking, gentle Home entrance, music rhythm, favorites hearts,
// voice listening waves, idle sleep, and 1-tap assistant vs 5-tap admin unlock.

(function () {
  'use strict';

  function buildBulbyMarkup(prefix) {
    const p = prefix;
    return `
      <svg class="bulby-svg" viewBox="95 450 650 755" role="img" aria-label="Bulby asistente musical">
        <defs>
          <linearGradient id="${p}-skin" x2=".25" y2="1"><stop stop-color="#a8f6b3"/><stop offset=".52" stop-color="#70e6aa"/><stop offset=".89" stop-color="#51dfa0"/><stop offset="1" stop-color="#20bd84"/></linearGradient>
          <linearGradient id="${p}-leaf" x2=".2" y2="1"><stop stop-color="#c1ec36"/><stop offset=".53" stop-color="#85d71b"/><stop offset="1" stop-color="#329d00"/></linearGradient>
          <linearGradient id="${p}-dark" x2=".1" y2="1"><stop stop-color="#426060"/><stop offset=".46" stop-color="#0c3032"/><stop offset="1" stop-color="#001315"/></linearGradient>
          <linearGradient id="${p}-ruby" x2="0" y2="1"><stop stop-color="#51000f"/><stop offset=".5" stop-color="#b30418"/><stop offset="1" stop-color="#ff5652"/></linearGradient>
          <radialGradient id="${p}-ring"><stop stop-color="#20583d"/><stop offset=".68" stop-color="#002e21"/><stop offset=".84" stop-color="#46971b"/><stop offset=".9" stop-color="#c2ff31"/><stop offset=".95" stop-color="#ffff8e"/><stop offset="1" stop-color="#7ede17"/></radialGradient>
          <radialGradient id="${p}-spot" cx=".8" cy=".08" r=".9"><stop stop-color="#75e4af"/><stop offset=".52" stop-color="#009e76"/><stop offset="1" stop-color="#008966"/></radialGradient>
          <path id="${p}-toe" d="M0 0Q-5 -24 9 -21Q20 -17 20 -3Q18 6 0 0Z" fill="#fcfff8" stroke="#0d271d" stroke-width="2.8"/>
          <clipPath id="${p}-blink"><rect x="400" y="790" width="280" height="180"/></clipPath>
        </defs>
        <ellipse id="${p}-shadow" cx="415" cy="1155" rx="235" ry="34" fill="#001911" opacity=".62"/>
        <g id="${p}-body" stroke="#020c0b" stroke-width="6" stroke-linejoin="round" stroke-linecap="round">
          <g id="${p}-rays" fill="#ffdc3e" stroke="none">
            <path d="M197 590L146 582Q128 578 151 558Q158 551 168 558L203 581Q207 594 197 590"/>
            <path d="M218 560L179 518Q168 507 194 494Q202 490 206 502L230 555Q230 566 218 560"/>
            <path d="M250 541L247 500Q246 486 265 490Q272 492 270 502L264 541Q258 554 250 541"/>
          </g>
          <g id="${p}-bulb">
            <path fill="url(#${p}-leaf)" d="M266 1104Q144 1107 168 1019Q215 1043 237 1084Z"/>
            <path fill="url(#${p}-leaf)" d="M225 940C83 907 78 756 187 679C234 644 266 634 282 581Q287 564 301 579Q309 557 324 576Q335 559 347 579C385 638 495 621 536 733L435 968Z"/>
            <path stroke="none" fill="#48ac05" d="M208 917Q77 827 178 694Q142 762 208 769Q242 865 395 759L329 916Z"/>
            <path stroke="#326400" stroke-width="4" fill="none" d="M300 579C301 667 168 698 220 851M323 576C340 652 459 659 459 785"/>
            <path stroke="#f6ffa2" stroke-width="6" fill="none" d="M291 580Q282 623 218 661M312 577Q318 617 364 643M338 577C383 636 461 623 507 691"/>
            <path stroke="#e2ff75" stroke-width="9" fill="none" d="M137 759Q155 710 210 673"/>
          </g>
          <path fill="url(#${p}-skin)" d="M272 961Q212 1099 249 1156Q265 1175 317 1161L326 1150Q460 1174 538 1109L613 1023Z"/>
          <path fill="#039e70" stroke="none" d="M237 1097Q272 1124 300 1073L512 1126Q564 1100 600 1023L278 978Z"/>
          <use href="#${p}-toe" x="264" y="1160"/><use href="#${p}-toe" x="287" y="1163"/><use href="#${p}-toe" x="308" y="1159"/>
          <g id="${p}-paw">
            <path fill="url(#${p}-skin)" d="M503 1060Q613 1137 700 1059C737 1028 687 962 647 990Q581 1007 506 1024Z"/>
            <path fill="#009f72" stroke="none" d="M554 1082Q619 1118 688 1065Q617 1098 618 1014L555 1053Z"/>
            <path stroke="#169f72" stroke-width="5" fill="none" d="M671 1029Q679 1039 663 1047"/>
            <use href="#${p}-toe" transform="translate(650 1004) rotate(38) scale(1.17)"/><use href="#${p}-toe" transform="translate(674 1016) rotate(39) scale(1.15)"/><use href="#${p}-toe" transform="translate(692 1038) rotate(37)"/>
          </g>
          <path fill="url(#${p}-skin)" d="M315 1096Q335 1186 478 1179Q563 1173 492 1094L421 1032"/>
          <path stroke="none" fill="#10ab7f" d="M327 1117Q381 1152 443 1150L490 1173Q371 1188 327 1117M420 1068q22 -25 49 10Q453 1106 420 1068M398 1112q5 -28 24 -4t-24 4M389 1063q19 2 9 20t-9 -20"/>
          <use href="#${p}-toe" transform="translate(465 1174) scale(1.15)"/><use href="#${p}-toe" x="490" y="1168"/><use href="#${p}-toe" x="510" y="1159"/>
          <g id="${p}-head">
            <ellipse cx="623" cy="894" rx="74" ry="91" fill="url(#${p}-dark)"/>
            <path fill="url(#${p}-dark)" d="M217 884C232 679 503 612 632 812L600 840C489 659 276 744 271 903Z"/>
            <path d="M291 761Q410 649 564 737" stroke="#7f9b90" stroke-width="4" fill="none"/>
            <path fill="url(#${p}-skin)" d="M324 854Q316 806 335 770Q361 759 419 780Q476 752 535 768Q588 714 601 734Q621 754 637 804C704 876 722 978 615 1031Q471 1101 327 1004Z"/>
            <path stroke="none" fill="#13be88" d="M330 853L339 773L368 841L355 865L393 932L374 965L357 925Z"/>
            <path stroke="none" fill="#23c888" d="M364 962Q475 1086 644 1010Q524 1102 364 1022Z"/>
            <path d="M341 772Q369 767 414 792M545 766L589 735Q607 750 625 792M425 779Q492 749 589 782" stroke="#eeffda" stroke-width="5" fill="none"/>
            <g fill="url(#${p}-spot)" stroke="none"><path d="M483 792C466 767 560 745 560 807Q557 833 483 792"/><ellipse cx="508" cy="826" rx="15" ry="9" transform="rotate(31 508 826)"/><ellipse cx="566" cy="834" rx="11" ry="15" transform="rotate(-30 566 834)"/><ellipse cx="579" cy="812" rx="6" ry="10" transform="rotate(-30 579 812)"/></g>
            <g id="${p}-eyes" clip-path="url(#${p}-blink)">
              <path d="M430 938C407 879 467 816 509 872Q529 897 525 928Q480 959 430 938" fill="#fff" stroke-width="3"/>
              <path d="M475 942C427 870 480 826 510 875Q529 900 525 928Q505 943 475 942" fill="url(#${p}-ruby)" stroke-width="3"/>
              <path d="M426 921Q421 857 472 853Q435 867 426 921" fill="#bbcbcb" stroke="none"/>
              <path fill="#fff" stroke-width="3" d="M625 909C587 801 655 804 668 893Q655 914 625 909"/>
              <path fill="url(#${p}-ruby)" stroke-width="3" d="M625 909C590 815 647 801 660 899Q649 913 625 909"/>
              <g stroke="none" transform="rotate(-17 493 904)"><ellipse cx="493" cy="897" rx="12" ry="27"/><ellipse fill="white" cx="501" cy="881" rx="9" ry="12"/><ellipse cx="643" cy="922" rx="9" ry="23"/><ellipse fill="white" cx="643" cy="906" rx="7" ry="11"/></g>
            </g>
            <path id="${p}-shut" d="M432 917Q472 867 519 909M618 886Q634 849 661 877" stroke-width="10" fill="none" opacity="0"/>
            <g fill="#ff9082" stroke="none"><ellipse cx="428" cy="966" rx="27" ry="12"/><ellipse cx="674" cy="917" rx="11" ry="9"/></g>
            <path d="M570 910Q592 901 613 906" fill="none" stroke="#edffdc" stroke-width="4"/>
            <path d="M580 919l5 3M610 915l2 -4" stroke-width="3"/>
            <g id="${p}-mouth">
              <path d="M505 957C529 975 568 931 626 935Q640 936 648 928M510 960C550 1049 637 1023 644 934" fill="#65101c" stroke-width="5"/>
              <path d="M538 990Q574 946 618 995Q578 1036 538 990" fill="#ff7169" stroke="#320619" stroke-width="3"/>
              <path d="M526 961l11 11 7 -14M620 936l10 12 5 -12" stroke-width="2.5" fill="white"/>
            </g>
            <ellipse cx="289" cy="951" rx="94" ry="106" fill="url(#${p}-dark)"/>
            <ellipse cx="269" cy="951" rx="84" ry="105" fill="url(#${p}-dark)"/>
            <ellipse cx="260" cy="950" rx="69" ry="90" fill="url(#${p}-ring)" stroke="none"/>
            <path class="ba-s-letter" d="M271 922C244 895 220 935 251 944S282 995 240 979" stroke="#f9ff9c" stroke-width="17" fill="none"/>
          </g>
        </g>
        <!-- Animated FX Layer (Notes, Hearts, Listening Waves, Sleep Zzz) -->
        <g class="ba-fx-layer" stroke="none">
          <path class="ba-note ba-note-1" d="M635 618v52a14 14 0 1 1-9-13v-44l38-10v44a14 14 0 1 1-9-13v-24l-20 6z" fill="#C5F542"/>
          <path class="ba-note ba-note-2" d="M565 542v40a11 11 0 1 1-7-10v-34l24-6v10l-17 4z" fill="#57C7A3"/>
          <path class="ba-heart ba-heart-1" d="M598 638c-12-20-42-16-42 6 0 18 24 34 42 48 18-14 42-30 42-48 0-22-30-26-42-6z" fill="#FF6B7A"/>
          <path class="ba-heart ba-heart-2" d="M666 688c-8-13-28-10-28 4 0 12 16 22 28 31 12-9 28-19 28-31 0-14-20-17-28-4z" fill="#FF9082"/>
          <g class="ba-wave ba-wave-1" fill="none" stroke="#A9E86C" stroke-width="8" stroke-linecap="round" style="transform-origin: 260px 950px;">
            <path d="M168 890 A106 106 0 0 0 168 1010"/>
          </g>
          <g class="ba-wave ba-wave-2" fill="none" stroke="#57C7A3" stroke-width="6" stroke-linecap="round" style="transform-origin: 260px 950px;">
            <path d="M140 865 A136 136 0 0 0 140 1035"/>
          </g>
          <text class="ba-zzz ba-zzz-1" x="595" y="650" fill="#CFF2D8" font-family="Nunito,sans-serif" font-weight="900" font-size="56">Z</text>
          <text class="ba-zzz ba-zzz-2" x="640" y="595" fill="#A9E86C" font-family="Nunito,sans-serif" font-weight="900" font-size="40">z</text>
        </g>
      </svg>`;
  }

  class BulbyAvatarController {
    constructor(containerEl, prefix = 'ba') {
      this.el = containerEl;
      this.p = prefix;
      this.state = 'idle'; // 'idle' | 'playing' | 'listening' | 'sleeping'
      this.isVisible = true;
      this.rafId = null;
      this.blinkTimer = null;
      this.idleTimer = null;
      this.favTimer = null;
      this.reactionUntil = 0;
      this.enterStart = performance.now();
      this.blinkProgress = 0;
      this.blinking = false;
      this.blinkStart = 0;
      this.reducedMotion =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      this.mount();
      this.bindLifecycle();
      if (!this.reducedMotion) {
        this.scheduleNextBlink();
        this.resetIdleTimer();
        this.startLoop();
      }
    }

    mount() {
      if (!this.el) return;
      this.el.innerHTML = buildBulbyMarkup(this.p);
      this.nodes = {
        body: document.getElementById(`${this.p}-body`),
        bulb: document.getElementById(`${this.p}-bulb`),
        head: document.getElementById(`${this.p}-head`),
        paw: document.getElementById(`${this.p}-paw`),
        eyes: document.getElementById(`${this.p}-eyes`),
        shut: document.getElementById(`${this.p}-shut`),
        rays: document.getElementById(`${this.p}-rays`)
      };
    }

    bindLifecycle() {
      this._onVisChange = () => {
        if (document.hidden) {
          this.pauseLoop();
        } else if (this.isVisible && !this.reducedMotion) {
          this.startLoop();
        }
      };
      document.addEventListener('visibilitychange', this._onVisChange);

      this._onUserActivity = () => {
        if (this.state === 'sleeping') {
          this.setState('idle');
        }
        this.resetIdleTimer();
      };
      ['pointerdown', 'keydown', 'scroll'].forEach((ev) => {
        window.addEventListener(ev, this._onUserActivity, { passive: true });
      });
    }

    setVisible(visible) {
      this.isVisible = Boolean(visible);
      if (this.isVisible && !document.hidden && !this.reducedMotion) {
        this.startLoop();
      } else {
        this.pauseLoop();
      }
    }

    setState(newState) {
      if (newState === 'sleeping' && (this.state === 'playing' || this.state === 'listening')) {
        return;
      }
      this.state = newState;
      if (!this.el) return;
      this.el.classList.toggle('is-playing', newState === 'playing');
      this.el.classList.toggle('is-listening', newState === 'listening');
      this.el.classList.toggle('is-sleeping', newState === 'sleeping');
      if (newState !== 'sleeping') {
        this.resetIdleTimer();
      }
    }

    triggerFavoriteBurst() {
      if (!this.el) return;
      this.el.classList.remove('is-favorite');
      void this.el.offsetWidth;
      this.el.classList.add('is-favorite');
      this.reactionUntil = performance.now() + 900;
      clearTimeout(this.favTimer);
      this.favTimer = setTimeout(() => {
        if (this.el) this.el.classList.remove('is-favorite');
      }, 1500);
    }

    triggerTapReaction() {
      if (!this.el) return;
      if (this.state === 'sleeping') this.setState('idle');
      this.el.classList.add('is-tapped');
      this.reactionUntil = performance.now() + 650;
      setTimeout(() => {
        if (this.el) this.el.classList.remove('is-tapped');
      }, 160);
    }

    triggerMoodExpression(moodId) {
      this.reactionUntil = performance.now() + 950;
      if (moodId === 'relax' || moodId === 'calma') {
        this.triggerBlink();
      }
    }

    resetIdleTimer() {
      clearTimeout(this.idleTimer);
      if (this.state === 'playing' || this.state === 'listening' || this.reducedMotion) return;
      // Gently fall asleep after 45 seconds of inactivity (only when not playing/listening)
      this.idleTimer = setTimeout(() => {
        if (this.state === 'idle' && this.isVisible && !document.hidden) {
          this.setState('sleeping');
        }
      }, 45000);
    }

    scheduleNextBlink() {
      clearTimeout(this.blinkTimer);
      const delay = 3000 + Math.random() * 4000; // Random 3–7 seconds
      this.blinkTimer = setTimeout(() => {
        if (this.isVisible && !document.hidden && this.state !== 'sleeping') {
          this.triggerBlink();
        }
        this.scheduleNextBlink();
      }, delay);
    }

    triggerBlink() {
      this.blinking = true;
      this.blinkStart = performance.now();
    }

    startLoop() {
      if (this.rafId !== null || this.reducedMotion) return;
      const loop = (now) => {
        if (!this.isVisible || document.hidden) {
          this.rafId = null;
          return;
        }
        this.render(now);
        this.rafId = requestAnimationFrame(loop);
      };
      this.rafId = requestAnimationFrame(loop);
    }

    pauseLoop() {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    render(now) {
      const n = this.nodes;
      if (!n || !n.body) return;
      const sec = now / 1000;

      // Subtle Home entrance bounce (~600ms, never repeats Phase 1 full splash)
      const sinceEnter = Math.min(1, (now - this.enterStart) / 600);
      const enterBounce = sinceEnter < 1 ? Math.sin(sinceEnter * Math.PI) * 0.045 : 0;

      // Gentle breathing
      const breathSpeed = this.state === 'playing' ? 3.8 : this.state === 'sleeping' ? 1.1 : 1.9;
      const breathAmp = this.state === 'playing' ? 0.018 : 0.012;
      const breath = Math.sin(sec * breathSpeed) * breathAmp;

      // Reaction bounce on tap / favorite / mood change
      const reacting = now < this.reactionUntil;
      const reactWave = reacting ? Math.sin(((this.reactionUntil - now) / 1000) * Math.PI * 5) : 0;

      const scaleY = 1 + breath + enterBounce + (reacting ? 0.025 : 0);
      const scaleX = 1 - breath * 0.5 + enterBounce;
      n.body.setAttribute('transform', `translate(420 1155) scale(${scaleX.toFixed(4)} ${scaleY.toFixed(4)}) translate(-420 -1155)`);

      // Head rhythm & tilt
      let headRot = Math.sin(sec * 0.9) * 1.6;
      let headY = Math.sin(sec * breathSpeed) * 3;
      if (this.state === 'playing') {
        headRot = Math.sin(sec * 5.2) * 3.8;
        headY = Math.abs(Math.sin(sec * 5.2)) * -7;
      } else if (this.state === 'listening') {
        headRot = -5 + Math.sin(sec * 3.4) * 2;
        headY = -4;
      } else if (this.state === 'sleeping') {
        headRot = 4 + Math.sin(sec * 1.1) * 1.5;
        headY = 5;
      }
      n.head.setAttribute('transform', `translate(0 ${headY.toFixed(2)}) rotate(${headRot.toFixed(2)} 467 998)`);

      // Bulb subtle sway
      const bulbRot = Math.sin(sec * 1.4 + 0.7) * 1.4;
      n.bulb.setAttribute('transform', `rotate(${bulbRot.toFixed(2)} 310 850)`);

      // Paw wave on entrance or tap reaction
      let pawRot = 2 + Math.sin(sec * 1.3) * 2.5;
      let pawX = 0;
      let pawY = 0;
      if (reacting || sinceEnter < 1) {
        const w = reacting ? reactWave : Math.sin(sinceEnter * Math.PI * 2);
        pawRot = -10 - w * 18;
        pawX = 14;
        pawY = -8;
      } else if (this.state === 'playing') {
        pawRot = Math.sin(sec * 5.2) * 7;
      }
      n.paw.setAttribute('transform', `translate(${pawX} ${pawY}) rotate(${pawRot.toFixed(2)} 563 1070)`);

      // Rays subtle pulse
      const rayOp = this.state === 'sleeping' ? 0.15 : this.state === 'playing' || reacting ? 1 : 0.82;
      n.rays.setAttribute('opacity', rayOp.toFixed(2));

      // Eyes & blinking
      let blinkVal = 0;
      if (this.state === 'sleeping') {
        blinkVal = 1;
      } else if (this.blinking) {
        const elapsed = now - this.blinkStart;
        if (elapsed < 90) {
          blinkVal = elapsed / 90;
        } else if (elapsed < 150) {
          blinkVal = 1;
        } else if (elapsed < 260) {
          blinkVal = 1 - (elapsed - 150) / 110;
        } else {
          this.blinking = false;
          blinkVal = 0;
        }
      }

      if (blinkVal > 0.01) {
        n.eyes.setAttribute('transform', `translate(475 906) rotate(-13) scale(1 ${(1 - blinkVal).toFixed(3)}) rotate(13) translate(-475 -906)`);
        n.eyes.setAttribute('opacity', (1 - Math.min(1, Math.pow(blinkVal, 5) * 2)).toFixed(3));
        n.shut.setAttribute('opacity', Math.pow(blinkVal, 4).toFixed(3));
      } else {
        n.eyes.removeAttribute('transform');
        n.eyes.setAttribute('opacity', '1');
        n.shut.setAttribute('opacity', '0');
      }
    }

    destroy() {
      this.pauseLoop();
      clearTimeout(this.blinkTimer);
      clearTimeout(this.idleTimer);
      clearTimeout(this.favTimer);
      document.removeEventListener('visibilitychange', this._onVisChange);
      ['pointerdown', 'keydown', 'scroll'].forEach((ev) => {
        window.removeEventListener(ev, this._onUserActivity);
      });
    }
  }

  window.BulbyAvatarController = BulbyAvatarController;
  window.buildBulbyMarkup = buildBulbyMarkup;
})();
