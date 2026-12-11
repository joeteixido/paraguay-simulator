// UI + input tests: real DOM, real input module, synthetic Pointer Events.
// The app is mounted with a manual clock so the test controls simulation time.
import { test, assert, eq } from './harness.js';
import { loadContent } from '../src/engine/content.js';
import { createApp } from '../src/ui/app.js';
import { spawnIncident } from '../src/engine/incidents.js';
import { spawnGroup } from '../src/engine/evacuation.js';
import { canOperate } from '../src/engine/commands.js';
import { drawShareCard, makeShareCard } from '../src/ui/results.js';
import { summarize } from '../src/engine/scoring.js';
import { save, load } from '../src/ui/storage.js';

const content = await loadContent();
const fixture = document.getElementById('fixture');
const app = createApp(fixture, content, { seed: 99, debug: true, manual: true });
// Headless virtual time barely fires rAF/ResizeObserver, so wait on timers and re-fit explicitly.
const nextFrame = () => new Promise((r) => setTimeout(() => { app.board.fit(); r(); }, 30));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function quiet() {
  const s = app.startGame(99);
  s.incidents = [];
  s.nextSpawnAt = Infinity;
  s.storm.nextStormAt = Infinity;
  Object.assign(s.storm, { active: false, intensity: 0, recedeUntil: 0 });
  s.communiqueRechargeAt = Infinity;
  for (const d of content.interruptions.interruptions) s.interruptions.cooldownUntil[d.id] = Infinity;
  app.render();
  return s;
}

let pid = 10;
function pe(type, target, x, y, id) {
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: id, pointerType: 'touch', isPrimary: true, button: 0 }));
}
const center = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
const btn = (key) => fixture.querySelector(`[data-source="${key}"]`);
const boardEl = () => fixture.querySelector('[data-board]');

function tap(el, at = center(el)) {
  const id = ++pid;
  pe('pointerdown', el, at.x, at.y, id);
  pe('pointerup', el, at.x, at.y, id);
}
function drag(fromEl, to, { steps = 6, before } = {}) {
  const id = ++pid;
  const a = center(fromEl);
  pe('pointerdown', fromEl, a.x, a.y, id);
  for (let i = 1; i <= steps; i++) pe('pointermove', fromEl, a.x + ((to.x - a.x) * i) / steps, a.y + ((to.y - a.y) * i) / steps, id);
  if (before) before();
  pe('pointerup', fromEl, to.x, to.y, id);
}
const screenOf = (p) => app.board.toScreen(p.x, p.y);
const toastText = () => fixture.querySelector('[data-toast]').textContent;
const avail = (s, type) => s.units.filter((u) => u.type === type && u.state === 'available').length;

await nextFrame();

test('ui: board keeps 4:3 world aspect at this viewport; pointer↔world mapping round-trips', async () => {
  await nextFrame();
  const r = boardEl().getBoundingClientRect();
  assert(r.width > 200, `board has usable width (${r.width})`);
  assert(Math.abs(r.width / r.height - 4 / 3) < 0.02, 'aspect 4:3');
  assert(r.right <= window.innerWidth + 0.5, 'no horizontal overflow');
  for (const p of [{ x: 100, y: 100 }, { x: 1300, y: 900 }, { x: 700, y: 525 }]) {
    const back = app.board.toWorld(screenOf(p).x, screenOf(p).y);
    assert(Math.abs(back.x - p.x) < 1 && Math.abs(back.y - p.y) < 1, 'round trip');
  }
  const doc = document.documentElement;
  return `viewport ${window.innerWidth}×${window.innerHeight}: board ${Math.round(r.width)}×${Math.round(r.height)}px, page scrollWidth ${fixture.scrollWidth}`;
});

test('ui: tap resource, then tap incident → dispatch (tap/tap fallback)', () => {
  const s = quiet();
  const inc = spawnIncident(s, content, 'fallen_tree', 'centro', { ignoreCap: true });
  app.render();
  tap(btn('resource:muni'));
  eq(app.input.selection?.type, 'muni', 'selected');
  tap(boardEl(), screenOf(inc));
  assert(inc.slots[0].unitId, 'unit assigned');
  eq(app.input.selection, null, 'selection cleared after success');
  eq(avail(s, 'muni'), 2);
});

