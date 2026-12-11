// The president's phone: every message (pending or mandatory interruption) arrives here.
// - Chat list ("Guassak"): pending messages, "typing…" countdowns and messages on the way.
// - Open chat: the active interruption as a conversation; the choices are quick replies.
// Dark messaging-app look with an own name and icon (no third-party names or logos).
// Rendering only: the engine decides what is pending/active; the UI never pauses anything.
import { esc, fmtTime, portraitHTML, messageImageHTML } from './dom.js';
import { choicesFor } from '../engine/interruptions.js';

const ICON = {
  back: '<svg viewBox="0 0 24 24"><path d="M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z"/></svg>',
  video: '<svg viewBox="0 0 24 24"><path d="M17 10.5V7a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3.5l4 4v-11z"/></svg>',
  call: '<svg viewBox="0 0 24 24"><path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"/></svg>',
  dots: '<svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>',
  smile: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm-3.5-9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm7 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM12 17.5a5.5 5.5 0 0 0 5-3.2H7a5.5 5.5 0 0 0 5 3.2z"/></svg>',
  clip: '<svg viewBox="0 0 24 24"><path d="M16.5 6.5v10.6a4.5 4.5 0 0 1-9 0V5a3 3 0 0 1 6 0v10.5a1.5 1.5 0 0 1-3 0V6.5H9v9a3 3 0 0 0 6 0V5a4.5 4.5 0 0 0-9 0v12.1a6 6 0 0 0 12 0V6.5z"/></svg>',
  camera: '<svg viewBox="0 0 24 24"><path d="M12 8.5a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM20 5h-3.2L15 3H9L7.2 5H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z"/></svg>',
  mic: '<svg viewBox="0 0 24 24"><path d="M12 15a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v7a3 3 0 0 0 3 3zm5.3-3a5.3 5.3 0 0 1-10.6 0H5a7 7 0 0 0 6 6.9V22h2v-3.1a7 7 0 0 0 6-6.9z"/></svg>',
  tick: '<svg class="ticks" viewBox="0 0 18 11"><path d="M11.1.6 5.2 7.9 2.6 5.4 1.5 6.6l3.8 3.7L12.3 1.6z"/></svg>',
  ticks: '<svg class="ticks" viewBox="0 0 18 11"><path d="M11.1.6 5.2 7.9 2.6 5.4 1.5 6.6l3.8 3.7L12.3 1.6zM16.4.6l-5.9 7.3-.9-.9-1.1 1.4 2.1 1.9L17.6 1.6z"/></svg>',
};

const CLOSE_MS = 900; // how long the sent reply stays visible after the chat ends (UI only)

