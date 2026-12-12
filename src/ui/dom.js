// Small DOM helpers shared by UI modules.
import { assetUrl } from '../engine/content.js';
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function fmtTime(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

// Render an asset from the manifest; missing files fall back to the placeholder glyph.
export function assetHTML(content, id, cls = '') {
  const a = content.idx.assets[id];
  const glyph = a?.placeholder?.glyph ?? '?';
  // A portrait used as a map icon (a character causing the incident) is shown as a round photo.
  if (a?.category === 'portrait') cls += ' sprite--face';
  if (a?.path) return `<img class="sprite ${cls}" src="${esc(assetUrl(content, a.path))}" alt="" draggable="false" data-fallback="${esc(glyph)}">`;
  return `<span class="glyph ${cls}" aria-hidden="true">${esc(glyph)}</span>`;
}

export function portraitHTML(content, characterId, size = '') {
  const c = content.idx.characters[characterId];
  const a = content.idx.assets[c?.asset];
  const cls = size ? ` portrait--${size}` : '';
  if (a?.path) return `<img class="portrait${cls}" src="${esc(assetUrl(content, a.path))}" alt="" data-fallback="${esc(c.glyph || c.initials)}">`;
  const mark = c?.glyph ? `<span class="portrait__glyph">${esc(c.glyph)}</span>` : esc(c?.initials || '?');
  return `<span class="portrait portrait--placeholder${cls}" style="--c:${esc(c?.color || '#555')}" aria-hidden="true">${mark}</span>`;
}

// Image attached to a chat message: the art file when it exists, otherwise a big placeholder glyph.
export function messageImageHTML(content, assetId) {
  if (!assetId) return '';
  return `<figure class="msg__image">${assetHTML(content, assetId)}</figure>`;
}

let fallbackInstalled = false;
export function installImageFallback() {
  if (fallbackInstalled) return;
  fallbackInstalled = true;
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.dataset.fallback) return;
    const span = document.createElement('span');
    span.className = `${img.className} glyph`;
    span.textContent = img.dataset.fallback;
    img.replaceWith(span);
  }, true);
}

// Update innerHTML only when the rendered markup actually changed.
export function setHTML(el, html) {
  if (el._html !== html) {
    el._html = html;
    el.innerHTML = html;
  }
}
