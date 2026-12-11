// Sector services (with delayed dependency failures), discontent, communiqués
// and global stability / game over.
import { tuning, addLog, emit, clamp, fail, ok, note } from './state.js';

const SERVICES = ['electricity', 'water', 'telecom', 'access'];

export function computeServices(state, content, dt) {
  const deps = content.sectors.serviceDependencies;
  for (const id of state.sectorOrder) {
    const sv = state.sectors[id].services;
    for (const k of SERVICES) sv[k] = true;
  }
  for (const inc of state.incidents) {
    if (inc.status !== 'open') continue;
    const tpl = content.idx.templates[inc.templateId];
    const sv = state.sectors[inc.sectorId].services;
    for (const a of tpl.affects || []) {
      if (a === 'access' && inc.managed) continue;
      sv[a] = false;
    }
  }
  for (const id of state.sectorOrder) {
    const s = state.sectors[id];
    if (s.flooded) { s.services.electricity = false; s.services.access = false; }
    // Dependencies fail only after the supporting service has been down for a while (tanks, batteries).
    for (const [svc, dep] of Object.entries(deps)) {
      if (!s.services[dep.requires] && s.downMs[dep.requires] >= dep.afterMs) s.services[svc] = false;
    }
    for (const k of SERVICES) s.downMs[k] = s.services[k] ? 0 : s.downMs[k] + dt;
  }
}

export function updateDiscontent(state, content, dt) {
  const T = tuning(content);
  const D = T.discontent;
  const sec = dt / 1000;
  const add = {};
  for (const id of state.sectorOrder) add[id] = 0;
  for (const inc of state.incidents) {
    if (inc.status !== 'open') continue;
    const tpl = content.idx.templates[inc.templateId];
    if (tpl.discontentPerSec) add[inc.sectorId] += tpl.discontentPerSec * inc.severity;
  }
  for (const g of state.evacuationGroups) if (g.status === 'waiting') add[g.sectorId] += D.waitingGroup;
  for (const sh of state.shelters) if (sh.supplies < T.shelter.aidThreshold) add[sh.sectorId] += D.shelterShortage;
  for (const id of state.sectorOrder) {
    const s = state.sectors[id];
    let a = add[id];
    for (const [svc, w] of Object.entries(D.serviceWeights)) if (!s.services[svc]) a += w;
    if (a > 0) {
      if (state.elapsedMs < s.calmUntil) a *= D.calmFactor;
      s.discontent = Math.min(100, s.discontent + a * sec);
    } else {
      s.discontent = Math.max(0, s.discontent - D.decayPerSec * sec);
    }
    if (s.rebound && state.elapsedMs >= s.calmUntil) {
      s.discontent = Math.min(100, s.discontent + s.rebound);
      s.rebound = 0;
    }
  }
}

// "Inspeccionar en persona" (internal id: communique) recharges over time up to a maximum.
export function updateInspections(state, content) {
  const C = tuning(content).communique;
  if (state.communiques >= C.max) { state.communiqueRechargeAt = state.elapsedMs + C.rechargeMs; return; }
  if (state.elapsedMs >= state.communiqueRechargeAt) {
    state.communiques++;
    state.communiqueRechargeAt = state.elapsedMs + C.rechargeMs;
    addLog(state, content, 'inspection_ready', {}, 'good');
  }
}

// An in-person inspection temporarily lowers discontent. It never repairs services.
export function useCommunique(state, content, sectorId) {
  const C = tuning(content).communique;
  if (state.communiques <= 0) return fail('no_communique');
  const s = state.sectors[sectorId];
  if (!s) return fail('invalid_target');
  state.communiques--;
  const relief = Math.min(C.relief, s.discontent);
  s.discontent -= relief;
  s.calmUntil = state.elapsedMs + C.durationMs;
  s.rebound += Math.round(relief * C.reboundFraction);
  state.stats.communiques++;
  note(state, 'inspected', { sector: sectorId });
  addLog(state, content, 'communique', { sector: s.label }, 'notice');
  emit(state, 'communique', { sectorId });
  return ok();
}

export function averageDiscontent(state) {
  let sum = 0;
  for (const id of state.sectorOrder) sum += state.sectors[id].discontent;
  return sum / state.sectorOrder.length;
}

export function updateStability(state, content, dt) {
  const S = tuning(content).stability;
  const avg = averageDiscontent(state);
  let hot = 0;
  for (const id of state.sectorOrder) if (state.sectors[id].discontent >= S.hotThreshold) hot++;
  let delta = -Math.max(0, avg - S.comfort) * S.drainFactor - hot * S.hotDrainPerSec;
  if (avg < S.comfort * 0.5) delta += S.recoverPerSec;
  state.stability = clamp(state.stability + (delta * dt) / 1000, 0, 100);
  if (state.stability <= 0) {
    if (state.zeroStabilitySince == null) state.zeroStabilitySince = state.elapsedMs;
    else if (state.elapsedMs - state.zeroStabilitySince >= S.gameOverGraceMs) gameOver(state, content);
  } else {
    state.zeroStabilitySince = null;
  }
}

// Game over supersedes any modal or queued interruption.
export function gameOver(state, content) {
  if (state.status === 'over') return;
  state.status = 'over';
  state.activeInterruption = null;
  state.interruptions.queue.length = 0;
  state.interruptions.pending.length = 0;
  addLog(state, content, 'gameover', {}, 'critical');
  emit(state, 'gameover');
}
