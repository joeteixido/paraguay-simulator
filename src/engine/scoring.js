import { tuning } from './state.js';

export function addScore(state, points) {
  state.score += Math.round(points);
}

// Passive points for sustained service availability.
export function updateScoring(state, content, dt) {
  const S = tuning(content).scoring;
  state.serviceAccumMs += dt;
  while (state.serviceAccumMs >= S.serviceIntervalMs) {
    state.serviceAccumMs -= S.serviceIntervalMs;
    // No points for an untouched city: only while the player acted recently.
    if (state.elapsedMs - (state.lastActionAt ?? -Infinity) > (S.activeWindowMs ?? Infinity)) continue;
    let healthy = 0;
    for (const id of state.sectorOrder) {
      const sv = state.sectors[id].services;
      if (sv.electricity && sv.water && sv.telecom && sv.access) healthy++;
    }
    addScore(state, healthy * S.servicePerHealthySector);
  }
}

export function rankFor(results, score) {
  let rank = results.ranks[0];
  for (const r of results.ranks) if (score >= r.minScore) rank = r;
  return rank;
}

export function rankMessage(rank, seed, score) {
  return rank.messages[(seed + score) % rank.messages.length];
}

export function summarize(state, content) {
  const rank = rankFor(content.results, state.score);
  return {
    score: state.score,
    timeMs: state.elapsedMs,
    rank,
    message: rankMessage(rank, state.seed, state.score),
    stats: { ...state.stats },
    seed: state.seed,
    stageIndex: state.difficulty.stageIndex,
    journal: state.journal.slice(),
    debug: state.debug || state.debugUsed,
  };
}
