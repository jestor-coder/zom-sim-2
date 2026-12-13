// === ZOMBIE_WAVES ===
// Pure night-wave planner driven by settings.json -> waves.
// Returns null or a wave descriptor { kind: 'night' | 'horde' | 'siege', size, headsToBase, night }.
// Only 'night' waves are active in v2.L3.13; 'horde' and 'siege' descriptors stay reserved for L3.14.
// Zero Three.js, zero DOM, zero window.

export function resolveWavesConfig(config = null) {
  const w = config?.waves || {};
  const rawSizes = Array.isArray(w.sizeByWeek) && w.sizeByWeek.length ? w.sizeByWeek : [3, 4, 5, 6];
  return {
    enabled: w.enabled !== undefined ? Boolean(w.enabled) : true,
    firstNight: Math.max(1, Math.floor(Number(w.firstNight ?? 3))),
    maxAliveToSpawn: Math.max(0, Math.floor(Number(w.maxAliveToSpawn ?? 2))),
    sizeByWeek: rawSizes.map((n) => Math.max(1, Math.floor(Number(n) || 1))),
    maxAlive: Math.max(1, Math.floor(Number(w.maxAlive ?? 12))),
    edgeMarginTiles: Math.max(2, Math.floor(Number(w.edgeMarginTiles ?? 6))),
    spawnHour: Math.max(0, Math.min(23.9, Number(w.spawnHour ?? config?.time?.nightStart ?? 20))),
  };
}

// === PLAN_WAVE ===
export function planWave(day, hour, aliveCount, configOrCfg = null) {
  const cfg = configOrCfg && typeof configOrCfg.maxAliveToSpawn === 'number'
    ? configOrCfg
    : resolveWavesConfig(configOrCfg);
  if (!cfg.enabled) return null;

  const d = Math.max(1, Math.floor(Number(day) || 1));
  const h = Number(hour) || 0;
  const alive = Math.max(0, Math.floor(Number(aliveCount) || 0));

  if (d < cfg.firstNight) return null;
  if (h < cfg.spawnHour) return null;
  if (alive > cfg.maxAliveToSpawn) return null;

  const weekIdx = Math.min(cfg.sizeByWeek.length - 1, Math.max(0, Math.floor((d - 1) / 7)));
  const wanted = Number(cfg.sizeByWeek[weekIdx] ?? 3);
  const room = Math.max(0, cfg.maxAlive - alive);
  const size = Math.min(wanted, room);
  if (size <= 0) return null;

  return {
    kind: 'night',
    size,
    headsToBase: false,
    night: d,
  };
}
