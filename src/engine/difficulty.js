import { addLog, emit } from './state.js';

// `escalationPace` < 1 stretches the stage schedule (0.7 = stages arrive 30% slower).
export function stageIndexAt(content, ms) {
  const stages = content.difficulty.stages;
  const paced = ms * (content.difficulty.tuning.escalationPace ?? 1);
  let idx = 0;
  for (let i = 0; i < stages.length; i++) if (paced >= stages[i].fromMs) idx = i;
  return idx;
}

export const stage = (state, content) => content.difficulty.stages[state.difficulty.stageIndex];

// Overtime: minutes of game time spent in the final stage. Keeps tightening so every session ends.
export function overtimeMinutes(state, content) {
  const stages = content.difficulty.stages;
  if (state.difficulty.stageIndex < stages.length - 1) return 0;
  const startMs = stages[stages.length - 1].fromMs / (content.difficulty.tuning.escalationPace ?? 1);
  return Math.max(0, state.elapsedMs - startMs) / 60000;
}

export function updateDifficulty(state, content) {
  const idx = stageIndexAt(content, state.elapsedMs);
  if (idx !== state.difficulty.stageIndex) {
    state.difficulty.stageIndex = idx;
    const st = stage(state, content);
    addLog(state, content, 'stage', { stage: st.label }, 'stage');
    emit(state, 'stage', { stageId: st.id });
  }
}
