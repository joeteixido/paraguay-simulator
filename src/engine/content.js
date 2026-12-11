// Loads and validates the JSON content. URLs are resolved relative to this
// module, so the game works from any static hosting subpath.

export const CONTENT_FILES = ['sectors', 'resources', 'incidents', 'interruptions', 'characters', 'difficulty', 'assets', 'ui', 'results', 'sounds', 'newspaper'];

export async function loadContent(base = new URL('../data/', import.meta.url)) {
  const entries = await Promise.all(
    CONTENT_FILES.map(async (name) => {
      const res = await fetch(new URL(`${name}.json`, base));
      if (!res.ok) throw new Error(`No se pudo cargar ${name}.json (${res.status})`);
      return [name, await res.json()];
    })
  );
  const content = indexContent(Object.fromEntries(entries));
  // Asset paths in assets.json are relative to the game root (where index.html lives).
  content.assetBase = new URL('../../', import.meta.url).href;
  return content;
}

export function assetUrl(content, path) {
  return content.assetBase ? new URL(path, content.assetBase).href : path;
}

const byId = (list) => Object.fromEntries(list.map((x) => [x.id, x]));

export function indexContent(content) {
  content.idx = {
    resources: byId(content.resources.resources),
    templates: byId(content.incidents.templates),
    interruptions: byId(content.interruptions.interruptions),
    characters: byId(content.characters.characters),
    assets: byId(content.assets.assets),
    sectors: byId(content.sectors.sectors),
  };
  return content;
}

