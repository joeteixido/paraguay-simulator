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

export function updateDifficulty(state, content) {
  const idx = stageIndexAt(content, state.elapsedMs);
  if (idx !== state.difficulty.stageIndex) {
    state.difficulty.stageIndex = idx;
    const st = stage(state, content);
    addLog(state, content, 'stage', { stage: st.label }, 'stage');
    emit(state, 'stage', { stageId: st.id });
  }
}
