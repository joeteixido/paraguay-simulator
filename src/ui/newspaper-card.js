// Newspaper front page (1080×1920) from the SVG master assets/ui/newspaper.svg.
// Keeps the designer's positions and sizes: each text field is wrapped in place and
// only shrinks when it would not fit. Texts are set with textContent only. The rank
// photo is embedded as a data URL so the export is self-contained.
import { assetUrl } from '../engine/content.js';
import { buildNewspaper } from '../engine/newspaper.js';
import { loadSvgTemplate, wrapLines, textWidth } from './sharecard.js';

const XLINK = 'http://www.w3.org/1999/xlink';
const HEADLINE_BOTTOM = 712; // last headline baseline, clear of the deck (deck baseline 771)
const SANS = "'Liberation Sans', Arial, Helvetica, sans-serif";

// Text boxes of the master (x from the SVG; width up to the column edge).
const FIELDS = {
  'edition-date': { maxW: 560, maxLines: 1, minSize: 14 },
  'masthead-top': { maxW: 560, maxLines: 1, minSize: 20 },
  'masthead-name': { maxW: 560, maxLines: 1, minSize: 48 },
  'rank-title': { maxW: 975, maxLines: 1, minSize: 40 },
  headline: { maxW: 975, maxLines: 2, minSize: 44 },
  // (rank title + headline flow together; see fitHeadlineBlock)
  deck: { maxW: 985, maxLines: 2, minSize: 22 },
  'work-1': { maxW: 300, maxLines: 2, minSize: 18 },
  'work-2': { maxW: 300, maxLines: 2, minSize: 18 },
  'work-3': { maxW: 300, maxLines: 2, minSize: 18 },
  'work-4': { maxW: 300, maxLines: 2, minSize: 18 },
  score: { maxW: 470, maxLines: 1, minSize: 40 },
  quote: { maxW: 455, maxLines: 4, minSize: 20, bottom: 1444 },
  'brief-label-1': { maxW: 470, maxLines: 1, minSize: 14 },
  'brief-label-2': { maxW: 470, maxLines: 1, minSize: 14 },
  'brief-1': { maxW: 470, maxLines: 3, minSize: 24, bottom: 1645 },
  'brief-2': { maxW: 470, maxLines: 3, minSize: 24, bottom: 1645 },
  duration: { maxW: 1000, maxLines: 1, minSize: 16 },
  'public-url': { maxW: 1000, maxLines: 1, minSize: 18 },
};

export const loadNewspaperTemplate = (content) => loadSvgTemplate(content, 'ui.newspaper');

// Heavy display face (Archivo Black, SIL OFL) for the masthead and the rank title.
// Registered in the page (so text is measured with it) and embedded in the SVG as
// a data URL (an SVG drawn as an image cannot load external fonts).
let heavyFont = null;
export function loadHeavyFont(content) {
  const a = content.idx.assets['font.heavy'];
  if (!a) return Promise.resolve(null);
  heavyFont ??= fetch(assetUrl(content, a.path))
    .then((r) => { if (!r.ok) throw new Error('font'); return r.arrayBuffer(); })
    .then(async (buf) => {
      const face = new FontFace(a.family, buf, { weight: '100 900' });
      await face.load();
      document.fonts.add(face);
      let bin = '';
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return `@font-face { font-family: '${a.family}'; font-weight: 100 900; src: url(data:font/ttf;base64,${btoa(bin)}) format('truetype'); }`;
    })
    .catch(() => { heavyFont = null; return null; });
  return heavyFont;
}

const photoCache = new Map();
// Cover photo for the rank (newspaper.json "image") as a data URL; null if missing.
export function loadCoverPhoto(content, path) {
  if (!path) return Promise.resolve(null);
  if (!photoCache.has(path)) {
    const p = fetch(assetUrl(content, path))
      .then((r) => { if (!r.ok) throw new Error('photo'); return r.blob(); })
      .then((b) => new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result);
        fr.onerror = reject;
        fr.readAsDataURL(b);
      }))
      .catch(() => { photoCache.delete(path); return null; });
    photoCache.set(path, p);
  }
  return photoCache.get(path);
}

