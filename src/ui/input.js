// Pointer Events input: drag & drop AND tap-source-then-tap-target, with
// pointer capture and explicit cancellation. No native HTML drag/drop.
// Every action is sent through ctx.command → engine/commands.js, which is the
// single place where the interruption gate rejects operational input.
import { canOperate } from '../engine/commands.js';

const DRAG_THRESHOLD_PX = 8;

export function createInput({ ctx, board, toolbarEl, ghostEl, onChange }) {
  let selection = null;
  let drag = null;
  let hoverSector = null;
  const content = ctx.content;

  const sourceFromEl = (el) => {
    const s = el.dataset.source;
    if (s === 'communique') return { kind: 'communique' };
    if (s?.startsWith('resource:')) return { kind: 'resource', type: s.slice(9) };
    return null;
  };
  const same = (a, b) => a && b && a.kind === b.kind && a.type === b.type && a.id === b.id;
  const blockedReason = () => (ctx.state?.status === 'running' ? 'blocked' : 'game_over');

  function ghostGlyph(source) {
    if (source.kind === 'resource') return content.idx.assets[content.idx.resources[source.type].asset]?.placeholder?.glyph;
    if (source.kind === 'group') return content.idx.assets['entity.group']?.placeholder?.glyph;
    return content.idx.assets[content.resources.communique.asset]?.placeholder?.glyph;
  }
  function showGhost(source) {
    ghostEl.textContent = ghostGlyph(source) || '•';
    ghostEl.hidden = false;
  }
  function moveGhost(x, y) { ghostEl.style.transform = `translate(${x}px, ${y}px)`; }
  function hideGhost() { ghostEl.hidden = true; hoverSector = null; }

  function release(d) {
    try { if (d.el.hasPointerCapture?.(d.pointerId)) d.el.releasePointerCapture(d.pointerId); } catch { /* ignore */ }
  }
  function begin(e, el, source, origin) {
    cancelDrag();
    drag = { pointerId: e.pointerId, el, source, origin, x0: e.clientX, y0: e.clientY, active: false };
    try { el.setPointerCapture(e.pointerId); } catch { /* synthetic or unsupported pointer */ }
  }
  function cancelDrag() {
    if (drag) release(drag);
    drag = null;
    hideGhost();
    onChange?.();
  }
  function select(src) {
    selection = src;
    onChange?.();
  }
  function cancelAll() {
    cancelDrag();
    selection = null;
    onChange?.();
  }

  function execute(source, p) {
    const st = ctx.state;
    const sid = board.sectorAt(st, p);
    if (source.kind === 'resource') {
      const inc = board.hitIncident(st, p, source.type);
      if (inc) return ctx.command({ type: 'dispatch', unitType: source.type, incidentId: inc.id });
      if (sid) return ctx.command({ type: 'dispatchToSector', unitType: source.type, sectorId: sid });
      return ctx.reject('invalid_target');
    }
    if (source.kind === 'group') return sid ? ctx.command({ type: 'evacuateToSector', groupId: source.id, sectorId: sid }) : ctx.reject('invalid_shelter');
    if (source.kind === 'communique') return sid ? ctx.command({ type: 'communique', sectorId: sid }) : ctx.reject('invalid_target');
    return ctx.reject('invalid_target');
  }

  function onToolbarDown(e) {
    const btn = e.target.closest('[data-source]');
    if (!btn || (e.button !== undefined && e.button !== 0)) return;
    e.preventDefault();
    if (!canOperate(ctx.state)) { ctx.reject(blockedReason()); return; }
    begin(e, btn, sourceFromEl(btn), 'toolbar');
  }
  function onBoardDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    if (!ctx.state) return;
    e.preventDefault();
    const p = board.toWorld(e.clientX, e.clientY);
    const g = canOperate(ctx.state) ? board.hitGroup(ctx.state, p) : null;
    begin(e, board.el, g ? { kind: 'group', id: g.id } : null, 'board');
  }
  function onMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (!drag.active) {
      if (!drag.source || Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < DRAG_THRESHOLD_PX) return;
      if (!canOperate(ctx.state)) { cancelDrag(); ctx.reject(blockedReason()); return; }
      drag.active = true;
      showGhost(drag.source);
      onChange?.();
    }
    moveGhost(e.clientX, e.clientY);
    const inside = board.containsClient(e.clientX, e.clientY);
    const hs = inside ? board.sectorAt(ctx.state, board.toWorld(e.clientX, e.clientY)) : null;
    if (hs !== hoverSector) { hoverSector = hs; onChange?.(); }
  }
  function onUp(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    drag = null;
    release(d);
    hideGhost();
    if (d.active) {
      if (!board.containsClient(e.clientX, e.clientY)) ctx.reject('drop_outside');
      else execute(d.source, board.toWorld(e.clientX, e.clientY));
      onChange?.();
      return;
    }
    if (d.origin === 'toolbar') {
      if (same(selection, d.source)) select(null);
      else select(d.source);
      return;
    }
    // Tap on the board.
    const p = board.toWorld(e.clientX, e.clientY);
    if (selection) {
      if (!canOperate(ctx.state)) { ctx.reject(blockedReason()); return; }
      if (execute(selection, p).ok) select(null);
      return;
    }
    if (d.source) { select(d.source); return; }
    ctx.openInfo(board.sectorAt(ctx.state, p));
  }
  function onCancel(e) {
    if (drag && e.pointerId === drag.pointerId) cancelDrag();
  }
  function onKey(e) {
    if (e.target.closest?.('input, textarea, button.modal__choice')) return;
    if (e.key === 'Escape') { cancelAll(); ctx.openInfo(null); return; }
    const order = content.resources.resources.map((r) => r.id);
    let src = null;
    const n = Number.parseInt(e.key, 10);
    if (n >= 1 && n <= order.length) src = { kind: 'resource', type: order[n - 1] };
    else if (e.key === 'c' || e.key === 'C' || e.key === String(order.length + 1)) src = { kind: 'communique' };
    if (!src) return;
    if (!canOperate(ctx.state)) { ctx.reject(blockedReason()); return; }
    select(same(selection, src) ? null : src);
  }

  toolbarEl.addEventListener('pointerdown', onToolbarDown);
  board.el.addEventListener('pointerdown', onBoardDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('keydown', onKey);

  return {
    get selection() { return selection; },
    get dragging() { return !!drag?.active; },
    get activeSource() { return drag?.active ? drag.source : selection; },
    get hoverSector() { return hoverSector; },
    select,
    cancelAll,
    destroy() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey);
    },
  };
}
