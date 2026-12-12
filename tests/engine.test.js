import { test, assert, eq } from './harness.js';
import { loadContent, validateContent } from '../src/engine/content.js';
import { newGame, step, runFor, snapshot } from '../src/engine/sim.js';
import { runCommand, canOperate, OPERATIONAL_COMMANDS } from '../src/engine/commands.js';
import { spawnIncident, spawnRandomIncident, sectorBusy } from '../src/engine/incidents.js';
import { rankFor, summarize } from '../src/engine/scoring.js';
import { playSession, botAct } from './bot.js';
import { createClock } from '../src/engine/clock.js';
import { overtimeMinutes } from '../src/engine/difficulty.js';
import { fireInterruption, evaluateTriggers } from '../src/engine/interruptions.js';

import * as INT from '../src/engine/interruptions.js';
const content = await loadContent();
const TICK = content.difficulty.tuning.tickMs;

// A clean, quiet game: no random spawns/storms/interruptions unless a test adds them.
function quietGame(seed = 7) {
  const s = newGame(content, { seed });
  s.incidents = [];
  s.nextSpawnAt = Infinity;
  s.storm.nextStormAt = Infinity;
  Object.assign(s.storm, { active: false, intensity: 0, recedeUntil: 0 });
  s.communiqueRechargeAt = Infinity;
  for (const d of content.interruptions.interruptions) s.interruptions.cooldownUntil[d.id] = Infinity;
  return s;
}
const ticks = (s, ms) => { for (let t = 0; t < ms; t += TICK) step(s, content, TICK); };
const avail = (s, type) => s.units.filter((u) => u.type === type && u.state === 'available').length;

function resolveWith(s, templateId, sectorId, types) {
  const inc = spawnIncident(s, content, templateId, sectorId, { ignoreCap: true });
  assert(inc, `spawn ${templateId}`);
  for (const t of types) {
    const r = runCommand(s, content, { type: 'dispatch', unitType: t, incidentId: inc.id });
    assert(r.ok, `dispatch ${t} to ${templateId}: ${r.reason}`);
  }
  const before = s.score;
  ticks(s, 40000);
  assert(!s.incidents.some((i) => i.id === inc.id), `${templateId} should be resolved`);
  assert(s.score > before, 'score increases');
  return inc;
}

test('content: JSON validates (ids, required units, assets, ranks)', () => {
  const errors = validateContent(content);
  assert(errors.length === 0, errors.join('; '));
});

test('content: asset manifest paths resolve over HTTP', async () => {
  const paths = [...content.assets.assets, ...content.sounds.sounds].filter((a) => a.path).map((a) => a.path);
  for (const p of paths) {
    const r = await fetch(new URL(`../${p}`, location.href));
    assert(r.ok, `missing asset ${p}`);
  }
  return `${paths.length} file assets checked; others use placeholder glyphs`;
});

test('grid: 30 playable cells on 7x6, flood zones only on lowland cells, shelters dry', () => {
  const s = newGame(content, { seed: 1 });
  eq(s.sectorOrder.length, 30, 'playable cells');
  for (const z of content.sectors.floodZones) for (const id of z.sectors) assert(s.sectors[id].tags.includes('lowland'), `${id} lowland`);
  for (const sh of content.sectors.shelters) assert(!s.sectors[sh.sectorId].zoneId, `${sh.id} not in flood zone`);
});

test('determinism: same seed + same commands => identical state; other seed differs', () => {
  const play = (seed) => { const s = newGame(content, { seed }); playSession(s, content, { maxMs: 150000 }); return snapshot(s); };
  const a = play(12345);
  const b = play(12345);
  const c = play(999);
  eq(a.length, b.length, 'snapshot length');
  assert(a === b, 'same seed must reproduce exactly');
  assert(a !== c, 'different seed should differ');
});

test('restart: a new game with the same seed starts from an identical clean state', () => {
  const s1 = newGame(content, { seed: 42 });
  const fresh = snapshot(s1);
  playSession(s1, content, { maxMs: 60000 });
  const s2 = newGame(content, { seed: 42 });
  eq(snapshot(s2), fresh, 'restart snapshot');
  eq(s2.score, 0);
  assert(s2.units.every((u) => u.state === 'available'), 'all units available after restart');
});

test('resolution: tree (army), outage (ande), fire (bomberos), accident (ambulancia), water (essap)', () => {
  const s = quietGame();
  resolveWith(s, 'fallen_tree', 'centro', ['army']);
  resolveWith(s, 'outage', 'luque', ['ande']);
  resolveWith(s, 'fire', 'san_lorenzo', ['fire']);
  resolveWith(s, 'accident', 'fdm', ['medical']);
  resolveWith(s, 'water_outage', 'lambare', ['essap']);
  eq(s.stats.resolved, 5, 'resolved count');
  ticks(s, 30000);
  assert(s.units.every((u) => u.state === 'available'), 'every unit returned to base');
});

test('multi-unit: live cable needs ANDE + Bomberos; partial assignment does not progress; recall releases', () => {
  const s = quietGame();
  const inc = spawnIncident(s, content, 'live_cable', 'mercado4', { ignoreCap: true });
  assert(runCommand(s, content, { type: 'dispatch', unitType: 'ande', incidentId: inc.id }).ok);
  ticks(s, 15000);
  eq(inc.workDoneMs, 0, 'no work with only one of two units');
  const r = runCommand(s, content, { type: 'recall', incidentId: inc.id });
  assert(r.ok, 'recall ok');
  ticks(s, 15000);
  eq(avail(s, 'ande'), 4, 'ANDE back');
  assert(runCommand(s, content, { type: 'dispatch', unitType: 'ande', incidentId: inc.id }).ok);
  assert(runCommand(s, content, { type: 'dispatch', unitType: 'fire', incidentId: inc.id }).ok);
  ticks(s, 30000);
  assert(!s.incidents.includes(inc) && s.stats.resolved === 1, 'resolved with both units');
});

