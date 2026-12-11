// Simple greedy player used for balancing and soft-lock checks. It only uses
// the public command API, so it is subject to the same interruption gate.
import { runCommand, canOperate } from '../src/engine/commands.js';
import { step } from '../src/engine/sim.js';

export function botAct(state, content, { skill = 1 } = {}) {
  const a = state.activeInterruption;
  if (a) {
    const def = content.idx.interruptions[a.defId];
    if (def.choices?.length && a.elapsedMs >= a.lockMs) runCommand(state, content, { type: 'chooseInterruption', choiceId: def.choices[0].id });
    return;
  }
  if (!canOperate(state)) return;
  if (state.interruptions.pending.length) runCommand(state, content, { type: 'openPending', uid: state.interruptions.pending[0].uid });
  if (state.activeInterruption) return;
  const open = state.incidents
    .filter((i) => i.status === 'open')
    .sort((x, y) => y.severity - x.severity || y.ageMs - x.ageMs);
  // One drag/tap action per reaction ≈ realistic human throughput.
  let budget = 1;
  void skill;
  for (const inc of open) {
    for (const slot of inc.slots) {
      if (slot.unitId || budget <= 0) continue;
      for (const type of slot.types) {
        if (runCommand(state, content, { type: 'dispatch', unitType: type, incidentId: inc.id }).ok) { budget--; break; }
      }
    }
  }
  for (const g of state.evacuationGroups.filter((x) => x.status === 'waiting').slice(0, Math.max(0, budget + 1))) {
    const sh = [...state.shelters].sort((p, q) => (q.capacity - q.occupancy - q.reserved) - (p.capacity - p.occupancy - p.reserved))[0];
    runCommand(state, content, { type: 'evacuate', groupId: g.id, shelterId: sh.id });
  }
  if (state.communiques > 0) {
    const hot = [...state.sectorOrder].sort((p, q) => state.sectors[q].discontent - state.sectors[p].discontent)[0];
    if (state.sectors[hot].discontent > 60) runCommand(state, content, { type: 'communique', sectorId: hot });
  }
}

// Plays until game over or maxMs. The bot "thinks" every reactionMs.
export function playSession(state, content, { maxMs = 600000, reactionMs = 1000, skill = 1, idle = false, onTick } = {}) {
  const dt = content.difficulty.tuning.tickMs;
  let sinceAct = 0;
  while (state.status === 'running' && state.elapsedMs < maxMs) {
    step(state, content, dt);
    state.events.length = 0;
    if (onTick) onTick(state);
    sinceAct += dt;
    if (!idle && sinceAct >= reactionMs) { sinceAct = 0; botAct(state, content, { skill }); }
    else if (idle && state.activeInterruption) botAct(state, content);
  }
  return state;
}
