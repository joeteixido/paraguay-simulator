// Final newspaper front page: turns the game journal (what the player did and what
// happened) into headline, main works and two short stories. Pure and deterministic;
// all texts come from results.json → newspaper.

const fill = (text, params = {}) => String(text ?? '').replace(/\{(\w+)\}/g, (_, k) => (params[k] ?? ''));

function fmtClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// Share of incidents solved over solved + lost; 50% when nothing happened yet.
export function approvalOf(stats) {
  const done = stats.resolved || 0;
  const total = done + (stats.failed || 0);
  return total ? Math.round((done / total) * 100) : 50;
}

function matches(entry, m) {
  if (entry.type !== m.type) return false;
  if (m.templates && !m.templates.includes(entry.tpl)) return false;
  if (m.def && entry.def !== m.def) return false;
  if (m.choice && entry.choice !== m.choice) return false;
  if (m.type === 'choice' && entry.auto) return false; // only what the player chose
  return true;
}

function topSector(entries) {
  const by = {};
  for (const e of entries) if (e.sector) by[e.sector] = (by[e.sector] || 0) + 1;
  let best = null;
  for (const [id, n] of Object.entries(by)) if (!best || n > best.n) best = { id, n };
  return best;
}

export function buildNewspaper(content, summary, { nickname = '' } = {}) {
  const N = content.results.newspaper;
  const journal = summary.journal || [];
  const seed = summary.seed >>> 0;
  const pick = (list, salt) => list[(seed + salt) % list.length];
  const label = (id) => content.idx.sectors[id]?.label || N.place;
  const stage = content.difficulty.stages[summary.stageIndex ?? 0]?.label || '';
  const time = fmtClock(summary.timeMs);
  const approval = approvalOf(summary.stats);

  const head = N.headlines.find((h) => approval >= h.minApproval) || N.headlines[N.headlines.length - 1];
  const headline = fill(head.text, { rank: summary.rank.title, approval });

  // Main works: biggest achievements first (weight × how many times).
  const works = [];
  for (const w of N.works) {
    const hits = journal.filter((e) => matches(e, w.match));
    if (!hits.length) continue;
    const people = hits.reduce((a, e) => a + (e.people || 0), 0);
    const top = topSector(hits);
    const one = hits.length === 1;
    works.push({
      score: w.weight * hits.length + (w.match.type === 'evacuated' ? people / 40 : 0),
      text: fill(one ? w.one : w.many, { n: hits.length, people, sector: top ? label(top.id) : N.place }),
    });
  }
  works.sort((a, b) => b.score - a.score);
  const mainWorks = works.slice(0, 4).map((w) => w.text);
  for (const f of N.fallbackWorks) {
    if (mainWorks.length >= 4) break;
    mainWorks.push(fill(f, { time, meetings: summary.stats.meetings || 0, stage }));
  }

  // "Vecinos de X aprueban su gestión": the neighbourhood where most problems were solved.
  const solvedHere = topSector(journal.filter((e) => e.type === 'resolved' || e.type === 'evacuated'));
  const neighbors = solvedHere
    ? { title: fill(N.neighbors.title, { sector: label(solvedHere.id) }), body: fill(pick(N.neighbors.bodies, 1), { n: solvedHere.n }) }
    : { title: N.neighbors.titleNone, body: pick(N.neighbors.bodiesNone, 1) };

  // A single remarkable action: the fastest critical incident solved (else the fastest one).
  const solved = journal.filter((e) => e.type === 'resolved' && e.ms > 0);
  const isCritical = (e) => !!content.idx.templates[e.tpl]?.critical;
  const pool = solved.some(isCritical) ? solved.filter(isCritical) : solved;
  const best = pool.reduce((a, e) => (!a || e.ms < a.ms ? e : a), null);
  const feat = best
    ? {
        title: fill(N.feat.titles[best.tpl] || N.feat.titleDefault, { sector: label(best.sector), incident: content.idx.templates[best.tpl]?.label || '' }),
        body: fill(pick(N.feat.bodies, 2), { s: Math.max(1, Math.round(best.ms / 1000)) }),
      }
    : { title: N.feat.titleNone, body: N.feat.bodyNone };

  const nick = String(nickname || '').trim().slice(0, 24);
  return {
    name: N.name,
    tagline: N.tagline,
    strip: N.strip,
    edition: fill(N.edition, { n: (seed % 900) + 100 }),
    price: N.price,
    headline,
    approval,
    caption: nick ? fill(N.captionNick, { nick }) : N.caption,
    worksTitle: N.worksTitle,
    works: mainWorks,
    neighbors,
    feat,
    scoreLabel: N.scoreLabel,
    score: summary.score,
    timeLine: fill(N.timeLine, { time, stage }),
    footer: N.footer,
    rankId: summary.rank.id,
    rankTitle: summary.rank.title,
  };
}