test('no double dispatch: filled slot rejects, exhausted fleet rejects, units never in two places', () => {
  const s = quietGame();
  const a = spawnIncident(s, content, 'fire', 'centro', { ignoreCap: true });
  const b = spawnIncident(s, content, 'fire', 'recoleta', { ignoreCap: true });
  const c = spawnIncident(s, content, 'fire', 'luque', { ignoreCap: true });
  assert(runCommand(s, content, { type: 'dispatch', unitType: 'fire', incidentId: a.id }).ok);
  eq(runCommand(s, content, { type: 'dispatch', unitType: 'fire', incidentId: a.id }).reason, 'not_needed', 'same slot twice');
  assert(runCommand(s, content, { type: 'dispatch', unitType: 'fire', incidentId: b.id }).ok);
  eq(runCommand(s, content, { type: 'dispatch', unitType: 'fire', incidentId: c.id }).reason, 'no_units', 'fleet exhausted');
  const ids = [a, b, c].flatMap((i) => i.slots.map((x) => x.unitId)).filter(Boolean);
  eq(new Set(ids).size, ids.length, 'unique unit ids across slots');
});

test('invalid drop: wrong resource / empty sector / masked cell consume nothing', () => {
  const s = quietGame();
  const inc = spawnIncident(s, content, 'fallen_tree', 'centro', { ignoreCap: true });
  const before = s.units.map((u) => u.state).join();
  eq(runCommand(s, content, { type: 'dispatch', unitType: 'essap', incidentId: inc.id }).reason, 'not_needed');
  eq(runCommand(s, content, { type: 'dispatchToSector', unitType: 'ande', sectorId: 'nemby' }).reason, 'nothing_here');
  eq(runCommand(s, content, { type: 'dispatchToSector', unitType: 'ande', sectorId: 'nope' }).reason, 'invalid_target');
  eq(runCommand(s, content, { type: 'dispatch', unitType: 'tanks', incidentId: inc.id }).reason, 'unknown_type');
  eq(s.units.map((u) => u.state).join(), before, 'unit states unchanged');
});

test('INTERRUPTION INVARIANT: sim keeps running, every operational command rejected, controls restored', () => {
  const s = quietGame();
  s.debug = true;
  s.storm.nextStormAt = 0; // storm burst during the modal
  s.nextSpawnAt = 0; // spawns during the modal
  const tree = spawnIncident(s, content, 'fallen_tree', 'centro', { ignoreCap: true });
  assert(runCommand(s, content, { type: 'dispatch', unitType: 'army', incidentId: tree.id }).ok);
  const unit = s.units.find((u) => u.state === 'en_route');
  const remainingBefore = unit.remainingMs;
  const g = { id: 999, sectorId: 'banado_sur', zoneId: 'zone_banado_sur', size: 10, status: 'waiting', waitMs: 0, deadlineMs: 1e9, x: 300, y: 600, shelterId: null, unitId: null, returnAt: null };
  s.evacuationGroups.push(g);
  s.interruptions.pending.push({ uid: 777, defId: 'communique', line: 'x', expiresAt: 1e9 });
  s.communiques = 2;
  // A long meeting: lock 6s, no choices.
  const def = content.idx.interruptions.council_session;
  assert(runCommand(s, content, { type: 'debugInterrupt', defId: 'sole_flood' }).ok);
  assert(s.activeInterruption, 'modal active');
  const t0 = s.elapsedMs;
  const river0 = s.riverLevel;
  const incidents0 = s.nextIds.incident;
  const cmds = {
    dispatch: { unitType: 'ande', incidentId: tree.id },
    dispatchToSector: { unitType: 'army', sectorId: 'centro' },
    recall: { incidentId: tree.id },
    evacuate: { groupId: 999, shelterId: 'shelter_mra' },
    evacuateToSector: { groupId: 999, sectorId: 'sajonia' },
    communique: { sectorId: 'centro' },
    openPending: { uid: 777 },
  };
  eq(Object.keys(cmds).sort().join(), [...OPERATIONAL_COMMANDS].sort().join(), 'all operational commands covered');
  for (let i = 0; i < 10; i++) {
    step(s, content, TICK);
    for (const [type, args] of Object.entries(cmds)) eq(runCommand(s, content, { type, ...args }).reason, 'blocked', `${type} blocked`);
  }
  assert(!canOperate(s));
  eq(s.communiques, 2, 'no communiqué consumed');
  eq(g.status, 'waiting', 'group untouched');
  eq(s.interruptions.pending.length, 1, 'pending untouched');
  assert(s.elapsedMs - t0 === 10 * TICK, 'elapsed time advances during modal');
  assert(unit.remainingMs < remainingBefore, 'en-route unit keeps moving during modal');
  assert(s.storm.active && s.riverLevel > river0, 'storm + river keep rising during modal');
  assert(s.nextIds.incident > incidents0, 'new incidents spawn during modal');
  // Resolve modal → controls restored.
  ticks(s, 1500);
  assert(runCommand(s, content, { type: 'chooseInterruption', choiceId: 'defer' }).ok, 'modal choice allowed');
  assert(canOperate(s), 'controls restored');
  assert(runCommand(s, content, { type: 'communique', sectorId: 'centro' }).ok, 'operational command works again');
  void def;
});

