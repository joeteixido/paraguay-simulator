// Fake newspaper front page (1080×1920, shareable) from the SVG master
// assets/ui/newspaper.svg. Texts come from engine/newspaper.js and are set with
// textContent only. The rank photo and the optional player photo are embedded as
// data URLs so the exported image is self-contained. Nothing is uploaded or stored.
import { assetUrl } from '../engine/content.js';
import { buildNewspaper } from '../engine/newspaper.js';
import { loadSvgTemplate, fitText, wrapLines, textWidth } from './sharecard.js';

const XLINK = 'http://www.w3.org/1999/xlink';
const SERIF = "Georgia, 'Times New Roman', 'Liberation Serif', 'DejaVu Serif', serif";
const LAYOUT = {
  headline: { x: 540, top: 362, bottom: 640, maxW: 960, maxLines: 3, size: 80, minSize: 52, lh: 1.08 },
  works: { x: 60, top: 1272, bottom: 1678, maxW: 560, size: 30, minSize: 22, lh: 1.18, gap: 22, maxLines: 3 },
  side1: { x: 676, top: 1210, bottom: 1432, maxW: 344 },
  side2: { x: 676, top: 1462, bottom: 1680, maxW: 344 },
};

export const loadNewspaperTemplate = (content) => loadSvgTemplate(content, 'ui.newspaper');

const photoCache = new Map();
// Rank photo (assets.json "rank.<id>") as a data URL; null while the art is a placeholder.
export function loadRankPhoto(content, rankId) {
  const asset = content.idx.assets[`rank.${rankId}`];
  if (!asset?.path) return Promise.resolve(null);
  if (!photoCache.has(asset.path)) {
    const p = fetch(assetUrl(content, asset.path))
      .then((r) => { if (!r.ok) throw new Error('photo'); return r.blob(); })
      .then((b) => new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result);
        fr.onerror = reject;
        fr.readAsDataURL(b);
      }))
      .catch(() => { photoCache.delete(asset.path); return null; });
    photoCache.set(asset.path, p);
  }
  return photoCache.get(asset.path);
}

// Writes wrapped lines as <tspan>s starting at baseline `y`; returns the next free y.
function writeLines(el, lines, { x, y, size, lh }) {
  el.textContent = '';
  el.setAttribute('font-size', size);
  el.setAttribute('y', y);
  const step = Math.round(size * lh);
  lines.forEach((l, i) => {
    const t = el.ownerDocument.createElementNS(el.namespaceURI, 'tspan');
    t.setAttribute('x', x);
    if (i) t.setAttribute('dy', step); else t.setAttribute('y', y);
    t.textContent = l;
    el.appendChild(t);
  });
  return y + step * (lines.length - 1) + Math.round(size * 0.35);
}

function fitBlock(el, text, { maxW, maxLines, size, minSize }) {
  const weight = el.getAttribute('font-weight') || 'normal';
  const style = el.getAttribute('font-style') || 'normal';
  const opts = { weight, style, family: SERIF };
  let s = size;
  let lines = wrapLines(text, s, maxW, opts);
  while (lines.length > maxLines && s > minSize) lines = wrapLines(text, (s -= 2), maxW, opts);
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    let last = lines[maxLines - 1];
    while (last.length > 1 && textWidth(`${last}…`, s, weight, style, SERIF) > maxW) last = last.slice(0, -1);
    lines[maxLines - 1] = `${last.trimEnd()}…`;
  }
  return { lines, size: s };
}

// Headline centred vertically in its band.
function setHeadline(el, text) {
  const L = LAYOUT.headline;
  const { lines, size } = fitBlock(el, text, L);
  const step = Math.round(size * L.lh);
  const blockH = step * (lines.length - 1) + size * 0.72;
  const first = Math.round(L.top + (L.bottom - L.top - blockH) / 2 + size * 0.72);
  writeLines(el, lines, { x: L.x, y: first, size, lh: L.lh });
}

