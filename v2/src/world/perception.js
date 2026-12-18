// === PERCEPTION ===
// Pure vision cone and noise hearing helpers driven by settings.json -> perception.
// Zero Three.js, zero DOM, zero window. No agents in L1; ready for later layers.

import { TAGS } from './tags.js';

const CARDINAL_RAD = {
  N: -Math.PI * 0.5,
  S: Math.PI * 0.5,
  E: 0,
  W: Math.PI,
};

function toPoint(pt, tileSizeM) {
  if (!pt) return null;
  if (Number.isFinite(pt.x) && Number.isFinite(pt.z)) return { x: Number(pt.x), z: Number(pt.z) };
  if (Number.isFinite(pt.tx) && Number.isFinite(pt.tz)) {
    return { x: (pt.tx + 0.5) * tileSizeM, z: (pt.tz + 0.5) * tileSizeM };
  }
  return null;
}

function facingToVector(facing) {
  if (typeof facing === 'number' && Number.isFinite(facing)) {
    return { x: Math.sin(facing), z: Math.cos(facing) };
  }
  if (typeof facing === 'string') {
    const rad = CARDINAL_RAD[facing.toUpperCase()];
    if (Number.isFinite(rad)) return { x: Math.cos(rad), z: Math.sin(rad) };
  }
  if (facing && Number.isFinite(facing.x) && Number.isFinite(facing.z)) {
    const len = Math.hypot(facing.x, facing.z);
    if (len > 1e-9) return { x: facing.x / len, z: facing.z / len };
  }
  return { x: 0, z: 1 };
}

export function createPerception(state, los) {
  const tileSizeM = state.map.tileSizeM;
  const percCfg = state.config?.perception || {};
  const survCfg = percCfg.survivor || { dayM: 40, coneDeg: 120, nightM: 15, flashlightM: 25, closeM: 3 };
  const zombCfg = percCfg.zombie || { dayM: 15, nightM: 8 };
  const noiseCfg = percCfg.noise || { footstep: 5, chop: 25, shout: 25, gunshot: 60, hammer: 20, door: 8 };

  function inViewCone(rawOrigin, facing, rawTarget, options = {}) {
    const origin = toPoint(rawOrigin, tileSizeM);
    const target = toPoint(rawTarget, tileSizeM);
    if (!origin || !target) return false;

    const kind = options.kind === 'zombie' ? 'zombie' : 'survivor';
    const night = Boolean(options.night);
    const flashlight = Boolean(options.flashlight);

    const dx = target.x - origin.x;
    const dz = target.z - origin.z;
    const dist = Math.hypot(dx, dz);

    if (kind === 'zombie') {
      const maxRange = night ? Number(zombCfg.nightM ?? 8) : Number(zombCfg.dayM ?? 15);
      if (dist > maxRange) return false;
      return los.hasLineOfSight(origin, target);
    }

    const maxRange = night
      ? (flashlight ? Number(survCfg.flashlightM ?? 25) : Number(survCfg.nightM ?? 15))
      : Number(survCfg.dayM ?? 40);
    if (dist > maxRange) return false;

    const closeM = Number(survCfg.closeM ?? 3);
    if (dist <= closeM || dist < 1e-6) {
      return los.hasLineOfSight(origin, target);
    }

    const fwd = facingToVector(facing);
    const cosAngle = (dx * fwd.x + dz * fwd.z) / dist;
    const halfConeRad = ((Number(survCfg.coneDeg ?? 120) * 0.5) * Math.PI) / 180;
    if (cosAngle < Math.cos(halfConeRad) - 1e-6) return false;

    return los.hasLineOfSight(origin, target);
  }

  function whoHears(event = {}) {
    const origin = toPoint(event, tileSizeM);
    if (!origin) return [];
    const radius = Number.isFinite(event.radius)
      ? Math.max(0, Number(event.radius))
      : Math.max(0, Number(noiseCfg[event.kind] ?? 0));
    if (radius <= 0) return [];

    const pool = Array.isArray(event.listeners)
      ? event.listeners
      : state.objects
          .filter((o) => o.tags.includes(TAGS.SPAWN_MARKER))
          .map((o) => ({ id: o.id, name: o.name, x: o.pose.x, z: o.pose.z }));

    const checkLos = Boolean(event.checkLos);
    const heard = [];
    for (const listener of pool) {
      const pt = toPoint(listener, tileSizeM);
      if (!pt) continue;
      const dist = Math.hypot(pt.x - origin.x, pt.z - origin.z);
      if (dist <= radius) {
        if (checkLos && !los.hasLineOfSight(origin, pt)) continue;
        heard.push({ ...listener, distance: dist });
      }
    }
    heard.sort((a, b) => a.distance - b.distance);
    return heard;
  }

  function emitNoise(event = {}) {
    const origin = toPoint(event, tileSizeM) || { x: 0, z: 0 };
    const kind = String(event.kind || 'shout');
    const radius = Number.isFinite(event.radius)
      ? Math.max(0, Number(event.radius))
      : Math.max(0, Number(noiseCfg[kind] ?? 25));
    const payload = {
      x: origin.x,
      z: origin.z,
      radius,
      kind,
      sourceId: event.sourceId || null,
      heardBy: Array.isArray(event.listeners) ? whoHears({ x: origin.x, z: origin.z, radius, listeners: event.listeners }) : [],
    };
    if (state.log) {
      state.log.info('NOISE', `${kind} r=${radius}m at (${origin.x.toFixed(1)},${origin.z.toFixed(1)})`, payload);
    }
    if (state.events) {
      state.events.emit('noise', payload);
    }
    return payload;
  }

  return { inViewCone, whoHears, emitNoise };
}