test('interruption: modal auto-resolves within bounded time; only one blocking at a time; meeting lock', () => {
  const s = quietGame();
  s.debug = true;
  runCommand(s, content, { type: 'debugInterrupt', defId: 'council_session' });
  runCommand(s, content, { type: 'debugInterrupt', defId: 'health_call' });
  eq(s.activeInterruption.defId, 'council_session');
  eq(s.interruptions.queue.length, 1, 'second one queued');
  eq(runCommand(s, content, { type: 'chooseInterruption', choiceId: 'x' }).reason, 'not_ready', 'meeting locked');
  ticks(s, 6100);
  assert(!s.activeInterruption || s.activeInterruption.defId !== 'council_session', 'meeting ended by itself');
  eq(s.stats.meetings, 1);
  ticks(s, 30000);
  assert(!s.activeInterruption && s.interruptions.queue.length === 0, 'queue drained, no endless chain');
});

test('game over supersedes an open modal', () => {
  const s = quietGame();
  s.debug = true;
  runCommand(s, content, { type: 'debugInterrupt', defId: 'council_session' });
  s.stability = 0;
  for (const id of s.sectorOrder) s.sectors[id].discontent = 100;
  ticks(s, 4000);
  eq(s.status, 'over');
  eq(s.activeInterruption, null, 'modal cleared');
});

test('flood: only eligible cells flood; invalid shelter rejected; evacuation scores; SEN returns', () => {
  const s = quietGame();
  s.riverLevel = 30; // above Bañado Sur threshold (28) only
  ticks(s, 200);
  const flooded = s.sectorOrder.filter((id) => s.sectors[id].flooded);
  eq(flooded.join(), 'banado_sur', 'only the lowest zone floods');
  const g = s.evacuationGroups.find((x) => x.status === 'waiting');
  assert(g, 'group spawned');
  eq(runCommand(s, content, { type: 'evacuateToSector', groupId: g.id, sectorId: 'villa_morra' }).reason, 'invalid_shelter');
  const fdm = s.shelters.find((x) => x.id === 'shelter_mra');
  fdm.occupancy = fdm.capacity;
  eq(runCommand(s, content, { type: 'evacuate', groupId: g.id, shelterId: 'shelter_mra' }).reason, 'shelter_full');
  fdm.occupancy = 0;
  eq(avail(s, 'sen'), 2, 'no SEN consumed by invalid drops');
  const before = s.score;
  assert(runCommand(s, content, { type: 'evacuate', groupId: g.id, shelterId: 'shelter_lambare' }).ok);
  ticks(s, 40000);
  eq(g.status, 'sheltered');
  assert(s.score >= before + 150, 'evacuation points');
  eq(avail(s, 'sen'), 2, 'SEN returned');
  s.riverLevel = 10;
  s.storm.recedeUntil = 0;
  ticks(s, 20000);
  assert(!s.sectors.banado_sur.flooded, 'water recedes below threshold - hysteresis');
});

test('communiqué lowers discontent but never repairs services', () => {
  const s = quietGame();
  spawnIncident(s, content, 'outage', 'luque', { ignoreCap: true });
  ticks(s, 30000);
  const d0 = s.sectors.luque.discontent;
  assert(d0 > 5, 'discontent rose');
  assert(runCommand(s, content, { type: 'communique', sectorId: 'luque' }).ok);
  eq(s.sectors.luque.discontent, Math.max(0, d0 - 20), 'inspection lowers 20');
  eq(s.sectors.luque.rebound, 0, 'relief does not bounce back');
  ticks(s, 200);
  assert(!s.sectors.luque.services.electricity, 'electricity still down');
  eq(runCommand(s, content, { type: 'communique', sectorId: 'luque' }).reason, 'no_communique', 'consumable');
});

test('cascades are bounded with an idle player (cap, dedupe, depth)', () => {
  const maxDepth = content.difficulty.tuning.maxCascadeDepth;
  let peak = 0;
  for (const seed of [1, 2, 3]) {
    const s = newGame(content, { seed });
    playSession(s, content, {
      idle: true, maxMs: 400000,
      onTick: (st) => {
        const open = st.incidents.filter((i) => i.status === 'open');
        peak = Math.max(peak, open.length);
        for (const i of open) assert(i.depth <= maxDepth, 'cascade depth bounded');
        const keys = open.map((i) => `${i.sectorId}:${i.templateId}`);
        assert(new Set(keys).size === keys.length, 'no duplicate type per sector');
      },
    });
  }
  const maxActive = Math.max(...content.difficulty.stages.map((x) => x.maxActive));
  assert(peak <= maxActive + 30 + 10, `open incidents bounded (peak ${peak})`);
  return `peak simultaneous open incidents (incl. floods/protests/shelters): ${peak}`;
});

test('soft-lock check: bot sessions end, invariants hold every tick, units never stuck', () => {
  const rows = [];
  for (const seed of [11, 22, 33, 44, 55]) {
    const s = newGame(content, { seed });
    playSession(s, content, {
      maxMs: 1800000,
      onTick: (st) => {
        const seen = new Set();
        for (const inc of st.incidents) for (const sl of inc.slots) if (sl.unitId) { assert(!seen.has(sl.unitId), 'unit double-booked'); seen.add(sl.unitId); }
        for (const u of st.units) {
          if (u.state === 'available') assert(!u.target, 'available unit has no target');
          assert(u.remainingMs >= 0 && Number.isFinite(u.x), 'unit state sane');
        }
        for (const sh of st.shelters) assert(sh.occupancy + sh.reserved <= sh.capacity && sh.reserved >= 0, 'shelter capacity respected');
      },
    });
    assert(s.status === 'over', `seed ${seed} session ended`);
    rows.push(`seed ${seed}: ${(s.elapsedMs / 1000).toFixed(0)}s score ${s.score} (${rankFor(content.results, s.score).title}) resolved ${s.stats.resolved} evac ${s.stats.evacuated} meetings ${s.stats.meetings} tomatoes ${s.stats.tomatoes}`);
  }
  return rows.join('\n      ');
});

