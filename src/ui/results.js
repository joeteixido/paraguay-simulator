// Start screen, results screen, local best score and the 1080×1920 (Instagram Story) share card.
import { esc, fmtTime } from './dom.js';
import { assetUrl } from '../engine/content.js';
import { track } from './analytics.js';
import { load, save } from './storage.js';
import { renderCardPng, cardObjectUrl, preparePhoto, loadCardTemplate, buildCard } from './sharecard.js';
import { newspaperSvgFor } from './newspaper-card.js';

export function createScreens(el, content, ctx) {
  const R = content.results;
  const U = content.ui;
  let current = null;

  let cleanup = () => {};
  function hide() { cleanup(); el.hidden = true; el.innerHTML = ''; current = null; }

  // Pre-game welcome modal. The simulation has not started yet (no clock, no audio):
  // this is not an in-game interruption. Background is the idle board, dimmed.
  function showStart() {
    cleanup();
    current = 'start';
    const W = U.welcome;
    const hero = content.idx.assets['ui.welcome_hero'];
    el.hidden = false;
    el.classList.add('screen--modal', 'screen--welcome');
    el.innerHTML = `
      <section class="welcome" role="dialog" aria-modal="true" aria-labelledby="welcome-title" aria-describedby="welcome-desc">
        ${hero ? `<img class="welcome__hero" src="${esc(assetUrl(content, hero.path))}" width="${hero.width}" height="${hero.height}" alt="${esc(W.heroAlt)}">` : ''}
        <h1 id="welcome-title" class="welcome__title">${esc(U.title)} <span class="welcome__beta">${esc(W.beta)}</span></h1>
        <p class="welcome__difficulty">${esc(W.difficulty)}</p>
        <p class="welcome__slogan">${esc(W.slogan)}</p>
        <div id="welcome-desc">${W.paragraphs.map((p) => `<p class="welcome__text">${esc(p).replace(/\n/g, '<br>')}</p>`).join('')}</div>
        <button type="button" class="welcome__start" data-play>${esc(W.cta)}</button>
        <p class="welcome__disclaimer">${esc(W.disclaimer)}</p>
      </section>`;
    const btn = el.querySelector('[data-play]');
    let started = false;
    btn.addEventListener('click', () => {
      if (started) return; // one game per click, never two clocks
      started = true;
      ctx.startGame();
    });
    // Focus containment: the CTA is the only control, so Tab always stays on it.
    const trap = (e) => {
      if (e.key === 'Tab') { e.preventDefault(); btn.focus(); }
    };
    el.addEventListener('keydown', trap);
    cleanup = () => {
      el.removeEventListener('keydown', trap);
      el.classList.remove('screen--modal', 'screen--welcome');
      cleanup = () => {};
    };
    // Focused for keyboard users; no focus ring until the keyboard is actually used.
    btn.focus({ preventScroll: true, focusVisible: false });
  }

  // End-of-game modal: the newspaper front page is the main output; the credential
  // card is a secondary preview. Both are built client-side from the real game data.
  function showResults(summary) {
    cleanup();
    current = 'results';
    const best = Number(load('best', 0)) || 0;
    const isBest = !summary.debug && summary.score > best;
    if (isBest) save('best', summary.score);
    const RU = U.results;
    const RI = R.ui;
    el.hidden = false;
    el.classList.add('screen--modal');
    el.innerHTML = `
      <div class="endgame" role="dialog" aria-modal="true" aria-labelledby="endgame-title">
        <figure class="endgame__paper">
          <img class="endgame__paper-img" alt="${esc(RI.paperPreview)}" width="1080" height="1920" data-paper-preview hidden>
          <figcaption class="endgame__loading" data-paper-loading>${esc(RI.generating)}</figcaption>
        </figure>
        <header class="endgame__head">
          <h1 id="endgame-title">${esc(RI.endTitle)}</h1>
          <p class="results__rank">${esc(summary.rank.title)}</p>
          <p class="results__msg">${esc(summary.message)}</p>
          <p class="results__score"><b>${summary.score.toLocaleString('es-PY')}</b> <span>${esc(RU.score)}</span> · ${fmtTime(summary.timeMs)}</p>
          <p class="results__best">${summary.debug ? esc(RU.debugNote) : isBest ? `🏆 ${esc(RU.newBest)}` : `${esc(RU.best)}: ${Math.max(best, summary.score).toLocaleString('es-PY')}`}</p>
        </header>
        <section class="endgame__card" aria-label="${esc(RI.cardTitle)}">
          <img class="results__preview" alt="${esc(RI.cardPreview)}" width="1080" height="1920" data-card-preview hidden>
          <div class="results__share-controls">
            <p class="endgame__card-title">${esc(RI.cardTitle)}</p>
            <label class="results__nick">${esc(RI.nameLabel)} <input type="text" maxlength="24" autocomplete="nickname" placeholder="${esc(RU.nicknamePlaceholder)}" data-nick></label>
            <div class="results__photo" data-photo-controls hidden>
              <label class="btn btn--small results__photo-btn"><span data-photo-label>${esc(RI.photoAdd)}</span><input class="visually-hidden" type="file" accept="image/*" data-photo></label>
              <button type="button" class="btn btn--small" data-photo-remove hidden>${esc(RI.photoRemove)}</button>
              <p class="results__photo-note">${esc(RI.photoNote)}</p>
            </div>
          </div>
        </section>
        <div class="endgame__actions">
          <button type="button" class="btn btn--primary" data-download-paper>${esc(RI.downloadPaper)}</button>
          <button type="button" class="btn" data-download-card>${esc(RI.downloadCard)}</button>
          <button type="button" class="btn btn--dark" data-again>${esc(RI.playAgain)}</button>
        </div>
        <p class="screen__fiction endgame__fiction">${esc(RI.fictionNotice)}</p>
      </div>`;
    const nick = () => el.querySelector('[data-nick]').value.trim().slice(0, 24);
    // Optional player photo (credential only): in memory while this modal is open.
    let photo = null;
    let paperUrl = null;
    let cardUrl = null;
    let cardTimer = 0;
    let alive = true;
    const paperImg = el.querySelector('[data-paper-preview]');
    const cardImg = el.querySelector('[data-card-preview]');
    const photoInput = el.querySelector('[data-photo]');
    const removeBtn = el.querySelector('[data-photo-remove]');
    const cardOpts = () => ({ nickname: nick(), url: gameUrl(content), photo });
    const showPaper = async () => {
      try {
        const svg = await newspaperSvgFor(content, summary);
        if (!alive) return;
        paperUrl = cardObjectUrl(svg);
        paperImg.src = paperUrl;
        paperImg.hidden = false;
        el.querySelector('[data-paper-loading]').hidden = true;
      } catch {
        el.querySelector('[data-paper-loading]').hidden = true;
      }
    };
    const refreshCard = async () => {
      try {
        const tpl = await loadCardTemplate(content);
        if (!alive) return;
        const next = cardObjectUrl(buildCard(tpl, content, summary, cardOpts()));
        if (cardUrl) URL.revokeObjectURL(cardUrl);
        cardUrl = next;
        cardImg.src = next;
        cardImg.hidden = false;
        el.querySelector('[data-photo-controls]').hidden = false;
      } catch {
        // Template unavailable: the classic card is used for download.
      }
    };
    cleanup = () => {
      alive = false;
      clearTimeout(cardTimer);
      for (const u of [paperUrl, cardUrl]) if (u) URL.revokeObjectURL(u);
      paperUrl = cardUrl = null;
      photo = null;
      el.classList.remove('screen--modal');
      cleanup = () => {};
    };
    const setPhoto = (dataUrl) => {
      photo = dataUrl;
      removeBtn.hidden = !photo;
      el.querySelector('[data-photo-label]').textContent = photo ? RI.photoChange : RI.photoAdd;
      refreshCard();
    };
    el.querySelector('[data-nick]').addEventListener('input', () => {
      clearTimeout(cardTimer);
      cardTimer = setTimeout(refreshCard, 250);
    });
    photoInput.addEventListener('change', async () => {
      const file = photoInput.files?.[0];
      photoInput.value = '';
      if (!file) return;
      try {
        setPhoto(await preparePhoto(file));
      } catch {
        ctx.toast(RI.photoInvalid, 'bad');
      }
    });
    removeBtn.addEventListener('click', () => setPhoto(null));
    showPaper();
    refreshCard();
    el.querySelector('[data-again]').addEventListener('click', () => ctx.startGame());
    // Buttons stay usable while an export is being generated, but never run twice at once.
    const busy = (btn, job) => async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      try { await job(); } finally { btn.disabled = false; }
    };
    const paperBtn = el.querySelector('[data-download-paper]');
    paperBtn.addEventListener('click', busy(paperBtn, async () => {
      track('share', { method: 'download_paper', score: summary.score });
      const blob = await makeShareCard(content, summary);
      if (blob) downloadBlob(blob, `presidencia-simulator-diario-${summary.score}.png`);
    }));
    const cardBtn = el.querySelector('[data-download-card]');
    cardBtn.addEventListener('click', busy(cardBtn, async () => {
      track('share', { method: 'download_card', score: summary.score });
      const blob = await makeCredential(content, summary, cardOpts());
      if (blob) downloadBlob(blob, `presidencia-simulator-credencial-${summary.score}.png`);
    }));
    paperBtn.focus({ preventScroll: true });
  }

  return { showStart, showResults, hide, get current() { return current; } };
}

