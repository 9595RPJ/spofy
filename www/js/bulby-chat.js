// Spofy Phase 5 – Full-Screen Bulby Musical Assistant Screen Controller
// Implements: Dedicated full-screen assistant matching reference design, dynamic time-of-day greeting,
// animated Bulby with 13 states, Quick Access (Top México / Top mundial / Estrenos),
// rich interactive Musical Selection Cards (with original covers), dynamic follow-up suggestion chips,
// Memory Authorization banner, Conversation History modal, and Bulby Settings/Memory modal.

(function () {
  'use strict';

  class BulbyChatController {
    constructor(app) {
      this.app = app;
      this.isOpen = false;
      this.bulby = null;
      this.commands = null;
      this.voice = null;
      this.conversationId = `conv_${Date.now()}`;
      this.messages = [];
      this.isThinking = false;
      this.requestToken = 0;
      this._bound = false;
    }

    init() {
      if (this._bound) return;
      this._bound = true;

      if (window.BulbyCommandEngine) {
        this.commands = new window.BulbyCommandEngine(this.app);
      }

      const stage = document.getElementById('ba-bulby-stage');
      if (stage && window.BulbyAvatarController) {
        this.bulby = new window.BulbyAvatarController(stage, 'bc');
        this.bulby.setVisible(false);
      }

      if (window.BulbyVoiceController) {
        this.voice = new window.BulbyVoiceController(this.app, this);
        this.voice.init();
      }

      this.updateGreeting();
      this.bindEvents();
    }

    esc(str) {
      return this.app.escapeHtml(str);
    }

    getTimeGreetingPrefix() {
      const hr = new Date().getHours();
      if (hr >= 5 && hr < 12) return '¡Buenos días';
      if (hr >= 12 && hr < 19) return '¡Hola';
      return '¡Buenas noches';
    }

    updateGreeting() {
      const cfg = window.storageEngine ? window.storageEngine.config : {};
      const name = (cfg.userName || '').trim();
      const prefixEl = document.getElementById('ba-greeting-prefix');
      const nameEl = document.getElementById('ba-greeting-name');
      const exclEl = document.getElementById('ba-greeting-excl');

      if (!prefixEl || !nameEl) return;
      const base = this.getTimeGreetingPrefix();
      if (name) {
        prefixEl.textContent = `${base}, `;
        nameEl.textContent = name;
        if (exclEl) exclEl.textContent = '!';
      } else {
        prefixEl.textContent = `${base}!`;
        nameEl.textContent = '';
        if (exclEl) exclEl.textContent = '';
      }
    }

    open() {
      const screen = document.getElementById('bulby-assistant-screen');
      if (!screen) return;
      this.updateGreeting();
      this.isOpen = true;
      screen.classList.add('open');
      document.body.classList.add('bulby-open');

      if (this.bulby) {
        this.bulby.setVisible(true);
        this.bulby.triggerTapReaction();
      }

      // Show memory authorization banner once if still pending
      const memBanner = document.getElementById('ba-memory-prompt');
      if (memBanner && window.bulbyMemory) {
        memBanner.classList.toggle('visible', window.bulbyMemory.prefs.memoryConsent === 'pending');
      }

      // Seed friendly initial welcome message if chat is empty
      if (this.messages.length === 0) {
        this.renderWelcomeMessage();
      }
    }

    close() {
      const screen = document.getElementById('bulby-assistant-screen');
      if (!screen) return;
      this.isOpen = false;
      screen.classList.remove('open');
      document.body.classList.remove('bulby-open');

      if (this.voice && this.voice.isOpen) this.voice.close();
      if (this.voice) this.voice.stopSpeaking();
      if (this.bulby) this.bulby.setVisible(false);
    }

    renderWelcomeMessage() {
      const stream = document.getElementById('ba-chat-scroll');
      if (!stream) return;
      stream.innerHTML = '';

      const tracks = this.app.tracks.slice(0, 3);
      if (this.commands) {
        this.commands.context.lastTracks = tracks;
        this.commands.context.lastDraftTitle = 'Tu selección de hoy';
      }

      this.appendBulbyMessage({
        text: 'Pídeme una canción, un artista, una playlist para tu momento o toca uno de los accesos de arriba.',
        suggestions: [
          { label: 'Viaje de noche', prompt: 'Quiero música para un viaje de noche' },
          { label: 'Modo estudio', prompt: 'Crea una playlist para estudiar' },
          { label: 'Mis descargas', prompt: 'Muéstrame mis descargas' }
        ]
      });
    }

    async sendUserMessage(rawText, fromVoice = false) {
      const text = String(rawText || '').trim();
      if (!text || !this.commands) return null;

      this.appendUserBubble(text);
      this.messages.push({ role: 'user', text, ts: Date.now() });

      // Compact hero once user has sent messages so chat has room
      const hero = document.getElementById('ba-hero');
      if (hero && this.messages.length >= 2) hero.classList.add('is-compact');

      const token = ++this.requestToken;
      this.isThinking = true;
      const thinkingEl = this.appendThinkingBubble();
      if (this.bulby) this.bulby.setState('listening');

      try {
        const reply = await this.commands.processMessage(text);
        if (token !== this.requestToken) return null;

        this.isThinking = false;
        if (thinkingEl) thinkingEl.remove();

        if (this.bulby) {
          if (reply.bulbyState === 'love') this.bulby.triggerFavoriteBurst();
          else if (reply.bulbyState === 'playing') this.bulby.setState('playing');
          else if (reply.bulbyState === 'happy') this.bulby.triggerMoodExpression('feliz');
          else this.bulby.setState('idle');
        }

        if (window.bulbyAssistant && typeof window.bulbyAssistant.playBulbySound === 'function') {
          window.bulbyAssistant.playBulbySound('reply');
        }

        this.appendBulbyMessage(reply);
        this.messages.push({ role: 'bulby', text: reply.text, ts: Date.now() });

        // Persist conversation history if not in private mode
        if (window.bulbyMemory) {
          window.bulbyMemory.upsertConversation({
            id: this.conversationId,
            title: this.messages.find((m) => m.role === 'user')?.text.slice(0, 40) || 'Conversación musical',
            preview: reply.text || '',
            messages: this.messages
          });
        }

        // Speak reply if user enabled spoken replies (and not already handled by Modo Voz)
        if (!fromVoice && this.voice && window.bulbyMemory && window.bulbyMemory.prefs.spokenReplies) {
          const shortSpeech = reply.spokenText || (reply.text || '').split('\n')[0].slice(0, 180);
          this.voice.speak(shortSpeech);
        }

        return reply;
      } catch (_) {
        this.isThinking = false;
        if (thinkingEl) thinkingEl.remove();
        this.appendBulbyMessage({ text: 'Hubo un problema al procesar eso. Intenta de nuevo en un momento.' });
        return null;
      }
    }

    scrollToBottomIfNear() {
      const sc = document.getElementById('ba-chat-scroll');
      if (!sc) return;
      const dist = sc.scrollHeight - sc.scrollTop - sc.clientHeight;
      if (dist < 180) {
        sc.scrollTop = sc.scrollHeight;
      }
    }

    appendUserBubble(text) {
      const sc = document.getElementById('ba-chat-scroll');
      if (!sc) return;
      const div = document.createElement('div');
      div.className = 'ba-msg-user';
      div.textContent = text;
      sc.appendChild(div);
      sc.scrollTop = sc.scrollHeight;
    }

    appendThinkingBubble() {
      const sc = document.getElementById('ba-chat-scroll');
      if (!sc) return null;
      const div = document.createElement('div');
      div.className = 'ba-thinking-row';
      div.innerHTML = `
        <span class="ba-dots"><span></span><span></span><span></span></span>
        <span>Bulby está pensando...</span>
        <button type="button" class="p4-sec-link" style="font-size:12px; color:#FF9082;">Cancelar</button>
      `;
      div.querySelector('button').addEventListener('click', () => {
        this.requestToken++;
        this.isThinking = false;
        if (window.bulbyAIClient) window.bulbyAIClient.cancelPending();
        div.remove();
      });
      sc.appendChild(div);
      sc.scrollTop = sc.scrollHeight;
      return div;
    }

    appendBulbyMessage(reply) {
      const sc = document.getElementById('ba-chat-scroll');
      if (!sc || !reply) return;

      const wrap = document.createElement('div');
      wrap.className = 'ba-msg-bulby-wrap';

      // Bulby header label with mini waveform
      const head = document.createElement('div');
      head.className = 'ba-bulby-label-row';
      head.innerHTML = `
        <svg width="18" height="15" viewBox="0 0 26 22" fill="none" aria-hidden="true">
          <rect x="0.5" y="7" width="3.2" height="8" rx="1.6" fill="#A9E86C"/>
          <rect x="6" y="4" width="3.2" height="14" rx="1.6" fill="#C5F542"/>
          <rect x="11.5" y="1" width="3.2" height="20" rx="1.6" fill="#C5F542"/>
          <rect x="17" y="4.5" width="3.2" height="13" rx="1.6" fill="#A9E86C"/>
          <rect x="22.5" y="8" width="3.2" height="6" rx="1.6" fill="#A9E86C"/>
        </svg>
        <span>Bulby</span>
      `;
      wrap.appendChild(head);

      // Text body
      if (reply.text) {
        const p = document.createElement('div');
        p.className = 'ba-msg-bulby-text';
        p.textContent = reply.text;
        wrap.appendChild(p);
      }

      // Interactive Musical Selection Card (e.g. "Ruta nocturna")
      if (reply.card && Array.isArray(reply.card.tracks) && reply.card.tracks.length) {
        wrap.appendChild(this.buildMusicalCardEl(reply.card));
      }

      // Dynamic Follow-up Suggestion Chips
      if (Array.isArray(reply.suggestions) && reply.suggestions.length) {
        const row = document.createElement('div');
        row.className = 'ba-suggestions-row';
        reply.suggestions.slice(0, 4).forEach((s) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ba-sugg-chip';
          btn.innerHTML = `<span>${this.esc(s.label)}</span>`;
          btn.addEventListener('click', () => {
            if (s.action === 'play_last_card' && this.commands && this.commands.context.lastTracks.length) {
              this.app.playFromList(this.commands.context.lastTracks, 0, {
                contextLabel: this.commands.context.lastDraftTitle || 'Bulby'
              });
              this.app.showToast('Reproduciendo selección de Bulby');
            } else if (s.action === 'save_playlist') {
              this.sendUserMessage('Guardar playlist');
            } else if (s.prompt) {
              this.sendUserMessage(s.prompt);
            }
          });
          row.appendChild(btn);
        });
        wrap.appendChild(row);
      }

      sc.appendChild(wrap);
      this.scrollToBottomIfNear();
    }

    buildMusicalCardEl(card) {
      const tracks = card.tracks || [];
      const initialLimit = 3;
      const el = document.createElement('div');
      el.className = 'ba-music-card';

      el.innerHTML = `
        <div class="ba-card-banner">
          <img src="${card.banner}" alt="${this.esc(card.title)}" />
          <div class="ba-card-banner-overlay">
            <div>
              <div class="ba-card-title">${this.esc(card.title)}</div>
              <div class="ba-card-sub">${this.esc(card.subtitle || '')}</div>
            </div>
            <button type="button" class="ba-card-play-btn" aria-label="Reproducir ${this.esc(card.title)}">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>
            </button>
          </div>
        </div>
        <div class="ba-card-tracks"></div>
        ${tracks.length > initialLimit ? `<button type="button" class="ba-card-more-btn">Ver todas (${tracks.length})</button>` : ''}
      `;

      el.querySelector('.ba-card-play-btn').addEventListener('click', () => {
        this.app.playFromList(tracks, 0, { contextLabel: card.title });
      });

      const listEl = el.querySelector('.ba-card-tracks');
      const renderSlice = (slice) => {
        listEl.innerHTML = '';
        slice.forEach((t, idx) => {
          const cover = window.coverManager.getImmediateCoverUrl(t);
          const isPrevOnly = t.isPreview && !this.app.hasFullCatalogMatch(t);
          const row = document.createElement('div');
          row.className = 'ba-card-track-row';
          row.innerHTML = `
            <div class="ba-card-track-left">
              <img class="ba-card-track-thumb" loading="lazy" src="${this.esc(cover)}" alt="${this.esc(t.title)}" />
              <div style="min-width:0; flex:1;">
                <div class="ba-card-track-title">${this.esc(t.title)}</div>
                <div class="ba-card-track-artist">${this.esc(t.artist)}${isPrevOnly ? ` · Vista previa ${Math.round(t.duration || 30)}s` : ''}</div>
              </div>
            </div>
            <button type="button" class="ba-card-add-btn" aria-label="Añadir a playlist">
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><circle cx="12" cy="12" r="9.5"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>
            </button>
          `;
          window.coverManager.bindImageFallback(row.querySelector('img'), cover, t);
          row.querySelector('.ba-card-track-left').addEventListener('click', () => {
            this.app.playFromList(tracks, idx, { contextLabel: card.title });
          });
          row.querySelector('.ba-card-add-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            if (this.app.playerUI) this.app.playerUI.openAddToPlaylistSheet(t);
          });
          listEl.appendChild(row);
        });
      };

      renderSlice(tracks.slice(0, initialLimit));

      const moreBtn = el.querySelector('.ba-card-more-btn');
      if (moreBtn) {
        moreBtn.addEventListener('click', () => {
          renderSlice(tracks.slice(0, 15));
          moreBtn.remove();
        });
      }

      return el;
    }

    // ==================== CONVERSATION HISTORY MODAL ====================
    openHistoryModal() {
      const modal = document.getElementById('bulby-history-modal');
      if (!modal) return;
      this.renderHistoryList('');
      modal.classList.add('open');
    }

    renderHistoryList(query) {
      const wrap = document.getElementById('bulby-history-list');
      if (!wrap || !window.bulbyMemory) return;
      const groups = window.bulbyMemory.getGroupedConversations(query);
      wrap.innerHTML = '';

      let any = false;
      Object.entries(groups).forEach(([label, items]) => {
        if (!items.length) return;
        any = true;
        const h = document.createElement('div');
        h.style.cssText = 'font-size:11.5px;font-weight:900;color:#A9E86C;text-transform:uppercase;margin:10px 0 6px 0;';
        h.textContent = label;
        wrap.appendChild(h);

        items.forEach((conv) => {
          const row = document.createElement('div');
          row.className = 'queue-drag-row';
          row.innerHTML = `
            <div style="min-width:0; flex:1; cursor:pointer;" class="bh-open">
              <div class="p4-track-title">${this.esc(conv.title)}</div>
              <div class="p4-track-sub">${this.esc(conv.preview || '')}</div>
            </div>
            <div style="display:flex; gap:2px;">
              <button type="button" class="icon-btn bh-ren" title="Renombrar" style="font-size:13px;">✎</button>
              <button type="button" class="icon-btn bh-del" title="Eliminar" style="color:#FF9082;">✕</button>
            </div>
          `;
          row.querySelector('.bh-open').addEventListener('click', () => {
            this.conversationId = conv.id;
            this.messages = [...(conv.messages || [])];
            const sc = document.getElementById('ba-chat-scroll');
            if (sc) {
              sc.innerHTML = '';
              this.messages.forEach((m) => {
                if (m.role === 'user') this.appendUserBubble(m.text);
                else this.appendBulbyMessage({ text: m.text });
              });
            }
            document.getElementById('bulby-history-modal').classList.remove('open');
          });
          row.querySelector('.bh-ren').addEventListener('click', () => {
            const next = window.prompt('Nuevo título:', conv.title);
            if (next && next.trim()) {
              window.bulbyMemory.renameConversation(conv.id, next.trim());
              this.renderHistoryList(query);
            }
          });
          row.querySelector('.bh-del').addEventListener('click', () => {
            window.bulbyMemory.deleteConversation(conv.id);
            this.renderHistoryList(query);
          });
          wrap.appendChild(row);
        });
      });

      if (!any) {
        wrap.innerHTML = '<p class="subtle-empty-note">Aún no hay conversaciones guardadas.</p>';
      }
    }

    startNewConversation(isPrivate = false) {
      if (window.bulbyMemory) window.bulbyMemory.savePrefs({ privateMode: isPrivate });
      this.conversationId = `conv_${Date.now()}`;
      this.messages = [];
      const hero = document.getElementById('ba-hero');
      if (hero) hero.classList.remove('is-compact');
      this.renderWelcomeMessage();
      document.getElementById('bulby-history-modal').classList.remove('open');
      this.app.showToast(isPrivate ? 'Conversación privada temporal iniciada' : 'Nueva conversación con Bulby');
    }

    // ==================== BULBY SETTINGS & MEMORY MODAL ====================
    openSettingsModal() {
      const modal = document.getElementById('bulby-settings-modal');
      if (!modal || !window.bulbyMemory) return;
      const p = window.bulbyMemory.prefs;

      const setChk = (id, val) => { const el = document.getElementById(id); if (el) el.checked = Boolean(val); };
      setChk('bulby-cfg-anim', p.animationsEnabled);
      setChk('bulby-cfg-spoken', p.spokenReplies);
      setChk('bulby-cfg-continuous', p.continuousVoice);
      setChk('bulby-cfg-memory', p.memoryConsent === 'granted');
      setChk('bulby-cfg-private', p.privateMode);
      setChk('bulby-cfg-datasaver', p.dataSaver);

      const rateEl = document.getElementById('bulby-cfg-rate');
      if (rateEl) rateEl.value = String(p.speechRate || 1.02);

      this.renderLearnedMemoryList();
      modal.classList.add('open');
    }

    renderLearnedMemoryList() {
      const wrap = document.getElementById('bulby-learned-memory-list');
      if (!wrap || !window.bulbyMemory) return;
      const artists = window.bulbyMemory.getTopArtists(6);
      const genres = window.bulbyMemory.getTopGenres(4);

      if (!artists.length && !genres.length) {
        wrap.innerHTML = '<p class="subtle-empty-note">Bulby todavía no ha guardado preferencias musicales.</p>';
        return;
      }

      wrap.innerHTML = artists
        .map(
          (a) => `
          <div class="queue-drag-row">
            <span style="font-size:13px;font-weight:800;color:#FFFBEF;">Artista favorito: ${this.esc(a.name)}</span>
            <button type="button" class="icon-btn btn-rm-mem" data-art="${this.esc(a.name)}" style="color:#FF9082;">✕</button>
          </div>`
        )
        .join('');

      wrap.querySelectorAll('.btn-rm-mem').forEach((btn) => {
        btn.addEventListener('click', () => {
          window.bulbyMemory.removeArtistMemory(btn.dataset.art);
          this.renderLearnedMemoryList();
          this.app.showToast('Recuerdo eliminado');
        });
      });
    }

    bindEvents() {
      const backBtn = document.getElementById('ba-back-btn');
      if (backBtn) backBtn.addEventListener('click', () => this.close());

      const histBtn = document.getElementById('ba-history-btn');
      if (histBtn) histBtn.addEventListener('click', () => this.openHistoryModal());

      const cfgBtn = document.getElementById('ba-settings-btn');
      if (cfgBtn) cfgBtn.addEventListener('click', () => this.openSettingsModal());

      // Quick Access Pills
      document.querySelectorAll('#ba-quick-row .ba-quick-pill').forEach((btn) => {
        btn.addEventListener('click', () => this.sendUserMessage(btn.dataset.baPrompt));
      });

      // Composer Send & Enter
      const input = document.getElementById('ba-chat-input');
      const sendBtn = document.getElementById('ba-send-btn');
      const triggerSend = () => {
        if (!input || !input.value.trim()) return;
        const val = input.value.trim();
        input.value = '';
        this.sendUserMessage(val);
      };
      if (sendBtn) sendBtn.addEventListener('click', triggerSend);
      if (input) {
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            triggerSend();
          }
        });
      }

      // Bright-Lime Mic FAB -> Opens Full-Screen Modo Voz
      const micFab = document.getElementById('ba-mic-fab');
      if (micFab) {
        micFab.addEventListener('click', () => {
          if (this.voice) this.voice.open();
        });
      }

      // Memory Consent Banner buttons
      const memAccept = document.getElementById('ba-mem-accept');
      const memDecline = document.getElementById('ba-mem-decline');
      if (memAccept) {
        memAccept.addEventListener('click', () => {
          window.bulbyMemory.setMemoryConsent(true);
          document.getElementById('ba-memory-prompt').classList.remove('visible');
          this.app.showToast('Memoria musical activada');
        });
      }
      if (memDecline) {
        memDecline.addEventListener('click', () => {
          window.bulbyMemory.setMemoryConsent(false);
          document.getElementById('ba-memory-prompt').classList.remove('visible');
        });
      }

      // History Modal actions
      const closeHist = document.getElementById('btn-close-bulby-history');
      if (closeHist) closeHist.addEventListener('click', () => document.getElementById('bulby-history-modal').classList.remove('open'));
      const newConv = document.getElementById('btn-bulby-new-chat');
      if (newConv) newConv.addEventListener('click', () => this.startNewConversation(false));
      const privConv = document.getElementById('btn-bulby-private-chat');
      if (privConv) privConv.addEventListener('click', () => this.startNewConversation(true));
      const histSearch = document.getElementById('bulby-history-search');
      if (histSearch) histSearch.addEventListener('input', (e) => this.renderHistoryList(e.target.value));
      const clearAllHist = document.getElementById('btn-bulby-clear-history');
      if (clearAllHist) {
        clearAllHist.addEventListener('click', () => {
          if (!window.confirm('¿Borrar todo el historial de conversaciones de Bulby?')) return;
          window.bulbyMemory.clearAllConversations();
          this.renderHistoryList('');
        });
      }

      // Settings / Memory Modal actions
      const closeCfg = document.getElementById('btn-close-bulby-settings');
      if (closeCfg) closeCfg.addEventListener('click', () => document.getElementById('bulby-settings-modal').classList.remove('open'));

      const bindToggle = (id, key, transform) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('change', (e) => {
          const val = transform ? transform(e.target.checked) : e.target.checked;
          window.bulbyMemory.savePrefs({ [key]: val });
        });
      };
      bindToggle('bulby-cfg-anim', 'animationsEnabled');
      bindToggle('bulby-cfg-spoken', 'spokenReplies');
      bindToggle('bulby-cfg-continuous', 'continuousVoice');
      bindToggle('bulby-cfg-memory', 'memoryConsent', (checked) => (checked ? 'granted' : 'declined'));
      bindToggle('bulby-cfg-private', 'privateMode');
      bindToggle('bulby-cfg-datasaver', 'dataSaver');

      const voiceSel = document.getElementById('bulby-voice-select');
      if (voiceSel) voiceSel.addEventListener('change', (e) => window.bulbyMemory.savePrefs({ voiceName: e.target.value }));
      const rateSel = document.getElementById('bulby-cfg-rate');
      if (rateSel) rateSel.addEventListener('input', (e) => window.bulbyMemory.savePrefs({ speechRate: parseFloat(e.target.value) }));

      const clearMemBtn = document.getElementById('btn-bulby-clear-memory');
      if (clearMemBtn) {
        clearMemBtn.addEventListener('click', () => {
          if (!window.confirm('¿Borrar toda la memoria musical aprendida por Bulby?')) return;
          window.bulbyMemory.clearAllMemory();
          this.renderLearnedMemoryList();
          this.app.showToast('Memoria musical borrada');
        });
      }
    }
  }

  window.BulbyChatController = BulbyChatController;
})();
