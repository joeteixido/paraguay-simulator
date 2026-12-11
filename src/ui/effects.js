// Visual-only effects: tomato splats (tap to clear), toasts. These never touch
// simulation state; the engine only emits `tomato` events.
import { esc, assetHTML } from './dom.js';

export function createEffects(layerEl, toastEl, content) {
  const T = content.difficulty.tuning.ui;
  let toastTimer = 0;
  layerEl.addEventListener('pointerdown', (e) => {
    const t = e.target.closest('.tomato');
    if (!t) return;
    e.stopPropagation();
    e.preventDefault();
    t.classList.add('is-cleared');
    setTimeout(() => t.remove(), 200);
  });
  return {
    // avoid: screen points (critical markers) that must stay legible.
    tomato(avoid = []) {
      const splats = layerEl.querySelectorAll('.tomato:not(.is-cleared)');
      if (splats.length >= T.maxTomatoes) return;
      const w = window.innerWidth;
      const h = window.innerHeight;
      const size = Math.round(Math.min(110, Math.max(70, w * 0.2)));
      let x = 0;
      let y = 0;
      for (let k = 0; k < 10; k++) {
        x = Math.random() * (w - size);
        y = Math.random() * (h - size);
        if (avoid.every((p) => Math.hypot(p.x - (x + size / 2), p.y - (y + size / 2)) > size * 0.9)) break;
      }
      const n = document.createElement('button');
      n.type = 'button';
      n.className = 'tomato';
      n.setAttribute('aria-label', 'Limpiar tomate');
      n.style.cssText = `left:${x}px;top:${y}px;width:${size}px;height:${size}px;--r:${Math.round(Math.random() * 360)}deg`;
      n.innerHTML = assetHTML(content, 'effect.tomato');
      layerEl.appendChild(n);
      setTimeout(() => { n.classList.add('is-cleared'); setTimeout(() => n.remove(), 300); }, T.tomatoLifeMs);
    },
    toast(text, tone = 'bad') {
      toastEl.innerHTML = `<span class="tone-${esc(tone)}">${esc(text)}</span>`;
      toastEl.classList.add('is-visible');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastEl.classList.remove('is-visible'), 1800);
    },
    clear() {
      layerEl.innerHTML = '';
      toastEl.classList.remove('is-visible');
    },
  };
}