export function validateContent(c) {
  const errors = [];
  const err = (m) => errors.push(m);
  const { world } = c.sectors;
  const resIds = new Set(c.resources.resources.map((r) => r.id));
  const tplIds = new Set(c.incidents.templates.map((t) => t.id));
  const assetIds = new Set();
  const checkAsset = (id, where) => { if (id && !assetIds.has(id)) err(`${where}: asset "${id}" no existe en assets.json`); };

  for (const a of c.assets.assets) {
    if (assetIds.has(a.id)) err(`asset duplicado: ${a.id}`);
    assetIds.add(a.id);
    if (a.path != null && (/^[a-z]+:/i.test(a.path) || a.path.startsWith('/'))) err(`asset ${a.id}: la ruta debe ser relativa`);
    if (!a.source || !a.license) err(`asset ${a.id}: falta source/license`);
  }

  const sectorIds = new Set();
  const cells = new Set();
  for (const s of c.sectors.sectors) {
    if (sectorIds.has(s.id)) err(`sector duplicado: ${s.id}`);
    sectorIds.add(s.id);
    const key = `${s.row},${s.col}`;
    if (cells.has(key)) err(`celda duplicada: ${key}`);
    if (s.anchor) {
      const { width, height, cols, rows } = c.sectors.world;
      const [ax, ay] = s.anchor, cw = width / cols, chh = height / rows;
      if (!(ax >= s.col * cw && ax <= (s.col + 1) * cw && ay >= s.row * chh && ay <= (s.row + 1) * chh)) err(`sector ${s.id}: anchor fuera de su celda`);
    }
    cells.add(key);
    if (s.row < 0 || s.row >= world.rows || s.col < 0 || s.col >= world.cols) err(`sector fuera de la grilla: ${s.id}`);
  }
  const zoneSectors = new Set();
  for (const z of c.sectors.floodZones) {
    for (const s of z.sectors) {
      if (!sectorIds.has(s)) err(`zona ${z.id}: sector ${s} no existe`);
      zoneSectors.add(s);
    }
    if (!(z.secondWave > z.threshold)) err(`zona ${z.id}: secondWave debe ser mayor que threshold`);
  }
  for (const sh of c.sectors.shelters) {
    if (!sectorIds.has(sh.sectorId)) err(`albergue ${sh.id}: sector inexistente`);
    if (zoneSectors.has(sh.sectorId)) err(`albergue ${sh.id}: está en zona inundable`);
  }

  for (const r of c.resources.resources) {
    if (!sectorIds.has(r.baseSectorId)) err(`recurso ${r.id}: base inexistente`);
    if (!(r.count > 0)) err(`recurso ${r.id}: count inválido`);
    checkAsset(r.asset, `recurso ${r.id}`);
  }
  checkAsset(c.resources.communique.asset, 'comunicado');

  const seenTpl = new Set();
  for (const t of c.incidents.templates) {
    if (seenTpl.has(t.id)) err(`incidente duplicado: ${t.id}`);
    seenTpl.add(t.id);
    checkAsset(t.asset, `incidente ${t.id}`);
    for (const slot of [...(t.required || []), ...(t.severeExtra || [])]) {
      if (!Array.isArray(slot) || !slot.length) err(`incidente ${t.id}: slot vacío`);
      for (const type of slot) if (!resIds.has(type)) err(`incidente ${t.id}: recurso ${type} inexistente`);
    }
    if (!t.passive && !(t.required || []).length) err(`incidente ${t.id}: sin unidades requeridas`);
    for (const p of t.propagation || []) if (!tplIds.has(p.to)) err(`incidente ${t.id}: propaga a ${p.to} inexistente`);
  }
  for (const id of ['flooded_sector', 'protest', 'shelter_aid', 'security_alert']) if (!tplIds.has(id)) err(`falta plantilla obligatoria ${id}`);

  const chars = new Set(c.characters.characters.map((x) => x.id));
  for (const ch of c.characters.characters) checkAsset(ch.asset, `personaje ${ch.id}`);
  const checkEffects = (effects, where) => {
    for (const e of effects || []) {
      if (e.resource && e.resource !== 'random' && !resIds.has(e.resource)) err(`${where}: recurso ${e.resource} inexistente`);
      if (e.template && !tplIds.has(e.template)) err(`${where}: plantilla ${e.template} inexistente`);
      for (const t of e.templates || []) if (!tplIds.has(t)) err(`${where}: plantilla ${t} inexistente`);
      if (e.effects) checkEffects(e.effects, where);
    }
  };
  if (c.sounds) {
    const sids = new Set();
    for (const s of c.sounds.sounds || []) {
      if (sids.has(s.id)) err(`sonido duplicado: ${s.id}`);
      sids.add(s.id);
      if (s.path && !/^assets\/audio\/.+\.(mp3|ogg|wav|m4a)$/.test(s.path)) err(`sonido ${s.id}: ruta inválida ${s.path}`);
    }
    for (const [cid, v] of Object.entries(c.sounds.characters || {})) {
      if (!chars.has(cid)) err(`sonido de personaje inexistente: ${cid}`);
      if (!sids.has(v.sound)) err(`personaje ${cid}: sonido ${v.sound} inexistente`);
    }
    for (const [tid, sid] of Object.entries(c.sounds.incidents || {})) {
      if (!c.idx.templates[tid]) err(`sonido de incidente inexistente: ${tid}`);
      if (!sids.has(sid)) err(`incidente ${tid}: sonido ${sid} inexistente`);
    }
  }
  for (const d of c.interruptions.interruptions) {
    if (!chars.has(d.characterId)) err(`interrupción ${d.id}: personaje ${d.characterId} inexistente`);
    if (!['log_only', 'pending', 'mandatory'].includes(d.mode)) err(`interrupción ${d.id}: modo inválido`);
    const lineChoices = (d.lines || []).some((l) => l && typeof l === 'object' && l.choices);
    if (d.defaultChoice && !lineChoices && !(d.choices || []).some((x) => x.id === d.defaultChoice)) err(`interrupción ${d.id}: defaultChoice inexistente`);
    if (d.mode !== 'log_only' && d.lockMs == null) err(`interrupción ${d.id}: falta lockMs (duración acotada)`);
    if (d.mode !== 'log_only' && ((d.choices || []).length || lineChoices) && d.timeoutMs == null) err(`interrupción ${d.id}: falta timeoutMs`);
    checkEffects(d.effects, `interrupción ${d.id}`);
    checkEffects(d.onStart, `interrupción ${d.id}`);
    for (const ch of d.choices || []) checkEffects(ch.effects, `interrupción ${d.id}/${ch.id}`);
    for (const l of d.lines || []) {
      if (typeof l === 'string') continue;
      if (!l?.text) err(`interrupción ${d.id}: línea sin texto`);
      if (l.choices) {
        for (const ch of l.choices) checkEffects(ch.effects, `interrupción ${d.id}/${ch.id}`);
        if (d.defaultChoice && !l.choices.some((x) => x.id === d.defaultChoice)) err(`interrupción ${d.id}: una línea no tiene la respuesta por defecto ${d.defaultChoice}`);
      }
      checkAsset(l?.image, `interrupción ${d.id} (imagen)`);
    }
    if (d.mode === 'log_only' && (d.lines || []).some((l) => typeof l !== 'string')) err(`interrupción ${d.id}: las líneas con imagen solo sirven en mensajes`);
  }

  const st = c.difficulty.stages;
  for (let i = 1; i < st.length; i++) if (st[i].fromMs <= st[i - 1].fromMs) err('etapas de dificultad fuera de orden');

  const ranks = c.results.ranks;
  if (ranks.length < 10) err(`results.json debe tener al menos 10 rangos (tiene ${ranks.length})`);
  for (let i = 0; i < ranks.length; i++) {
    if ((ranks[i].messages || []).length < 3) err(`rango ${ranks[i].id}: menos de 3 mensajes`);
    if (i && ranks[i].minScore <= ranks[i - 1].minScore) err('rangos fuera de orden');
  }

  // newspaper.json: one front page per rank (ranks without an entry reuse the closest lower one).
  const paper = c.newspaper || {};
  const rankIds = new Set(ranks.map((r) => r.id));
  if (!paper[ranks[0].id]) err(`newspaper.json: falta la tapa del rango ${ranks[0].id}`);
  for (const [id, p] of Object.entries(paper)) {
    if (!rankIds.has(id)) err(`newspaper.json: rango desconocido ${id}`);
    for (const k of ['headline', 'deck', 'quote']) if (typeof p[k] !== 'string' || !p[k]) err(`newspaper.json ${id}: falta ${k}`);
    if (p.image != null && (!/^assets\/.+\.(png|jpe?g|webp)$/i.test(p.image))) err(`newspaper.json ${id}: ruta de imagen inválida ${p.image}`);
    if (p.briefs && (!Array.isArray(p.briefs) || p.briefs.length < 2)) err(`newspaper.json ${id}: briefs necesita 2 títulos`);
  }
  return errors;
}