export function createPhone(listEl, chatEl, content, ctx) {
  const T = content.ui.phone;
  const charOf = (defId) => content.idx.characters[content.idx.interruptions[defId].characterId];

  // ---------- chat list (lives in the tray slot) ----------
  listEl.classList.add('phone-list');
  listEl.innerHTML = `
    <header class="phone-list__head"><span class="phone-app-icon" aria-hidden="true"></span><strong>${esc(T.appName)}</strong><b class="phone-list__unread" data-unread hidden></b><span class="phone-list__icons">${ICON.camera}${ICON.dots}</span></header>
    <div class="phone-list__rows" data-rows></div>
    <p class="phone-list__empty" data-empty>${esc(T.empty)}</p>
    <p class="phone-list__queued" data-queued hidden></p>`;
  const rowsEl = listEl.querySelector('[data-rows]');
  const emptyEl = listEl.querySelector('[data-empty]');
  const unreadEl = listEl.querySelector('[data-unread]');
  const queuedEl = listEl.querySelector('[data-queued]');
  const rows = new Map();
  listEl.addEventListener('click', (e) => {
    const r = e.target.closest('[data-uid]');
    if (r && !r.classList.contains('is-typing')) ctx.command({ type: 'openPending', uid: Number(r.dataset.uid) });
  });

  function row(entry, typing) {
    const ch = charOf(entry.defId);
    const def = content.idx.interruptions[entry.defId];
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `chat-row${typing ? ' is-typing' : ''}`;
    b.dataset.uid = entry.uid;
    const preview = typing
      ? `<i class="chat-row__typing">${esc(T.typing)}</i>`
      : `${entry.image ? `<span class="chat-row__photo">${ICON.camera}${esc(T.photo)}</span> ` : ''}${esc(entry.line || def.title)}`;
    b.innerHTML = `${portraitHTML(content, def.characterId, 'sm')}
      <span class="chat-row__body"><strong class="chat-row__name">${esc(ch.name)}</strong><span class="chat-row__text">${preview}</span></span>
      <span class="chat-row__meta"><time></time>${typing ? '' : '<b class="chat-row__badge">1</b>'}</span>`;
    b.setAttribute('aria-label', `${ch.name}: ${typing ? T.typing : def.title}`);
    return b;
  }

  function renderList(state) {
    const I = state.interruptions;
    const live = new Set();
    const items = [...I.pending.map((p) => [p, false]), ...I.incoming.map((p) => [p, true])];
    for (const [entry, typing] of items) {
      const key = `${entry.uid}:${typing ? 't' : 'p'}`;
      live.add(key);
      let r = rows.get(key);
      if (!r) {
        rows.get(`${entry.uid}:t`)?.remove();
        r = row(entry, typing);
        rows.set(key, r);
        rowsEl.prepend(r); // newest on top, like a chat app
      }
      const meta = typing ? `${Math.max(0, Math.ceil((entry.arriveAt - state.elapsedMs) / 1000))}s` : fmtTime(entry.receivedAt ?? state.elapsedMs);
      const timeEl = r.querySelector('time');
      if (timeEl.textContent !== meta) timeEl.textContent = meta;
    }
    for (const [key, r] of rows) if (!live.has(key)) { r.remove(); rows.delete(key); }
    emptyEl.hidden = items.length > 0;
    const unread = I.pending.length;
    unreadEl.hidden = !unread;
    if (unreadEl.textContent !== String(unread)) unreadEl.textContent = String(unread);
    const q = I.queue.length ? T.queued.replace('{count}', I.queue.length) : '';
    queuedEl.hidden = !q;
    if (queuedEl.textContent !== q) queuedEl.textContent = q;
  }

  // ---------- open chat (root-level overlay) ----------
  let uid = null;
  let closingUntil = 0;
  chatEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-choice]');
    if (b && !b.disabled) ctx.command({ type: 'chooseInterruption', choiceId: b.dataset.choice });
  });

  function build(a) {
    const def = content.idx.interruptions[a.defId];
    const ch = content.idx.characters[def.characterId];
    const replies = choicesFor(content, a).map((c) => `<button type="button" class="reply" data-choice="${esc(c.id)}" disabled>${esc(c.label)}</button>`).join('');
    chatEl.innerHTML = `
      <div class="phone__backdrop"></div>
      <section class="phone phone-chat" role="alertdialog" aria-modal="true" aria-labelledby="phone-title">
        <div class="phone__status"><time data-clock></time><span class="phone__status-icons">▮▮▮ ◔ ▰▰▰▱</span></div>
        <header class="chat__bar">
          <span class="chat__back" aria-hidden="true">${ICON.back}</span>
          ${portraitHTML(content, def.characterId, 'sm')}
          <div class="chat__who"><strong id="phone-title">${esc(ch.name)}</strong><small data-presence>${esc(T.online)}</small></div>
          <span class="chat__icons" aria-hidden="true">${ICON.video}${ICON.call}${ICON.dots}</span>
        </header>
        <div class="chat__wall" data-wall>
          <p class="chat__chip">${esc(T.today)}</p>
          <p class="chat__chip chat__chip--topic">${esc(def.title)}</p>
          <div class="bubble bubble--in">
            ${messageImageHTML(content, a.image)}
            <p class="bubble__text">${esc(a.line)}</p>
            <span class="bubble__meta"><time>${esc(fmtTime(a.startedAt))}</time></span>
          </div>
          <div class="bubble bubble--out" data-sent hidden><p class="bubble__text" data-sent-text></p><span class="bubble__meta"><time data-sent-time></time><span data-sent-ticks></span></span></div>
        </div>
        <p class="chat__running">⏱ ${esc(T.cityRunning)} · <span data-left></span></p>
        <div class="chat__replies">${replies}</div>
        <footer class="chat__input" aria-hidden="true">
          <span class="chat__field">${ICON.smile}<span class="chat__placeholder" data-placeholder>${esc(replies ? T.placeholder : T.wait)}</span>${ICON.clip}${ICON.camera}</span>
          <span class="chat__mic">${ICON.mic}</span>
        </footer>
      </section>`;
  }

  function showSent(label, ticks, timeMs) {
    const sent = chatEl.querySelector('[data-sent]');
    if (!sent) return;
    sent.hidden = false;
    chatEl.querySelector('[data-sent-text]').textContent = label;
    chatEl.querySelector('[data-sent-time]').textContent = fmtTime(timeMs);
    chatEl.querySelector('[data-sent-ticks]').innerHTML = ticks;
    chatEl.querySelector('[data-sent-ticks]').className = ticks === ICON.ticks ? 'is-read' : '';
    for (const b of chatEl.querySelectorAll('[data-choice]')) b.disabled = true;
  }

  function renderChat(state) {
    const a = state.activeInterruption;
    if (!a) {
      if (uid !== null && performance.now() >= closingUntil) {
        uid = null;
        chatEl.hidden = true;
        chatEl.classList.remove('is-closing');
        chatEl.innerHTML = '';
      }
      return;
    }
    if (a.uid !== uid) {
      uid = a.uid;
      closingUntil = 0;
      chatEl.classList.remove('is-closing');
      build(a);
      chatEl.hidden = false;
      ctx.onModalOpen?.();
    }
    const def = content.idx.interruptions[a.defId];
    const left = `${Math.max(0, Math.ceil((a.timeoutMs - a.elapsedMs) / 1000))}s`;
    const leftEl = chatEl.querySelector('[data-left]');
    if (leftEl.textContent !== left) leftEl.textContent = left;
    const clock = fmtTime(state.elapsedMs);
    const clockEl = chatEl.querySelector('[data-clock]');
    if (clockEl.textContent !== clock) clockEl.textContent = clock;
    const presence = choicesFor(content, a).length ? T.online : T.typing;
    const pEl = chatEl.querySelector('[data-presence]');
    if (pEl.textContent !== presence) { pEl.textContent = presence; pEl.classList.toggle('is-typing', presence === T.typing); }
    if (a.holding) {
      const c = choicesFor(content, a).find((x) => x.id === a.holding.choiceId);
      const text = c?.holdLabel ? `${c.label} · ${c.holdLabel}` : c?.label;
      if (chatEl.querySelector('[data-sent-text]').textContent !== text) showSent(text, ICON.tick, state.elapsedMs);
      return;
    }
    const ready = a.elapsedMs >= a.lockMs;
    for (const b of chatEl.querySelectorAll('[data-choice]')) {
      if (b.disabled === ready) {
        b.disabled = !ready;
        if (ready && b === chatEl.querySelector('[data-choice]')) b.focus({ preventScroll: true });
      }
    }
  }

  return {
    render(state) {
      renderList(state);
      renderChat(state);
    },
    // Called from the app's event loop when an interruption ends: show the sent reply briefly.
    ended(ev, state) {
      if (uid === null) return;
      const c = ev.choiceLabel ? { label: ev.choiceLabel } : null;
      if (c) showSent(c.label, ICON.ticks, state.elapsedMs);
      closingUntil = performance.now() + (c ? CLOSE_MS : 250);
      chatEl.classList.add('is-closing');
    },
    reset() {
      uid = null;
      closingUntil = 0;
      chatEl.hidden = true;
      chatEl.classList.remove('is-closing');
      chatEl.innerHTML = '';
      for (const r of rows.values()) r.remove();
      rows.clear();
    },
  };
}
