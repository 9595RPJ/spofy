// Spofy Phase 5 – Full-Screen Voice Mode (Modo Voz), Speech Synthesis & Audio Coordination
// Coordinates music ducking/pausing, es-MX SpeechRecognition, speechSynthesis TTS,
// mouth animation sync, mute/cancel/interrupt controls, and safe mic shutdown on exit.

(function () {
  'use strict';

  class BulbyVoiceController {
    constructor(app, chatController) {
      this.app = app;
      this.chat = chatController;
      this.isOpen = false;
      this.isListening = false;
      this.isSpeaking = false;
      this.isMuted = false;
      this.wasPlayingBeforeVoice = false;
      this.savedMusicVolume = 1;
      this.recognition = null;
      this.bulby = null;
      this._bound = false;
    }

    init() {
      if (this._bound) return;
      this._bound = true;

      const stage = document.getElementById('bv-bulby-stage');
      if (stage && window.BulbyAvatarController) {
        this.bulby = new window.BulbyAvatarController(stage, 'bv');
        this.bulby.setVisible(false);
      }

      this.bindEvents();
      this.populateVoicesSelect();
      if ('speechSynthesis' in window && window.speechSynthesis.onvoiceschanged !== undefined) {
        window.speechSynthesis.onvoiceschanged = () => this.populateVoicesSelect();
      }
    }

    populateVoicesSelect() {
      const sel = document.getElementById('bulby-voice-select');
      if (!sel || !('speechSynthesis' in window)) return;
      const voices = window.speechSynthesis.getVoices() || [];
      const esVoices = voices.filter((v) => /es/i.test(v.lang));
      const list = esVoices.length ? esVoices : voices.slice(0, 12);
      const saved = window.bulbyMemory ? window.bulbyMemory.prefs.voiceName : '';

      sel.innerHTML = '<option value="">Automática (Español México)</option>' +
        list.map((v) => `<option value="${this.app.escapeHtml(v.name)}" ${v.name === saved ? 'selected' : ''}>${this.app.escapeHtml(v.name)} (${this.app.escapeHtml(v.lang)})</option>`).join('');
    }

    open() {
      const screen = document.getElementById('bulby-voice-screen');
      if (!screen) return;
      this.isOpen = true;
      screen.classList.add('open');
      if (this.bulby) this.bulby.setVisible(true);
      this.setStatus('Toca el micrófono para hablar');
      this.startListening();
    }

    close() {
      const screen = document.getElementById('bulby-voice-screen');
      this.isOpen = false;
      this.stopListening();
      this.stopSpeaking();
      this.restoreMusicAfterVoice(false);
      if (screen) {
        screen.classList.remove('open', 'is-listening', 'is-speaking');
      }
      if (this.bulby) this.bulby.setVisible(false);
    }

    setStatus(msg) {
      const el = document.getElementById('bv-status-text');
      if (el) el.textContent = msg;
    }

    duckOrPauseMusic() {
      const a = this.app.audio;
      if (!a) return;
      this.wasPlayingBeforeVoice = !a.paused;
      this.savedMusicVolume = typeof a.volume === 'number' && !isNaN(a.volume) ? a.volume : 1;
      if (!a.paused) {
        a.pause(); // Pausing prevents mic feedback loops in Android WebView
      }
    }

    restoreMusicAfterVoice(skipResume) {
      const a = this.app.audio;
      if (!a) return;
      if (typeof this.savedMusicVolume === 'number' && !isNaN(this.savedMusicVolume)) {
        a.volume = Math.max(0, Math.min(1, this.savedMusicVolume));
      }
      if (this.wasPlayingBeforeVoice && !skipResume && a.paused) {
        a.play().catch(() => {});
      }
      this.wasPlayingBeforeVoice = false;
    }

    startListening() {
      if (this.isMuted) {
        this.setStatus('Micrófono silenciado');
        return;
      }
      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRec) {
        this.setStatus('Reconocimiento de voz no disponible aquí');
        this.app.showToast('Usa el teclado para escribirle a Bulby');
        return;
      }

      // Stop TTS first so Bulby never hears its own voice
      this.stopSpeaking();
      this.duckOrPauseMusic();

      if (!this.recognition) {
        this.recognition = new SpeechRec();
        this.recognition.lang = 'es-MX';
        this.recognition.interimResults = true;
        this.recognition.continuous = false;

        this.recognition.onstart = () => {
          this.isListening = true;
          const sc = document.getElementById('bulby-voice-screen');
          const btn = document.getElementById('bv-mic-main-btn');
          if (sc) sc.classList.add('is-listening');
          if (btn) btn.classList.add('is-listening');
          this.setStatus('Te escucho...');
          if (this.bulby) this.bulby.setState('listening');
        };

        this.recognition.onresult = (event) => {
          let interim = '';
          let finalTxt = '';
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const txt = event.results[i][0].transcript;
            if (event.results[i].isFinal) finalTxt += txt;
            else interim += txt;
          }
          const trEl = document.getElementById('bv-transcript');
          if (trEl) trEl.textContent = (finalTxt || interim).trim();

          if (finalTxt.trim()) {
            this.stopListening();
            this.handleSpokenPrompt(finalTxt.trim());
          }
        };

        this.recognition.onerror = (e) => {
          this.stopListening();
          if (e.error === 'not-allowed') {
            this.setStatus('Permite el acceso al micrófono');
          } else {
            this.setStatus('¿Qué más quieres escuchar?');
          }
        };

        this.recognition.onend = () => {
          this.isListening = false;
          const sc = document.getElementById('bulby-voice-screen');
          const btn = document.getElementById('bv-mic-main-btn');
          if (sc) sc.classList.remove('is-listening');
          if (btn) btn.classList.remove('is-listening');
        };
      }

      try {
        this.recognition.start();
      } catch (_) {}
    }

    stopListening() {
      this.isListening = false;
      if (this.recognition) {
        try { this.recognition.stop(); } catch (_) {}
      }
      const sc = document.getElementById('bulby-voice-screen');
      const btn = document.getElementById('bv-mic-main-btn');
      if (sc) sc.classList.remove('is-listening');
      if (btn) btn.classList.remove('is-listening');
    }

    async handleSpokenPrompt(text) {
      this.setStatus('Estoy pensando...');
      const reply = await this.chat.sendUserMessage(text, true);
      if (!reply) return;

      const prevEl = document.getElementById('bv-reply-preview');
      if (prevEl) prevEl.textContent = reply.text || '';
      this.setStatus('Encontré algo para ti');

      const spoken = reply.spokenText || (reply.text || '').split('\n')[0].slice(0, 180);
      const shouldSpeak = this.isOpen || (window.bulbyMemory && window.bulbyMemory.prefs.spokenReplies);

      if (shouldSpeak && spoken) {
        this.speak(spoken, () => {
          this.restoreMusicAfterVoice(Boolean(reply.skipResumeAfterVoice));
          if (this.isOpen && window.bulbyMemory && window.bulbyMemory.prefs.continuousVoice && !this.isMuted) {
            setTimeout(() => {
              if (this.isOpen) this.startListening();
            }, 600);
          } else if (this.isOpen) {
            this.setStatus('¿Qué más quieres escuchar?');
          }
        });
      } else {
        this.restoreMusicAfterVoice(Boolean(reply.skipResumeAfterVoice));
      }
    }

    speak(text, onDone) {
      if (!('speechSynthesis' in window) || !text) {
        if (onDone) onDone();
        return;
      }
      this.stopSpeaking();
      this.stopListening();

      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'es-MX';
      const prefs = window.bulbyMemory ? window.bulbyMemory.prefs : {};
      utter.rate = prefs.speechRate || 1.02;
      utter.volume = prefs.speechVolume || 0.95;

      const voices = window.speechSynthesis.getVoices() || [];
      let chosen = prefs.voiceName ? voices.find((v) => v.name === prefs.voiceName) : null;
      if (!chosen) chosen = voices.find((v) => /es-MX/i.test(v.lang)) || voices.find((v) => /^es/i.test(v.lang));
      if (chosen) utter.voice = chosen;

      const setMouthTalking = (talking) => {
        this.isSpeaking = talking;
        const sc = document.getElementById('bulby-voice-screen');
        if (sc) sc.classList.toggle('is-speaking', talking);
        document.querySelectorAll('#bv-mouth, #bc-mouth').forEach((m) => {
          m.classList.toggle('bulby-speaking-mouth', talking);
        });
      };

      utter.onstart = () => setMouthTalking(true);
      utter.onend = () => {
        setMouthTalking(false);
        if (onDone) onDone();
      };
      utter.onerror = () => {
        setMouthTalking(false);
        if (onDone) onDone();
      };

      try {
        window.speechSynthesis.speak(utter);
      } catch (_) {
        setMouthTalking(false);
        if (onDone) onDone();
      }
    }

    stopSpeaking() {
      this.isSpeaking = false;
      if ('speechSynthesis' in window) {
        try { window.speechSynthesis.cancel(); } catch (_) {}
      }
      document.querySelectorAll('#bv-mouth, #bc-mouth').forEach((m) => m.classList.remove('bulby-speaking-mouth'));
    }

    bindEvents() {
      const closeBtn = document.getElementById('bv-close-btn');
      if (closeBtn) closeBtn.addEventListener('click', () => this.close());

      const kbdBtn = document.getElementById('bv-keyboard-btn');
      if (kbdBtn) kbdBtn.addEventListener('click', () => this.close());

      const muteBtn = document.getElementById('bv-mute-btn');
      if (muteBtn) {
        muteBtn.addEventListener('click', () => {
          this.isMuted = !this.isMuted;
          muteBtn.style.color = this.isMuted ? '#FF6B7A' : '#FFFBEF';
          if (this.isMuted) {
            this.stopListening();
            this.setStatus('Micrófono silenciado');
          } else {
            this.startListening();
          }
        });
      }

      const mainMic = document.getElementById('bv-mic-main-btn');
      if (mainMic) {
        mainMic.addEventListener('click', () => {
          if (this.isSpeaking) {
            this.stopSpeaking();
            this.startListening();
          } else if (this.isListening) {
            this.stopListening();
            this.setStatus('Toca para hablar');
          } else {
            this.isMuted = false;
            this.startListening();
          }
        });
      }

      const stopBtn = document.getElementById('bv-stop-btn');
      if (stopBtn) stopBtn.addEventListener('click', () => this.close());

      const cfgBtn = document.getElementById('bv-settings-btn');
      if (cfgBtn) {
        cfgBtn.addEventListener('click', () => {
          this.close();
          if (this.chat) this.chat.openSettingsModal();
        });
      }
    }
  }

  window.BulbyVoiceController = BulbyVoiceController;
})();
