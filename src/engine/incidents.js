// Incident lifecycle: spawn (deduplicated, capped), escalation, bounded
// propagation, work progress, resolution and failure.
import { rand, randRange, chance, pick, weightedPick } from './rng.js';
import { cellSize, tuning, addLog, emit, clamp, note } from './state.js';
import { stage, overtimeMinutes } from './difficulty.js';
import { releaseUnits } from './resources.js';
import { addScore } from './scoring.js';

const slot = (types, extra = false) => ({ types: [...types], unitId: null, arrived: false, extra });

function buildSlots(tpl, severity) {
  const slots = (tpl.required || []).map((t) => slot(t));
  if (severity >= 3) for (const t of tpl.severeExtra || []) slots.push(slot(t, true));
  return slots;
}

export function countActive(state, content) {
  let n = 0;
  for (const i of state.incidents) {
    if (i.status !== 'open') continue;
    const t = content.idx.templates[i.templateId];
    if (!t.passive && t.id !== 'protest') n++;
  }
  return n;
}

export function spawnIncident(state, content, templateId, sectorId, { depth = 0, cause = 'random', ignoreCap = false, ref = null } = {}) {
  const T = tuning(content);
  const tpl = content.idx.templates[templateId];
  const sector = state.sectors[sectorId];
  if (!tpl || !sector) return null;
  const existing = state.incidents.find((i) => i.status === 'open' && i.sectorId === sectorId && i.templateId === templateId);
  if (existing) {
    // Deduplicate: a repeated type in the same sector worsens the existing one (no propagation).
    if (!tpl.passive && tpl.id !== 'protest') escalate(state, content, existing, false);
    return null;
  }
  if (!ignoreCap) {
    const cap = stage(state, content).maxActive + Math.floor(overtimeMinutes(state, content) * (T.overtime?.maxActivePerMin || 0)) + (cause === 'cascade' ? T.cascadeExtraCap : 0);
    if (countActive(state, content) >= cap) return null;
  }
  const { cw, ch } = cellSize(content);
  // Cells with a shelter (drawn on the right): incidents appear on the left so they never cover it.
  const hasShelter = state.shelters.some((sh) => sh.sectorId === sectorId);
  const inc = {
    id: state.nextIds.incident++, templateId, sectorId, severity: 1, ageMs: 0,
    deadlineMs: tpl.deadlineMs ?? null, nextEscalationMs: tpl.escalateEveryMs ?? null,
    slots: buildSlots(tpl, 1), status: 'open', workDoneMs: 0, depth, escalated: false, managed: false, ref,
    x: hasShelter ? sector.x - cw * 0.2 + (rand(state) - 0.5) * cw * 0.1 : sector.x + (rand(state) - 0.5) * cw * 0.45,
    // Kept inside the sector's own cell: marker (124 px) plus its vehicle pill must not spill into the row below.
    y: sector.y + (rand(state) - 0.5) * ch * 0.1 - ch * 0.1,
    nextTomatoMs: tpl.tomatoes ? randRange(state, tpl.tomatoes.everyMs) : null,
  };
  state.incidents.push(inc);
  const key = tpl.newLog || (cause === 'cascade' ? 'incident_cascade' : 'incident_new');
  addLog(state, content, key, { incident: tpl.label, sector: sector.label }, tpl.critical ? 'critical' : 'alert');
  emit(state, 'incident', { id: inc.id, templateId, critical: !!tpl.critical });
  return inc;
}

export function escalate(state, content, inc, withPropagation = true) {
  const tpl = content.idx.templates[inc.templateId];
  inc.escalated = true;
  if (inc.severity < tuning(content).severityMax) {
    inc.severity++;
    if (inc.severity >= 3 && tpl.severeExtra && !inc.slots.some((s) => s.extra)) {
      for (const t of tpl.severeExtra) inc.slots.push(slot(t, true));
    }
    addLog(state, content, 'incident_worse', { incident: tpl.label, sector: state.sectors[inc.sectorId].label, severity: inc.severity }, 'alert');
    emit(state, 'escalate', { id: inc.id });
  }
  if (withPropagation) propagate(state, content, inc, 1);
}

