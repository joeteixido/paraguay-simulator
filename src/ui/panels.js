// HUD, resource toolbar, radio log, interruption tray and sector info panel.
import { esc, fmtTime, assetHTML, setHTML, portraitHTML } from './dom.js';

export function createHud(el, content, ctx) {
  const t = content.ui.hud;
  el.innerHTML = `
    <div class="hud__brand"><strong>${esc(content.ui.title)}</strong><span>${esc(content.ui.subtitle)}</span></div>
    <div class="hud__stat"><span class="hud__label">${esc(t.time)}</span><b data-time>00:00</b></div>
    <div class="hud__stat"><span class="hud__label">${esc(t.stage)}</span><b data-stage></b></div>
    <div class="hud__stat"><span class="hud__label">${esc(t.score)}</span><b data-score>0</b></div>
    <div class="meter meter--stability"><span class="hud__label">${esc(t.stability)}</span><span class="meter__bar"><i data-stab></i></span></div>
    <div class="meter meter--river"><span class="hud__label">${esc(t.river)} <span class="storm-flag" data-storm hidden title="${esc(t.storm)}">⛈</span></span><span class="meter__bar"><i data-river></i></span></div>
    <button class="hud__btn" type="button" data-mute aria-pressed="false"></button>
    <span class="hud__seed" data-seed hidden></span>`;
  const q = (s) => el.querySelector(s);
  const els = { time: q('[data-time]'), stage: q('[data-stage]'), score: q('[data-score]'), stab: q('[data-stab]'), river: q('[data-river]'), storm: q('[data-storm]'), mute: q('[data-mute]'), seed: q('[data-seed]') };
  els.mute.addEventListener('click', () => ctx.toggleMute());
  const last = {};
  const set = (k, v, fn) => { if (last[k] !== v) { last[k] = v; fn(v); } };
  return {
    render(state) {
      set('time', fmtTime(state.elapsedMs), (v) => { els.time.textContent = v; });
      set('stage', content.difficulty.stages[state.difficulty.stageIndex].label, (v) => { els.stage.textContent = v; });
      set('score', state.score, (v) => { els.score.textContent = v.toLocaleString('es-PY'); });
      set('stab', Math.round(state.stability), (v) => { els.stab.style.width = `${v}%`; els.stab.parentElement.parentElement.classList.toggle('is-low', v < 30); });
      set('river', Math.round(state.riverLevel), (v) => { els.river.style.width = `${v}%`; });
      set('storm', state.storm.active, (v) => { els.storm.hidden = !v; });
      set('mute', ctx.muted, (v) => { els.mute.textContent = v ? '🔇' : '🔊'; els.mute.setAttribute('aria-label', v ? t.unmute : t.mute); els.mute.setAttribute('aria-pressed', String(v)); });
      set('seed', state.debug ? state.seed : null, (v) => { els.seed.hidden = v == null; els.seed.textContent = `${t.seed}: ${v}`; });
    },
    reset() { for (const k of Object.keys(last)) delete last[k]; },
  };
}

export function createToolbar(el, content) {
  const items = [
    ...content.resources.resources.map((r, i) => ({ key: `resource:${r.id}`, id: r.id, label: r.label, asset: r.asset, hint: r.hint, hotkey: i + 1 })),
    { key: 'communique', id: 'communique', label: content.resources.communique.label, asset: content.resources.communique.asset, hint: content.resources.communique.hint, hotkey: 'C' },
  ];
  el.innerHTML = items.map((it) => `
    <button type="button" class="res res--${it.id}" data-source="${it.key}" title="${esc(it.label)} — ${esc(it.hint)} [${it.hotkey}]">
      ${assetHTML(content, it.asset, 'res__icon')}<span class="res__label">${esc(it.label)}</span><span class="res__count"></span>
    </button>`).join('');
  const btns = Object.fromEntries([...el.querySelectorAll('[data-source]')].map((b) => [b.dataset.source, b]));
  return {
    render(state, selection, blocked) {
      for (const it of items) {
        const b = btns[it.key];
        let avail;
        let text;
        if (it.id === 'communique') { avail = state.communiques; text = `${avail}`; }
        else {
          const all = state.units.filter((u) => u.type === it.id);
          avail = all.filter((u) => u.state === 'available').length;
          text = `${avail}/${all.length}`;
        }
        setHTML(b.lastElementChild, text);
        const sel = selection && ((selection.kind === 'resource' && `resource:${selection.type}` === it.key) || (selection.kind === 'communique' && it.key === 'communique'));
        const cls = `res res--${it.id}${avail ? '' : ' is-empty'}${sel ? ' is-selected' : ''}${blocked ? ' is-blocked' : ''}`;
        if (b._cls !== cls) { b._cls = cls; b.className = cls; b.setAttribute('aria-pressed', String(!!sel)); }
      }
    },
  };
}