// A title + body story inside a box; shrinks both until they fit.
function setStory(titleEl, bodyEl, story, box) {
  for (let k = 0; k < 6; k++) {
    const tSize = 31 - k * 2;
    const bSize = 23 - k;
    const t = fitBlock(titleEl, story.title, { maxW: box.maxW, maxLines: 4, size: tSize, minSize: tSize });
    const b = fitBlock(bodyEl, story.body, { maxW: box.maxW, maxLines: 5, size: bSize, minSize: bSize });
    const titleTop = box.top + Math.round(t.size * 0.9);
    const afterTitle = writeLines(titleEl, t.lines, { x: box.x, y: titleTop, size: t.size, lh: 1.12 });
    const bodyTop = afterTitle + 14 + Math.round(b.size * 0.9);
    const end = writeLines(bodyEl, b.lines, { x: box.x, y: bodyTop, size: b.size, lh: 1.25 });
    if (end <= box.bottom || k === 5) return;
  }
}

function setWorks(svg, works) {
  const L = LAYOUT.works;
  for (let size = L.size; size >= L.minSize; size -= 2) {
    let y = L.top;
    const blocks = works.map((w, i) => {
      const el = svg.querySelector(`[id="work-${i + 1}"]`);
      const { lines } = fitBlock(el, `• ${w}`, { maxW: L.maxW, maxLines: L.maxLines, size, minSize: size });
      const first = y + Math.round(size * 0.9);
      const end = first + Math.round(size * L.lh) * (lines.length - 1) + Math.round(size * 0.35);
      const b = { el, lines, first };
      y = end + L.gap;
      return b;
    });
    if (y - L.gap <= L.bottom || size - 2 < L.minSize) {
      for (const b of blocks) writeLines(b.el, b.lines, { x: L.x, y: b.first, size, lh: L.lh });
      return;
    }
  }
}

function setImage(img, dataUrl) {
  img.setAttribute('href', dataUrl);
  img.setAttributeNS(XLINK, 'xlink:href', dataUrl);
  img.setAttribute('visibility', 'visible');
}

function longDate(now) {
  try {
    return new Intl.DateTimeFormat('es-PY', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

// Returns a filled clone of the newspaper master.
export function buildNewspaperSvg(templateDoc, content, summary, { nickname = '', photo = null, rankPhoto = null, now = new Date() } = {}) {
  const paper = buildNewspaper(content, summary, { nickname });
  const svg = templateDoc.documentElement.cloneNode(true);
  const $ = (id) => svg.querySelector(`[id="${id}"]`);
  const set = (id, text, maxW, minSize) => { const el = $(id); if (el) fitText(el, text, maxW, minSize, SERIF); };
  set('strip', paper.strip, 920, 14);
  set('paper-name', paper.name, 960, 60);
  set('paper-tagline', paper.tagline, 960, 16);
  set('paper-date', `${content.results.newspaper.place}, ${longDate(now)}`, 470, 14);
  set('paper-edition', paper.edition, 200, 14);
  set('paper-price', paper.price, 230, 14);
  setHeadline($('headline'), paper.headline);
  set('caption', paper.caption, 960, 16);
  set('works-title', paper.worksTitle.toLocaleUpperCase('es'), 560, 18);
  setWorks(svg, paper.works);
  setStory($('side1-title'), $('side1-body'), paper.neighbors, LAYOUT.side1);
  setStory($('side2-title'), $('side2-body'), paper.feat, LAYOUT.side2);
  set('score-label', paper.scoreLabel, 520, 16);
  set('score-time', paper.timeLine, 560, 14);
  set('score', paper.score.toLocaleString('es-PY'), 380, 40);
  const url = content.results.shareCard.displayUrl;
  if (url) set('game-url', url, 960, 16);
  set('footer', paper.footer, 960, 12);
  set('rank-photo-label', paper.rankTitle.toLocaleUpperCase('es'), 880, 20);
  if (rankPhoto) {
    setImage($('rank-photo'), rankPhoto);
    $('rank-photo-placeholder')?.setAttribute('visibility', 'hidden');
  }
  if (photo) {
    setImage($('player-photo'), photo);
    $('player-inset')?.setAttribute('visibility', 'visible');
  }
  return svg;
}