export function propagate(state, content, inc, mult) {
  const T = tuning(content);
  const tpl = content.idx.templates[inc.templateId];
  if (!tpl.propagation?.length || inc.depth >= T.maxCascadeDepth) return;
  const st = stage(state, content);
  const stormMult = state.storm.active ? T.stormCascadeMult : 1;
  for (const rule of tpl.propagation) {
    if (!chance(state, rule.chance * st.cascadeMult * stormMult * mult)) continue;
    let target = inc.sectorId;
    if (rule.where === 'neighbor') {
      const options = state.sectors[inc.sectorId].neighbors.filter((n) => {
        const s = state.sectors[n];
        return !s.flooded && (!rule.requireTag || s.tags.includes(rule.requireTag));
      });
      target = pick(state, options);
      if (!target) continue;
    }
    if (sectorBusy(state, content, target) && !(target === inc.sectorId && rule.to === inc.templateId)) continue;
    const key = `${target}:${rule.to}`;
    if ((state.cascadeCooldowns[key] || 0) > state.elapsedMs) continue;
    state.cascadeCooldowns[key] = state.elapsedMs + T.cascadeCooldownMs;
    spawnIncident(state, content, rule.to, target, { depth: inc.depth + 1, cause: 'cascade' });
  }
}

const workMsFor = (content, tpl, inc) => tpl.workMs * (1 + tuning(content).severityWorkFactor * (inc.severity - 1));

// A sector is busy while it has an open incident that is less than `sectorLockProgress` done
// (0.5 = half the repair work). Random spawns, cascades and safety alerts skip busy sectors,
// so the player is not hit twice in the same place before the first job is well under way.
export function sectorBusy(state, content, sectorId) {
  const lock = tuning(content).sectorLockProgress ?? 0;
  if (lock <= 0) return false;
  return state.incidents.some((inc) => {
    if (inc.status !== 'open' || inc.sectorId !== sectorId || inc.managed) return false;
    const tpl = content.idx.templates[inc.templateId];
    if (tpl.passive) return false;
    return inc.workDoneMs / workMsFor(content, tpl, inc) < lock;
  });
}

export function closeIncident(state, content, inc, status = 'resolved') {
  releaseUnits(state, content, inc);
  inc.status = status;
}

function complete(state, content, inc) {
  const T = tuning(content);
  const tpl = content.idx.templates[inc.templateId];
  const sector = state.sectors[inc.sectorId];
  releaseUnits(state, content, inc);
  if (tpl.onComplete === 'manage') {
    inc.managed = true;
    inc.slots = [];
    inc.workDoneMs = 0;
    addLog(state, content, 'managed', { sector: sector.label }, 'good');
    note(state, 'resolved', { tpl: tpl.id, sector: inc.sectorId, ms: Math.round(inc.ageMs || 0) });
    emit(state, 'managed', { id: inc.id });
    return;
  }
  inc.status = 'resolved';
  state.stats.resolved++;
  note(state, 'resolved', { tpl: tpl.id, sector: inc.sectorId, ms: Math.round(inc.ageMs || 0) });
  const points = T.scoring.resolve + T.scoring.severityBonus * (inc.severity - 1);
  addScore(state, points);
  addLog(state, content, 'resolved', { incident: tpl.label, sector: sector.label, points }, 'good');
  if (tpl.propagation?.length && !inc.escalated) {
    addScore(state, T.scoring.preventedCascade);
    state.stats.prevented++;
    addLog(state, content, 'prevented', { sector: sector.label, points: T.scoring.preventedCascade }, 'good');
  }
  sector.discontent = Math.max(0, sector.discontent - T.discontent.resolveRelief);
  if (tpl.onComplete === 'restockShelter') {
    const sh = state.shelters.find((s) => s.id === inc.ref);
    if (sh) {
      sh.supplies = 100;
      addLog(state, content, 'shelter_restocked', { shelter: sh.label }, 'good');
    }
  }
  emit(state, 'resolved', { id: inc.id, templateId: tpl.id, x: inc.x, y: inc.y, points });
}

function failIncident(state, content, inc) {
  const T = tuning(content);
  const tpl = content.idx.templates[inc.templateId];
  const sector = state.sectors[inc.sectorId];
  releaseUnits(state, content, inc);
  inc.status = 'failed';
  state.stats.failed++;
  note(state, 'failed', { tpl: tpl.id, sector: inc.sectorId });
  state.stability = clamp(state.stability - (tpl.failStability || 0), 0, 100);
  sector.discontent = clamp(sector.discontent + T.discontent.failSpike, 0, 100);
  emit(state, 'discontent_spike', { sectorIds: [inc.sectorId], amount: T.discontent.failSpike, reasonKey: 'spikeLost', params: { incident: tpl.label } });
  addLog(state, content, tpl.failLog || 'failed', { incident: tpl.label, sector: sector.label }, 'critical');
  emit(state, 'failed', { id: inc.id, templateId: tpl.id, x: inc.x, y: inc.y });
  propagate(state, content, inc, T.failCascadeMult);
}

