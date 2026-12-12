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
import { applyEffects as applyFx0 } from '../src/engine/interruptions.js';
const applyFx = (s, fx, cause) => applyFx0(s, content, fx, cause);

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
  tap(btn('resource:army'));
  eq(app.input.selection?.type, 'army', 'selected');
  tap(boardEl(), screenOf(inc));
  assert(inc.slots[0].unitId, 'unit assigned');
  eq(app.input.selection, null, 'selection cleared after success');
  eq(avail(s, 'army'), 2);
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
  drag(btn('resource:army'), { x: 5, y: 630 });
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
  tap(btn('resource:army'));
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
  drag(btn('resource:army'), screenOf(inc));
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

test('ui: shelters are forgiving drop targets: past the sector edge, a near miss, and back to its place', () => {
  const s = quiet();
  for (const sh of s.shelters) {
    const el = [...fixture.querySelectorAll('.marker.shelter')][s.shelters.indexOf(sh)];
    for (const side of ['right edge of the tent', 'near miss']) {
      s.evacuationGroups = [];
      for (const u of s.units) u.state = 'available';
      const g = spawnGroup(s, content, 'banado_sur', 'zone_banado_sur');
      app.render();
      const r = el.getBoundingClientRect();
      const px = app.board.toScreen(100, 0).x - app.board.toScreen(0, 0).x; // half a sector
      const to = { x: side === 'near miss' ? r.right + px * 0.4 : r.right - 1, y: r.top + r.height / 2 };
      eq(app.board.sectorAt(s, app.board.toWorld(to.x, to.y)) === sh.sectorId, false, `${sh.id}: ${side} is outside the sector`);
      const a = screenOf(g);
      const id = ++pid;
      pe('pointerdown', boardEl(), a.x, a.y, id);
      pe('pointermove', boardEl(), to.x, to.y, id);
      app.render();
      assert(el.classList.contains('is-hover'), `${sh.id}: highlighted before dropping`);
      pe('pointerup', boardEl(), to.x, to.y, id);
      eq(g.status, 'assigned', `${sh.id}: ${side}`);
      eq(g.shelterId, sh.id);
    }
  }
  // Dropped back near its own place: nothing happens.
  for (const u of s.units) u.state = 'available';
  s.evacuationGroups = [];
  const g = spawnGroup(s, content, 'chacarita', 'zone_chacarita');
  app.render();
  const a = screenOf(g);
  const id = ++pid;
  pe('pointerdown', boardEl(), a.x, a.y, id);
  pe('pointermove', boardEl(), a.x + 30, a.y, id);
  pe('pointermove', boardEl(), a.x + 5, a.y, id);
  pe('pointerup', boardEl(), a.x + 5, a.y, id);
  eq(g.status, 'waiting', 'put back, not evacuated');
  eq(avail(s, 'sen'), 2);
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
  assert(!screen.hidden && screen.querySelector('[data-paper-preview]').alt.includes('Presidente guapo'), 'results with rank (newspaper alt text)');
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
  assert(fixture.querySelector('.credit')?.textContent === 'Hecho por @joesys y Mario T', 'credit');
  const link = fixture.querySelector('.credit a');
  assert(link?.href === 'https://x.com/joesys' && link.target === '_blank' && link.rel.includes('noopener'), 'credit links to X');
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

// ---- Result card from the SVG master (assets/ui/result-card.svg) ----
async function cardKit() {
  const sc = await import('../src/ui/sharecard.js');
  const tpl = await sc.loadCardTemplate(content);
  const s = newQuiet();
  s.score = 12586; s.elapsedMs = 383000;
  Object.assign(s.stats, { resolved: 85, prevented: 52, evacuated: 3, meetings: 4 });
  return { sc, tpl, base: summarize(s, content) };
}
function newQuiet() {
  app.startGame(7);
  const s = app.state;
  s.nextSpawnAt = Infinity;
  return s;
}
function measure(svg) {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-5000px;top:0;width:1080px;height:1920px;';
  const node = document.importNode(svg, true);
  host.appendChild(node);
  document.body.appendChild(host);
  const box = (id) => node.querySelector(`[id="${id}"]`).getBBox();
  return { node, box, done: () => host.remove() };
}
// Width/height straight from the PNG IHDR header (createImageBitmap stalls under headless virtual time).
async function pngSize(blob) {
  const v = new DataView(await blob.arrayBuffer());
  assert(v.getUint32(0) === 0x89504e47 && v.getUint32(12) === 0x49484452, 'is a PNG');
  return [v.getUint32(16), v.getUint32(20)];
}
async function photoFile(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = '#c33'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#33c'; g.fillRect(w / 4, h / 4, w / 2, h / 2);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  return new File([blob], 'p.png', { type: 'image/png' });
}

test('result card: SVG master fills real stats, rank and message; texts set safely', async () => {
  const { sc, tpl, base } = await cardKit();
  const svg = sc.buildCard(tpl, content, base, { nickname: '<b>Che</b>', url: 'https://example.test/juego/' });
  const $ = (id) => svg.querySelector(`[id="${id}"]`);
  eq($('rank-title').textContent, base.rank.title.toLocaleUpperCase('es'));
  eq($('score').textContent, (12586).toLocaleString('es-PY'));
  eq($('incidents-resolved').textContent, '85');
  eq($('cascades-prevented').textContent, '52');
  eq($('groups-evacuated').textContent, '3');
  eq($('meetings-survived').textContent, '4');
  assert($('score-caption').textContent.includes('06:23'), 'time in caption');
  eq($('player-name').textContent, '<b>Che</b>');
  eq(svg.querySelectorAll('b').length, 0, 'nickname never parsed as markup');
  const msgText = [...$('rank-message').querySelectorAll('tspan')].map((s) => s.textContent).join(' ');
  assert(msgText.includes(base.message), `rank message: ${msgText}`);
  eq($('game-url').textContent, content.results.shareCard.displayUrl || 'example.test/juego');
  eq($('brand-line-1').textContent, 'PRESIDENCIA');
  eq($('player-photo').getAttribute('visibility'), 'hidden', 'no photo by default');
  assert(tpl.documentElement.querySelector('[id="score"]').textContent !== '' && tpl.documentElement.querySelector('[id="player-name"]').textContent === '', 'template untouched (cloned per render)');
});

test('result card: long title, long message, long nickname and huge score never overflow', async () => {
  const { sc, tpl, base } = await cardKit();
  const long = {
    ...base,
    score: 987654321,
    rank: { ...base.rank, title: 'Leyenda del Palacio de López y de todo el Gran Asunción' },
    message: 'Te van a poner una estatua sin bache alrededor, por primera vez en la historia, y el chipero, Massivo Bro, Monseñor y los doce concejales van a votar a favor por unanimidad mientras llueve sobre Ñemby, Lambaré y Fernando de la Mora sin parar.',
  };
  const m = measure(sc.buildCard(tpl, content, long, { nickname: 'WWWWWWWWWWWWWWWWWWWWWWWW', url: 'https://joeteixido.github.io/paraguay-simulator/' }));
  try {
    for (const id of ['rank-title', 'player-name', 'score', 'score-caption']) {
      const b = m.box(id);
      assert(b.x >= 95 && b.x + b.width <= 985, `${id} inside 888 px (x ${Math.round(b.x)}..${Math.round(b.x + b.width)})`);
    }
    const msg = m.box('rank-message');
    const lines = m.node.querySelector('[id="rank-message"]').querySelectorAll('tspan').length;
    assert(lines >= 1 && lines <= 3, `message lines ${lines}`);
    assert(msg.y >= 1380 && msg.y + msg.height <= 1522, `message between stats and footer (${Math.round(msg.y)}..${Math.round(msg.y + msg.height)})`);
    assert(msg.x >= 95 && msg.x + msg.width <= 985, 'message width');
    const url = m.box('game-url');
    assert(url.x >= 226 && url.x + url.width <= 854, 'url inside pill');
    for (const id of ['brand-line-1', 'brand-line-2']) assert(m.box(id).x >= 415, `${id} clear of the crest`);
  } finally {
    m.done();
  }
});

test('result card: photo is cropped square 512×512 locally; invalid files rejected; removal', async () => {
  const { sc, tpl, base } = await cardKit();
  for (const [w, h] of [[300, 600], [900, 400]]) {
    const url = await sc.preparePhoto(await photoFile(w, h));
    assert(url.startsWith('data:image/jpeg'), 'embedded data URL');
    const img = new Image();
    await new Promise((r, j) => { img.onload = r; img.onerror = j; img.src = url; });
    eq(`${img.naturalWidth}x${img.naturalHeight}`, '512x512', `crop of ${w}x${h}`);
    const svg = sc.buildCard(tpl, content, base, { photo: url });
    eq(svg.querySelector('[id="player-photo"]').getAttribute('visibility'), 'visible');
    eq(svg.querySelector('[id="photo-placeholder"]').getAttribute('visibility'), 'hidden');
  }
  let err = '';
  try { await sc.preparePhoto(new File(['hola'], 'x.txt', { type: 'text/plain' })); } catch (e) { err = e.message; }
  eq(err, 'type');
  err = '';
  try { await sc.preparePhoto({ type: 'image/png', size: sc.PHOTO_MAX_BYTES + 1 }); } catch (e) { err = e.message; }
  eq(err, 'size');
  err = '';
  try { await sc.preparePhoto(new File(['not an image'], 'x.png', { type: 'image/png' })); } catch (e) { err = e.message; }
  eq(err, 'decode');
});

test('result card: exported PNG is exactly 1080×1920, with and without photo', async () => {
  const { sc, tpl, base } = await cardKit();
  const plain = await sc.renderCardPng(sc.buildCard(tpl, content, base, { nickname: 'Tester' }));
  eq((await pngSize(plain)).join('x'), '1080x1920');
  const photo = await sc.preparePhoto(await photoFile(640, 480));
  const withPhoto = await sc.renderCardPng(sc.buildCard(tpl, content, base, { photo }));
  eq((await pngSize(withPhoto)).join('x'), '1080x1920');
  const viaShare = await makeShareCard(content, base, { nickname: 'X', url: 'https://example.test/', photo });
  eq((await pngSize(viaShare)).join('x'), '1080x1920');
  const pixel = async (blob) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    await new Promise((r, j) => { img.onload = r; img.onerror = j; img.src = url; });
    URL.revokeObjectURL(url);
    const c = document.createElement('canvas');
    c.width = 1080; c.height = 1920;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    return [...g.getImageData(540, 550, 1, 1).data];
  };
  const [r, gr, b] = await pixel(withPhoto);
  assert(b > 150 && r < 100 && gr < 100, `photo centre drawn (rgb ${r},${gr},${b})`);
  const [r2, , b2] = await pixel(plain);
  assert(r2 > 200 && b2 > 200, 'placeholder area light without photo');
  return `PNG ${plain.size} / ${withPhoto.size} bytes`;
});

test('ui: sudden discontent rise is shown on its cell with the reason; lost ghost lasts 10 s', async () => {
  const s = quiet();
  const inc = spawnIncident(s, content, 'outage', 'recoleta', { ignoreCap: true });
  inc.ageMs = inc.deadlineMs - 50;
  app.tick(5);
  app.render();
  const tags = fixture.querySelector('.layer--tags');
  const spike = [...tags.querySelectorAll('.spike-text')].find((n) => n.textContent.includes('malestar'));
  assert(spike, 'spike label shown');
  assert(spike.textContent.includes('+' + content.difficulty.tuning.discontent.failSpike), 'amount');
  assert(spike.textContent.includes(content.idx.templates.outage.label), 'reason names the lost incident');
  const [tx, ty] = spike.style.transform.match(/-?[\d.]+/g).map(Number);
  assert(Math.abs(tx - s.sectors.recoleta.x) < 1 && ty > s.sectors.recoleta.y && ty < s.sectors.recoleta.y + 60, `on the right cell (${spike.style.transform})`);
  const ghost = fixture.querySelector('.incident.is-lost');
  assert(ghost && getComputedStyle(ghost).animationDuration === '10s', 'ghost 10 s');
});

test('engine: interruption choices that raise discontent announce it (city-wide too)', () => {
  const s = quiet();
  const ev0 = s.events.length;
  applyFx(s, [{ type: 'discontent', scope: 'all', amount: 10 }], 'Rumor');
  const ev = s.events.slice(ev0).find((e) => e.type === 'discontent_spike');
  assert(ev && ev.sectorIds.length === s.sectorOrder.length && ev.reason === 'Rumor', 'spike event');
  const ev1 = s.events.length;
  applyFx(s, [{ type: 'discontent', scope: 'all', amount: -20 }], 'x');
  assert(!s.events.slice(ev1).some((e) => e.type === 'discontent_spike'), 'relief is not a spike');
});

// ---- Newspaper front page export ----
test('newspaper: exported PNG is 1080×1920; long texts stay inside the master boxes', async () => {
  const { loadNewspaperTemplate, buildNewspaperSvg } = await import('../src/ui/newspaper-card.js');
  const sc = await import('../src/ui/sharecard.js');
  const tpl = await loadNewspaperTemplate(content);
  const rank = content.results.ranks.find((r) => r.id === 'leyenda');
  const journal = [
    ...Array.from({ length: 30 }, (_, i) => ({ t: i, type: 'resolved', tpl: 'cow_crossing', sector: 'mra', ms: 4000 + i })),
  ];
  const summary = { score: 987654321, timeMs: 1500000, rank, seed: 77, stageIndex: 10, stats: { resolved: 123456, prevented: 98765, evacuated: 4321, meetings: 1 }, journal, message: '' };
  const svg = buildNewspaperSvg(tpl, content, summary);
  const m = measure(svg);
  try {
    const inside = (id, x0, x1, y0, y1) => {
      const b = m.box(id);
      assert(b.x >= x0 - 1 && b.x + b.width <= x1 + 1 && b.y >= y0 - 1 && b.y + b.height <= y1 + 1, `${id} in box (${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.width)}×${Math.round(b.height)})`);
    };
    inside('rank-title', 40, 1042, 430, 735);
    inside('deck', 40, 1042, 720, 830);
    for (let i = 1; i <= 4; i++) inside(`work-${i}`, 735, 1040, 880 + (i - 1) * 86, 980 + (i - 1) * 86);
    inside('score', 40, 538, 1330, 1454);
    inside('quote', 560, 1042, 1290, 1454);
    inside('brief-1', 40, 530, 1535, 1655);
    inside('brief-2', 555, 1042, 1535, 1655);
    inside('public-url', 40, 1042, 1800, 1900);
    inside('masthead-name', 40, 640, 150, 300);
  } finally {
    m.done();
  }
  const $ = (id) => svg.querySelector(`[id="${id}"]`);
  const block = [...$('rank-title').querySelectorAll('tspan')].map((t) => t.textContent).join(' ');
  eq(block, `${rank.title} ${content.newspaper[rank.id].headline}`.toLocaleUpperCase('es'), 'rank title + headline: one text in capitals');
  assert($('rank-title').querySelectorAll('tspan').length <= 3, 'at most 3 lines');
  eq($('headline').textContent, '', 'headline flows inside the same text');
  eq(`${$('masthead-top').textContent} ${$('masthead-name').textContent}`, 'DIARIO CARDENAL');
  eq(svg.querySelectorAll('image[id="abz-logo"]').length, 0, 'no third-party logo');
  assert($('work-1').textContent.includes((123456).toLocaleString('es-PY')), 'real stats in works');
  assert($('brief-2').textContent.includes('vaca'), 'feat from the journal');
  eq($('public-url').textContent, 'Jugá en: presidencia.webrecce.com');
  eq($('photo-placeholder').getAttribute('visibility'), null, 'placeholder while the rank photo is missing');
  assert($('disclaimer').textContent.includes('Ficción'), 'fiction disclaimer kept');
  const png = await sc.renderCardPng(svg);
  eq((await pngSize(png)).join('x'), '1080x1920');
  const viaShare = await makeShareCard(content, summary);
  eq((await pngSize(viaShare)).join('x'), '1080x1920');
});

test('ui: end-game modal shows newspaper (main) and credential; three required buttons; downloads work', async () => {
  const s = quiet();
  s.score = 15000;
  s.stability = 0;
  for (const id of s.sectorOrder) s.sectors[id].discontent = 100;
  app.tick(40);
  app.render();
  const screen = fixture.querySelector('[data-screen]');
  const dialog = screen.querySelector('[role="dialog"]');
  assert(dialog && dialog.getAttribute('aria-modal') === 'true', 'modal dialog');
  assert(screen.classList.contains('screen--modal'), 'overlay over the board');
  const paper = screen.querySelector('[data-paper-preview]');
  const card = screen.querySelector('[data-card-preview]');
  for (let i = 0; i < 1500 && (paper.hidden || card.hidden); i++) await new Promise((r) => setTimeout(r, 20));
  assert(!paper.hidden && paper.src.startsWith('blob:'), 'newspaper preview');
  assert(!card.hidden && card.src.startsWith('blob:'), 'credential preview');
  const labels = [...screen.querySelectorAll('.endgame__actions button')].map((b) => b.textContent.trim());
  for (const l of ['Descargar diario', 'Descargar credencial', "Otro round, che ra'a"]) assert(labels.includes(l), `button ${l}`);
  const { makeCredential } = await import('../src/ui/results.js');
  const sum = summarize(s, content);
  eq((await pngSize(await makeCredential(content, sum, { nickname: 'Tester' }))).join('x'), '1080x1920', 'credential PNG');
  const wide = window.innerWidth >= 860;
  const pr = paper.getBoundingClientRect();
  const cr = card.getBoundingClientRect();
  assert(pr.width > cr.width, 'newspaper is the main visual');
  if (wide) assert(pr.right <= screen.querySelector('.endgame__actions').getBoundingClientRect().left + 1, 'desktop: two columns');
  else assert(pr.top < cr.top, 'mobile: stacked');
  screen.querySelector('[data-again]').click();
  assert(screen.hidden && !screen.classList.contains('screen--modal'), 'closed and cleaned on restart');
});

test('ui: shelters stay above incidents; incidents fade while a group is picked; spawns avoid shelter side', async () => {
  const s = quiet();
  const sh = s.shelters[0];
  const inc = spawnIncident(s, content, 'fire', sh.sectorId, { ignoreCap: true });
  assert(inc.x < s.sectors[sh.sectorId].x, 'incident spawned on the side opposite the shelter');
  app.render();
  const shelterEl = fixture.querySelector('.marker.shelter');
  const incEl = fixture.querySelector(`[data-incident="${inc.id}"]`);
  const z = (el) => Number(getComputedStyle(el).zIndex) || 0;
  assert(z(shelterEl) > z(incEl), `shelter above incident (${z(shelterEl)} > ${z(incEl)})`);
  const g = spawnGroup(s, content, 'banado_sur', 'zone_banado_sur');
  app.input.select({ kind: 'group', id: g.id });
  app.render();
  assert(incEl.classList.contains('is-faded'), 'incident faded while picking a group');
  assert(shelterEl.classList.contains('is-dropzone'), 'shelter marked as drop zone');
  app.input.select(null);
  app.render();
  assert(!incEl.classList.contains('is-faded'), 'back to normal');
});


test('ui: welcome modal — real HTML copy, nothing runs until the CTA; Tab stays inside; one game per click; restart keeps one clock', async () => {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0;opacity:0.01';
  document.body.append(host);
  const errors = [];
  const onErr = (e) => errors.push(e.message || String(e.reason));
  window.addEventListener('error', onErr);
  window.addEventListener('unhandledrejection', onErr);
  // Controlled animation frames: count live clock loops exactly.
  const realRaf = window.requestAnimationFrame, realCaf = window.cancelAnimationFrame;
  const frames = new Map();
  let fid = 0;
  window.requestAnimationFrame = (f) => { frames.set(++fid, f); return fid; };
  window.cancelAnimationFrame = (id) => { frames.delete(id); };
  const flush = (ts) => { const fs = [...frames.values()]; frames.clear(); for (const f of fs) f(ts); };
  const a = createApp(host, content, { seed: 7 });
  try {
    a.showStart();
    const dlg = host.querySelector('[data-screen] [role="dialog"]');
    assert(dlg && dlg.getAttribute('aria-modal') === 'true', 'accessible modal dialog');
    const W = content.ui.welcome;
    eq(dlg.querySelector('h1').textContent.replace(/\s+/g, ' ').trim(), `Presidencia Simulator ${W.beta}`);
    eq(dlg.querySelector('.welcome__difficulty').textContent, 'Dificultad: Paraguay');
    eq(dlg.querySelector('.welcome__slogan').textContent, 'Todos somos gallos hasta que nos ponemos la banda');
    eq(dlg.querySelectorAll('.welcome__text').length, 2);
    assert(dlg.querySelector('.welcome__text').innerHTML.includes('<br>'), 'line break kept');
    eq(dlg.querySelector('.welcome__disclaimer').textContent, 'Juego de ficción satírica, no oficial. Sin afiliación con ninguna institución.');
    const hero = dlg.querySelector('img.welcome__hero');
    assert(hero && hero.getAttribute('src').endsWith('assets/ui/welcome-hero.webp') && hero.alt, 'hero image with alt');
    const buttons = dlg.querySelectorAll('button, a');
    eq(buttons.length, 1, 'only the CTA');
    eq(buttons[0].textContent, 'Asumir el mando');
    assert(!/Hecho por/.test(dlg.textContent), 'no author credit inside the modal');
    assert(host.querySelector('.credit')?.textContent.includes('Hecho por'), 'credit kept in the footer');
    const slogan = parseFloat(getComputedStyle(dlg.querySelector('.welcome__slogan')).fontSize);
    const body = parseFloat(getComputedStyle(dlg.querySelector('.welcome__text')).fontSize);
    assert(slogan > body && body >= 14, `slogan larger than body; body legible (${slogan}/${body})`);
    eq(getComputedStyle(dlg).textAlign, 'center');
    const scr = host.querySelector('[data-screen]');
    assert(dlg.getBoundingClientRect().right <= window.innerWidth + 0.5 && document.documentElement.scrollWidth <= window.innerWidth, `no horizontal overflow (${window.innerWidth}px)`);
    scr.scrollTop = scr.scrollHeight;
    const cta = dlg.querySelector('[data-play]').getBoundingClientRect();
    assert(cta.bottom <= window.innerHeight + 0.5 && cta.top >= 0, 'CTA reachable by scrolling');
    scr.scrollTop = 0;
    // Nothing runs before the CTA.
    eq(a.state, null, 'no game yet');
    assert(!a.running, 'clock not running');
    await sleep(200);
    eq(a.state, null, 'still no game after waiting');
    eq(frames.size, 0, 'no clock loop before the CTA');
    // Focus containment.
    eq(document.activeElement, buttons[0], 'CTA focused');
    buttons[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    eq(document.activeElement, buttons[0], 'Tab stays on the CTA');
    // Start, double click guarded.
    buttons[0].click();
    const first = a.state;
    buttons[0].click();
    assert(first && a.state === first, 'one game per click');
    assert(a.running, 'clock running after CTA');
    assert(host.querySelector('[data-screen]').hidden, 'modal closed');
    assert(!host.querySelector('[data-screen]').classList.contains('screen--welcome'), 'welcome classes removed');
    // Restart: one clock, fresh state.
    eq(frames.size, 1, 'one clock loop after the CTA');
    const s2 = a.startGame(8);
    assert(s2 !== first && a.running, 'restart gives a new running game');
    eq(frames.size, 1, 'still one clock loop after restart');
    flush(1000); flush(1500);
    assert(s2.elapsedMs > 0, 'the new game advances');
    eq(first.elapsedMs, 0, 'the old game is no longer ticking');
    eq(frames.size, 1, 'one loop keeps running');
    eq(errors.length, 0, `no console errors: ${errors.join(' | ')}`);
  } finally {
    a.stop();
    window.requestAnimationFrame = realRaf;
    window.cancelAnimationFrame = realCaf;
    window.removeEventListener('error', onErr);
    window.removeEventListener('unhandledrejection', onErr);
    host.remove();
  }
});

test('results: every rank message fits the credential without being cut', async () => {
  const sc = await import('../src/ui/sharecard.js');
  const tpl = await sc.loadCardTemplate(content);
  for (const rank of content.results.ranks) {
    for (const message of rank.messages) {
      const svg = sc.buildCard(tpl, content, { score: rank.minScore, timeMs: 60000, rank, message, seed: 1, stats: { resolved: 1, prevented: 1, evacuated: 1, meetings: 1 } }, {});
      const txt = [...svg.querySelector('[id="rank-message"]').querySelectorAll('tspan')].map((s) => s.textContent).join(' ');
      eq(txt, `«${message}»`, 'full message, not cut');
    }
  }
});

test('newspaper: every rank quote fits the front page uncut, inside the score panel', async () => {
  const nc = await import('../src/ui/newspaper-card.js');
  const tpl = await nc.loadNewspaperTemplate(content);
  await nc.loadHeavyFont(content);
  for (const rank of content.results.ranks) {
    const svg = nc.buildNewspaperSvg(tpl, content, { score: rank.minScore, timeMs: 60000, rank, seed: 1, stats: { resolved: 1, prevented: 1, evacuated: 1, meetings: 1 }, journal: [] });
    const q = svg.querySelector('[id="quote"]');
    const txt = [...q.querySelectorAll('tspan')].map((s) => s.textContent).join(' ');
    eq(txt, `«${content.newspaper[rank.id].quote}»`, `${rank.id}: full quote`);
    const n = q.querySelectorAll('tspan').length;
    const size = Number(q.getAttribute('font-size'));
    const lastBaseline = Number(q.getAttribute('y')) + (n - 1) * Number(q.querySelectorAll('tspan')[1]?.getAttribute('dy') || 0);
    assert(n <= 4 && lastBaseline + size * 0.25 <= 1454, `${rank.id}: inside the panel (${n} lines, ${size}px, last ${lastBaseline})`);
  }
});

test('ui: end-game modal — no rank/message lines under the title; credential controls top-aligned with the preview', async () => {
  const s = quiet();
  s.score = 5000;
  s.stability = 0;
  for (const id of s.sectorOrder) s.sectors[id].discontent = 100;
  app.tick(40);
  app.render();
  const screen = fixture.querySelector('[data-screen]');
  const head = screen.querySelector('.endgame__head');
  assert(!head.querySelector('.results__rank') && !head.querySelector('.results__msg'), 'rank and message lines removed');
  assert(head.querySelector('.results__score'), 'score line kept');
  const card = screen.querySelector('[data-card-preview]');
  for (let i = 0; i < 1500 && card.hidden; i++) await new Promise((r) => setTimeout(r, 20));
  const top = card.getBoundingClientRect().top;
  const title = screen.querySelector('.endgame__card-title').getBoundingClientRect().top;
  assert(Math.abs(title - top) <= 4, `"Tu credencial" aligned with the preview top (${Math.round(title)} vs ${Math.round(top)})`);
});

test('ui: footer guide opens a scrollable modal that pauses the game; closing resumes it', async () => {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0;opacity:0.01';
  document.body.append(host);
  const realRaf = window.requestAnimationFrame, realCaf = window.cancelAnimationFrame;
  const frames = new Map();
  let fid = 0;
  window.requestAnimationFrame = (f) => { frames.set(++fid, f); return fid; };
  window.cancelAnimationFrame = (id) => { frames.delete(id); };
  const flush = (ts) => { const fs = [...frames.values()]; frames.clear(); for (const f of fs) f(ts); };
  const a = createApp(host, content, { seed: 7, debug: true });
  try {
    const s = a.startGame(7);
    const link = host.querySelector('.footer [data-guide-open]');
    const dlg = host.querySelector('[data-guide]');
    flush(1000); flush(1500);
    const before = s.elapsedMs;
    assert(before > 0 && a.running, 'game advancing');

    a.input.select({ kind: 'resource', type: 'army' });
    link.click();
    assert(dlg.open && dlg.matches(':modal'), 'modal open');
    assert(!a.running, 'clock stopped');
    eq(a.input.selection, null, 'selection cleared');
    flush(2000); flush(9000);
    eq(s.elapsedMs, before, 'no simulation time passes');
    dlg.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    eq(a.input.selection, null, 'hotkeys ignored while paused');

    const body = dlg.querySelector('.guide__body');
    const r = dlg.getBoundingClientRect();
    assert(r.top >= 0 && r.bottom <= window.innerHeight + 0.5 && r.right <= window.innerWidth + 0.5, 'fits the viewport');
    assert(body.scrollWidth <= body.clientWidth, 'no horizontal overflow');
    if (window.innerHeight <= 700) assert(body.scrollHeight > body.clientHeight, 'content scrolls');
    body.scrollTop = body.scrollHeight;
    const last = body.querySelector('.guide__note:last-child').getBoundingClientRect();
    assert(last.bottom <= body.getBoundingClientRect().bottom + 0.5, 'last line reachable by scrolling');
    const close = dlg.querySelector('[data-guide-close]');
    assert(close.getBoundingClientRect().top >= 0, 'close button always visible');
    eq(dlg.querySelectorAll('[data-unit]').length, content.resources.resources.length, 'every fleet listed');
    eq(dlg.querySelectorAll('[data-unit="army"] [data-incident]').length, 3, 'army incidents');

    close.click();
    await sleep(30); // the dialog "close" event is asynchronous
    assert(!dlg.open && a.running, 'closing resumes the clock');
    eq(frames.size, 1, 'one clock loop');
    flush(20000); flush(20250);
    assert(s.elapsedMs > before && s.elapsedMs - before <= 200, `resumes without jumping (${s.elapsedMs - before} ms)`);

    // Mandatory interruptions never pause: the guide stays closed.
    a.ctx.command({ type: 'debugInterrupt', defId: 'council_session' });
    link.click();
    assert(!dlg.open && a.running, 'guide unavailable during an interruption');
  } finally {
    host.querySelector('[data-guide]').close();
    a.stop();
    window.requestAnimationFrame = realRaf;
    window.cancelAnimationFrame = realCaf;
    host.remove();
  }
});

test('ui: an incident caused by Massivo Bro shows his photo on the map and in the sector info', () => {
  const s = quiet();
  const inc = spawnIncident(s, content, 'pombero_mishap', 'centro', { ignoreCap: true });
  app.ctx.openInfo('centro');
  app.render();
  const face = fixture.querySelector(`[data-incident="${inc.id}"] > img.sprite--face`);
  assert(face?.getAttribute('src').endsWith('assets/portraits/massivo_bro.jpg'), 'photo on the map marker');
  assert(fixture.querySelector('[data-info] img.sprite--face'), 'photo in the info panel');
  app.ctx.openInfo(null);
});

test('ui: the unit taken by Jasy Jatere leaves his photo on the map until it is back', () => {
  const s = quiet();
  app.ctx.command({ type: 'debugInterrupt', defId: 'jasy_jatere' });
  app.tick(1);
  app.render();
  const gone = s.units.filter((u) => u.state === 'unavailable');
  eq(gone.length, 1, 'one unit gone');
  const marker = () => fixture.querySelector('.incident.is-taken');
  assert(marker()?.querySelector(':scope > img').getAttribute('src').endsWith('assets/portraits/jasy_jatere.jpg'), 'his photo');
  assert(marker().querySelector('.incident__slots img').getAttribute('src').endsWith(`assets/vehicles/${gone[0].type}.png`), 'shows which vehicle');
  app.tick(105);
  app.render();
  eq(gone[0].state, 'available', 'unit back');
  eq(marker(), null, 'photo removed');
  // Units lent by the player (Sole) are not "taken": no photo.
  applyFx(s, [{ type: 'reserveUnits', resource: 'sen', count: 2, durationMs: 5000 }]);
  app.render();
  eq(marker(), null);
  app.tick(60);
});
