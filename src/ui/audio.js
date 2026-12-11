// Tiny synthesized sound effects (WebAudio, no audio files yet). The context is
// only created after a user gesture; sounds are throttled to avoid overload.
import { load, save } from './storage.js';

const SOUNDS = {
  dispatch: [[520, 0.06, 'square', 0.05], [780, 0.06, 'square', 0.05]],
  resolve: [[660, 0.08, 'triangle', 0.08], [990, 0.12, 'triangle', 0.08]],
  fail: [[220, 0.2, 'sawtooth', 0.06], [160, 0.25, 'sawtooth', 0.06]],
  alert: [[880, 0.05, 'square', 0.04]],
  reject: [[180, 0.08, 'square', 0.05]],
  modal: [[440, 0.08, 'sine', 0.08], [554, 0.08, 'sine', 0.08], [659, 0.12, 'sine', 0.08]],
  tomato: [[120, 0.12, 'triangle', 0.1]],
  storm: [[90, 0.5, 'sawtooth', 0.04]],
  gameover: [[392, 0.2, 'triangle', 0.08], [330, 0.2, 'triangle', 0.08], [262, 0.4, 'triangle', 0.08]],
};

export function createAudio() {
  let ctx = null;
  let muted = load('muted', false) === true;
  const last = {};
  return {
    get muted() { return muted; },
    unlock() {
      if (ctx) return;
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) ctx = new AC();
      } catch { ctx = null; }
    },
    toggleMute() { muted = !muted; save('muted', muted); return muted; },
    play(name) {
      if (muted || !ctx || !SOUNDS[name]) return;
      const now = performance.now();
      if (last[name] && now - last[name] < 150) return;
      last[name] = now;
      try {
        if (ctx.state === 'suspended') ctx.resume();
        let t = ctx.currentTime;
        for (const [freq, dur, type, vol] of SOUNDS[name]) {
          const o = ctx.createOscillator();
          const g = ctx.createGain();
          o.type = type;
          o.frequency.value = freq;
          g.gain.setValueAtTime(vol, t);
          g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
          o.connect(g).connect(ctx.destination);
          o.start(t);
          o.stop(t + dur + 0.02);
          t += dur * 0.8;
        }
      } catch { /* audio is optional */ }
    },
  };
}
