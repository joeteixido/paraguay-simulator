// Board renderer. One fixed world coordinate system (world.width × world.height)
// scaled uniformly to the container; the grid never reflows between devices.
// Hit-testing is done from pointer coordinates against simulation data, never
// against decorative sprites.
import { cellSize } from '../engine/state.js';
import { shelterPosition } from '../engine/evacuation.js';
import { esc, assetHTML, setHTML } from './dom.js';
import { assetUrl } from '../engine/content.js';

export function createBoard(el, content) {
  const { width: W, height: H, cols, rows } = content.sectors.world;
  const { cw, ch } = cellSize(content);
  const mapAsset = content.idx.assets['map.base'];
  const playable = new Set(content.sectors.sectors.map((s) => `${s.row},${s.col}`));

  let masked = '';
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if (!playable.has(`${r},${c}`)) masked += `<div class="cell cell--masked" style="left:${c * cw}px;top:${r * ch}px;width:${cw}px;height:${ch}px"></div>`;
  }
  const sectorsHTML = content.sectors.sectors.map((s) => `
    <div class="cell" data-sector="${s.id}" style="left:${s.col * cw}px;top:${s.row * ch}px;width:${cw}px;height:${ch}px"></div>`).join('');
  // Sector names and service icons sit above the markers so they are never covered,
  // and each one is drawn at the top of its own cell.
  const tagsHTML = content.sectors.sectors.map((s) => `
    <div class="cell-tag" data-tag="${s.id}" style="left:${s.col * cw}px;top:${s.row * ch}px;width:${cw}px;height:${ch}px">
      <span class="cell__label">${esc(s.label)}</span>
      <span class="cell__more"></span>
    </div>`).join('');
  const labels = [
    ...content.sectors.decorations.map((d) => `<span class="map-label map-label--${d.kind}" style="left:${d.x}px;top:${d.y}px;--rot:${Number(d.rotate) || 0}deg">${esc(d.label)}</span>`),
    ...content.sectors.landmarks.map((l) => `<span class="landmark" style="left:${l.x}px;top:${l.y}px"><i></i>${esc(l.label)}</span>`),
  ].join('');
  const floods = content.sectors.floodZones.map((z) => `<polygon class="flood" data-zone="${z.id}" points="${z.polygon.map((p) => p.join(',')).join(' ')}"/>`).join('');

  el.innerHTML = `
    <div class="world" style="width:${W}px;height:${H}px">
      <img class="layer layer--background" src="${esc(mapAsset?.path ? assetUrl(content, mapAsset.path) : '')}" alt="" draggable="false">
      <div class="layer layer--map">${labels}</div>
      <div class="layer layer--sectors">${masked}${sectorsHTML}</div>
      <div class="layer layer--environment">
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${floods}</svg>
        <div class="rain"></div>
        <div class="lightning"></div>
      </div>
      <div class="layer layer--entities"></div>
      <div class="layer layer--tags">${tagsHTML}</div>
    </div>`;

  const world = el.querySelector('.world');
  const entities = el.querySelector('.layer--entities');
  const tagsLayer = el.querySelector('.layer--tags');
  const rain = el.querySelector('.rain');
  const lightning = el.querySelector('.lightning');
  const cellEls = Object.fromEntries([...el.querySelectorAll('[data-sector]')].map((n) => [n.dataset.sector, n]));
  const tagEls = Object.fromEntries([...el.querySelectorAll('[data-tag]')].map((n) => [n.dataset.tag, n]));
  const floodEls = Object.fromEntries([...el.querySelectorAll('[data-zone]')].map((n) => [n.dataset.zone, n]));
  const pools = { incident: new Map(), unit: new Map(), group: new Map(), shelter: new Map(), taken: new Map() };

  function fit() {
    const scale = el.clientWidth / W || 0.0001;
    world.style.transform = `scale(${scale})`;
    el.style.setProperty('--board-scale', scale);
  }
  new ResizeObserver(fit).observe(el);
  fit();

  // Minimum finger-friendly radii, in screen pixels whatever the board size.
  const GRAB_PX = 24;
  const DROP_PX = 52;
  const pxToWorld = (px) => (px * W) / (el.clientWidth || W);

  const api = {
    el,
    world,
    fit,
    toWorld(cx, cy) {
      const r = world.getBoundingClientRect();
      return { x: ((cx - r.left) * W) / r.width, y: ((cy - r.top) * H) / r.height };
    },
    toScreen(x, y) {
      const r = world.getBoundingClientRect();
      return { x: r.left + (x * r.width) / W, y: r.top + (y * r.height) / H };
    },
    containsClient(cx, cy) {
      const r = el.getBoundingClientRect();
      return cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom;
    },
    sectorAt(state, p) {
      if (p.x < 0 || p.y < 0 || p.x >= W || p.y >= H) return null;
      return state.cellIndex[`${Math.floor(p.y / ch)},${Math.floor(p.x / cw)}`] || null;
    },
    hitIncident(state, p, type) {
      let best = null;
      let bestD = (cw * 0.42) ** 2;
      for (const inc of state.incidents) {
        if (inc.status !== 'open' || pools.incident.get(inc.id)?.hidden) continue;
        if (type && !inc.slots.some((s) => !s.unitId && s.types.includes(type))) continue;
        const d = (inc.x - p.x) ** 2 + (inc.y - p.y) ** 2;
        if (d < bestD) { bestD = d; best = inc; }
      }
      return best;
    },
    hitGroup(state, p) {
      let best = null;
      let bestD = Math.max(cw * 0.3, pxToWorld(GRAB_PX)) ** 2;
      for (const g of state.evacuationGroups) {
        if (g.status !== 'waiting') continue;
        const d = (g.x - p.x) ** 2 + (g.y - p.y) ** 2;
        if (d < bestD) { bestD = d; best = g; }
      }
      return best;
    },
    // Where a dragged family would land: the nearest shelter within a generous radius
    // (the tent is drawn off-centre, so its sector alone is not a fair target).
    // Close to the family's own marker it means "put it back", not "evacuate".
    hitShelter(state, p, groupId) {
      const own = state.shelters.find((sh) => sh.sectorId === api.sectorAt(state, p));
      if (own) return own;
      const g = state.evacuationGroups.find((x) => x.id === groupId);
      let best = null;
      let bestD = Math.max(cw * 0.75, pxToWorld(DROP_PX)) ** 2;
      if (g) bestD = Math.min(bestD, (g.x - p.x) ** 2 + (g.y - p.y) ** 2);
      for (const sh of state.shelters) {
        const pos = shelterPosition(state, content, sh);
        const d = (pos.x - p.x) ** 2 + (pos.y - p.y) ** 2;
        if (d < bestD) { bestD = d; best = sh; }
      }
      return best;
    },
    criticalScreenPoints(state) {
      return state.incidents.filter((i) => content.idx.templates[i.templateId].critical).map((i) => api.toScreen(i.x, i.y));
    },
    reset() {
      for (const pool of Object.values(pools)) { for (const n of pool.values()) n.remove(); pool.clear(); }
      for (const n of el.querySelectorAll('.spike-text, .incident.is-lost')) n.remove();
    },
    floatText(x, y, text, cls = '') {
      const n = document.createElement('div');
      n.className = `float-text ${cls}`;
      n.textContent = text;
      n.style.transform = `translate(${x}px, ${y}px)`;
      entities.appendChild(n);
      setTimeout(() => n.remove(), 1400);
    },
    // A lost incident leaves a grey ghost for a few seconds, so the player sees why
    // the sector just turned red (it may have expired under the open phone).
    lost(ev) {
      const tpl = content.idx.templates[ev.templateId];
      if (!tpl) return;
      const n = document.createElement('div');
      n.className = 'marker incident is-lost';
      n.innerHTML = `<i class="incident__ring"></i>${assetHTML(content, tpl.asset)}<span class="incident__lost">${esc(content.ui.lostLabel || 'Perdido')}</span>`;
      n.style.transform = `translate(${ev.x.toFixed(1)}px, ${ev.y.toFixed(1)}px)`;
      entities.appendChild(n);
      setTimeout(() => n.remove(), 10000);
    },
    // Sudden discontent rise in a cell: "+12 malestar" plus why (lost incident, chat choice…).
    spike(state, ev) {
      const S = content.ui.spike || {};
      const fmt = (t, p = {}) => String(t || '').replace(/\{(\w+)\}/g, (_, k) => p[k] ?? '');
      const reason = ev.reasonKey ? fmt(S[ev.reasonKey], ev.params) : ev.reason || '';
      const many = ev.sectorIds.length > 4; // city-wide effects: only the number in each cell
      for (const id of ev.sectorIds) {
        const s = state.sectors[id];
        if (!s) continue;
        const n = document.createElement('div');
        n.className = 'spike-text';
        const a = document.createElement('b');
        a.textContent = fmt(S.amount || '+{n}', { n: Math.round(ev.amount) });
        n.appendChild(a);
        if (reason && !many) {
          const r = document.createElement('span');
          r.textContent = reason;
          n.appendChild(r);
        }
        // Lower part of the cell, below the incident marker (and its "Perdido" ghost).
        const ch = cellEls[id]?.offsetHeight || 175;
        n.style.transform = `translate(${s.x.toFixed(1)}px, ${(s.y + ch * 0.12).toFixed(1)}px)`;
        tagsLayer.appendChild(n);
        setTimeout(() => n.remove(), 3500);
      }
    },
    render(state, source, selectedSector, hoverShelter = null) {
      renderSectors(state, source, selectedSector);
      renderIncidents(state, source);
      renderUnits(state, source);
      renderTaken(state, source);
      renderGroups(state, source);
      renderShelters(state, source, hoverShelter);
      rain.classList.toggle('is-active', state.storm.active);
      lightning.classList.toggle('is-active', state.storm.active);
      state.floodZones.forEach((z) => floodEls[z.id].classList.toggle('is-active', z.flooded));
    },
  };

  function targetSectors(state, source) {
    const set = new Set();
    if (!source) return set;
    if (source.kind === 'resource') {
      for (const inc of state.incidents) if (inc.status === 'open' && inc.slots.some((s) => !s.unitId && s.types.includes(source.type))) set.add(inc.sectorId);
    } else if (source.kind === 'group') {
      const g = state.evacuationGroups.find((x) => x.id === source.id);
      for (const sh of state.shelters) if (g && !state.sectors[sh.sectorId].flooded && sh.capacity - sh.occupancy - sh.reserved >= g.size) set.add(sh.sectorId);
    } else if (source.kind === 'communique') {
      for (const id of state.sectorOrder) if (state.sectors[id].discontent > 0) set.add(id);
    }
    return set;
  }

  function renderSectors(state, source, selectedSector) {
    const targets = targetSectors(state, source);
    const hidden = {};
    for (const [id, n] of pools.incident) if (n.hidden) { const inc = state.incidents.find((i) => i.id === id); if (inc) hidden[inc.sectorId] = (hidden[inc.sectorId] || 0) + 1; }
    for (const id of state.sectorOrder) {
      const s = state.sectors[id];
      const n = cellEls[id];
      const d = Math.round(s.discontent);
      if (n._d !== d) { n._d = d; n.style.setProperty('--d', (d / 100).toFixed(2)); }
      const cls = `cell${s.flooded ? ' is-flooded' : ''}${targets.has(id) ? ' is-target' : ''}${source ? ' is-picking' : ''}${selectedSector === id ? ' is-selected' : ''}${d >= 72 ? ' is-angry' : ''}`;
      if (n._cls !== cls) { n._cls = cls; n.className = cls; }
      const tag = tagEls[id];
      const tcls = `cell-tag${s.flooded ? ' is-flooded' : ''}${d >= 72 ? ' is-angry' : ''}`;
      if (tag._cls !== tcls) { tag._cls = tcls; tag.className = tcls; }
      // Service icons (⚡💧📶🚧) are not drawn: the incident marker already tells what is wrong.
      setHTML(tag.children[1], hidden[id] ? `+${hidden[id]}` : '');
    }
  }

  function sync(pool, items, keyOf, create, update) {
    const seen = new Set();
    for (const it of items) {
      const k = keyOf(it);
      seen.add(k);
      let n = pool.get(k);
      if (!n) { n = create(it); pool.set(k, n); entities.appendChild(n); }
      update(n, it);
    }
    for (const [k, n] of pool) if (!seen.has(k)) { n.remove(); pool.delete(k); }
  }
  const place = (n, x, y) => {
    const t = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    if (n._t !== t) { n._t = t; n.style.transform = t; }
  };

  // Urgency: critical first, then severity, then the one closest to failing or escalating.
  function urgency(inc) {
    const tpl = content.idx.templates[inc.templateId];
    const left = Math.min(inc.deadlineMs != null ? inc.deadlineMs - inc.ageMs : Infinity, inc.nextEscalationMs ?? Infinity);
    return (tpl.critical ? 1e6 : 0) + inc.severity * 1e5 + (Number.isFinite(left) ? Math.max(0, 99999 - left / 10) : 0);
  }

  function renderIncidents(state, source) {
    const maxPer = content.difficulty.tuning.ui.maxMarkersPerSector;
    const bySector = {};
    for (const inc of state.incidents) if (inc.status === 'open') (bySector[inc.sectorId] ||= []).push(inc);
    const visible = new Set();
    const stack = new Map();
    for (const list of Object.values(bySector)) {
      list.sort((a, b) => urgency(b) - urgency(a) || a.id - b.id);
      // Most urgent on top; incidents stay below vehicles and groups (z 3+).
      list.slice(0, maxPer).forEach((i, k) => { visible.add(i.id); stack.set(i.id, String(Math.max(0, 2 - k))); });
    }
    sync(pools.incident, state.incidents.filter((i) => i.status === 'open'), (i) => i.id, (inc) => {
      const n = document.createElement('div');
      n.dataset.incident = inc.id;
      n.innerHTML = `<i class="incident__ring"></i>${assetHTML(content, content.idx.templates[inc.templateId].asset)}<span class="incident__sev"></span><span class="incident__slots"></span>`;
      return n;
    }, (n, inc) => {
      const tpl = content.idx.templates[inc.templateId];
      n.hidden = !visible.has(inc.id);
      const z = stack.get(inc.id) || '0';
      if (n.style.zIndex !== z) n.style.zIndex = z;
      place(n, inc.x, inc.y);
      const working = inc.slots.length > 0 && inc.slots.every((s) => s.arrived);
      const targeted = source?.kind === 'resource' && inc.slots.some((s) => !s.unitId && s.types.includes(source.type));
      const cls = `marker incident sev-${inc.severity}${tpl.critical ? ' is-critical' : ''}${tpl.passive ? ' is-passive' : ''}${working ? ' is-working' : ''}${inc.managed ? ' is-managed' : ''}${targeted ? ' is-target' : ''}${source?.kind === 'group' ? ' is-faded' : ''}`;
      if (n._cls !== cls) { n._cls = cls; n.className = cls; }
      const p = inc.deadlineMs ? Math.min(1, inc.ageMs / inc.deadlineMs) : 0;
      const pr = (working ? 1 : 1 - p).toFixed(2);
      if (n._p !== pr) { n._p = pr; n.style.setProperty('--p', pr); }
      setHTML(n.children[2], tpl.passive ? '' : '●'.repeat(inc.severity));
      setHTML(n.children[3], inc.slots.map((s) => {
        const res = content.idx.resources[s.types[0]];
        return `<b class="${s.arrived ? 'is-on' : s.unitId ? 'is-coming' : 'is-missing'}">${assetHTML(content, res.asset)}</b>`;
      }).join(''));
    });
  }

  function renderUnits(state, source) {
    sync(pools.unit, state.units.filter((u) => u.state !== 'available' && u.state !== 'unavailable'), (u) => u.id, (u) => {
      const n = document.createElement('div');
      n.innerHTML = assetHTML(content, content.idx.resources[u.type].asset);
      return n;
    }, (n, u) => {
      const carrying = u.target?.kind === 'evacuation' && u.target.phase === 'transport';
      if (n._x != null && Math.abs(u.x - n._x) > 0.5) n._left = u.x < n._x;
      n._x = u.x;
      const cls = `marker vehicle vehicle--${u.type} is-${u.state}${carrying ? ' is-carrying' : ''}${u.temporary ? ' is-temporary' : ''}${n._left ? ' is-left' : ''}${source?.kind === 'group' ? ' is-faded' : ''}`;
      if (n._cls !== cls) { n._cls = cls; n.className = cls; }
      place(n, u.x, u.y);
    });
  }

  // Units taken by a character (Jasy Jatere): the photo stands at the unit's base until it is back.
  function renderTaken(state, source) {
    sync(pools.taken, state.units.filter((u) => u.state === 'unavailable' && u.takenBy), (u) => u.id, (u) => {
      const n = document.createElement('div');
      n.dataset.takenBy = u.takenBy;
      n.innerHTML = `<i class="incident__ring"></i>${assetHTML(content, content.idx.characters[u.takenBy].asset)}<span class="incident__slots"><b class="is-missing">${assetHTML(content, content.idx.resources[u.type].asset)}</b></span>`;
      return n;
    }, (n, u) => {
      const cls = `marker incident is-taken${source?.kind === 'group' ? ' is-faded' : ''}`;
      if (n._cls !== cls) { n._cls = cls; n.className = cls; }
      place(n, u.x, u.y);
      const pr = (u.remainingMs / u.totalMs).toFixed(2);
      if (n._p !== pr) { n._p = pr; n.style.setProperty('--p', pr); }
    });
  }

  function renderGroups(state, source) {
    sync(pools.group, state.evacuationGroups.filter((g) => g.status === 'waiting' || g.status === 'assigned'), (g) => g.id, () => {
      const n = document.createElement('div');
      n.innerHTML = `<i class="incident__ring"></i>${assetHTML(content, 'entity.group')}<span class="group__size"></span>`;
      return n;
    }, (n, g) => {
      const selected = source?.kind === 'group' && source.id === g.id;
      const cls = `marker group is-${g.status}${selected ? ' is-selected' : ''}`;
      if (n._cls !== cls) { n._cls = cls; n.className = cls; }
      place(n, g.x, g.y);
      const pr = (1 - Math.min(1, g.waitMs / g.deadlineMs)).toFixed(2);
      if (n._p !== pr) { n._p = pr; n.style.setProperty('--p', pr); }
      setHTML(n.children[2], String(g.size));
    });
  }

  function renderShelters(state, source, hoverShelter) {
    const targets = source?.kind === 'group' ? targetSectors(state, source) : null;
    sync(pools.shelter, state.shelters, (s) => s.id, () => {
      const n = document.createElement('div');
      n.innerHTML = `${assetHTML(content, 'entity.shelter')}<span class="shelter__bar"><i></i></span><span class="shelter__count"></span>`;
      return n;
    }, (n, sh) => {
      const pos = shelterPosition(state, content, sh);
      place(n, pos.x, pos.y);
      const low = sh.supplies < content.difficulty.tuning.shelter.aidThreshold;
      const cls = `marker shelter${low ? ' is-low' : ''}${targets ? ' is-dropzone' : ''}${targets?.has(sh.sectorId) ? ' is-target' : ''}${targets && !targets.has(sh.sectorId) ? ' is-invalid' : ''}${targets && hoverShelter === sh.id ? ' is-hover' : ''}`;
      if (n._cls !== cls) { n._cls = cls; n.className = cls; }
      n.children[1].firstChild.style.width = `${Math.min(100, ((sh.occupancy + sh.reserved) / sh.capacity) * 100)}%`;
      // Shows the places still free: sending a group subtracts its size right away (on the way counts too).
      const free = Math.max(0, sh.capacity - sh.occupancy - sh.reserved);
      setHTML(n.children[2], free > 0 ? String(free) : esc(content.ui.shelterFull || 'Lleno'));
      n.title = `${sh.label}: ${free} lugares libres de ${sh.capacity}`;
    });
  }

  return api;
}
