// Result card (1080×1920, Instagram Story) built from the editable SVG master
// assets/ui/result-card.svg. The template is fetched once from the same origin, parsed
// with DOMParser and cloned for every render. All texts are set with textContent (never
// interpolated into markup). The optional player photo stays on the device: it is
// cropped and embedded as a data URL, never uploaded or stored.
import { assetUrl } from '../engine/content.js';
import { fmtTime } from './dom.js';

const XLINK = 'http://www.w3.org/1999/xlink';
export const CARD_W = 1080;
export const CARD_H = 1920;
export const PHOTO_SIZE = 512;
export const PHOTO_MAX_BYTES = 15 * 1024 * 1024;
const MAX_TEXT_W = 888; // card inner width (96 px margins)
const FONT = 'Arial, Helvetica, sans-serif';
const MESSAGE = { maxLines: 3, size: 36, minSize: 24, centerY: 1452, top: 1388, bottom: 1514 };
const BRAND_MAX_W = 490; // room right of the crest, centred on x = 670
const URL_MAX_W = 580; // inside the blue pill

const templates = new Map();

// Same-origin SVG master from assets.json, parsed once and cloned for every render.
export function loadSvgTemplate(content, assetId) {
  if (!templates.has(assetId)) {
    const asset = content.idx.assets[assetId];
    const p = (asset?.path ? fetch(assetUrl(content, asset.path)) : Promise.reject(new Error('no template')))
      .then((r) => { if (!r.ok) throw new Error(`template ${r.status}`); return r.text(); })
      .then((text) => {
        const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
        if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'svg') throw new Error('invalid template');
        return doc;
      })
      .catch((e) => { templates.delete(assetId); throw e; });
    templates.set(assetId, p);
  }
  return templates.get(assetId);
}

export const loadCardTemplate = (content) => loadSvgTemplate(content, 'ui.result_card');

let measureCtx = null;
export function textWidth(text, size, weight = 'normal', style = 'normal', family = FONT) {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  measureCtx.font = `${style} ${weight} ${size}px ${family}`;
  return measureCtx.measureText(text).width;
}

// Shrinks the font until the text fits; textLength only as a last resort.
export function fitText(el, text, maxW, minSize, family = FONT) {
  el.textContent = text;
  el.removeAttribute('textLength');
  el.removeAttribute('lengthAdjust');
  // Attributes may be inherited from a parent <g>.
  const attr = (name) => { for (let n = el; n && n.getAttribute; n = n.parentNode) { const v = n.getAttribute(name); if (v) return v; } return null; };
  const weight = attr('font-weight') || 'normal';
  const style = attr('font-style') || 'normal';
  let size = Number(attr('font-size')) || 24;
  while (size > minSize && textWidth(text, size, weight, style, family) > maxW) size -= 1;
  el.setAttribute('font-size', size);
  if (textWidth(text, size, weight, style, family) > maxW) {
    el.setAttribute('textLength', maxW);
    el.setAttribute('lengthAdjust', 'spacingAndGlyphs');
  }
  return size;
}

