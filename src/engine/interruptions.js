// Interruption engine. log_only | pending | mandatory. At most one blocking
// interruption is active; the simulation keeps running while it is open, and
// commands.js rejects every operational command until it resolves.
import { randInt, randRange, chance, pick } from './rng.js';
import { tuning, addLog, emit, clamp, fail, ok, note } from './state.js';
import { stage } from './difficulty.js';
import { reserveUnits, addTemporaryUnits } from './resources.js';
import { spawnIncident } from './incidents.js';

const defsOf = (content) => content.interruptions.interruptions;

function metric(state, content, name) {
  const open = state.incidents.filter((i) => i.status === 'open');
  const unfilled = (type) => open.filter((i) => i.slots.some((s) => !s.unitId && s.types.includes(type))).length;
  switch (name) {
    case 'electricityDown': return state.sectorOrder.filter((id) => !state.sectors[id].services.electricity).length;
    case 'waterDown': return state.sectorOrder.filter((id) => !state.sectors[id].services.water).length;
    case 'safetyBacklog': return unfilled('police') + open.filter((i) => i.templateId === 'protest' && !i.managed && !i.slots.length).length;
    case 'medicalBacklog': return unfilled('medical');
    case 'stability': return state.stability;
    case 'shelterPressure': {
      const low = tuning(content).shelter.aidThreshold;
      return Math.max(0, ...state.shelters.map((s) => (s.supplies < low ? 1 : (s.occupancy + s.reserved) / s.capacity)));
    }
    case 'waitingGroups': return state.evacuationGroups.filter((g) => g.status === 'waiting').length;
    default: return 0;
  }
}

function triggered(state, content, def, pressure) {
  const tr = def.trigger;
  const I = state.interruptions;
  switch (tr.type) {
    case 'signal': return state.signals.includes(tr.name);
    case 'metric': {
      // min: fires at or above it; max: fires below it (e.g. stability under 30).
      const v = metric(state, content, tr.metric);
      return (tr.min == null || v >= tr.min) && (tr.max == null || v < tr.max);
    }
    case 'random': return chance(state, (tr.perMin / 60) * pressure);
    case 'periodic': {
      // Optional firstAtMs: the first message comes at a fixed game time, the rest at the usual pace.
      if (I.nextAt[def.id] == null) I.nextAt[def.id] = tr.firstAtMs ?? state.elapsedMs + randRange(state, tr.everyMs) / pressure;
      if (state.elapsedMs < I.nextAt[def.id]) return false;
      I.nextAt[def.id] = state.elapsedMs + randRange(state, tr.everyMs) / pressure;
      return true;
    }
    default: return false;
  }
}

// A line is either plain text or { "text", "image" } where image is an asset id shown inside the message.
// Picks a line, never the same one twice in a row. "{n}" and "{m}" become two different
// random numbers from def.numbers (e.g. which of the 12 councilors is speaking).
function pickLine(state, def) {
  const lines = def.lines || [];
  if (!lines.length) return { line: '', image: null, lineIdx: null };
  const last = state.interruptions.lastLine[def.id];
  const options = lines.map((_, i) => i).filter((i) => lines.length < 2 || i !== last);
  const lineIdx = pick(state, options);
  state.interruptions.lastLine[def.id] = lineIdx;
  const l = lines[lineIdx];
  let text = typeof l === 'string' ? l : l.text;
  if (def.numbers && /\{[nm]\}/.test(text)) {
    const [lo, hi] = def.numbers;
    const n = randInt(state, lo, hi);
    let m = randInt(state, lo, hi - 1);
    if (m >= n) m++;
    text = text.replaceAll('{n}', n).replaceAll('{m}', m);
  }
  return { line: text, image: (typeof l === 'object' && l.image) || null, lineIdx };
}

// A line may bring its own reply buttons (e.g. Sole asks for SEN or for police).
export function choicesFor(content, entry) {
  const def = content.idx.interruptions[entry.defId];
  const l = entry.lineIdx != null ? def.lines?.[entry.lineIdx] : null;
  return (l && typeof l === 'object' && l.choices) || def.choices || [];
}

// The cooldown only starts when the interruption really fired or got a place in the
// queue; a message dropped because the queue was full can trigger again next check.
export function fireInterruption(state, content, def, opts = {}) {
  const I = state.interruptions;
  const prev = I.cooldownUntil[def.id];
  I.cooldownUntil[def.id] = state.elapsedMs + (def.cooldownMs || 0);
  const fired = fireNow(state, content, def, opts);
  if (!fired) I.cooldownUntil[def.id] = prev;
  return fired;
}

