// === ZOMBIE_WAVES ===
// Pure night-wave, horde (N7/14/21), and siege (N26-29) planner driven by settings.json -> waves.
// Returns null or { kind: 'night' | 'horde' | 'siege', size, headsToBase, night, maxAlive }.
// Zero Three.js, zero DOM, zero window.

import { scaled } from '../core/difficulty.js';

export function resolveWavesConfig(config = null) {
  const w = config?.waves || {};
  const rawSizes = Array.isArray(w.sizeByWeek) && w.sizeByWeek.length ? w.sizeByWeek : [3, 4, 5, 6];
  const h = w.hordes || {};
  const s = w.siege || {};
  const hordeNights = Array.isArray(h.nights) && h.nights.length ? h.nights.map((n) => Math.max(1, Math.floor(Number(n) || 1))) : [7, 14, 21];
  const hordeSizes = Array.isArray(h.sizes) && h.sizes.length ? h.sizes.map((n) => Math.max(1, Math.floor(Number(n) || 1))) : [6, 8, 10];
  return {
    enabled: w.enabled !== undefined ? Boolean(w.enabled) : true,
    firstNight: Math.max(1, Math.floor(Number(w.firstNight ?? 3))),
    maxAliveToSpawn: Math.max(0, Math.floor(Number(w.maxAliveToSpawn ?? 2))),
    sizeByWeek: rawSizes.map((n) => Math.max(1, Math.floor(Number(n) || 1))),
    maxAlive: Math.max(1, Math.floor(Number(w.maxAlive ?? 12))),
    edgeMarginTiles: Math.max(2, Math.floor(Number(w.edgeMarginTiles ?? 6))),
    localPressureDistM: Math.max(15, Number(w.localPressureDistM ?? 48)),
    staleDriftHours: Math.max(4, Number(w.staleDriftHours ?? 24)),
    spawnHour: Math.max(0, Math.min(23.9, Number(w.spawnHour ?? config?.time?.nightStart ?? 20))),
    hordes: { nights: hordeNights, sizes: hordeSizes, maxAlive: Math.max(1, Math.floor(Number(h.maxAlive ?? 18))) },
    siege: {
      firstNight: Math.max(1, Math.floor(Number(s.firstNight ?? 26))),
      lastNight: Math.max(1, Math.floor(Number(s.lastNight ?? 29))),
      size: Math.max(1, Math.floor(Number(s.size ?? 4))),
      maxAlive: Math.max(1, Math.floor(Number(s.maxAlive ?? 14))),
    },
  };
}

export function getNextHordeInfo(day, config = null) {
  const cfg = resolveWavesConfig(config);
  const d = Math.max(1, Math.floor(Number(day) || 1));
  for (let i = 0; i < cfg.hordes.nights.length; i += 1) {
    const n = cfg.hordes.nights[i];
    if (n >= d) {
      return { night: n, inDays: n - d, size: cfg.hordes.sizes[Math.min(i, cfg.hordes.sizes.length - 1)] };
    }
  }
  return null;
}

export function getNextSiegeInfo(day, config = null) {
  const cfg = resolveWavesConfig(config);
  const d = Math.max(1, Math.floor(Number(day) || 1));
  if (getNextHordeInfo(d, cfg)) return null;
  if (d < cfg.siege.firstNight) {
    return { night: cfg.siege.firstNight, inDays: cfg.siege.firstNight - d, size: cfg.siege.size };
  }
  return null;
}

// === PLAN_WAVE ===
// aliveCount = roaming/wave alive (excludes army garrison); localAliveCount (optional) = roaming alive within localPressureDistM.
export function planWave(day, hour, aliveCount, configOrCfg = null, localAliveCount = null) {
  const cfg = configOrCfg && typeof configOrCfg.maxAliveToSpawn === 'number' && configOrCfg.hordes && configOrCfg.siege
    ? configOrCfg
    : resolveWavesConfig(configOrCfg && configOrCfg.waves ? configOrCfg : (configOrCfg ? { waves: configOrCfg } : null));
  if (!cfg.enabled) return null;

  const d = Math.max(1, Math.floor(Number(day) || 1));
  const h = Number(hour) || 0;
  const alive = Math.max(0, Math.floor(Number(aliveCount) || 0));
  const gateAlive = Number.isFinite(localAliveCount) ? Math.max(0, Math.floor(Number(localAliveCount))) : alive;
  if (h < cfg.spawnHour) return null;

  const diffCfg = { waves: cfg, ...(configOrCfg?.difficulty ? { difficulty: configOrCfg.difficulty } : {}) };

  // 1. Hordes: nights 7, 14, 21 — spawns regardless of alive count, cap scaled, no normal wave
  const hordeIdx = cfg.hordes.nights.indexOf(d);
  if (hordeIdx >= 0) {
    const hSizes = scaled('waves.hordes.sizes', diffCfg);
    const hMaxAlive = scaled('waves.hordes.maxAlive', diffCfg);
    const wanted = Number(hSizes[Math.min(hordeIdx, hSizes.length - 1)] ?? 6);
    const size = Math.min(wanted, Math.max(0, hMaxAlive - alive));
    return size > 0 ? { kind: 'horde', size, headsToBase: true, night: d, maxAlive: hMaxAlive } : null;
  }

  // 2. Siege: nights 26..29 — spawns regardless of alive count, cap scaled, no normal wave
  if (d >= cfg.siege.firstNight && d <= cfg.siege.lastNight) {
    const sSize = scaled('waves.siege.size', diffCfg);
    const sMaxAlive = scaled('waves.siege.maxAlive', diffCfg);
    const size = Math.min(sSize, Math.max(0, sMaxAlive - alive));
    return size > 0 ? { kind: 'siege', size, headsToBase: true, night: d, maxAlive: sMaxAlive } : null;
  }

  // 3. Normal night waves (local-pressure gate; global roaming maxAlive stays hard cap)
  if (d < cfg.firstNight) return null;
  if (gateAlive > cfg.maxAliveToSpawn) return null;

  const weekSizes = scaled('waves.sizeByWeek', diffCfg);
  const wMaxAlive = scaled('waves.maxAlive', diffCfg);
  const weekIdx = Math.min(weekSizes.length - 1, Math.max(0, Math.floor((d - 1) / 7)));
  const wanted = Number(weekSizes[weekIdx] ?? 3);
  const size = Math.min(wanted, Math.max(0, wMaxAlive - alive));
  if (size <= 0) return null;

  return { kind: 'night', size, headsToBase: false, night: d, maxAlive: wMaxAlive };
}
