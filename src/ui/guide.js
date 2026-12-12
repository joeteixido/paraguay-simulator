// "¿Cómo se juega?": one-page illustrated guide in a scrollable modal.
// Player-initiated, so opening it pauses the clock (unlike in-game interruptions).
// The "who do I send" table is built from incidents.json, so it never drifts from the rules.
import { esc, assetHTML, portraitHTML } from './dom.js';

const ARROW = '<svg viewBox="0 0 160 48" aria-hidden="true"><path class="guide__dash" d="M8 34 Q76 2 140 26"/><path d="M128 12 L144 28 L122 36"/></svg>';

export function createGuide(el, content, { onOpen, onClose }) {
  const G = content.ui.guide;
  const img = (id) => assetHTML(content, id);

  const scenes = {
    dispatch: `<div class="guide__scene">
      <span class="guide__car">${img('vehicle.army')}</span>${ARROW}<span class="guide__spot">${img('incident.fallen_tree')}</span></div>`,
    evacuate: `<div class="guide__scene guide__scene--river">
      <span class="guide__spot">${img('entity.group')}</span>${ARROW}<span class="guide__tent">${img('entity.shelter')}</span></div>`,
    phone: `<div class="guide__scene guide__scene--chat">${portraitHTML(content, 'sole')}
      <div class="guide__chat"><span>${esc(G.chat.them)}</span><span>${esc(G.chat.you)}</span></div></div>`,
    stability: `<div class="guide__scene guide__scene--bar">
      <span class="guide__bar">${esc(content.ui.hud.stability)}<i></i></span>${img('item.inspection')}</div>`,
  };

  function fleetHTML(r) {
    const items = content.incidents.templates
      .filter((t) => t.required.flat().includes(r.id))
      .map((t) => `<li data-incident="${esc(t.id)}">${img(t.asset)}${esc(t.label)}${t.required.length > 1 ? '&nbsp;*' : ''}</li>`);
    if (r.id === 'sen') items.push(`<li>${img('entity.group')}${esc(G.families)}</li>`);
    return `<div class="guide__fleet" data-unit="${esc(r.id)}"><b>${img(r.asset)}${esc(r.label)}</b><ul>${items.join('')}</ul></div>`;
  }

  function build() {
    el.innerHTML = `
      <header class="guide__head">
        <h2 id="guide-title">${esc(G.title)}</h2>
        <button type="button" class="guide__close" data-guide-close aria-label="${esc(G.close)}">✕</button>
      </header>
      <div class="guide__body" tabindex="0" aria-labelledby="guide-title">
        <div class="guide__steps">
          ${G.steps.map((s) => `<section><div aria-hidden="true">${scenes[s.scene]}</div><h3>${esc(s.title)}</h3><p>${esc(s.text)}</p></section>`).join('')}
        </div>
        <section class="guide__who">
          <h3>${esc(G.whoTitle)}</h3>
          ${content.resources.resources.map(fleetHTML).join('')}
          ${G.notes.map((n) => `<p class="guide__note">${esc(n)}</p>`).join('')}
        </section>
      </div>`;
  }

  el.addEventListener('click', (e) => {
    // A click on the dialog element itself is a click on its backdrop.
    if (e.target === el || e.target.closest('[data-guide-close]')) el.close();
  });
  el.addEventListener('close', onClose);

  return {
    get isOpen() { return el.open; },
    open() {
      if (el.open) return;
      if (!el.firstElementChild) build(); // images load only when somebody asks for the guide
      onOpen();
      el.showModal();
      el.querySelector('.guide__body').scrollTop = 0;
    },
    close() { if (el.open) el.close(); },
  };
}
