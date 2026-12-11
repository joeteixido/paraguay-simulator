// Sound effects. Each sound id in src/data/sounds.json may point to an audio file;
// while a file is missing (path null or failed to load) the synthesized beep with
// the same id plays instead, if there is one. The WebAudio context is only created
// after a user gesture; one-shot sounds are throttled to avoid overload.
import { load, save } from './storage.js';
import { assetUrl } from '../engine/content.js';

const SYNTH = {
  dispatch: [[520, 0.06, 'square', 0.05], [780, 0.06, 'square', 0.05]],
  resolve: [[660, 0.08, 'triangle', 0.08], [990, 0.12, 'triangle', 0.08]],
  fail: [[220, 0.2, 'sawtooth', 0.06], [160, 0.25, 'sawtooth', 0.06]],
  stranded: [[220, 0.2, 'sawtooth', 0.06], [160, 0.25, 'sawtooth', 0.06]],
  alert: [[880, 0.05, 'square', 0.04]],
  reject: [[180, 0.08, 'square', 0.05]],
  message: [[988, 0.06, 'sine', 0.07], [1319, 0.09, 'sine', 0.07]],
  modal: [[440, 0.08, 'sine', 0.08], [554, 0.08, 'sine', 0.08], [659, 0.12, 'sine', 0.08]],
  tomato: [[120, 0.12, 'triangle', 0.1]],
  storm: [[90, 0.5, 'sawtooth', 0.04]],
  gameover: [[392, 0.2, 'triangle', 0.08], [330, 0.2, 'triangle', 0.08], [262, 0.4, 'triangle', 0.08]],
};

export function createAudio(content) {
  const S = content?.sounds || { sounds: [], characters: {}, incidents: {} };
  const defs = Object.fromEntries((S.sounds || []).map((s) => [s.id, s]));
  let ctx = null;
  let master = null;
  let muted = load('muted', false) === true;
  const last = {};
  const buffers = {};
  const loops = new Set();
  const pending = [];

  function preload() {
    for (const d of Object.values(defs)) {
      if (!d.path || buffers[d.id] !== undefined) continue;
      buffers[d.id] = null; // loading
      pending.push(fetch(assetUrl(content, d.path))
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
        .then((b) => ctx.decodeAudioData(b))
        .then((buf) => { buffers[d.id] = buf; })
        .catch(() => { buffers[d.id] = false; })); // missing file: fall back to the beep
    }
  }

  function synth(name) {
    let t = ctx.currentTime;
    for (const [freq, dur, type, vol] of SYNTH[name]) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.value = freq;
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(master);
      o.start(t);
      o.stop(t + dur + 0.02);
      t += dur * 0.8;
    }
  }

  // Plays a sound id. Returns a handle with stop() for loops, or null.
  function play(name, { loop = false } = {}) {
    if (muted || !ctx || !name) return null;
    const now = performance.now();
    if (!loop) {
      if (last[name] && now - last[name] < 150) return null;
      last[name] = now;
    }
    try {
      if (ctx.state === 'suspended') ctx.resume();
      const buf = buffers[name];
      if (buf) {
        const src = ctx.createBufferSource();
        const g = ctx.createGain();
        src.buffer = buf;
        src.loop = loop;
        g.gain.value = defs[name]?.volume ?? 1;
        src.connect(g).connect(master);
        src.start();
        if (!loop) return null;
        const h = { stop() { try { g.gain.setTargetAtTime(0, ctx.currentTime, 0.15); src.stop(ctx.currentTime + 0.6); } catch { /* already stopped */ } loops.delete(h); } };
        loops.add(h);
        return h;
      }
      if (SYNTH[name]) synth(name);
    } catch { /* audio is optional */ }
    return null;
  }

  const stopLoops = () => { for (const h of [...loops]) h.stop(); };

  return {
    get muted() { return muted; },
    unlock() {
      if (ctx) return;
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = S.masterVolume ?? 1;
        master.connect(ctx.destination);
        preload();
      } catch { ctx = null; }
    },
    toggleMute() { muted = !muted; save('muted', muted); if (muted) stopLoops(); return muted; },
    play,
    stopLoops,
    // Resolves when every sound file has loaded (or failed and fallen back).
    ready: () => Promise.all(pending),
    // Sound for a character's message, or the generic one. Loops return a handle.
    character(characterId, fallback) {
      const c = S.characters?.[characterId];
      if (!c) return play(fallback);
      const d = defs[c.sound];
      // Until the character's own file exists, use the generic sound.
      if (!d?.path || buffers[c.sound] === false) return play(fallback);
      return play(c.sound, { loop: !!c.loopWhileOpen });
    },
    incident(templateId) {
      const id = S.incidents?.[templateId];
      if (id && defs[id]?.path && buffers[id] !== false) play(id);
    },
  };
}