test('ui: drag resource from toolbar and drop on incident → dispatch; ghost shown then hidden', () => {
  const s = quiet();
  const inc = spawnIncident(s, content, 'fire', 'recoleta', { ignoreCap: true });
  app.render();
  let ghostVisible = false;
  drag(btn('resource:fire'), screenOf(inc), { before: () => { ghostVisible = !fixture.querySelector('[data-ghost]').hidden; } });
  assert(ghostVisible, 'ghost visible during drag');
  assert(fixture.querySelector('[data-ghost]').hidden, 'ghost hidden after drop');
  assert(inc.slots[0].unitId, 'fire unit assigned by drag');
});

test('ui: invalid drop (wrong type / empty sector / outside board) consumes nothing and explains', () => {
  const s = quiet();
  const inc = spawnIncident(s, content, 'fallen_tree', 'centro', { ignoreCap: true });
  app.render();
  const before = s.units.map((u) => u.state).join();
  drag(btn('resource:essap'), screenOf(inc));
  assert(/ESSAP/.test(toastText()), `toast explains: ${toastText()}`);
  drag(btn('resource:ande'), screenOf(s.sectors.nemby));
  assert(/ANDE/.test(toastText()), 'toast for empty sector');
  drag(btn('resource:muni'), { x: 5, y: 630 });
  eq(toastText(), content.ui.reasons.drop_outside);
  eq(s.units.map((u) => u.state).join(), before, 'no unit consumed');
  eq(inc.slots[0].unitId, null);
});

test('ui: no double dispatch through the UI (same unit type twice on a single-slot incident)', () => {
  const s = quiet();
  const inc = spawnIncident(s, content, 'outage', 'luque', { ignoreCap: true });
  app.render();
  drag(btn('resource:ande'), screenOf(inc));
  drag(btn('resource:ande'), screenOf(inc));
  eq(avail(s, 'ande'), 3, 'only one ANDE dispatched');
});

test('ui: blocking interruption cancels an in-progress drag and selection; drop is ignored', () => {
  const s = quiet();
  const inc = spawnIncident(s, content, 'outage', 'mercado4', { ignoreCap: true });
  app.render();
  tap(btn('resource:muni'));
  assert(app.input.selection, 'selection set');
  const id = ++pid;
  const a = center(btn('resource:ande'));
  const to = screenOf(inc);
  pe('pointerdown', btn('resource:ande'), a.x, a.y, id);
  pe('pointermove', btn('resource:ande'), a.x + 30, a.y - 30, id);
  assert(app.input.dragging, 'drag active');
  app.ctx.command({ type: 'debugInterrupt', defId: 'council_session' });
  app.render(); // processes interruption_start
  assert(!app.input.dragging, 'drag cancelled');
  eq(app.input.selection, null, 'selection cleared');
  assert(fixture.querySelector('[data-ghost]').hidden, 'ghost removed');
  pe('pointermove', btn('resource:ande'), to.x, to.y, id);
  pe('pointerup', btn('resource:ande'), to.x, to.y, id);
  eq(inc.slots[0].unitId, null, 'nothing dispatched');
  // Further input while blocked is rejected.
  tap(btn('resource:ande'));
  eq(app.input.selection, null, 'toolbar tap rejected while blocked');
  eq(toastText(), content.ui.reasons.blocked);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: '1' }));
  eq(app.input.selection, null, 'keyboard selection rejected while blocked');
  assert(fixture.classList.contains('is-blocked'), 'blocked styling');
  assert(!fixture.querySelector('[data-modal]').hidden, 'modal visible');
});

test('ui: simulation advances while the phone chat is open; a reply resolves it and restores controls', async () => {
  const s = quiet();
  const inc = spawnIncident(s, content, 'fallen_tree', 'villa_morra', { ignoreCap: true });
  app.render();
  drag(btn('resource:muni'), screenOf(inc));
  app.ctx.command({ type: 'debugInterrupt', defId: 'police_request' });
  app.render();
  const t0 = s.elapsedMs;
  const unit = s.units.find((u) => u.state === 'en_route');
  const rem = unit.remainingMs;
  app.tick(20);
  app.render();
  assert(s.elapsedMs > t0 && unit.remainingMs < rem, 'time + unit progress during modal');
  const choice = fixture.querySelector('[data-choice="patrol"]');
  assert(choice && !choice.disabled, 'choice enabled after lock');
  choice.click();
  app.render();
  assert(canOperate(s), 'controls restored at once');
  const root = fixture.querySelector('[data-modal]');
  assert(root.classList.contains('is-closing'), 'phone closing');
  assert(!root.querySelector('[data-sent]').hidden && /patrullera/i.test(root.querySelector('[data-sent]').textContent), 'sent reply shown');
  assert(getComputedStyle(root).pointerEvents === 'none', 'closing phone does not block the board');
  await sleep(1000);
  app.render();
  assert(root.hidden, 'phone hidden after the reply');
  eq(s.units.filter((u) => u.type === 'police').length, 3, 'temporary patrol added');
});

