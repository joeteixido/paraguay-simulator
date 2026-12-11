import { addLog, emit } from './state.js';

export function stageIndexAt(content, ms) {
  const stages = content.difficulty.stages;
  let idx = 0;
  for (let i = 0; i < stages.length; i++) if (ms >= stages[i].fromMs) idx = i;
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