// Wraps `text` into the element's own box: same x, same first baseline (top-aligned),
// same line spacing ratio as the master; shrinks the font only if needed.
function fitInto(el, text, { maxW, maxLines, minSize, bottom, startSize, lineRatio }) {
  if (!el) return;
  const size0 = Number(el.getAttribute('font-size')) || 30;
  const weight = el.getAttribute('font-weight') || 'normal';
  const style = el.getAttribute('font-style') || 'normal';
  const x = el.getAttribute('x');
  const y0 = Number(el.getAttribute('y'));
  const dys = [...el.querySelectorAll('tspan')].map((t) => Number(t.getAttribute('dy'))).filter((d) => d > 0);
  const ratio = lineRatio ?? (dys.length ? dys[0] / size0 : 1.16);
  const family = el.getAttribute('font-family') || SANS;
  const opts = { weight, style, family };
  let size = Math.min(startSize ?? size0, size0);
  let lines = wrapLines(text, size, maxW, opts);
  const tooTall = (s, n) => bottom && y0 - size0 * 0.8 + s * 0.8 + Math.round(s * ratio) * (n - 1) > bottom;
  while ((lines.length > maxLines || lines.some((l) => textWidth(l, size, weight, style, family) > maxW) || tooTall(size, lines.length)) && size > minSize) {
    size -= 1;
    lines = wrapLines(text, size, maxW, opts);
  }
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    let last = lines[maxLines - 1];
    while (last.length > 1 && textWidth(`${last}…`, size, weight, style, family) > maxW) last = last.slice(0, -1);
    lines[maxLines - 1] = `${last.trimEnd()}…`;
  }
  const first = Math.round(y0 - size0 * 0.8 + size * 0.8);
  const step = Math.round(size * ratio);
  el.textContent = '';
  el.setAttribute('font-size', size);
  el.setAttribute('y', first);
  lines.forEach((l, i) => {
    const t = el.ownerDocument.createElementNS(el.namespaceURI, 'tspan');
    t.setAttribute('x', x);
    if (i) t.setAttribute('dy', step); else t.setAttribute('y', first);
    t.textContent = l;
    if (textWidth(l, size, weight, style, family) > maxW) {
      t.setAttribute('textLength', maxW);
      t.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    }
    el.appendChild(t);
  });
}

// Rank title + headline are one text in capitals: it flows over up to 3 lines from the
// rank title's position, with one size and one line step (the master's headline step).
function fitHeadlineBlock(rankEl, headEl, rankText, headText) {
  if (!rankEl || !headEl) return;
  const head0 = Number(headEl.getAttribute('font-size'));
  const dy0 = Number([...headEl.querySelectorAll('tspan')].map((t) => t.getAttribute('dy')).find((d) => Number(d) > 0)) || Math.round(head0 * 1.2);
  fitInto(rankEl, `${rankText} ${headText}`, { ...FIELDS.headline, maxLines: 3, bottom: HEADLINE_BOTTOM, lineRatio: dy0 / head0 });
  headEl.textContent = '';
}

function longDate(now) {
  try {
    return new Intl.DateTimeFormat('es-PY', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
      .format(now).replace(/,/g, '').toLocaleUpperCase('es');
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

// Returns a filled clone of the newspaper master.
export function buildNewspaperSvg(templateDoc, content, summary, { coverPhoto = null, fontCss = null, now = new Date() } = {}) {
  const paper = buildNewspaper(content, summary);
  const svg = templateDoc.documentElement.cloneNode(true);
  if (fontCss) {
    const style = svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = fontCss;
    svg.insertBefore(style, svg.firstChild);
  }
  const $ = (id) => svg.querySelector(`[id="${id}"]`);
  const put = (id, text) => fitInto($(id), text, FIELDS[id]);
  put('edition-date', longDate(now));
  const [top, name] = content.results.newspaper.masthead || [];
  if (top) put('masthead-top', top);
  if (name) put('masthead-name', name);
  fitHeadlineBlock($('rank-title'), $('headline'), paper.rankTitle.toLocaleUpperCase('es'), paper.headline.toLocaleUpperCase('es'));
  put('deck', paper.deck);
  paper.works.forEach((w, i) => put(`work-${i + 1}`, w));
  put('score', paper.score.toLocaleString('es-PY'));
  put('quote', paper.quote);
  put('brief-label-1', paper.briefLabels[0]);
  put('brief-label-2', paper.briefLabels[1]);
  put('brief-1', paper.briefs[0]);
  put('brief-2', paper.briefs[1]);
  put('duration', paper.duration);
  const url = content.results.shareCard.displayUrl;
  const playAt = content.results.newspaper.playAt;
  if (url) put('public-url', playAt ? playAt.replace('{url}', url) : url);
  const img = $('cover-photo');
  if (coverPhoto && img) {
    img.setAttribute('href', coverPhoto);
    img.setAttributeNS(XLINK, 'xlink:href', coverPhoto);
    img.setAttribute('visibility', 'visible');
    $('photo-placeholder')?.setAttribute('visibility', 'hidden');
  } else if (img) {
    img.setAttribute('visibility', 'hidden');
  }
  return svg;
}

export async function newspaperSvgFor(content, summary, opts = {}) {
  const entryImage = buildNewspaper(content, summary).image;
  const [tpl, coverPhoto, fontCss] = await Promise.all([loadNewspaperTemplate(content), loadCoverPhoto(content, entryImage), loadHeavyFont(content)]);
  return buildNewspaperSvg(tpl, content, summary, { ...opts, coverPhoto, fontCss });
}