export function wrapLines(text, size, maxW, { weight = 'normal', style = 'italic', family = FONT } = {}) {
  const lines = [];
  let line = '';
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    const test = line ? `${line} ${word}` : word;
    if (line && textWidth(test, size, weight, style, family) > maxW) { lines.push(line); line = word; } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

// Centred, at most three lines, smaller font when needed; never reaches the footer rule.
function setMessage(el, text) {
  const full = `«${text}»`;
  let size = MESSAGE.size;
  let lines = wrapLines(full, size, MAX_TEXT_W);
  while (lines.length > MESSAGE.maxLines && size > MESSAGE.minSize) lines = wrapLines(full, (size -= 2), MAX_TEXT_W);
  if (lines.length > MESSAGE.maxLines) {
    lines = lines.slice(0, MESSAGE.maxLines);
    let last = lines[MESSAGE.maxLines - 1];
    while (last.length > 1 && textWidth(`${last}…»`, size, 'normal', 'italic') > MAX_TEXT_W) last = last.slice(0, -1);
    lines[MESSAGE.maxLines - 1] = `${last.replace(/[»\s]+$/, '')}…»`;
  }
  const lineH = Math.round(size * 1.22);
  const first = Math.round(MESSAGE.centerY - ((lines.length - 1) * lineH) / 2 + size * 0.35);
  el.textContent = '';
  el.setAttribute('font-size', size);
  el.setAttribute('y', first);
  lines.forEach((l, i) => {
    const t = el.ownerDocument.createElementNS(el.namespaceURI, 'tspan');
    t.setAttribute('x', '540');
    if (i) t.setAttribute('dy', lineH); else t.setAttribute('y', first);
    t.textContent = l;
    if (textWidth(l, size, 'normal', 'italic') > MAX_TEXT_W) {
      t.setAttribute('textLength', MAX_TEXT_W);
      t.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    }
    el.appendChild(t);
  });
}

// Returns a filled clone of the template's <svg> root.
export function buildCard(templateDoc, content, summary, { nickname = '', url = '', photo = null } = {}) {
  const svg = templateDoc.documentElement.cloneNode(true);
  const $ = (id) => svg.querySelector(`[id="${id}"]`);
  const RU = content.ui.results;
  const S = content.results.shareCard;
  fitText($('rank-title'), summary.rank.title.toLocaleUpperCase('es'), MAX_TEXT_W, 30);
  fitText($('player-name'), String(nickname).trim().slice(0, 24), MAX_TEXT_W, 20);
  fitText($('score'), summary.score.toLocaleString('es-PY'), MAX_TEXT_W, 60);
  fitText($('score-caption'), `${RU.score} · ${fmtTime(summary.timeMs)}`, MAX_TEXT_W, 24);
  const stat = (k) => String(summary.stats[k] ?? 0);
  $('incidents-resolved').textContent = stat('resolved');
  $('cascades-prevented').textContent = stat('prevented');
  $('groups-evacuated').textContent = stat('evacuated');
  $('meetings-survived').textContent = stat('meetings');
  setMessage($('rank-message'), summary.message);
  const [b1, b2] = [$('brand-line-1'), $('brand-line-2')];
  if (b1 && b2 && Array.isArray(S.brandLines)) {
    const size = Math.min(fitText(b1, S.brandLines[0], BRAND_MAX_W, 30), fitText(b2, S.brandLines[1] ?? '', BRAND_MAX_W, 30));
    b1.setAttribute('font-size', size);
    b2.setAttribute('font-size', size);
  }
  const shownUrl = S.displayUrl || url.replace(/^https?:\/\//, '').replace(/\/$/, '');
  if ($('game-url') && shownUrl) fitText($('game-url'), shownUrl, URL_MAX_W, 18);
  const img = $('player-photo');
  if (photo && img) {
    img.setAttribute('href', photo);
    img.setAttributeNS(XLINK, 'xlink:href', photo);
    img.setAttribute('visibility', 'visible');
    $('photo-placeholder')?.setAttribute('visibility', 'hidden');
  }
  return svg;
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed'));
    img.src = src;
  });
}

export function cardObjectUrl(svg) {
  const xml = new XMLSerializer().serializeToString(svg);
  return URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
}

// Standalone SVG → Image → 1080×1920 canvas → PNG Blob.
export async function renderCardPng(svg) {
  const url = cardObjectUrl(svg);
  try {
    const img = await loadImage(url);
    const canvas = document.createElement('canvas');
    canvas.width = CARD_W;
    canvas.height = CARD_H;
    canvas.getContext('2d').drawImage(img, 0, 0, CARD_W, CARD_H);
    return await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Local image file → centre-cropped 512×512 JPEG data URL. Throws 'type' or 'size' or 'decode'.
export async function preparePhoto(file) {
  if (!file || !/^image\//.test(file.type || '')) throw new Error('type');
  if (!(file.size > 0) || file.size > PHOTO_MAX_BYTES) throw new Error('size');
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url).catch(() => { throw new Error('decode'); });
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) throw new Error('decode');
    const side = Math.min(w, h);
    const canvas = document.createElement('canvas');
    canvas.width = PHOTO_SIZE;
    canvas.height = PHOTO_SIZE;
    const g = canvas.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
    return canvas.toDataURL('image/jpeg', 0.88);
  } finally {
    URL.revokeObjectURL(url);
  }
}