test('balance: idle player loses clearly faster than an active one', () => {
  const runs = { idle: [], slow: [], medium: [], quick: [] };
  const cfg = { idle: { idle: true }, slow: { reactionMs: 3000 }, medium: { reactionMs: 1800 }, quick: { reactionMs: 1000 } };
  for (const seed of [101, 202, 303, 404, 505, 606]) {
    for (const [k, opts] of Object.entries(cfg)) {
      const s = newGame(content, { seed });
      playSession(s, content, opts);
      runs[k].push({ t: s.elapsedMs / 1000, score: s.score });
    }
  }
  const avg = (x, f) => x.reduce((p, q) => p + f(q), 0) / x.length;
  assert(avg(runs.quick, (r) => r.t) > avg(runs.idle, (r) => r.t) * 1.5, 'active play must matter');
  return Object.entries(runs).map(([k, r]) => `${k.padEnd(6)} avg ${avg(r, (x) => x.t).toFixed(0)}s (min ${Math.min(...r.map((x) => x.t)).toFixed(0)}, max ${Math.max(...r.map((x) => x.t)).toFixed(0)}) score avg ${avg(r, (x) => x.score).toFixed(0)} → ${rankFor(content.results, avg(r, (x) => x.score)).title}`).join('\n      ');
});

test('ranks: every tier reachable and summary is consistent', () => {
  const ids = new Set();
  for (const r of content.results.ranks) {
    ids.add(rankFor(content.results, r.minScore).id);
    ids.add(rankFor(content.results, r.minScore + 1).id);
  }
  eq(ids.size, content.results.ranks.length, 'all tiers');
  const s = quietGame();
  s.score = 20000;
  const sum = summarize(s, content);
  eq(sum.rank.id, 'mburuvicha');
  assert(sum.rank.messages.includes(sum.message));
});

void botAct;

test('clock: speed factor scales ticks per real second', () => {
  eq(content.difficulty.tuning.gameSpeed, 0.77);
  const count = (speed) => {
    let n = 0, cb = null;
    const c = createClock({ tickMs: 100, maxCatchUpTicks: 5, speed, onTick: () => n++, onFrame: () => {}, raf: (f) => { cb = f; return 1; }, caf: () => {} });
    c.start();
    for (let t = 0; t <= 10000; t += 16) cb(t); // ~10 s of 60 fps frames
    c.stop();
    return n;
  };
  const normal = count(1), slow = count(0.77);
  assert(Math.abs(slow / normal - 0.77) < 0.02, `ratio ${slow}/${normal}`);
});

test('difficulty: escalationPace delays each stage by 1/pace', async () => {
  const { stageIndexAt } = await import('../src/engine/difficulty.js');
  const pace = content.difficulty.tuning.escalationPace;
  assert(pace > 0 && pace <= 1, `pace ${pace}`);
  const st = content.difficulty.stages;
  for (let i = 1; i < st.length; i++) {
    const at = Math.ceil(st[i].fromMs / pace) + 1;
    eq(stageIndexAt(content, at - 200), i - 1, `before stage ${st[i].id}`);
    eq(stageIndexAt(content, at), i, `at stage ${st[i].id}`);
  }
});

