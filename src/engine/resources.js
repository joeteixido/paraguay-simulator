// Units: assignment, travel, work and return. A unit is only ever referenced by
// one incident slot or one evacuation at a time (no double assignment).
import { cellSize, tuning, addLog, emit, basePosition, makeUnit, fail, ok } from './state.js';
import { onPickup, onDeliver } from './evacuation.js';

export function startTravel(state, content, unit, to, sectorId) {
  const T = tuning(content).travel;
  const { cw, ch } = cellSize(content);
  const dist = Math.hypot((to.x - unit.x) / cw, (to.y - unit.y) / ch);
  let ms = T.baseMs + dist * T.perCellMs;
  const sector = sectorId ? state.sectors[sectorId] : null;
  if (sector && !sector.services.access) ms *= T.blockedAccessFactor;
  if (state.storm.active) ms *= T.stormFactor;
  ms = Math.round(ms);
  unit.from = { x: unit.x, y: unit.y };
  unit.to = { x: to.x, y: to.y };
  unit.totalMs = ms;
  unit.remainingMs = ms;
}

export function sendHome(state, content, unit) {
  unit.state = 'returning';
  unit.target = null;
  startTravel(state, content, unit, basePosition(state, content, unit.type), null);
}

export function nearestAvailable(state, type, x, y) {
  let best = null;
  let bestD = Infinity;
  for (const u of state.units) {
    if (u.type !== type || u.state !== 'available') continue;
    const d = (u.x - x) ** 2 + (u.y - y) ** 2;
    if (d < bestD) { bestD = d; best = u; }
  }
  return best;
}

export const countUnits = (state, type, st) => state.units.filter((u) => u.type === type && (!st || u.state === st)).length;

export function dispatch(state, content, unitType, incidentId) {
  const res = content.idx.resources[unitType];
  if (!res) return fail('unknown_type');
  const inc = state.incidents.find((i) => i.id === incidentId && i.status === 'open');
  if (!inc) return fail('incident_gone');
  const tpl = content.idx.templates[inc.templateId];
  const slot = inc.slots.find((s) => !s.unitId && s.types.includes(unitType));
  if (!slot) return fail('not_needed', { unit: res.label, incident: tpl.label });
  const unit = nearestAvailable(state, unitType, inc.x, inc.y);
  if (!unit) return fail('no_units', { unit: res.label });
  slot.unitId = unit.id;
  slot.arrived = false;
  unit.state = 'en_route';
  unit.target = { kind: 'incident', id: inc.id };
  startTravel(state, content, unit, inc, inc.sectorId);
  addLog(state, content, 'dispatched', { unit: res.label, sector: state.sectors[inc.sectorId].label, incident: tpl.label }, 'dispatch');
  emit(state, 'dispatch', { unitId: unit.id, incidentId: inc.id });
  return ok({ unitId: unit.id, incidentId: inc.id });
}

// Drop on a sector: pick the most severe open incident there that needs this type.
export function dispatchToSector(state, content, unitType, sectorId) {
  const res = content.idx.resources[unitType];
  if (!res) return fail('unknown_type');
  const sector = state.sectors[sectorId];
  if (!sector) return fail('invalid_target');
  const candidates = state.incidents
    .filter((i) => i.status === 'open' && i.sectorId === sectorId && i.slots.some((s) => !s.unitId && s.types.includes(unitType)))
    .sort((a, b) => b.severity - a.severity || a.id - b.id);
  if (!candidates.length) return fail('nothing_here', { unit: res.label, sector: sector.label });
  return dispatch(state, content, unitType, candidates[0].id);
}

export function releaseUnits(state, content, inc) {
  for (const slot of inc.slots) {
    if (!slot.unitId) continue;
    const unit = state.units.find((u) => u.id === slot.unitId);
    if (unit && unit.target?.kind === 'incident' && unit.target.id === inc.id) sendHome(state, content, unit);
    slot.unitId = null;
    slot.arrived = false;
  }
}

export function recall(state, content, incidentId) {
  const inc = state.incidents.find((i) => i.id === incidentId && i.status === 'open');
  if (!inc) return fail('incident_gone');
  if (!inc.slots.some((s) => s.unitId)) return fail('nothing_to_recall');
  releaseUnits(state, content, inc);
  inc.workDoneMs = 0;
  addLog(state, content, 'recalled', { sector: state.sectors[inc.sectorId].label }, 'dispatch');
  emit(state, 'recall', { incidentId });
  return ok();
}

// `by`: character who took the units; shown on the map while they are gone.
export function reserveUnits(state, content, type, count, durationMs, by = null) {
  let n = 0;
  for (const u of state.units) {
    if (n >= count) break;
    if (u.type === type && u.state === 'available') {
      u.state = 'unavailable';
      u.takenBy = by;
      u.remainingMs = durationMs;
      u.totalMs = durationMs;
      n++;
    }
  }
  if (n) addLog(state, content, 'unit_reserved', { count: n, unit: content.idx.resources[type].label }, 'notice');
  return n;
}

export function addTemporaryUnits(state, content, type, count, durationMs) {
  const def = content.idx.resources[type];
  for (let i = 0; i < count; i++) state.units.push(makeUnit(state, content, def, true, state.elapsedMs + durationMs));
  addLog(state, content, 'unit_reinforce', { count, unit: def.label }, 'good');
  emit(state, 'reinforce', { type });
}

function arrive(state, content, unit) {
  if (unit.state === 'returning') {
    unit.state = 'available';
    unit.target = null;
    return;
  }
  const tgt = unit.target;
  if (tgt?.kind === 'incident') {
    const inc = state.incidents.find((i) => i.id === tgt.id && i.status === 'open');
    const slot = inc?.slots.find((s) => s.unitId === unit.id);
    if (!slot) return sendHome(state, content, unit);
    slot.arrived = true;
    unit.state = 'working';
    emit(state, 'arrive', { unitId: unit.id, incidentId: inc.id });
    return;
  }
  if (tgt?.kind === 'evacuation') {
    if (tgt.phase === 'pickup') return onPickup(state, content, unit);
    return onDeliver(state, content, unit);
  }
  sendHome(state, content, unit);
}

export function updateUnits(state, content, dt) {
  for (const u of state.units) {
    if (u.state === 'unavailable') {
      u.remainingMs -= dt;
      if (u.remainingMs <= 0) { u.state = 'available'; u.remainingMs = 0; u.takenBy = null; }
      continue;
    }
    if (u.state === 'available' || u.remainingMs <= 0) continue;
    u.remainingMs = Math.max(0, u.remainingMs - dt);
    const f = u.totalMs ? 1 - u.remainingMs / u.totalMs : 1;
    u.x = u.from.x + (u.to.x - u.from.x) * f;
    u.y = u.from.y + (u.to.y - u.from.y) * f;
    if (u.remainingMs === 0) arrive(state, content, u);
  }
  // Temporary reinforcements leave once they are back at base after expiry.
  if (state.units.some((u) => u.temporary && u.state === 'available' && state.elapsedMs >= u.expiresAt)) {
    state.units = state.units.filter((u) => !(u.temporary && u.state === 'available' && state.elapsedMs >= u.expiresAt));
  }
}