function fireNow(state, content, def, { force = false } = {}) {
  const T = tuning(content).interruptions;
  const I = state.interruptions;
  const ch = content.idx.characters[def.characterId];
  const { line, image, lineIdx } = pickLine(state, def);
  if (def.mode === 'log_only') {
    if (!def.silent) addLog(state, content, 'interruption', { name: ch.name, line }, 'notice');
    applyEffects(state, content, def.effects, def.title);
    emit(state, 'notice', { defId: def.id });
    return true;
  }
  if (def.mode === 'pending' && !force) {
    // Pending messages first show as "typing…" in the tray, then stay until the player opens them.
    if ([...I.incoming, ...I.pending].some((p) => p.defId === def.id)) return false;
    if (I.incoming.length + I.pending.length >= T.pendingMax) return false;
    I.incoming.push({ uid: state.nextIds.interruption++, defId: def.id, line, image, lineIdx, arriveAt: state.elapsedMs + T.pendingArrivalMs });
    return true;
  }
  if (state.activeInterruption?.defId === def.id || I.queue.some((q) => q.defId === def.id)) return false;
  // priority (e.g. Monseñor when stability is low) jumps to the front and never finds the queue full.
  const first = force || def.priority;
  if (!first && I.queue.length >= T.queueMax) return false;
  const entry = { uid: state.nextIds.interruption++, defId: def.id, line, image, lineIdx };
  if (first) I.queue.unshift(entry);
  else I.queue.push(entry);
  return true;
}

export function evaluateTriggers(state, content) {
  if (state.status !== 'running') return;
  const st = stage(state, content);
  const I = state.interruptions;
  for (const def of defsOf(content)) {
    if ((def.minStage || 0) > state.difficulty.stageIndex) continue;
    if ((def.minElapsedMs || 0) > state.elapsedMs) continue;
    if (def.folklore && !st.folklore) continue;
    if ((I.cooldownUntil[def.id] || 0) > state.elapsedMs) continue;
    if (!triggered(state, content, def, st.interruptionPressure)) continue;
    fireInterruption(state, content, def);
  }
}

export function openInterruption(state, content, entry) {
  const def = content.idx.interruptions[entry.defId];
  const ch = content.idx.characters[def.characterId];
  const lock = Array.isArray(def.lockMs) ? randInt(state, def.lockMs[0], def.lockMs[1]) : def.lockMs || 0;
  const timeout = Math.max(def.timeoutMs ?? lock, lock);
  state.activeInterruption = { uid: entry.uid, defId: def.id, line: entry.line, image: entry.image || null, lineIdx: entry.lineIdx ?? null, startedAt: state.elapsedMs, elapsedMs: 0, lockMs: lock, timeoutMs: timeout };
  state.stats.interruptions++;
  if (def.countsAsMeeting) state.stats.meetings++;
  addLog(state, content, 'interruption', { name: ch.name, line: entry.line }, 'notice');
  applyEffects(state, content, def.onStart);
  emit(state, 'interruption_start', { defId: def.id });
}

function finishActive(state, content, choiceId, auto) {
  const a = state.activeInterruption;
  const def = content.idx.interruptions[a.defId];
  const choice = choicesFor(content, a).find((c) => c.id === choiceId);
  state.activeInterruption = null;
  state.interruptions.lastBlockingEndedAt = state.elapsedMs;
  if (choice) {
    addLog(state, content, auto ? 'auto_choice' : 'choice', { choice: choice.label }, 'notice');
    note(state, 'choice', { def: def.id, choice: choice.id, auto: !!auto });
    applyEffects(state, content, choice.effects, def.title);
  }
  emit(state, 'interruption_end', { defId: def.id, choiceId: choice?.id ?? null, choiceLabel: choice?.label ?? null, auto });
}

export function chooseInterruption(state, content, choiceId) {
  const a = state.activeInterruption;
  if (!a) return fail('no_interruption');
  if (a.elapsedMs < a.lockMs || a.holding) return fail('not_ready');
  const choice = choicesFor(content, a).find((c) => c.id === choiceId);
  if (!choice) return fail('invalid_command');
  // A choice with holdMs keeps the modal (and the input block) open that long before it takes effect.
  if (choice.holdMs > 0) {
    a.holding = { choiceId, until: a.elapsedMs + choice.holdMs, holdMs: choice.holdMs };
    return ok();
  }
  finishActive(state, content, choiceId, false);
  return ok();
}

export function openPending(state, content, uid) {
  const I = state.interruptions;
  const idx = I.pending.findIndex((p) => p.uid === uid);
  if (idx < 0) return fail('pending_gone');
  const [entry] = I.pending.splice(idx, 1);
  openInterruption(state, content, entry);
  return ok();
}

