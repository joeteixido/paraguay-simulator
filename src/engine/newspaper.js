// Final newspaper front page data. Per-rank texts and photo come from
// newspaper.json; numbers and the two short stories come from the actual game
// (stats + journal). Pure and deterministic.

const fill = (text, params = {}) => String(text ?? '').replace(/\{(\w+)\}/g, (_, k) => (params[k] ?? ''));

export function fmtClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

// Share of incidents solved over solved + lost; 50% when nothing happened yet.
export function approvalOf(stats) {
  const done = stats.resolved || 0;
  const total = done + (stats.failed || 0);
  return total ? Math.round((done / total) * 100) : 50;
}

// The rank's own page, or the closest lower rank that has one (e.g. new top ranks).
export function paperEntry(content, rankId) {
  const P = content.newspaper || {};
  const ranks = content.results.ranks;
  let i = ranks.findIndex((r) => r.id === rankId);
  if (i < 0) i = 0;
  for (; i >= 0; i--) if (P[ranks[i].id]) return P[ranks[i].id];
  return P[ranks[0].id];
}

function topSector(entries) {
  const by = {};
  for (const e of entries) if (e.sector) by[e.sector] = (by[e.sector] || 0) + 1;
  let best = null;
  for (const [id, n] of Object.entries(by)) if (!best || n > best.n) best = { id, n };
  return best;
}

// "Vecinos de X aprueban su gestión": the neighbourhood where most problems were solved.
export function neighborsTitle(content, journal) {
  const N = content.results.newspaper;
  const top = topSector(journal.filter((e) => e.type === 'resolved' || e.type === 'evacuated'));
  const label = top && content.idx.sectors[top.id]?.label;
  return label ? fill(N.neighbors.title, { sector: label }) : null;
}

// A single remarkable action: the fastest critical incident solved (else the fastest one).
export function featTitle(content, journal) {
  const N = content.results.newspaper;
  const solved = journal.filter((e) => e.type === 'resolved' && e.ms > 0);
  const critical = (e) => !!content.idx.templates[e.tpl]?.critical;
  const pool = solved.some(critical) ? solved.filter(critical) : solved;
  const best = pool.reduce((a, e) => (!a || e.ms < a.ms ? e : a), null);
  if (!best) return null;
  const sector = content.idx.sectors[best.sector]?.label || '';
  return fill(N.feat.titles[best.tpl] || N.feat.titleDefault, { sector, incident: content.idx.templates[best.tpl]?.label || '' });
}

export function buildNewspaper(content, summary) {
  const N = content.results.newspaper;
  const entry = paperEntry(content, summary.rank.id);
  const journal = summary.journal || [];
  const briefs = entry.briefs || ['', ''];
  const quote = String(entry.quote || '').trim();
  return {
    rankTitle: summary.rank.title,
    headline: entry.headline,
    deck: entry.deck,
    quote: /^[«"“]/.test(quote) ? quote : `«${quote}»`,
    image: entry.image || null,
    works: N.works.map((w) => {
      const n = summary.stats[w.stat] ?? 0;
      return fill(n === 1 ? w.one : w.many, { n: n.toLocaleString('es-PY') });
    }),
    briefLabels: N.briefLabels,
    briefs: [neighborsTitle(content, journal) || briefs[0], featTitle(content, journal) || briefs[1]],
    score: summary.score,
    duration: fill(N.duration, { time: fmtClock(summary.timeMs) }),
    approval: approvalOf(summary.stats),
  };
}