function updateProtest(state, content, inc, tpl, dt) {
  const sector = state.sectors[inc.sectorId];
  if (sector.discontent < tpl.dissolveBelow) {
    closeIncident(state, content, inc, 'resolved');
    sector.protestCooldownUntil = state.elapsedMs + tuning(content).discontent.protestCooldownMs;
    addLog(state, content, 'protest_end', { sector: sector.label }, 'good');
    emit(state, 'protest_end', { id: inc.id });
    return;
  }
  inc.nextTomatoMs -= dt * (inc.managed ? 0.5 : 1);
  if (inc.nextTomatoMs <= 0) {
    inc.nextTomatoMs = randRange(state, tpl.tomatoes.everyMs);
    state.stats.tomatoes++;
    emit(state, 'tomato', { sectorId: inc.sectorId });
  }
}

export function updateIncidents(state, content, dt) {
  for (const inc of state.incidents) {
    if (inc.status !== 'open') continue;
    const tpl = content.idx.templates[inc.templateId];
    inc.ageMs += dt;
    if (tpl.id === 'protest') {
      updateProtest(state, content, inc, tpl, dt);
      if (inc.status !== 'open') continue;
    }
    if (tpl.passive) continue;
    const working = inc.slots.length > 0 && inc.slots.every((s) => s.arrived);
    if (working) {
      inc.workDoneMs += dt;
      if (inc.workDoneMs >= workMsFor(content, tpl, inc)) complete(state, content, inc);
      continue;
    }
    if (inc.nextEscalationMs != null) {
      inc.nextEscalationMs -= dt;
      if (inc.nextEscalationMs <= 0) {
        inc.nextEscalationMs = tpl.escalateEveryMs;
        escalate(state, content, inc, true);
      }
    }
    if (inc.deadlineMs != null && inc.ageMs >= inc.deadlineMs) failIncident(state, content, inc);
  }
  if (state.incidents.some((i) => i.status !== 'open')) state.incidents = state.incidents.filter((i) => i.status === 'open');
}

export function spawnRandomIncident(state, content) {
  const st = stage(state, content);
  const storm = state.storm.active;
  const templates = content.incidents.templates.filter((t) => t.spawnWeight && (!t.folklore || st.folklore));
  const tpl = weightedPick(state, templates, (t) => (storm ? t.spawnWeight.storm : t.spawnWeight.base));
  if (!tpl) return null;
  const sectors = state.sectorOrder.filter((id) => !state.sectors[id].flooded && !sectorBusy(state, content, id));
  const sid = pick(state, sectors);
  return sid ? spawnIncident(state, content, tpl.id, sid) : null;
}

export function updateSpawning(state, content) {
  if (state.elapsedMs < state.nextSpawnAt) return;
  const T = tuning(content);
  let interval = randRange(state, stage(state, content).spawnIntervalMs);
  if (state.storm.active) interval /= 1 + T.stormSpawnBoost * state.storm.intensity;
  interval /= 1 + overtimeMinutes(state, content) * (T.overtime?.spawnSpeedupPerMin || 0);
  state.nextSpawnAt = state.elapsedMs + interval;
  spawnRandomIncident(state, content);
}

// Per-second: discontent-driven protests and stochastic safety alerts in any stressed sector.
export function spawnStressIncidents(state, content) {
  const T = tuning(content);
  const D = T.discontent;
  const stressed = state.sectorOrder.filter((id) => state.sectors[id].discontent >= D.stressThreshold && !sectorBusy(state, content, id));
  if (stressed.length && chance(state, D.securityChancePerMin / 60)) {
    spawnIncident(state, content, 'security_alert', pick(state, stressed), { cause: 'stress' });
  }
  let protests = state.incidents.filter((i) => i.status === 'open' && i.templateId === 'protest').length;
  for (const id of state.sectorOrder) {
    if (protests >= T.maxProtests) break;
    const s = state.sectors[id];
    if (s.discontent < D.protestThreshold || state.elapsedMs < s.protestCooldownUntil) continue;
    if (state.incidents.some((i) => i.status === 'open' && i.sectorId === id && i.templateId === 'protest')) continue;
    const inc = spawnIncident(state, content, 'protest', id, { ignoreCap: true, cause: 'protest' });
    if (inc) {
      protests++;
      state.stats.protests++;
      s.protestCooldownUntil = state.elapsedMs + D.protestCooldownMs;
    }
  }
}
