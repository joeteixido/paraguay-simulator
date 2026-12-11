// Fixed-step simulation. step() is pure engine code (no DOM) and is driven
// identically by the browser clock and by the tests.
import { createState, addLog, tuning } from './state.js';
import { updateDifficulty } from './difficulty.js';
import { updateRiver, scheduleNextStorm, startStorm } from './river.js';
import { updateSpawning, updateIncidents, spawnRandomIncident, spawnStressIncidents } from './incidents.js';
import { updateUnits } from './resources.js';
import { updateEvacuation } from './evacuation.js';
import { computeServices, updateDiscontent, updateInspections, updateStability } from './city.js';
import { updateScoring } from './scoring.js';
import { updateInterruptions, evaluateTriggers } from './interruptions.js';

export function newGame(content, opts = {}) {
  const state = createState(content, opts);
  addLog(state, content, 'start', {}, 'stage');
  // The game opens in the middle of a storm (rain + lightning); the next one is scheduled when it ends.
  const opening = tuning(content).storm.openingMs;
  if (opening) startStorm(state, content, opening);
  else scheduleNextStorm(state, content);
  for (let i = 0; i < tuning(content).initialIncidents; i++) spawnRandomIncident(state, content);
  return state;
}

function perSecond(state, content) {
  spawnStressIncidents(state, content);
  evaluateTriggers(state, content);
  state.signals.length = 0;
}

export function step(state, content, dt = tuning(content).tickMs) {
  if (state.status !== 'running') return;
  state.elapsedMs += dt;
  state.tick++;
  updateDifficulty(state, content);
  updateRiver(state, content, dt);
  updateSpawning(state, content);
  updateUnits(state, content, dt);
  updateIncidents(state, content, dt);
  updateEvacuation(state, content, dt);
  computeServices(state, content, dt);
  updateDiscontent(state, content, dt);
  updateInspections(state, content);
  state.secondAccumMs += dt;
  while (state.secondAccumMs >= 1000) {
    state.secondAccumMs -= 1000;
    perSecond(state, content);
  }
  updateScoring(state, content, dt);
  updateInterruptions(state, content, dt);
  updateStability(state, content, dt);
}

export function runFor(state, content, ms) {
  const dt = tuning(content).tickMs;
  for (let t = 0; t < ms && state.status === 'running'; t += dt) step(state, content, dt);
}

// Stable snapshot for determinism checks (excludes transient UI event queue).
export function snapshot(state) {
  const { events, ...rest } = state;
  return JSON.stringify(rest);
}
