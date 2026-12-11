// Seeded RNG (mulberry32). The generator state lives in `state.rng` so a game
// snapshot fully determines its future. Never use Math.random in the engine.

export function normalizeSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) return (seed >>> 0) || 1;
  const str = String(seed ?? '1');
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return (h >>> 0) || 1;
}

export function rand(state) {
  let t = (state.rng.s = (state.rng.s + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export const randInt = (state, min, max) => min + Math.floor(rand(state) * (max - min + 1));
export const randRange = (state, [min, max]) => min + rand(state) * (max - min);
export const chance = (state, p) => rand(state) < p;
export const pick = (state, arr) => (arr.length ? arr[Math.floor(rand(state) * arr.length)] : undefined);

export function weightedPick(state, items, weightOf) {
  let total = 0;
  for (const it of items) total += Math.max(0, weightOf(it));
  if (total <= 0) return undefined;
  let r = rand(state) * total;
  for (const it of items) {
    r -= Math.max(0, weightOf(it));
    if (r < 0) return it;
  }
  return items[items.length - 1];
}