test('ui: pending interruption in tray opens on tap', () => {
  const s = quiet();
  s.interruptions.pending.push({ uid: 4242, defId: 'communique', line: 'x', expiresAt: 1e9 });
  app.render();
  const b = fixture.querySelector('[data-uid="4242"]');
  assert(b, 'tray button');
  b.click();
  eq(s.activeInterruption?.defId, 'communique');
});

test('ui: evacuation by dragging the group marker to a shelter sector', () => {
  const s = quiet();
  s.sectors.banado_sur.flooded = true;
  const g = spawnGroup(s, content, 'banado_sur', 'zone_banado_sur');
  app.render();
  const from = screenOf(g);
  const to = screenOf(s.sectors.lambare);
  const id = ++pid;
  pe('pointerdown', boardEl(), from.x, from.y, id);
  for (let i = 1; i <= 6; i++) pe('pointermove', boardEl(), from.x + ((to.x - from.x) * i) / 6, from.y + ((to.y - from.y) * i) / 6, id);
  pe('pointerup', boardEl(), to.x, to.y, id);
  eq(g.status, 'assigned', 'group assigned to shelter');
  eq(avail(s, 'sen'), 1);
});

test('ui: invalid evacuation target (not a shelter) is rejected, SEN not consumed', () => {
  const s = quiet();
  const g = spawnGroup(s, content, 'chacarita', 'zone_chacarita');
  app.render();
  tap(boardEl(), screenOf(g));
  eq(app.input.selection?.kind, 'group', 'group selected by tap');
  tap(boardEl(), screenOf(s.sectors.villa_morra));
  eq(g.status, 'waiting');
  eq(avail(s, 'sen'), 2);
  eq(toastText(), content.ui.reasons.invalid_shelter);
});

test('ui: tapping a sector opens info; recall button releases units', () => {
  const s = quiet();
  const inc = spawnIncident(s, content, 'live_cable', 'sajonia', { ignoreCap: true });
  app.render();
  drag(btn('resource:ande'), screenOf(inc));
  tap(boardEl(), screenOf({ x: s.sectors.sajonia.x - 70, y: s.sectors.sajonia.y + 60 }));
  app.render();
  const info = fixture.querySelector('[data-info]');
  assert(!info.hidden && /Sajonia/.test(info.textContent), 'info open');
  const rb = info.querySelector(`[data-recall="${inc.id}"]`);
  rb.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: ++pid }));
  eq(inc.slots[0].unitId, null, 'recalled');
});

test('ui: tomato splat appears on protest event and clears on tap', () => {
  const s = quiet();
  s.events.push({ type: 'tomato', sectorId: 'centro' });
  app.render();
  const t = fixture.querySelector('.tomato');
  assert(t, 'tomato visible');
  t.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: ++pid }));
  assert(t.classList.contains('is-cleared'), 'cleared on tap');
});

test('ui: game over shows results; PNG export 1080×1920 (Story); restart resets cleanly', async () => {
  const s = quiet();
  s.score = 10500;
  s.stability = 0;
  for (const id of s.sectorOrder) s.sectors[id].discontent = 100;
  app.tick(40);
  app.render();
  eq(s.status, 'over');
  const screen = fixture.querySelector('[data-screen]');
  assert(!screen.hidden && screen.textContent.includes('Presidente guapo'), 'results with rank');
  const sum = summarize(s, content);
  const canvas = drawShareCard(document.createElement('canvas'), content, sum, { nickname: 'Tester', url: 'https://example.test/' });
  eq(canvas.width, 1080);
  eq(canvas.height, 1920);
  const blob = await makeShareCard(content, sum, { nickname: '', url: '' });
  assert(blob && blob.type === 'image/png' && blob.size > 10000, `png blob (${blob?.size} bytes)`);
  screen.querySelector('[data-again]').click();
  const s2 = app.state;
  assert(s2 !== s && s2.status === 'running' && s2.score === 0, 'restarted');
  assert(screen.hidden, 'results hidden');
  assert(s2.units.every((u) => u.state === 'available'), 'fresh units');
  return `share card PNG ${blob.size} bytes`;
});