export function createLog(el, content) {
  el.innerHTML = `<div class="radio__head"><strong>📻 ${esc(content.ui.logTitle)}</strong><button type="button" class="radio__toggle" data-toggle>${esc(content.ui.logExpand)}</button></div><ol class="radio__list" data-list></ol>`;
  const list = el.querySelector('[data-list]');
  const toggle = el.querySelector('[data-toggle]');
  toggle.addEventListener('click', () => {
    const open = el.classList.toggle('is-expanded');
    toggle.textContent = open ? content.ui.logCollapse : content.ui.logExpand;
  });
  let lastId = -1;
  return {
    render(state) {
      const tail = state.log[state.log.length - 1];
      const id = tail ? tail.id : 0;
      if (id === lastId) return;
      lastId = id;
      list.innerHTML = state.log.slice(-40).map((e) => `<li class="tone-${e.tone}"><time>${fmtTime(e.t)}</time> ${esc(e.text)}</li>`).join('');
      list.scrollTop = list.scrollHeight;
    },
    reset() { lastId = -1; },
  };
}

export function createTray(el, content, ctx) {
  // Keyed DOM: cards are created once and only their small texts change,
  // so a tap can never be lost to a re-render between pointerdown and click.
  // Pending messages never expire: they stay until the player opens them.
  const T = content.ui.tray;
  el.innerHTML = `<strong class="tray__title">${esc(T.title)}</strong><span class="tray__items"></span><span class="tray__empty">${esc(T.empty)}</span><span class="tray__queued"></span>`;
  const itemsEl = el.querySelector('.tray__items');
  const emptyEl = el.querySelector('.tray__empty');
  const queuedEl = el.querySelector('.tray__queued');
  const cards = new Map();
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-uid]');
    if (b && !b.classList.contains('is-typing')) ctx.command({ type: 'openPending', uid: Number(b.dataset.uid) });
  });
  function card(entry, typing) {
    const def = content.idx.interruptions[entry.defId];
    const ch = content.idx.characters[def.characterId];
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `pending msg-card${typing ? ' is-typing' : ''}`;
    b.dataset.uid = entry.uid;
    const preview = typing ? `<i class="msg-card__typing">${esc(T.typing)}</i>` : `${entry.image ? `<b class="msg-card__photo">${esc(T.photo)}</b> ` : ''}${esc(entry.line || def.title)}`;
    b.innerHTML = `${portraitHTML(content, def.characterId, 'sm')}
      <span class="msg-card__body"><strong class="msg-card__from">${esc(ch.name)}</strong><span class="msg-card__text">${preview}</span></span>
      <span class="msg-card__meta"><time></time>${typing ? '' : '<b class="msg-card__dot" aria-hidden="true"></b>'}</span>`;
    b.setAttribute('aria-label', `${ch.name}: ${typing ? T.typing : def.title}`);
    return b;
  }
  return {
    render(state) {
      const I = state.interruptions;
      const live = new Set();
      const rows = [...I.pending.map((p) => [p, false]), ...I.incoming.map((p) => [p, true])];
      for (const [entry, typing] of rows) {
        const key = `${entry.uid}:${typing ? 't' : 'p'}`;
        live.add(key);
        let b = cards.get(key);
        if (!b) {
          cards.get(`${entry.uid}:t`)?.remove();
          b = card(entry, typing);
          cards.set(key, b);
          itemsEl.appendChild(b);
        }
        const meta = typing ? `${Math.max(0, Math.ceil((entry.arriveAt - state.elapsedMs) / 1000))}s` : fmtTime(entry.receivedAt ?? state.elapsedMs);
        const timeEl = b.querySelector('time');
        if (timeEl.textContent !== meta) timeEl.textContent = meta;
      }
      for (const [key, b] of cards) if (!live.has(key)) { b.remove(); cards.delete(key); }
      emptyEl.hidden = rows.length > 0;
      const q = I.queue.length ? T.queued.replace('{count}', I.queue.length) : '';
      if (queuedEl.textContent !== q) queuedEl.textContent = q;
    },
  };
}

