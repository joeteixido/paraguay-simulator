// Blocking interruption modal. Root-level overlay; the backdrop is translucent
// so the player can watch the city keep running underneath.
import { esc, portraitHTML } from './dom.js';

export function createModal(el, content, ctx) {
  const t = content.ui.modal;
  let uid = null;
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-choice]');
    if (b && !b.disabled) ctx.command({ type: 'chooseInterruption', choiceId: b.dataset.choice });
  });
  function build(a) {
    const def = content.idx.interruptions[a.defId];
    const ch = content.idx.characters[def.characterId];
    const choices = (def.choices || []).map((c) => `<button type="button" class="modal__choice" data-choice="${esc(c.id)}" disabled>${esc(c.label)}</button>`).join('');
    el.innerHTML = `
      <div class="modal__backdrop"></div>
      <section class="modal" role="alertdialog" aria-modal="true" aria-labelledby="modal-title">
        <header class="modal__head">${portraitHTML(content, def.characterId)}
          <div><h2 id="modal-title">${esc(def.title)}</h2><p class="modal__who">${esc(ch.name)} · <small>${esc(ch.role)}</small></p></div>
        </header>
        <blockquote class="modal__line">«${esc(a.line)}»</blockquote>
        <div class="modal__timer"><i data-bar></i></div>
        <p class="modal__running">⏱ ${esc(t.simRunning)} <span data-left></span></p>
        <div class="modal__choices">${choices}</div>
      </section>`;
  }
  return {
    render(state) {
      const a = state.activeInterruption;
      if (!a) {
        if (uid !== null) { uid = null; el.hidden = true; el.innerHTML = ''; }
        return;
      }
      if (a.uid !== uid) {
        uid = a.uid;
        build(a);
        el.hidden = false;
        ctx.onModalOpen?.();
      }
      const ready = a.elapsedMs >= a.lockMs && !a.holding;
      if (a.holding) {
        const b = el.querySelector(`[data-choice="${a.holding.choiceId}"]`);
        const def = content.idx.interruptions[a.defId];
        const label = def.choices.find((c) => c.id === a.holding.choiceId)?.holdLabel;
        if (b && label && b.textContent !== label) { b.textContent = label; b.classList.add('is-holding'); }
      }
      el.querySelector('[data-bar]').style.width = `${Math.max(0, 100 - (a.elapsedMs / a.timeoutMs) * 100)}%`;
      el.querySelector('[data-left]').textContent = `${Math.max(0, Math.ceil((a.timeoutMs - a.elapsedMs) / 1000))}s`;
      for (const b of el.querySelectorAll('[data-choice]')) {
        if (b.disabled === ready) {
          b.disabled = !ready;
          if (ready && b === el.querySelector('[data-choice]')) b.focus({ preventScroll: true });
        }
      }
    },
    reset() { uid = null; el.hidden = true; el.innerHTML = ''; },
  };
}
