// Wires engine + UI. Owns the game state reference, the clock and restart.
// Rendering reads state once per animation frame; the simulation ticks on a
// fixed step independent of rendering.
import { newGame, step } from '../engine/sim.js';
import { runCommand, canOperate } from '../engine/commands.js';
import { createClock } from '../engine/clock.js';
import { summarize } from '../engine/scoring.js';
import { format } from '../engine/state.js';
import { installImageFallback, esc } from './dom.js';
import { createBoard } from './board.js';
import { createInput } from './input.js';
import { createHud, createToolbar, createLog, createInfo } from './panels.js';
import { createPhone } from './phone.js';
import { createEffects } from './effects.js';
import { createScreens } from './results.js';
import { createGuide } from './guide.js';
import { createAudio } from './audio.js';
import { track } from './analytics.js';
import { createDebug } from './debug.js';

export function createApp(root, content, { debug = false, seed = null, manual = false } = {}) {
  installImageFallback();
  const U = content.ui;
  root.classList.add('app');
  root.innerHTML = `
    <div class="shell">
    <header class="hud" data-hud></header>
    <main class="stage">
      <section class="map-area">
        <div class="board" data-board></div>
        <div class="info" data-info hidden></div>
      </section>
      <div class="side">
        <aside class="radio" data-log aria-label="${U.logTitle}"></aside>
        <section class="tray" data-tray aria-label="${U.phone.appName}"></section>
      </div>
      <nav class="toolbar" data-toolbar aria-label="${U.toolbar.label}"></nav>
    </main>
    <footer class="footer"><button type="button" class="guide-link" data-guide-open>${esc(U.guide.title)}</button><p class="credit">${U.creditHandle ? esc(U.credit).replace('{handle}', `<a href="${esc(U.creditUrl)}" target="_blank" rel="noopener noreferrer">${esc(U.creditHandle)}</a>`) : esc(U.credit)}</p><p class="fiction-notice">${U.fictionNotice} ${U.analyticsNotice || ''}</p></footer>
    </div>
    <div class="effects-layer" data-effects></div>
    <div class="toast" data-toast role="status" aria-live="polite"></div>
    <div class="drag-ghost" data-ghost hidden></div>
    <div class="modal-root phone-root" data-modal hidden></div>
    <div class="screen" data-screen hidden></div>
    <dialog class="guide" data-guide aria-labelledby="guide-title"></dialog>
    <div class="pause-banner" data-pause hidden>⏸ ${U.hud.paused}</div>
    ${debug ? '<div class="debug" data-debug></div>' : ''}`;
  const $ = (s) => root.querySelector(s);

  let state = null;
  let resultsShown = false;
  let pausedByVisibility = false;
  const audio = createAudio(content);
  let chatLoop = null; // background sound while a chat is open (e.g. Monseñor's aleluya)

  const ctx = {
    content,
    get state() { return state; },
    get paused() { return guide.isOpen; },
    get muted() { return audio.muted; },
    toggleMute: () => audio.toggleMute(),
    command(cmd) {
      if (!state) return { ok: false, reason: 'game_over' };
      const r = runCommand(state, content, cmd);
      if (!r.ok) feedback(r);
      else if (cmd.type !== 'chooseInterruption') audio.play('dispatch');
      return r;
    },
    reject(reason, params = {}) {
      const r = { ok: false, reason, params };
      feedback(r);
      return r;
    },
    openInfo(sectorId) { info.open(sectorId); },
    startGame: () => startGame(),
    toast: (t, tone) => effects.toast(t, tone),
    onModalOpen: () => {},
  };

  function feedback(r) {
    const tpl = U.reasons[r.reason] || r.reason;
    effects.toast(format(tpl, r.params || {}), 'bad');
    audio.play('reject');
  }

  const board = createBoard($('[data-board]'), content);
  const hud = createHud($('[data-hud]'), content, ctx);
  const toolbar = createToolbar($('[data-toolbar]'), content);
  const log = createLog($('[data-log]'), content);
  const info = createInfo($('[data-info]'), content, ctx);
  const phone = createPhone($('[data-tray]'), $('[data-modal]'), content, ctx);
  const effects = createEffects($('[data-effects]'), $('[data-toast]'), content);
  const screens = createScreens($('[data-screen]'), content, ctx);
  const input = createInput({ ctx, board, toolbarEl: $('[data-toolbar]'), ghostEl: $('[data-ghost]'), onChange: () => {} });
  // The guide is the player's own pause. It cannot be opened during a mandatory
  // interruption: those never pause the city.
  let resumeAfterGuide = false;
  const guide = createGuide($('[data-guide]'), content, {
    onOpen: () => {
      input.cancelAll();
      resumeAfterGuide = clock.running;
      clock.stop();
    },
    onClose: () => {
      const resume = resumeAfterGuide && state?.status === 'running';
      resumeAfterGuide = false;
      if (!resume) return;
      if (document.hidden) pausedByVisibility = true; // the tab handler resumes it
      else clock.start();
    },
  });
  $('[data-guide-open]').addEventListener('click', () => {
    if (state?.status === 'running' && !canOperate(state)) ctx.reject('blocked');
    else guide.open();
  });
  if (debug) createDebug($('[data-debug]'), content, ctx);

  const clock = createClock({
    tickMs: content.difficulty.tuning.tickMs,
    maxCatchUpTicks: content.difficulty.tuning.maxCatchUpTicks,
    speed: content.difficulty.tuning.gameSpeed ?? 1,
    onTick: (dt) => step(state, content, dt),
    onFrame: render,
  });

  function processEvents() {
    for (const ev of state.events) {
      switch (ev.type) {
        case 'interruption_start': {
          // Mandatory invariant (UI side): cancel any drag and selection immediately.
          input.cancelAll();
          chatLoop?.stop();
          const def = content.idx.interruptions[ev.defId];
          chatLoop = audio.character(def?.characterId, 'modal');
          break;
        }
        case 'interruption_end':
          chatLoop?.stop();
          chatLoop = null;
          phone.ended(ev, state);
          break;
        case 'pending':
          audio.character(content.idx.interruptions[ev.defId]?.characterId, 'message');
          break;
        case 'notice': {
          const def = content.idx.interruptions[ev.defId];
          if (def && content.sounds?.characters?.[def.characterId]) audio.character(def.characterId, null);
          break;
        }
        case 'tomato':
          effects.tomato(board.criticalScreenPoints(state));
          audio.play('tomato');
          break;
        case 'resolved':
          board.floatText(ev.x, ev.y, `+${ev.points}`, 'is-good');
          audio.play('resolve');
          break;
        case 'evacuated':
          board.floatText(ev.x, ev.y, `+${ev.points}`, 'is-good');
          audio.play('resolve');
          break;
        case 'failed':
        case 'stranded':
          if (ev.type === 'failed') board.lost(ev);
          board.floatText(ev.x, ev.y, '✖', 'is-bad');
          audio.play(ev.type === 'stranded' ? 'stranded' : 'fail');
          break;
        case 'discontent_spike':
          board.spike(state, ev);
          break;
        case 'incident':
          if (ev.critical) audio.play('alert');
          audio.incident(ev.templateId);
          break;
        case 'storm_start':
          audio.play('storm');
          break;
        case 'storm_end':
        case 'flood':
        case 'flood_recede':
        case 'stage':
          audio.play('stage');
          track('level_up', { level_name: content.difficulty.stages[state.difficulty.stageIndex]?.label, level: state.difficulty.stageIndex + 1 });
          break;
        case 'escalate':
        case 'arrive':
          audio.play(ev.type);
          break;
        case 'gameover':
          chatLoop?.stop();
          chatLoop = null;
          audio.stopLoops();
          audio.play('gameover');
          {
            const sum = summarize(state, content);
            track('game_over', {
              score: sum.score, rank: sum.rank.title,
              level_name: content.difficulty.stages[state.difficulty.stageIndex]?.label, level: state.difficulty.stageIndex + 1,
              duration_s: Math.round(state.elapsedMs / 1000), resolved: state.stats.resolved, failed: state.stats.failed,
            });
          }
          break;
        default:
          break;
      }
    }
    state.events.length = 0;
  }

  function render() {
    if (!state) return;
    processEvents();
    const blocked = !canOperate(state);
    root.classList.toggle('is-blocked', blocked);
    const source = input.activeSource;
    board.render(state, source, info.sectorId, input.hoverShelter);
    hud.render(state);
    toolbar.render(state, input.selection, blocked);
    log.render(state);
    info.render(state);
    phone.render(state);
    if (state.status === 'over' && !resultsShown) {
      resultsShown = true;
      clock.stop();
      input.cancelAll();
      screens.showResults(summarize(state, content));
    }
  }

  function startGame(nextSeed = seed ?? ((Math.random() * 2 ** 32) >>> 0)) {
    clock.stop();
    state = newGame(content, { seed: nextSeed, debug });
    track('game_start');
    resultsShown = false;
    board.reset();
    effects.clear();
    log.reset();
    hud.reset();
    phone.reset();
    input.cancelAll();
    info.open(null);
    screens.hide();
    render();
    if (!manual) clock.start();
    return state;
  }

  // Fair pause when the tab is hidden (distinct from in-game interruptions, which never pause).
  document.addEventListener('visibilitychange', () => {
    if (manual) return;
    if (document.hidden && clock.running) {
      clock.stop();
      pausedByVisibility = true;
      $('[data-pause]').hidden = false;
    } else if (!document.hidden && pausedByVisibility) {
      pausedByVisibility = false;
      $('[data-pause]').hidden = true;
      if (state?.status === 'running') clock.start();
    }
  });
  // Audio is created only after a real user gesture (autoplay policy).
  root.addEventListener('pointerdown', () => audio.unlock(), { once: true });
  window.addEventListener('keydown', () => audio.unlock(), { once: true });

  return {
    ctx,
    board,
    input,
    get state() { return state; },
    startGame,
    showStart: () => screens.showStart(),
    tick(n = 1) { for (let i = 0; i < n; i++) step(state, content, content.difficulty.tuning.tickMs); },
    render,
    stop: () => clock.stop(),
    get running() { return clock.running; },
  };
}
