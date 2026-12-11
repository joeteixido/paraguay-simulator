// Single entry point for every player command. The interruption invariant is
// enforced HERE, centrally: while a blocking interruption is active (or the
// game is over) every operational command is rejected. Only modal actions pass.
import { fail } from './state.js';
import { dispatch, dispatchToSector, recall } from './resources.js';
import { evacuate, evacuateToSector } from './evacuation.js';
import { useCommunique } from './city.js';
import { chooseInterruption, openPending, fireInterruption, openInterruption } from './interruptions.js';
import { spawnIncident } from './incidents.js';
import { startStorm, updateFloodZones } from './river.js';
import { gameOver } from './city.js';
import { addLog, clamp } from './state.js';
import { pick } from './rng.js';

export const OPERATIONAL_COMMANDS = ['dispatch', 'dispatchToSector', 'recall', 'evacuate', 'evacuateToSector', 'communique', 'openPending'];
const OPERATIONAL = new Set(OPERATIONAL_COMMANDS);

export const canOperate = (state) => state.status === 'running' && !state.activeInterruption;

export function runCommand(state, content, cmd) {
  if (!cmd || typeof cmd.type !== 'string') return fail('invalid_command');
  if (OPERATIONAL.has(cmd.type)) {
    if (state.status !== 'running') return fail('game_over');
    if (state.activeInterruption) return fail('blocked');
  }
  const r = execute(state, content, cmd);
  // Remember the last real action: passive service points only count while the player is playing.
  if (r.ok && (OPERATIONAL.has(cmd.type) || cmd.type === 'chooseInterruption')) state.lastActionAt = state.elapsedMs;
  return r;
}

function execute(state, content, cmd) {
  switch (cmd.type) {
    case 'dispatch': return dispatch(state, content, cmd.unitType, cmd.incidentId);
    case 'dispatchToSector': return dispatchToSector(state, content, cmd.unitType, cmd.sectorId);
    case 'recall': return recall(state, content, cmd.incidentId);
    case 'evacuate': return evacuate(state, content, cmd.groupId, cmd.shelterId);
    case 'evacuateToSector': return evacuateToSector(state, content, cmd.groupId, cmd.sectorId);
    case 'communique': return useCommunique(state, content, cmd.sectorId);
    case 'openPending': return openPending(state, content, cmd.uid);
    case 'chooseInterruption':
      if (state.status !== 'running') return fail('game_over');
      return chooseInterruption(state, content, cmd.choiceId);
    default:
      if (cmd.type.startsWith('debug')) return state.debug ? runDebug(state, content, cmd) : fail('debug_disabled');
      return fail('unknown_command');
  }
}

function runDebug(state, content, cmd) {
  state.debugUsed = true;
  const note = (what) => addLog(state, content, 'debug', { what }, 'notice');
  switch (cmd.type) {
    case 'debugSpawn': {
      const sid = cmd.sectorId || pick(state, state.sectorOrder.filter((id) => !state.sectors[id].flooded));
      const inc = spawnIncident(state, content, cmd.templateId, sid, { ignoreCap: true, cause: 'debug' });
      return inc ? { ok: true, incidentId: inc.id } : fail('invalid_target');
    }
    case 'debugInterrupt': {
      const def = content.idx.interruptions[cmd.defId];
      if (!def) return fail('invalid_command');
      fireInterruption(state, content, def, { force: true });
      if (def.mode !== 'log_only' && !state.activeInterruption) openInterruption(state, content, state.interruptions.queue.shift());
      note(`interrupción ${def.id}`);
      return { ok: true };
    }
    case 'debugStorm': if (!state.storm.active) startStorm(state, content); return { ok: true };
    case 'debugRiver':
      state.riverLevel = clamp(state.riverLevel + (cmd.delta || 0), 0, 100);
      updateFloodZones(state, content);
      note(`río ${state.riverLevel.toFixed(0)}`);
      return { ok: true };
    case 'debugStability':
      state.stability = clamp(state.stability + (cmd.delta || 0), 0, 100);
      return { ok: true };
    case 'debugEnd': {
      // Ends the game right now (to check the final screen). Optional rank: jumps the score to it.
      const rank = cmd.rankId && content.results.ranks.find((r) => r.id === cmd.rankId);
      if (cmd.rankId && !rank) return fail('invalid_command');
      if (rank) state.score = rank.minScore;
      note(`fin de partida${rank ? ` (${rank.title})` : ''}`);
      gameOver(state, content);
      return { ok: true };
    }
    default: return fail('unknown_command');
  }
}