test('ui: localStorage failures never crash (best score, mute)', () => {
  const orig = Storage.prototype.setItem;
  const origGet = Storage.prototype.getItem;
  Storage.prototype.setItem = () => { throw new Error('quota'); };
  Storage.prototype.getItem = () => { throw new Error('denied'); };
  try {
    eq(save('best', 1), false);
    eq(load('best', 7), 7);
    const s = quiet();
    s.stability = 0;
    for (const id of s.sectorOrder) s.sectors[id].discontent = 100;
    app.tick(40);
    app.render();
    assert(!fixture.querySelector('[data-screen]').hidden, 'results still shown');
    app.ctx.toggleMute();
  } finally {
    Storage.prototype.setItem = orig;
    Storage.prototype.getItem = origGet;
  }
});

test('ui: missing art file falls back to placeholder glyph', async () => {
  const a = content.idx.assets['entity.group'];
  const old = a.path;
  a.path = 'assets/does-not-exist.png';
  const holder = document.createElement('div');
  holder.innerHTML = (await import('../src/ui/dom.js')).assetHTML(content, 'entity.group');
  fixture.appendChild(holder);
  await sleep(300);
  a.path = old;
  const ok = holder.querySelector('.glyph')?.textContent === a.placeholder.glyph;
  holder.remove();
  assert(ok, 'placeholder glyph replaced broken image');
});

test('ui: interruption modal has no "diálogo ficticio" line', () => {
  const s = quiet();
  s.interruptions.pending = [{ uid: 601, defId: 'rumor', line: 'x', expiresAt: Infinity }];
  app.ctx.command({ type: 'openPending', uid: 601 });
  app.render();
  const modal = fixture.querySelector('.phone-chat');
  assert(modal, 'phone chat shown');
  assert(!/ficticio/i.test(modal.textContent.replace(/Rumor en redes \(ficticio\)/, '')), 'no fiction line');
  assert(!modal.querySelector('.modal__fiction'));
  app.ctx.command({ type: 'chooseInterruption', choiceId: 'ignore' });
  app.render();
});

test('ui: tray shows chat cards with sender avatar, "typing" countdown, footer credit', () => {
  const s = quiet();
  s.interruptions.incoming.push({ uid: 701, defId: 'chipa_meme', line: 'x', image: 'meme.chipa', arriveAt: s.elapsedMs + 3000 });
  s.interruptions.pending.push({ uid: 702, defId: 'rumor', line: 'Dicen que…', image: null, receivedAt: 0 });
  app.render();
  const typing = fixture.querySelector('[data-uid="701"]');
  const card = fixture.querySelector('[data-uid="702"]');
  assert(typing?.classList.contains('is-typing'), 'typing card');
  assert(/escribiendo/.test(typing.textContent), 'typing text');
  typing.click();
  eq(s.activeInterruption, null, 'typing card cannot be opened');
  assert(card.querySelector('.portrait'), 'sender avatar');
  assert(card.textContent.includes(content.idx.characters.redes.name), 'sender name');
  assert(fixture.querySelector('.credit')?.textContent === 'Hecho por Jose y Mario', 'credit');
  s.interruptions.incoming = []; s.interruptions.pending = [];
  app.render();
});

test('ui: chat dialog shows the message image', () => {
  const s = quiet();
  s.interruptions.pending.push({ uid: 703, defId: 'chipa_meme', line: 'chipa', image: 'meme.chipa', receivedAt: 0 });
  app.render();
  fixture.querySelector('[data-uid="703"]').click();
  app.render();
  assert(fixture.querySelector('.phone-chat .bubble--in .msg__image'), 'image in bubble');
  app.ctx.command({ type: 'chooseInterruption', choiceId: 'laugh' });
  app.render();
});

