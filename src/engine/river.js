// Fictional accelerated river level, seeded storms and hand-defined flood zones.
// `riverLevel` is a game variable, not a hydrological measurement.
import { randRange } from './rng.js';
import { tuning, addLog, emit, clamp } from './state.js';
import { stage } from './difficulty.js';
import { spawnIncident, closeIncident } from './incidents.js';
import { spawnGroup, onZoneRecede } from './evacuation.js';

export function scheduleNextStorm(state, content) {
  state.storm.nextStormAt = state.elapsedMs + randRange(state, stage(state, content).stormGapMs);
}

export function startStorm(state, content, durationMs = tuning(content).storm.durationMs) {
  const storm = state.storm;
  storm.active = true;
  storm.intensity = stage(state, content).stormIntensity;
  storm.endsAt = state.elapsedMs + randRange(state, durationMs);
  state.stats.storms++;
  addLog(state, content, 'storm_start', {}, 'critical');
  emit(state, 'storm_start');
  state.signals.push('storm');
}

export function updateRiver(state, content, dt) {
  const T = tuning(content).river;
  const st = stage(state, content);
  const storm = state.storm;
  if (!storm.active && state.elapsedMs >= storm.nextStormAt) startStorm(state, content);
  else if (storm.active && state.elapsedMs >= storm.endsAt) {
    storm.active = false;
    storm.intensity = 0;
    storm.recedeUntil = state.elapsedMs + T.recedeAfterStormMs;
    scheduleNextStorm(state, content);
    addLog(state, content, 'storm_end', {}, 'good');
    emit(state, 'storm_end');
  }
  let perMin = st.riverRisePerMin + (storm.active ? T.stormBonusPerMin * storm.intensity : 0);
  if (!storm.active && state.elapsedMs < storm.recedeUntil) perMin -= T.recedePerMin;
  state.riverLevel = clamp(state.riverLevel + (perMin * dt) / 60000, 0, 100);
  updateFloodZones(state, content);
}

export function updateFloodZones(state, content) {
  const hysteresis = tuning(content).river.floodHysteresis;
  const level = state.riverLevel;
  content.sectors.floodZones.forEach((def, i) => {
    const zone = state.floodZones[i];
    if (!zone.flooded && level >= def.threshold) {
      zone.flooded = true;
      zone.wave = 1;
      for (const sid of def.sectors) {
        state.sectors[sid].flooded = true;
        spawnIncident(state, content, 'flooded_sector', sid, { ignoreCap: true, cause: 'flood' });
        for (let k = 0; k < def.groupsPerWave; k++) spawnGroup(state, content, sid, def.id);
      }
      state.signals.push('flood');
      emit(state, 'flood', { zoneId: def.id });
    } else if (zone.flooded && zone.wave === 1 && level >= def.secondWave) {
      zone.wave = 2;
      for (const sid of def.sectors) {
        addLog(state, content, 'flood_wave', { sector: state.sectors[sid].label }, 'critical');
        for (let k = 0; k < def.groupsPerWave; k++) spawnGroup(state, content, sid, def.id);
      }
      state.signals.push('flood');
    } else if (zone.flooded && level < def.threshold - hysteresis) {
      zone.flooded = false;
      zone.wave = 0;
      for (const sid of def.sectors) {
        state.sectors[sid].flooded = false;
        for (const inc of state.incidents) {
          if (inc.status === 'open' && inc.sectorId === sid && inc.templateId === 'flooded_sector') closeIncident(state, content, inc);
        }
        addLog(state, content, 'flood_recede', { sector: state.sectors[sid].label }, 'good');
      }
      onZoneRecede(state, content, def.id);
      emit(state, 'flood_recede', { zoneId: def.id });
    }
  });
}