test('assets: every manifest path exists and is a real image', async () => {
  const { assetUrl } = await import('../src/engine/content.js');
  const withPath = content.assets.assets.filter((a) => a.path);
  assert(withPath.length >= 12, `expected art files, got ${withPath.length}`);
  for (const a of withPath) {
    const r = await fetch(assetUrl(content, a.path), { cache: 'no-store' });
    assert(r.ok, `${a.id}: ${a.path} → HTTP ${r.status}`);
    if (a.category === 'font') {
      const head = new Uint8Array(await r.arrayBuffer()).subarray(0, 4);
      assert(head[0] === 0 && head[1] === 1 && head[2] === 0 && head[3] === 0, `${a.id}: not a TrueType font`);
    } else {
      assert(/^image\//.test(r.headers.get('content-type') || ''), `${a.id}: not an image`);
    }
  }
});

test('storm: the game opens with an active storm that ends and schedules the next one', () => {
  const s = newGame(content, { seed: 11 });
  assert(s.storm.active, 'storm active at 00:00');
  const [lo, hi] = content.difficulty.tuning.storm.openingMs;
  assert(s.storm.endsAt >= lo && s.storm.endsAt <= hi, `opening storm length ${s.storm.endsAt}`);
  ticks(s, hi + 200);
  assert(!s.storm.active, 'opening storm ended');
  assert(s.storm.nextStormAt > s.elapsedMs, 'next storm scheduled');
});

function openRumor(s) {
  const def = content.idx.interruptions.rumor;
  s.activeInterruption = null;
  s.interruptions.pending = [{ uid: 501, defId: 'rumor', line: def.lines[0], expiresAt: Infinity }];
  assert(runCommand(s, content, { type: 'openPending', uid: 501 }).ok, 'rumor opened');
  return s.activeInterruption;
}

test('rumor: "Sellar FALSO" takes 1 s (input stays blocked), then applies', () => {
  const s = quietGame();
  const a = openRumor(s);
  eq(a.lockMs, 0, 'no wait before choosing');
  const lastId = s.log.at(-1)?.id ?? -1;
  const stampText = [].concat(content.ui.log.rumor_stamped)[0];
  assert(runCommand(s, content, { type: 'chooseInterruption', choiceId: 'stamp' }).ok);
  assert(s.activeInterruption, 'modal still open while stamping');
  eq(canOperate(s), false, 'operational input still blocked');
  eq(runCommand(s, content, { type: 'chooseInterruption', choiceId: 'ignore' }).reason, 'not_ready', 'no second choice while stamping');
  ticks(s, 900);
  assert(s.activeInterruption, 'still stamping at 0.9 s');
  ticks(s, 200);
  eq(s.activeInterruption, null, 'closed after 1 s');
  assert(s.log.some((l) => l.id > lastId && l.text === stampText), 'stamp effect applied');
});

test('rumor: "Ignorar" closes immediately and raises discontent by 10 in every sector', () => {
  const s = quietGame();
  openRumor(s);
  s.sectorOrder.forEach((id, i) => { s.sectors[id].discontent = [0, 50, 95][i % 3]; });
  const stab0 = s.stability;
  assert(runCommand(s, content, { type: 'chooseInterruption', choiceId: 'ignore' }).ok);
  eq(s.activeInterruption, null, 'closed at once');
  s.sectorOrder.forEach((id, i) => eq(s.sectors[id].discontent, Math.min(100, [0, 50, 95][i % 3] + 10), id));
  eq(s.stability, stab0, 'stability untouched');
  eq(canOperate(s), true);
});

function pushPending(s, defId, extra = {}) {
  const def = content.idx.interruptions[defId];
  const l = def.lines[0];
  const entry = { uid: 900 + s.interruptions.pending.length, defId, line: typeof l === 'string' ? l : l.text, image: typeof l === 'string' ? null : l.image, receivedAt: s.elapsedMs, ...extra };
  s.interruptions.pending.push(entry);
  return entry;
}

test('pending: messages show as "typing" first, then stay until opened (never expire)', () => {
  const s = quietGame();
  const T = content.difficulty.tuning.interruptions;
  assert(fireInterruption(s, content, content.idx.interruptions.rumor), 'fired');
  eq(s.interruptions.incoming.length, 1, 'typing first');
  eq(s.interruptions.pending.length, 0);
  ticks(s, T.pendingArrivalMs + 100);
  eq(s.interruptions.incoming.length, 0);
  eq(s.interruptions.pending.length, 1, 'arrived');
  ticks(s, 180000);
  eq(s.interruptions.pending.length, 1, 'still there after 3 minutes');
  assert(runCommand(s, content, { type: 'openPending', uid: s.interruptions.pending[0].uid }).ok, 'opens');
});

test('communiqué: signing takes 2 s and lowers discontent by 20 in every sector; not signing changes nothing', () => {
  const s = quietGame();
  pushPending(s, 'communique');
  runCommand(s, content, { type: 'openPending', uid: s.interruptions.pending[0].uid });
  const ids = s.sectorOrder;
  ids.forEach((id, i) => { s.sectors[id].discontent = [80, 20, 5, 50][i % 4]; });
  const stab0 = s.stability;
  assert(runCommand(s, content, { type: 'chooseInterruption', choiceId: 'sign' }).ok);
  ticks(s, 1900);
  assert(s.activeInterruption, 'still signing at 1.9 s');
  eq(canOperate(s), false);
  const before = Object.fromEntries(ids.map((id) => [id, s.sectors[id].discontent]));
  ticks(s, 200);
  eq(s.activeInterruption, null, 'closed after 2 s');
  for (const id of ids) {
    const expected = Math.max(0, before[id] - 20);
    assert(Math.abs(s.sectors[id].discontent - expected) < 1, `${id}: ${before[id]} → ${s.sectors[id].discontent}, expected ≈${expected}`);
  }
  assert(Math.abs(s.stability - stab0) < 2, 'stability not used as the lever');

  const s2 = quietGame();
  pushPending(s2, 'communique');
  runCommand(s2, content, { type: 'openPending', uid: s2.interruptions.pending[0].uid });
  const snap = JSON.stringify({ sectors: s2.sectors, units: s2.units, communiques: s2.communiques, stability: s2.stability });
  assert(runCommand(s2, content, { type: 'chooseInterruption', choiceId: 'archive' }).ok);
  eq(s2.activeInterruption, null, 'closed at once');
  eq(JSON.stringify({ sectors: s2.sectors, units: s2.units, communiques: s2.communiques, stability: s2.stability }), snap, 'nothing changed');
});

test('inspections recharge one at a time up to the maximum', () => {
  const s = newGame(content, { seed: 5 });
  const C = content.difficulty.tuning.communique;
  s.communiques = 0;
  s.communiqueRechargeAt = s.elapsedMs + C.rechargeMs;
  s.storm.active = false; s.nextSpawnAt = Infinity; s.storm.nextStormAt = Infinity;
  for (const d of content.interruptions.interruptions) s.interruptions.cooldownUntil[d.id] = Infinity;
  ticks(s, C.rechargeMs - 200);
  eq(s.communiques, 0);
  ticks(s, 400);
  eq(s.communiques, 1, 'one recharged');
  ticks(s, C.rechargeMs * (C.max + 2));
  eq(s.communiques, C.max, 'capped at max');
});

test('council: the meeting comes from the 12 municipal councilors', () => {
  const def = content.idx.interruptions.council_session;
  assert(def, 'council_session exists');
  eq(def.characterId, 'councilors');
  assert(/12/.test(content.idx.characters.councilors.role) && /12/.test(def.title));
  assert(!content.idx.characters.cabinet, 'no national cabinet character');
});

test('messages: some lines carry an image that reaches the open dialog', () => {
  const s = quietGame();
  const withImage = content.interruptions.interruptions.filter((d) => (d.lines || []).some((l) => typeof l !== 'string'));
  assert(withImage.length >= 2, 'at least two message types with images');
  pushPending(s, 'chipa_meme');
  runCommand(s, content, { type: 'openPending', uid: s.interruptions.pending[0].uid });
  eq(s.activeInterruption.image, 'meme.chipa');
});

test('map: Limpio east of the river, Areguá added, anchors and flood zones stay on their rows', () => {
  const sec = Object.fromEntries(content.sectors.sectors.map((s) => [s.id, s]));
  eq(`${sec.limpio.row},${sec.limpio.col}`, '0,3', 'Limpio moved');
  assert(sec.aregua && !sec.mra_norte, 'Areguá in, MRA Norte out');
  const s = newGame(content, { seed: 3 });
  eq(s.sectors.banado_norte.x, sec.banado_norte.anchor[0], 'anchor used for markers');
  const ch = content.sectors.world.height / content.sectors.world.rows;
  for (const z of content.sectors.floodZones) {
    const row = sec[z.sectors[0]].row;
    for (const [, y] of z.polygon) assert(y >= row * ch && y <= (row + 1) * ch, `${z.id} polygon stays in row ${row}`);
  }
  eq(content.idx.assets['map.base'].path, 'assets/map/map.svg');
});

test('shelters: two of 150 each, in MRA and Lambaré', () => {
  eq(content.sectors.shelters.map((x) => `${x.sectorId}:${x.capacity}`).join(','), 'mra:150,lambare:150');
});

test('interruptions: Sole asks for SEN or police; accepting lends them and lowers discontent everywhere', () => {
  for (const [lineIdx, type, n] of [[0, 'sen', 2], [1, 'police', 1]]) {
    const s = quietGame();
    for (const id of s.sectorOrder) s.sectors[id].discontent = 50;
    const free = () => s.units.filter((u) => u.type === type && u.state === 'available').length;
    const before = free();
    s.interruptions.queue.push({ uid: 900, defId: 'sole_flood', line: 'x', lineIdx });
    ticks(s, 100);
    eq(s.activeInterruption?.defId, 'sole_flood', 'Sole message open');
    ticks(s, 1600);
    assert(runCommand(s, content, { type: 'chooseInterruption', choiceId: 'accept' }).ok, 'accept');
    eq(free(), before - n, `${n} ${type} lent`);
    const avg = s.sectorOrder.reduce((a, id) => a + s.sectors[id].discontent, 0) / s.sectorOrder.length;
    assert(avg <= 40.5 && avg > 36, `average discontent 50 → ~40 (${avg.toFixed(1)})`);
  }
});

test('interruptions: humanitarian aid takes 10 s, lowers discontent 20 everywhere and adds 100 places to each shelter', () => {
  const s = quietGame();
  for (const id of s.sectorOrder) s.sectors[id].discontent = 60;
  s.interruptions.queue.push({ uid: 901, defId: 'sen_request', line: 'x', lineIdx: 0 });
  ticks(s, 1700);
  assert(runCommand(s, content, { type: 'chooseInterruption', choiceId: 'aid' }).ok);
  ticks(s, 9000);
  assert(s.activeInterruption, 'still busy before 10 s');
  eq(s.shelters.map((x) => x.capacity).join(), '150,150', 'capacity unchanged until the aid is delivered');
  ticks(s, 1100);
  assert(!s.activeInterruption, 'done after 10 s');
  assert(s.sectorOrder.every((id) => s.sectors[id].discontent < 42), 'every sector ~40');
  eq(s.shelters.map((x) => x.capacity).join(), '250,250', '+100 places in each shelter');
});

test('interruptions: council lines rotate, never repeat back to back, with random councilor numbers', () => {
  const s = quietGame();
  const def = content.idx.interruptions.council_session;
  const seen = new Set();
  let prev = null;
  for (let k = 0; k < 40; k++) {
    s.activeInterruption = null; s.interruptions.queue = [];
    s.interruptions.cooldownUntil.council_session = 0;
    fireInterruption(s, content, def);
    const e = s.interruptions.queue[0];
    assert(e.lineIdx !== prev, 'no immediate repeat');
    assert(!/\{[nm]\}/.test(e.line), 'placeholders filled');
    prev = e.lineIdx; seen.add(e.line);
  }
  assert(seen.size >= 20, `varied lines (${seen.size})`);
});

test('interruptions: Monseñor calls only after 3:00; praying lowers discontent 30 and raises stability 20', () => {
  const s = quietGame();
  const def = content.idx.interruptions.monsenor_call;
  s.interruptions.cooldownUntil.monsenor_call = 0;
  for (let k = 0; k < 200; k++) evaluateTriggers(s, content);
  assert(!s.interruptions.queue.some((q) => q.defId === 'monsenor_call'), 'not before 3 minutes');
  s.elapsedMs = 180000;
  for (const id of s.sectorOrder) s.sectors[id].discontent = 50;
  s.stability = 50;
  fireInterruption(s, content, def);
  ticks(s, 1700);
  eq(s.activeInterruption?.defId, 'monsenor_call');
  assert(runCommand(s, content, { type: 'chooseInterruption', choiceId: 'pray' }).ok);
  ticks(s, 4700);
  assert(s.activeInterruption, 'still praying');
  const before = s.stability;
  ticks(s, 400);
  assert(!s.activeInterruption, 'prayer done after 5 s');
  assert(s.sectorOrder.every((id) => s.sectors[id].discontent <= 21), 'discontent 50 → ~20');
  assert(s.stability - before > 19, `stability +20 (${before.toFixed(1)} → ${s.stability.toFixed(1)})`);
});

test('interruptions: the first message (communiqué) reaches the phone at 0:30', () => {
  const s = newGame(content, { seed: 4 });
  s.nextSpawnAt = Infinity;
  ticks(s, 29000);
  assert(!s.interruptions.pending.some((p) => p.defId === 'communique'), 'not yet at 0:29');
  ticks(s, 1500);
  assert(s.interruptions.pending.some((p) => p.defId === 'communique'), 'arrived by 0:30');
});

test('difficulty: overtime in the final stage keeps tightening spawns so every session ends', () => {
  const s = quietGame();
  const last = content.difficulty.stages.length - 1;
  const startMs = content.difficulty.stages[last].fromMs / content.difficulty.tuning.escalationPace;
  s.elapsedMs = startMs - 1000; step(s, content, TICK);
  eq(overtimeMinutes(s, content), 0, 'no overtime before the final stage');
  s.elapsedMs = startMs + 120000; step(s, content, TICK);
  assert(Math.abs(overtimeMinutes(s, content) - 2) < 0.01, 'two minutes of overtime');
});

test('spawning: no new incident in a sector until the one there is at least 50% repaired', () => {
  const s = quietGame();
  const first = spawnIncident(s, content, 'fallen_tree', 'recoleta', { ignoreCap: true });
  assert(sectorBusy(s, content, 'recoleta'), 'fresh incident locks the sector');
  for (let k = 0; k < 300; k++) {
    const inc = spawnRandomIncident(s, content);
    if (inc && inc.id !== first.id) assert(inc.sectorId !== 'recoleta', 'random spawn avoided the busy sector');
    s.incidents = s.incidents.filter((i) => i.id === first.id);
  }
  first.workDoneMs = content.idx.templates.fallen_tree.workMs * 0.5;
  assert(!sectorBusy(s, content, 'recoleta'), 'free again at 50% repaired');
});

test('interruptions: Massivo Bro writes to the phone and his outage lands with the message', () => {
  const s = quietGame();
  const def = content.idx.interruptions.massivo_bro;
  eq(def.mode, 'pending');
  eq(def.choices.map((c) => c.label).join(' | '), 'Bloquear | Ejei na nde vairo');
  fireInterruption(s, content, def);
  ticks(s, content.difficulty.tuning.interruptions.pendingArrivalMs + 200);
  assert(s.interruptions.pending.some((p) => p.defId === 'massivo_bro'), 'message on the phone');
  assert(s.incidents.some((i) => i.templateId === 'pombero_mishap' && i.status === 'open'), 'outage spawned on arrival');
});

test('interruptions: Monseñor calls when stability drops below 30', () => {
  const s = quietGame();
  s.interruptions.cooldownUntil.monsenor_call = 0;
  s.elapsedMs = 200000;
  s.stability = 45;
  for (let k = 0; k < 20; k++) evaluateTriggers(s, content);
  assert(!s.interruptions.queue.some((q) => q.defId === 'monsenor_call') && s.activeInterruption?.defId !== 'monsenor_call', 'no call at 45');
  s.stability = 29;
  evaluateTriggers(s, content);
  assert(s.interruptions.queue.some((q) => q.defId === 'monsenor_call'), 'calls at 29');
});

test('board geometry: every incident marker (124 px + vehicle pill) stays inside its own cell', () => {
  const s = quietGame();
  const ch = content.sectors.world.height / content.sectors.world.rows;
  const cw = content.sectors.world.width / content.sectors.world.cols;
  for (let k = 0; k < 20; k++) for (const id of s.sectorOrder) {
    s.incidents = [];
    const inc = spawnIncident(s, content, 'fallen_tree', id, { ignoreCap: true });
    const sec = content.idx.sectors[id];
    const top = sec.row * ch, bottom = (sec.row + 1) * ch;
    assert(inc.y + 62 + 30 <= bottom + 1, `${id}: marker spills into the row below (${(inc.y + 92 - bottom).toFixed(0)} px)`);
    assert(inc.y - 62 >= top - 5, `${id}: marker spills into the row above`);
    assert(inc.x >= sec.col * cw && inc.x <= (sec.col + 1) * cw, `${id}: marker center inside its column`);
  }
});

test('scoring: an untouched city earns no passive points; playing does', () => {
  const idle = newGame(content, { seed: 5 });
  idle.nextSpawnAt = Infinity; idle.storm.nextStormAt = Infinity;
  Object.assign(idle.storm, { active: false, intensity: 0, recedeUntil: 0 }); idle.incidents = [];
  ticks(idle, 60000);
  eq(idle.score, 0, 'no points without playing');
  const s = quietGame();
  const inc = spawnIncident(s, content, 'fallen_tree', 'recoleta', { ignoreCap: true });
  assert(runCommand(s, content, { type: 'dispatch', unitType: 'army', incidentId: inc.id }).ok);
  const before = s.score;
  ticks(s, 20000);
  assert(s.score > before, 'passive points while active');
});

test('interruptions: Monseñor jumps the queue when stability is low; a dropped call keeps no cooldown', () => {
  const { fireInterruption, evaluateTriggers } = INT;
  const s = quietGame();
  s.elapsedMs = 200000;
  s.interruptions.cooldownUntil = {};
  const blocking = content.interruptions.interruptions.filter((d) => d.mode === 'mandatory' && d.id !== 'monsenor_call' && !d.priority);
  for (const d of blocking.slice(0, content.difficulty.tuning.interruptions.queueMax)) fireInterruption(s, content, d);
  eq(s.interruptions.queue.length, content.difficulty.tuning.interruptions.queueMax, 'queue full');
  const extra = blocking[content.difficulty.tuning.interruptions.queueMax];
  assert(!fireInterruption(s, content, extra), 'non-priority dropped when full');
  assert(!(s.interruptions.cooldownUntil[extra.id] > s.elapsedMs), 'dropped call keeps no cooldown');
  s.stability = 25;
  for (const d of content.interruptions.interruptions) if (d.id !== 'monsenor_call') s.interruptions.cooldownUntil[d.id] = Infinity;
  evaluateTriggers(s, content);
  eq(s.interruptions.queue[0]?.defId, 'monsenor_call', 'Monseñor first in line');
});

// ---- Newspaper front page (journal → headline, works, stories) ----
test('journal: records resolves, losses, evacuations, inspections and player choices', async () => {
  const s = quietGame();
  const inc = spawnIncident(s, content, 'fire', 'recoleta', { ignoreCap: true });
  inc.ageMs = inc.deadlineMs - 1;
  ticks(s, 300);
  assert(s.journal.some((e) => e.type === 'failed' && e.tpl === 'fire' && e.sector === 'recoleta'), 'failure noted');
  s.communiques = 1;
  assert(runCommand(s, content, { type: 'communique', sectorId: 'centro' }).ok);
  assert(s.journal.some((e) => e.type === 'inspected' && e.sector === 'centro'), 'inspection noted');
  const { summarize: sumUp } = await import('../src/engine/scoring.js');
  assert(Array.isArray(sumUp(s, content).journal), 'journal in summary');
});

test('newspaper: per-rank page from newspaper.json; top ranks reuse the closest one', async () => {
  const { buildNewspaper, paperEntry, approvalOf } = await import('../src/engine/newspaper.js');
  eq(approvalOf({ resolved: 87, failed: 13 }), 87);
  eq(approvalOf({ resolved: 0, failed: 0 }), 50);
  for (const r of content.results.ranks) assert(paperEntry(content, r.id)?.headline, `page for ${r.id}`);
  eq(paperEntry(content, 'leyenda'), content.newspaper.leyenda, 'top rank has its own page');
  eq(paperEntry(content, 'nope'), content.newspaper[content.results.ranks[0].id], 'unknown rank falls back to the first page');
  const rank = content.results.ranks.find((r) => r.id === 'purete');
  const p = buildNewspaper(content, { score: 15000, timeMs: 383000, rank, seed: 3, stats: { resolved: 85, prevented: 52, evacuated: 1, meetings: 4 }, journal: [] });
  eq(p.rankTitle, 'Purete');
  eq(p.headline, content.newspaper.purete.headline);
  assert(p.quote.startsWith('«') && p.quote.endsWith('»'), 'quote in «»');
  eq(p.works.join(' | '), '85 incidentes resueltos | 52 cascadas evitadas | 1 grupo evacuado | 4 reuniones soportadas');
  eq(p.duration, 'Tiempo al mando: 06:23');
  eq(p.briefs.join(' | '), content.newspaper.purete.briefs.join(' | '), 'json briefs when the journal is empty');
});

test('newspaper: the two briefs come from the journal (neighbourhood and fastest critical feat)', async () => {
  const { buildNewspaper } = await import('../src/engine/newspaper.js');
  const rank = content.results.ranks[5];
  const journal = [
    ...Array.from({ length: 5 }, (_, i) => ({ t: i, type: 'resolved', tpl: 'outage', sector: 'capiata', ms: 3000 })),
    { t: 9, type: 'resolved', tpl: 'fire', sector: 'centro', ms: 9000 },
    { t: 10, type: 'evacuated', sector: 'banado_sur', people: 70 },
  ];
  const p = buildNewspaper(content, { score: 9000, timeMs: 300000, rank, seed: 1, stats: { resolved: 6, failed: 1 }, journal });
  eq(p.briefs[0], 'Vecinos de Capiatá aprueban su gestión');
  assert(p.briefs[1].includes('incendio') && p.briefs[1].includes('Centro'), p.briefs[1]);
});

test('debug: debugEnd ends the game at once (optionally at a rank); refused without debug', () => {
  const s = newGame(content, { seed: 3, debug: true });
  assert(runCommand(s, content, { type: 'debugEnd', rankId: 'purete' }).ok);
  eq(s.status, 'over');
  eq(s.score, content.results.ranks.find((r) => r.id === 'purete').minScore);
  assert(s.debugUsed, 'marked as debug (no best score saved)');
  const n = newGame(content, { seed: 3 });
  assert(!runCommand(n, content, { type: 'debugEnd' }).ok && n.status === 'running', 'normal games cannot use it');
});

test('newspaper: every rank has a cover photo file that exists', async () => {
  for (const r of content.results.ranks) {
    const img = content.newspaper[r.id]?.image;
    assert(img, `photo for ${r.id}`);
    const res = await fetch(new URL(`../${img}`, location.href), { cache: 'no-store' });
    assert(res.ok, `${img} exists`);
  }
});