export function updateInterruptions(state, content, dt) {
  if (state.status !== 'running') return;
  const T = tuning(content).interruptions;
  const I = state.interruptions;
  const a = state.activeInterruption;
  if (a) {
    a.elapsedMs += dt;
    if (a.holding) { if (a.elapsedMs >= a.holding.until) finishActive(state, content, a.holding.choiceId, false); }
    else if (a.elapsedMs >= a.timeoutMs) finishActive(state, content, content.idx.interruptions[a.defId].defaultChoice ?? null, true);
  }
  // Incoming messages arrive after their countdown; pending ones never expire on their own.
  while (I.incoming.length && state.elapsedMs >= I.incoming[0].arriveAt) {
    const { arriveAt, ...entry } = I.incoming.shift();
    I.pending.push({ ...entry, receivedAt: arriveAt });
    const def = content.idx.interruptions[entry.defId];
    addLog(state, content, 'pending_new', { title: def.title }, 'notice');
    // A pending message may carry consequences that happen when it lands (e.g. Massivo Bro's outage).
    applyEffects(state, content, def.effects, def.title);
    emit(state, 'pending', { defId: entry.defId });
  }
  if (!state.activeInterruption && I.queue.length && state.elapsedMs - I.lastBlockingEndedAt >= T.minGapMs) {
    openInterruption(state, content, I.queue.shift());
  }
}

function scopeSectors(state, content, scope) {
  const ids = state.sectorOrder;
  switch (scope) {
    case 'flooded': return ids.filter((id) => state.sectors[id].flooded);
    case 'stressed': return ids.filter((id) => state.sectors[id].discontent >= tuning(content).discontent.stressThreshold);
    case 'random': { const id = pick(state, ids); return id ? [id] : []; }
    default: return ids;
  }
}

export function applyEffects(state, content, effects, cause = '') {
  for (const e of effects || []) {
    switch (e.type) {
      case 'chance':
        if (chance(state, e.p)) applyEffects(state, content, e.effects, cause);
        else if (e.elseLog) addLog(state, content, e.elseLog, {}, 'notice');
        break;
      case 'reserveUnits': {
        const type = e.resource === 'random' ? pick(state, content.resources.resources.map((r) => r.id)) : e.resource;
        reserveUnits(state, content, type, e.count, e.durationMs, e.by);
        break;
      }
      case 'addUnits': addTemporaryUnits(state, content, e.resource, e.count, e.durationMs); break;
      case 'discontent': {
        const hit = [];
        for (const id of scopeSectors(state, content, e.scope)) {
          const s = state.sectors[id];
          const before = s.discontent;
          s.discontent = clamp(s.discontent + e.amount, 0, 100);
          if (s.discontent > before) hit.push(id);
        }
        // Sudden rises are shown on the map, so a cell never turns red "for no reason".
        if (hit.length) emit(state, 'discontent_spike', { sectorIds: hit, amount: e.amount, reason: cause });
        break;
      }
      case 'stability': state.stability = clamp(state.stability + e.amount, 0, 100); break;
      case 'shelterSupplies': for (const sh of state.shelters) sh.supplies = Math.min(100, sh.supplies + e.amount); break;
      case 'shelterCapacity': {
        // scope "all": every shelter; otherwise only the one with the least room left.
        const tightest = [...state.shelters].sort((a, b) => (a.capacity - a.occupancy - a.reserved) - (b.capacity - b.occupancy - b.reserved))[0];
        for (const sh of e.scope === 'all' ? state.shelters : [tightest]) {
          sh.capacity += e.amount;
          addLog(state, content, 'shelter_capacity', { shelter: sh.label, amount: e.amount }, 'good');
        }
        break;
      }
      case 'extendDeadlines':
        for (const inc of state.incidents) if (inc.status === 'open' && e.templates.includes(inc.templateId) && inc.deadlineMs != null) inc.deadlineMs += e.ms;
        break;
      case 'communique':
        state.communiques = Math.min(tuning(content).communique.max, state.communiques + e.count);
        addLog(state, content, 'communique_gained', {}, 'good');
        break;
      case 'logLine': addLog(state, content, e.key, {}, e.tone || 'good'); break;
      case 'spawnIncident': {
        const sid = e.sector === 'random' ? pick(state, state.sectorOrder.filter((id) => !state.sectors[id].flooded)) : e.sector;
        if (sid) spawnIncident(state, content, e.template, sid, { ignoreCap: true, cause: 'event' });
        break;
      }
      case 'forecast': {
        const truth = state.storm.active || state.storm.nextStormAt - state.elapsedMs <= e.horizonMs;
        const said = chance(state, e.accuracy) ? truth : !truth;
        addLog(state, content, said ? 'forecast_storm' : 'forecast_clear', {}, 'notice');
        break;
      }
      case 'log': addLog(state, content, e.key, {}, e.tone || 'notice'); break;
      default: break;
    }
  }
}