test('ui: messages arrive on the phone: chat list rows, unread badge, mandatory chat opens by itself', () => {
  const s = quiet();
  s.interruptions.pending.push({ uid: 801, defId: 'police_request', line: 'Hendy la tránsito, jefe.', image: null, receivedAt: 0 });
  app.render();
  const list = fixture.querySelector('[data-tray]');
  assert(list.classList.contains('phone-list'), 'tray is the phone chat list');
  const row = list.querySelector('[data-uid="801"]');
  assert(row?.classList.contains('chat-row'), 'chat row');
  assert(row.textContent.includes(content.idx.characters.police_chief.name), 'sender name');
  eq(list.querySelector('[data-unread]').textContent, '1', 'unread badge');
  s.interruptions.pending = [];
  app.ctx.command({ type: 'debugInterrupt', defId: 'council_session' });
  app.render();
  const chat = fixture.querySelector('.phone-chat');
  assert(chat, 'mandatory message opens the phone');
  assert(chat.textContent.includes(content.idx.characters.councilors.name), 'from the council');
  assert(chat.querySelector('.bubble--in .bubble__text').textContent.length > 0, 'incoming bubble');
  eq(canOperate(s), false, 'input blocked while the chat is open');
  s.activeInterruption = null; s.interruptions.queue = [];
  app.render();
});

test('board: the most urgent incident of a cell is drawn on top', () => {
  const s = quiet();
  const calm = spawnIncident(s, content, 'fallen_tree', 'recoleta', { ignoreCap: true });
  const hot = spawnIncident(s, content, 'burst_pipe', 'recoleta', { ignoreCap: true });
  hot.severity = 3;
  app.render();
  const z = (i) => Number(fixture.querySelector(`[data-incident="${i.id}"]`)?.style.zIndex ?? -1);
  assert(z(hot) > z(calm), `severe on top (${z(hot)} > ${z(calm)})`);
});

test('board: a shelter shows its free places and drops by the group size when a group is sent', () => {
  const s = quiet();
  const sh = s.shelters.find((x) => x.id === 'shelter_mra');
  const label = () => fixture.querySelectorAll('.shelter__count')[s.shelters.indexOf(sh)].textContent;
  app.render();
  eq(label(), String(sh.capacity), 'empty shelter shows full capacity');
  sh.reserved = 30;
  app.render();
  eq(label(), String(sh.capacity - 30), 'minus 30 on the way');
  sh.reserved = 0; sh.occupancy = sh.capacity;
  app.render();
  eq(label(), 'Lleno', 'full');
});

test('audio: character sounds fall back to the generic beep and loops stop cleanly', async () => {
  const { createAudio } = await import('../src/ui/audio.js');
  const a = createAudio(content);
  a.unlock();
  eq(a.character('monsenor', 'modal'), null, 'no file yet: generic sound, no loop handle');
  eq(a.character('sole', 'message'), null, 'character without own sound');
  a.incident('protest');
  a.stopLoops();
  assert(content.sounds.characters.monsenor.loopWhileOpen, 'Monseñor sound plays in the background');
});

test('board: a lost incident leaves a grey "Perdido" ghost on its cell', () => {
  const s = quiet();
  const inc = spawnIncident(s, content, 'fire', 'nemby_este', { ignoreCap: true });
  inc.ageMs = inc.deadlineMs - 50;
  app.tick?.(1);
  for (let k = 0; k < 5 && inc.status === 'open'; k++) app.tick?.(1);
  assert(inc.status === 'failed', 'incident expired');
  app.render();
  assert(fixture.querySelector('.incident.is-lost .incident__lost'), 'ghost marker shown');
});

test('analytics: off in tests/localhost; events carry only game numbers', async () => {
  const { track } = await import('../src/ui/analytics.js');
  assert(!window.__analyticsOn, 'tag not loaded on localhost');
  const sent = [];
  const saved = window.gtag;
  window.gtag = (...a) => sent.push(a);
  track('game_start');
  eq(sent.length, 0, 'nothing sent while off');
  window.__analyticsOn = true;
  track('game_over', { score: 10, rank: 'x' });
  window.__analyticsOn = false;
  window.gtag = saved;
  eq(sent[0][0], 'event');
  eq(sent[0][1], 'game_over');
  assert(!('nickname' in sent[0][2]) && !('email' in sent[0][2]), 'no personal data');
});
