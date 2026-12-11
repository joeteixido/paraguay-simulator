// ?debug=1 panel: seed display, spawn incidents, force interruption/storm,
// adjust river and stability, restart, end the game now (optionally with a rank). Hidden in normal play; debug sessions
// never store a best score.
import { esc } from './dom.js';

export function createDebug(el, content, ctx) {
  const tpls = content.incidents.templates.map((t) => `<option value="${t.id}">${esc(t.label)}</option>`).join('');
  const ranks = content.results.ranks.map((r) => `<option value="${r.id}">${esc(r.title)}</option>`).join('');
  const ints = content.interruptions.interruptions.map((d) => `<option value="${d.id}">${esc(d.id)} (${d.mode})</option>`).join('');
  el.innerHTML = `
    <details${window.innerWidth >= 900 ? ' open' : ''}><summary>debug</summary>
      <div class="debug__row"><select data-tpl>${tpls}</select><button type="button" data-spawn>spawn</button></div>
      <div class="debug__row"><select data-int>${ints}</select><button type="button" data-int-go>interrupt</button></div>
      <div class="debug__row"><button type="button" data-storm>storm</button><button type="button" data-river="10">río +10</button><button type="button" data-river="-10">río −10</button></div>
      <div class="debug__row"><button type="button" data-stab="-20">estab −20</button><button type="button" data-restart>restart</button></div>
      <div class="debug__row"><select data-rank><option value="">rango actual</option>${ranks}</select><button type="button" data-end>terminar</button></div>
    </details>`;
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.matches('[data-spawn]')) ctx.command({ type: 'debugSpawn', templateId: el.querySelector('[data-tpl]').value });
    else if (b.matches('[data-int-go]')) ctx.command({ type: 'debugInterrupt', defId: el.querySelector('[data-int]').value });
    else if (b.matches('[data-storm]')) ctx.command({ type: 'debugStorm' });
    else if (b.dataset.river) ctx.command({ type: 'debugRiver', delta: Number(b.dataset.river) });
    else if (b.dataset.stab) ctx.command({ type: 'debugStability', delta: Number(b.dataset.stab) });
    else if (b.matches('[data-restart]')) ctx.startGame();
    else if (b.matches('[data-end]')) ctx.command({ type: 'debugEnd', rankId: el.querySelector('[data-rank]').value || undefined });
  });
}