export function gameUrl(content) {
  return content.ui.gameUrl || `${location.origin}${location.pathname}`;
}

function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function wrap(g, text, x, y, maxW, lineH) {
  const words = String(text).split(/\s+/);
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (g.measureText(test).width > maxW && line) {
      g.fillText(line, x, y);
      y += lineH;
      line = w;
    } else line = test;
  }
  if (line) g.fillText(line, x, y);
  return y + lineH;
}

export function drawShareCard(canvas, content, summary, { nickname = '', url = '' } = {}) {
  const S = content.results.shareCard;
  const W = S.width;
  const H = S.height;
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');
  const font = (w, px) => `${w} ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  // Story format (1080×1920): Instagram covers ~250 px at the top and bottom with its own UI,
  // so all text stays between y = safe and y = H - safe.
  const safe = 250;
  const fit = (text, weight, px, maxW) => { let s = px; g.font = font(weight, s); while (s > 20 && g.measureText(text).width > maxW) g.font = font(weight, --s); };
  g.fillStyle = '#f4e9d8';
  g.fillRect(0, 0, W, H);
  // Header band
  const headH = safe + 220;
  g.fillStyle = '#d64b2a';
  g.fillRect(0, 0, W, headH);
  g.fillStyle = '#fff8ec';
  g.textAlign = 'center';
  fit(S.headline, 800, 62, W - 100);
  g.fillText(S.headline, W / 2, safe + 85);
  g.font = font(600, 40);
  g.fillText(S.subtitle, W / 2, safe + 150);
  // Decorative river stripe
  g.strokeStyle = '#5f9ccc';
  g.lineWidth = 26;
  g.beginPath();
  g.moveTo(-20, headH + 60);
  g.bezierCurveTo(300, headH - 10, 700, headH + 150, W + 20, headH + 30);
  g.stroke();
  // Rank & message
  g.fillStyle = '#2b2118';
  g.font = font(800, 84);
  let y = wrap(g, summary.rank.title, W / 2, headH + 190, W - 140, 92);
  g.font = font('italic 500', 44);
  g.fillStyle = '#5b4a3a';
  y = wrap(g, `«${summary.message}»`, W / 2, y + 10, W - 180, 56);
  // Score
  g.fillStyle = '#d64b2a';
  g.font = font(900, 190);
  g.fillText(summary.score.toLocaleString('es-PY'), W / 2, y + 190);
  g.fillStyle = '#2b2118';
  g.font = font(600, 40);
  g.fillText(`${content.ui.results.score} · ${fmtTime(summary.timeMs)}`, W / 2, y + 250);
  // Stats
  const st = content.ui.results.stats;
  const entries = Object.entries(st).slice(0, 6);
  const top = y + 340;
  entries.forEach(([k, label], i) => {
    const cx = i % 2 === 0 ? W * 0.28 : W * 0.72;
    const cy = top + Math.floor(i / 2) * 96;
    g.fillStyle = '#fff8ec';
    g.fillRect(cx - 230, cy - 52, 460, 80);
    g.fillStyle = '#2b2118';
    g.font = font(800, 38);
    g.fillText(String(summary.stats[k] ?? 0), cx, cy - 8);
    g.font = font(500, 24);
    g.fillText(label, cx, cy + 20);
  });
  // Nickname
  if (nickname) {
    g.font = font(700, 44);
    g.fillStyle = '#2b2118';
    g.fillText(`— ${nickname.slice(0, 24)}`, W / 2, top + 3 * 96 + 40);
  }
  // Footer
  const footH = safe + 160;
  g.fillStyle = '#2b2118';
  g.fillRect(0, H - footH, W, footH);
  g.fillStyle = '#fff8ec';
  g.font = font(700, 40);
  g.fillText(S.challenge, W / 2, H - footH + 60);
  g.font = font(500, 30);
  if (url) g.fillText(url.replace(/^https?:\/\//, '').slice(0, 60), W / 2, H - footH + 105);
  fit(content.results.ui.fictionNotice, 400, 22, W - 80);
  g.fillText(content.results.ui.fictionNotice, W / 2, H - footH + 142);
  return canvas;
}

// Newspaper front page (main share image); the classic canvas card stays as fallback.
export async function makeShareCard(content, summary) {
  try {
    return await renderCardPng(await newspaperSvgFor(content, summary));
  } catch {
    return makeClassicCard(content, summary, {});
  }
}

// Credential card (secondary download) from assets/ui/result-card.svg.
export async function makeCredential(content, summary, opts = {}) {
  try {
    const tpl = await loadCardTemplate(content);
    return await renderCardPng(buildCard(tpl, content, summary, opts));
  } catch {
    return makeClassicCard(content, summary, opts);
  }
}

export function makeClassicCard(content, summary, opts) {
  const canvas = drawShareCard(document.createElement('canvas'), content, summary, opts);
  return new Promise((resolve) => {
    try { canvas.toBlob((b) => resolve(b), 'image/png'); } catch { resolve(null); }
  });
}
