// Evacuation groups (one marker per group, no individual micromanagement) and shelters.
import { rand, randInt } from './rng.js';
import { cellSize, tuning, addLog, emit, clamp, fail, ok, note } from './state.js';
import { startTravel, sendHome, nearestAvailable } from './resources.js';
import { spawnIncident } from './incidents.js';
import { addScore } from './scoring.js';

export function shelterPosition(state, content, shelter) {
  const s = state.sectors[shelter.sectorId];
  const { cw, ch } = cellSize(content);
  return { x: s.x + cw * 0.3, y: s.y + ch * 0.1 };
}

export function spawnGroup(state, content, sectorId, zoneId) {
  const E = tuning(content).evacuation;
  const s = state.sectors[sectorId];
  const { cw, ch } = cellSize(content);
  const g = {
    id: state.nextIds.group++, sectorId, zoneId, size: randInt(state, E.groupSize[0], E.groupSize[1]),
    status: 'waiting', waitMs: 0, deadlineMs: E.groupDeadlineMs,
    x: s.x + (rand(state) - 0.5) * cw * 0.4, y: s.y + ch * 0.1,
    shelterId: null, unitId: null, returnAt: null,
  };
  state.evacuationGroups.push(g);
  addLog(state, content, 'group_new', { size: g.size, sector: s.label }, 'alert');
  emit(state, 'group', { id: g.id });
  return g;
}

export function evacuate(state, content, groupId, shelterId) {
  const g = state.evacuationGroups.find((x) => x.id === groupId && x.status === 'waiting');
  if (!g) return fail('group_unavailable');
  const sh = state.shelters.find((x) => x.id === shelterId);
  if (!sh) return fail('invalid_shelter');
  if (state.sectors[sh.sectorId].flooded) return fail('shelter_flooded', { shelter: sh.label });
  if (sh.capacity - sh.occupancy - sh.reserved < g.size) return fail('shelter_full', { shelter: sh.label });
  const unit = nearestAvailable(state, 'sen', g.x, g.y);
  if (!unit) return fail('no_units', { unit: content.idx.resources.sen.label });
  sh.reserved += g.size;
  g.status = 'assigned';
  g.shelterId = sh.id;
  g.unitId = unit.id;
  unit.state = 'en_route';
  unit.target = { kind: 'evacuation', groupId: g.id, shelterId: sh.id, phase: 'pickup' };
  startTravel(state, content, unit, g, g.sectorId);
  addLog(state, content, 'evac_dispatched', { sector: state.sectors[g.sectorId].label }, 'dispatch');
  emit(state, 'dispatch', { unitId: unit.id, groupId: g.id });
  return ok({ unitId: unit.id, groupId: g.id });
}

export function evacuateToSector(state, content, groupId, sectorId) {
  const sh = state.shelters.find((x) => x.sectorId === sectorId);
  if (!sh) return fail('invalid_shelter');
  return evacuate(state, content, groupId, sh.id);
}

export function onPickup(state, content, unit) {
  const g = state.evacuationGroups.find((x) => x.id === unit.target.groupId);
  const sh = state.shelters.find((x) => x.id === unit.target.shelterId);
  if (!g || g.status !== 'assigned' || !sh) {
    if (g && sh) sh.reserved = Math.max(0, sh.reserved - g.size);
    return sendHome(state, content, unit);
  }
  g.status = 'in_transit';
  unit.state = 'working';
  unit.target.phase = 'transport';
  startTravel(state, content, unit, shelterPosition(state, content, sh), sh.sectorId);
}

export function onDeliver(state, content, unit) {
  const g = state.evacuationGroups.find((x) => x.id === unit.target.groupId);
  const sh = state.shelters.find((x) => x.id === unit.target.shelterId);
  sendHome(state, content, unit);
  if (!g || !sh) return;
  const pts = tuning(content).scoring.evacuated;
  sh.reserved = Math.max(0, sh.reserved - g.size);
  sh.occupancy += g.size;
  g.status = 'sheltered';
  g.unitId = null;
  const p = shelterPosition(state, content, sh);
  g.x = p.x;
  g.y = p.y;
  const zone = state.floodZones.find((z) => z.id === g.zoneId);
  if (zone && !zone.flooded) g.returnAt = state.elapsedMs + tuning(content).evacuation.returnHomeDelayMs;
  state.stats.evacuated++;
  note(state, 'evacuated', { sector: g.sectorId, people: g.size });
  addScore(state, pts);
  addLog(state, content, 'evacuated', { size: g.size, shelter: sh.label, points: pts }, 'good');
  emit(state, 'evacuated', { id: g.id, x: p.x, y: p.y, points: pts });
}

export function onZoneRecede(state, content, zoneId) {
  const delay = tuning(content).evacuation.returnHomeDelayMs;
  for (const g of state.evacuationGroups) {
    if (g.zoneId !== zoneId) continue;
    if (g.status === 'waiting') g.status = 'returned';
    else if (g.status === 'sheltered') g.returnAt = state.elapsedMs + delay;
  }
}

export function updateEvacuation(state, content, dt) {
  const T = tuning(content);
  const E = T.evacuation;
  for (const g of state.evacuationGroups) {
    if (g.status === 'waiting') {
      g.waitMs += dt;
      if (g.waitMs >= g.deadlineMs) {
        const s = state.sectors[g.sectorId];
        g.status = 'stranded';
        state.stats.stranded++;
        state.stability = clamp(state.stability - E.groupFailStability, 0, 100);
        s.discontent = clamp(s.discontent + E.groupFailDiscontent, 0, 100);
        emit(state, 'discontent_spike', { sectorIds: [g.sectorId], amount: E.groupFailDiscontent, reasonKey: 'spikeStranded' });
        addLog(state, content, 'stranded', { sector: s.label }, 'critical');
        emit(state, 'stranded', { id: g.id, x: g.x, y: g.y });
      }
    } else if (g.status === 'in_transit') {
      const u = state.units.find((x) => x.id === g.unitId);
      if (u) { g.x = u.x; g.y = u.y; }
    } else if (g.status === 'sheltered' && g.returnAt != null && state.elapsedMs >= g.returnAt) {
      const sh = state.shelters.find((x) => x.id === g.shelterId);
      if (sh) sh.occupancy = Math.max(0, sh.occupancy - g.size);
      g.status = 'returned';
      addLog(state, content, 'group_return', { sector: state.sectors[g.sectorId].label }, 'good');
    }
  }
  if (state.evacuationGroups.some((g) => g.status === 'stranded' || g.status === 'returned')) {
    state.evacuationGroups = state.evacuationGroups.filter((g) => g.status !== 'stranded' && g.status !== 'returned');
  }

  const S = T.shelter;
  for (const sh of state.shelters) {
    if (sh.occupancy > 0) sh.supplies = Math.max(0, sh.supplies - (S.suppliesDrainPerSec * sh.occupancy / sh.capacity) * dt / 1000);
    if (sh.supplies < S.aidThreshold && !state.incidents.some((i) => i.status === 'open' && i.templateId === 'shelter_aid' && i.ref === sh.id)) {
      spawnIncident(state, content, 'shelter_aid', sh.sectorId, { ignoreCap: true, cause: 'shelter', ref: sh.id });
    }
  }
}
