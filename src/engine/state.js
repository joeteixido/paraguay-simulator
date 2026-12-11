// Central game state. Plain JSON-serializable data only (no DOM, no classes),
// so the simulation can be snapshotted, hashed and tested headlessly.
import { normalizeSeed } from './rng.js';

export const GAME_VERSION = '0.1.0-alpha';

export function cellSize(content) {
  const w = content.sectors.world;
  return { cw: w.width / w.cols, ch: w.height / w.rows };
}

export const tuning = (content) => content.difficulty.tuning;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const format = (tpl, params = {}) => String(tpl).replace(/\{(\w+)\}/g, (m, k) => (params[k] ?? m));

export function createState(content, { seed = 1, debug = false } = {}) {
  const T = tuning(content);
  const { cw, ch } = cellSize(content);
  const sectors = {};
  const sectorOrder = [];
  const cellIndex = {};
  for (const d of content.sectors.sectors) {
    sectors[d.id] = {
      id: d.id, label: d.label, row: d.row, col: d.col, tags: [...(d.tags || [])],
      // Markers gather around the cell center, or around an optional anchor on dry land inside the cell.
      x: d.anchor ? d.anchor[0] : (d.col + 0.5) * cw, y: d.anchor ? d.anchor[1] : (d.row + 0.5) * ch,
      neighbors: [], zoneId: null, discontent: 0,
      services: { electricity: true, water: true, telecom: true, access: true },
      downMs: { electricity: 0, water: 0, telecom: 0, access: 0 },
      flooded: false, protestCooldownUntil: 0, calmUntil: 0, rebound: 0,
    };
    sectorOrder.push(d.id);
    cellIndex[`${d.row},${d.col}`] = d.id;
  }
  for (const id of sectorOrder) {
    const s = sectors[id];
    for (const [dr, dc] of [[-1, 0], [0, 1], [1, 0], [0, -1]]) {
      const n = cellIndex[`${s.row + dr},${s.col + dc}`];
      if (n) s.neighbors.push(n);
    }
  }
  const floodZones = content.sectors.floodZones.map((z) => {
    for (const sid of z.sectors) sectors[sid].zoneId = z.id;
    return { id: z.id, flooded: false, wave: 0 };
  });
  const shelters = content.sectors.shelters.map((d) => ({
    id: d.id, sectorId: d.sectorId, label: d.label, capacity: d.capacity, occupancy: 0, reserved: 0, supplies: 100,
  }));

  const state = {
    version: GAME_VERSION,
    seed: normalizeSeed(seed),
    rng: { s: 0 },
    debug: !!debug,
    debugUsed: false,
    status: 'running',
    elapsedMs: 0,
    tick: 0,
    score: 0,
    stability: T.stability.start,
    riverLevel: T.river.start,
    difficulty: { stageIndex: 0 },
    storm: { active: false, intensity: 0, endsAt: 0, nextStormAt: 0, recedeUntil: 0 },
    sectors, sectorOrder, cellIndex,
    units: [],
    incidents: [],
    evacuationGroups: [],
    shelters,
    floodZones,
    interruptions: { queue: [], incoming: [], pending: [], lastLine: {}, cooldownUntil: {}, nextAt: {}, lastBlockingEndedAt: -1e9 },
    activeInterruption: null,
    communiques: T.communique.start,
    communiqueRechargeAt: T.communique.rechargeMs,
    lastActionAt: -Infinity,
    log: [],
    events: [],
    signals: [],
    cascadeCooldowns: {},
    // Game journal: what the player did and what happened, for the final newspaper. In memory only.
    journal: [],
    stats: { resolved: 0, failed: 0, prevented: 0, evacuated: 0, stranded: 0, meetings: 0, tomatoes: 0, protests: 0, interruptions: 0, communiques: 0, storms: 0 },
    nextIds: { incident: 1, group: 1, unit: 1, log: 1, interruption: 1 },
    nextSpawnAt: T.firstSpawnMs,
    secondAccumMs: 0,
    serviceAccumMs: 0,
    zeroStabilitySince: null,
  };
  state.rng.s = state.seed;
  for (const r of content.resources.resources) for (let i = 0; i < r.count; i++) state.units.push(makeUnit(state, content, r, false));
  return state;
}

export function basePosition(state, content, type) {
  const list = content.resources.resources;
  const idx = list.findIndex((r) => r.id === type);
  const s = state.sectors[list[idx].baseSectorId];
  const { cw, ch } = cellSize(content);
  return { x: s.x + ((idx % 3) - 1) * cw * 0.22, y: s.y + ch * 0.22 };
}

export function makeUnit(state, content, resDef, temporary, expiresAt = 0) {
  const p = basePosition(state, content, resDef.id);
  return {
    id: `${resDef.id}-${state.nextIds.unit++}`, type: resDef.id, state: 'available', target: null,
    x: p.x, y: p.y, from: { ...p }, to: { ...p }, totalMs: 0, remainingMs: 0, temporary, expiresAt,
  };
}

export function addLog(state, content, key, params = {}, tone = 'info') {
  let tpl = content.ui.log[key] ?? key;
  if (Array.isArray(tpl)) tpl = tpl[state.tick % tpl.length];
  state.log.push({ id: state.nextIds.log++, t: state.elapsedMs, text: format(tpl, params), tone });
  const max = tuning(content).logMax;
  if (state.log.length > max) state.log.splice(0, state.log.length - max);
}

export function note(state, type, data = {}) {
  state.journal.push({ t: state.elapsedMs, type, ...data });
}

export function emit(state, type, data = {}) {
  state.events.push({ type, t: state.elapsedMs, ...data });
  if (state.events.length > 200) state.events.splice(0, state.events.length - 200);
}

export const fail = (reason, params = {}) => ({ ok: false, reason, params });
export const ok = (data = {}) => ({ ok: true, ...data });
