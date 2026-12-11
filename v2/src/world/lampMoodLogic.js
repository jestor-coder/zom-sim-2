// === LAMP_MOOD_LOGIC ===
// Pure deterministic lit-lamp selector, road-facing angle, and dusk/dawn smoothstep fade.
// Zero Three.js, zero DOM, zero window (runs identically in headless World Check and WebGL).

import { createRng, hashSeed } from '../core/rng.js';

function smoothstep(t) {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export function resolveLampMoodConfig(config) {
  const c = config?.lampMood || {};
  const rawCount = Math.floor(Number(c.litCount ?? 5));
  return {
    litCount: Math.max(0, Math.min(5, Number.isFinite(rawCount) ? rawCount : 5)),
    minSpacingM: Math.max(1, Number(c.minSpacingM ?? 30)),
    seedSalt: Number(c.seedSalt ?? 4099),
    color: String(c.color || '#ffb866'),
    headColor: String(c.headColor || '#ffe2a8'),
    intensity: Math.max(0.1, Number(c.intensity ?? 18)),
    distance: Math.max(2, Number(c.distance ?? 18)),
    decay: Math.max(0.5, Number(c.decay ?? 1.6)),
    headRadiusM: Math.max(0.08, Number(c.headRadiusM ?? 0.24)),
    fadeInStartHour: Number(c.fadeInStartHour ?? 17.5),
    fadeInEndHour: Number(c.fadeInEndHour ?? 19.5),
    fadeOutStartHour: Number(c.fadeOutStartHour ?? 5.5),
    fadeOutEndHour: Number(c.fadeOutEndHour ?? 7.5),
  };
}

// === STREETLAMP_FACING: point the lamp arm (model arm is -Z) at the nearest road tile ===
export function lampRotYTowardRoad(world, obj) {
  const grid = world.getTerrainGrid();
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let r = 1; r <= 3; r += 1) {
    for (const [dx, dz] of dirs) {
      if (grid[obj.tz + dz * r]?.[obj.tx + dx * r] === 'road') return Math.atan2(-dx, -dz);
    }
  }
  return 0;
}

// === PICK_LIT_LAMP_IDS ===
export function pickLitLampIds(world, config = null, rngOrSeed = null) {
  if (!world) return [];
  const cfg = resolveLampMoodConfig(config);
  const lamps = world.getObjects()
    .filter((o) => o.kind === 'streetlamp')
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  if (!lamps.length || cfg.litCount <= 0) return [];

  const targetCount = Math.min(5, cfg.litCount, lamps.length);
  const baseSeed = typeof rngOrSeed === 'number'
    ? rngOrSeed
    : (rngOrSeed && typeof rngOrSeed.getSeed === 'function' ? rngOrSeed.getSeed() : world.getSeed());
  const lampRng = createRng((hashSeed(baseSeed) ^ hashSeed(cfg.seedSalt)) >>> 0);

  const picked = [lamps[lampRng.int(0, lamps.length - 1)]];
  const pickedIds = new Set([picked[0].id]);

  while (picked.length < targetCount) {
    const cands = [];
    for (const lamp of lamps) {
      if (pickedIds.has(lamp.id)) continue;
      let minDist = Infinity;
      for (const p of picked) {
        const d = Math.hypot(lamp.pose.x - p.pose.x, lamp.pose.z - p.pose.z);
        if (d < minDist) minDist = d;
      }
      if (minDist >= cfg.minSpacingM) cands.push({ lamp, minDist });
    }
    if (!cands.length) break;
    cands.sort((a, b) => (b.minDist - a.minDist) || a.lamp.id.localeCompare(b.lamp.id));
    const topK = Math.max(1, Math.min(6, cands.length));
    const chosen = cands[lampRng.int(0, topK - 1)].lamp;
    picked.push(chosen);
    pickedIds.add(chosen.id);
  }
  return picked.map((l) => l.id);
}

// === COMPUTE_LAMP_GLOW_FACTOR ===
export function computeLampGlowFactor(hourFloat, config = null) {
  const cfg = resolveLampMoodConfig(config);
  const h = ((Number(hourFloat) || 0) % 24 + 24) % 24;
  if (h >= cfg.fadeInEndHour || h <= cfg.fadeOutStartHour) return 1;
  if (h > cfg.fadeInStartHour && h < cfg.fadeInEndHour) {
    return smoothstep((h - cfg.fadeInStartHour) / Math.max(1e-4, cfg.fadeInEndHour - cfg.fadeInStartHour));
  }
  if (h > cfg.fadeOutStartHour && h < cfg.fadeOutEndHour) {
    return 1 - smoothstep((h - cfg.fadeOutStartHour) / Math.max(1e-4, cfg.fadeOutEndHour - cfg.fadeOutStartHour));
  }
  return 0;
}