export function createInfo(el, content, ctx) {
  const t = content.ui.info;
  let sectorId = null;
  let lastRender = -1e9;
  const act = (target) => {
    if (target.closest('[data-close]')) { ctx.openInfo(null); return true; }
    const r = target.closest('[data-recall]');
    if (r) { ctx.command({ type: 'recall', incidentId: Number(r.dataset.recall) }); return true; }
    return false;
  };
  // Act on press (the panel re-renders while data changes); click covers keyboard activation.
  el.addEventListener('pointerdown', (e) => { if (act(e.target)) e.preventDefault(); });
  el.addEventListener('click', (e) => { if (e.detail === 0) act(e.target); });
  return {
    get sectorId() { return sectorId; },
    open(id) { sectorId = id || null; el.hidden = !sectorId; lastRender = -1e9; },
    render(state) {
      if (!sectorId) return;
      const now = performance.now();
      if (now - lastRender < 250) return;
      lastRender = now;
      const s = state.sectors[sectorId];
      const svc = Object.entries(content.ui.services).map(([k, label]) => `<span class="svc ${s.services[k] ? 'is-ok' : 'is-down'}">${esc(label)}</span>`).join('');
      const incs = state.incidents.filter((i) => i.status === 'open' && i.sectorId === sectorId).map((i) => {
        const tpl = content.idx.templates[i.templateId];
        const slots = i.slots.map((sl) => `${esc(sl.types.map((ty) => content.idx.resources[ty].label).join('/'))}${sl.arrived ? ' ✓' : sl.unitId ? ' …' : ''}`).join(' + ');
        const canRecall = i.slots.some((sl) => sl.unitId);
        const status = i.managed ? t.managed : tpl.passive ? '' : `${t.needs}: ${slots}`;
        return `<li>${assetHTML(content, tpl.asset)} <b>${esc(tpl.label)}</b> ${'●'.repeat(tpl.passive ? 0 : i.severity)}<br><small>${esc(status)}</small>${canRecall ? ` <button type="button" class="link-btn" data-recall="${i.id}">${esc(t.recall)}</button>` : ''}</li>`;
      }).join('');
      const groups = state.evacuationGroups.filter((g) => g.sectorId === sectorId && g.status === 'waiting');
      const sh = state.shelters.find((x) => x.sectorId === sectorId);
      setHTML(el, `
        <div class="info__head"><strong>${esc(s.label)}</strong><button type="button" class="info__close" data-close aria-label="${esc(t.close)}">✕</button></div>
        ${s.flooded ? `<p class="info__flood">🌊 ${esc(t.flooded)}</p>` : ''}
        <div class="info__row"><span>${esc(t.discontent)}</span><span class="meter__bar meter__bar--d"><i style="width:${Math.round(s.discontent)}%"></i></span></div>
        <div class="info__svc">${svc}</div>
        ${sh ? `<p>⛺ ${esc(sh.label)}: ${sh.occupancy}/${sh.capacity} · ${esc(t.supplies)} ${Math.round(sh.supplies)}%</p>` : ''}
        ${groups.length ? `<p>👪 ${esc(t.groups)}: ${groups.map((g) => g.size).join(', ')}</p>` : ''}
        <ul class="info__list">${incs || `<li class="muted">${esc(t.none)}</li>`}</ul>`);
    },
  };
}

