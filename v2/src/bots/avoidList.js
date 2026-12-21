// === AVOID_LIST ===
// One per-bot avoid list with a single timer (settings.brain.avoidSec = 1800 game s)
// and shared guarded-target check using danger.clockSec (300 game s).
// Reasons: fled | failed | stuck | timeout | guarded.
// Zero Three.js, zero DOM, zero window.

import { resolveDangerConfig } from './dangerModel.js';

export function resolveAvoidConfig(config = null) {
  const b = config?.brain || {};
  const l = b.ladder || {};
  const d = resolveDangerConfig(config);
  return {
    avoidSec: Math.max(30, Number(b.avoidSec ?? 1800)),
    maxRetries: Math.max(1, Math.floor(Number(b.maxRetries ?? 2))),
    guardedTargetM: Math.max(2, Number(l.guardedTargetM ?? 12)),
    dangerClockSec: d.clockSec,
  };
}

export function createAvoidState() {
  return { entries: {}, failCounts: {} };
}

export function ensureAvoidState(state) {
  if (!state || typeof state !== 'object') return createAvoidState();
  if (!state.avoidList || typeof state.avoidList !== 'object') {
    state.avoidList = createAvoidState();
  }
  if (!state.avoidList.entries || typeof state.avoidList.entries !== 'object') state.avoidList.entries = {};
  if (!state.avoidList.failCounts || typeof state.avoidList.failCounts !== 'object') state.avoidList.failCounts = {};
  return state.avoidList;
}

export function pruneAvoid(state, nowSec) {
  const al = ensureAvoidState(state);
  const now = Number(nowSec) || 0;
  for (const [id, rec] of Object.entries(al.entries)) {
    if (!rec || now >= Number(rec.until || 0)) delete al.entries[id];
  }
}

function isProtectedPathDoorOrBuilding(opts) {
  if (!opts) return false;
  const isPathBlock = opts.fromPathBlocked || opts.failReason === 'path_blocked';
  if (!isPathBlock) return false;
  const tier = Number(opts.goalTier);
  const kind = String(opts.objKind || '');
  return Number.isFinite(tier) && tier <= 3 && (kind === 'door' || kind === 'building');
}

// === AVOID (adds targetId for brain.avoidSec; logs [avoid] once per add) ===
export function avoid(state, targetId, reason, nowSec, opts = null) {
  if (!state || !targetId) return false;
  if (isProtectedPathDoorOrBuilding(opts)) return false;
  const al = ensureAvoidState(state);
  const id = String(targetId);
  const now = Number(nowSec) || 0;
  const cfg = resolveAvoidConfig(opts?.config);
  const cleanReason = String(reason || 'failed');
  const prev = al.entries[id];
  const wasActive = Boolean(prev && now < prev.until);
  const until = Math.max(wasActive ? prev.until : 0, now + cfg.avoidSec);
  al.entries[id] = { until, reason: cleanReason };
  delete al.failCounts[id];
  if (!wasActive && opts?.botLog && opts?.botId) {
    opts.botLog.record(opts.world?.getTime?.(), opts.botId, 'avoid', `${id} reason=${cleanReason}`, { ok: true, reason: cleanReason });
  }
  return true;
}

// === RECORD_FAIL (2 consecutive fails -> avoid with reason=failed) ===
export function recordFail(state, targetId, nowSec, opts = null) {
  if (!state || !targetId) return false;
  if (opts?.failReason === 'inventory_full') return false;
  if (isProtectedPathDoorOrBuilding(opts)) return false;
  const al = ensureAvoidState(state);
  const id = String(targetId);
  const cfg = resolveAvoidConfig(opts?.config);
  const count = (Number(al.failCounts[id]) || 0) + 1;
  al.failCounts[id] = count;
  if (opts?.terminal || count >= cfg.maxRetries) {
    return avoid(state, id, 'failed', nowSec, opts);
  }
  return false;
}

export function isAvoided(state, targetId, nowSec) {
  if (!state || !targetId) return false;
  const rec = state.avoidList?.entries?.[String(targetId)];
  return Boolean(rec && (Number(nowSec) || 0) < Number(rec.until || 0));
}

export function clear(state, targetId) {
  if (!state || !targetId || !state.avoidList) return;
  const id = String(targetId);
  if (state.avoidList.entries) delete state.avoidList.entries[id];
  if (state.avoidList.failCounts) delete state.avoidList.failCounts[id];
}

// === IS_PACK_BLOCKING_ROUTE (2+ clustered zombies near target or along the route) ===
export function isPackBlockingRoute(body, world, ip, nowSec, config = null) {
  if (!body?.memory || !ip) return { blocked: false, packCount: 0 };
  const cfg = resolveAvoidConfig(config);
  const pt = (Number.isFinite(ip.x) && Number.isFinite(ip.z))
    ? { x: ip.x, z: ip.z }
    : (world ? world.tileToWorldCenter(ip.tx, ip.tz) : { x: ip.tx * 2 + 1, z: ip.tz * 2 + 1 });
  const fresh = [];
  for (const z of body.memory.recall('zombie', body)) {
    if (z.state === 'DEAD') continue;
    const age = Number.isFinite(nowSec) && Number.isFinite(z.seenAt) ? Math.max(0, nowSec - z.seenAt) : 0;
    if (age <= cfg.dangerClockSec) fresh.push(z);
  }
  if (fresh.length < 2) return { blocked: false, packCount: 0 };
  const nearTarget = fresh.filter((z) => Math.hypot(z.x - pt.x, z.z - pt.z) <= Math.max(cfg.guardedTargetM + 4, 16));
  if (nearTarget.length >= 2) return { blocked: true, packCount: nearTarget.length };
  const vx = pt.x - body.x; const vz = pt.z - body.z; const segLenSq = vx * vx + vz * vz;
  if (segLenSq < 16) return { blocked: false, packCount: 0 };
  const onRoute = fresh.filter((z) => {
    const t = ((z.x - body.x) * vx + (z.z - body.z) * vz) / segLenSq;
    if (t < 0.1 || t > 1.0) return false;
    return Math.hypot(body.x + vx * t - z.x, body.z + vz * t - z.z) <= 7.0;
  });
  if (onRoute.length >= 2) {
    for (let i = 0; i < onRoute.length; i += 1) {
      let cl = 1;
      for (let j = 0; j < onRoute.length; j += 1) {
        if (i !== j && Math.hypot(onRoute[i].x - onRoute[j].x, onRoute[i].z - onRoute[j].z) <= 8.0) cl += 1;
      }
      if (cl >= 2) return { blocked: true, packCount: cl };
    }
  }
  return { blocked: false, packCount: 0 };
}

// === IS_GUARDED_BY_ZOMBIE (shared guarded check: fresh zombie <=12m or 2+ zombie pack near target/route) ===
export function isGuardedByZombie(body, world, ip, nowSec, config = null) {
  if (!body?.memory || !ip) return { guarded: false, minDist: Infinity, newestSeenAge: Infinity, packCount: 0 };
  const cfg = resolveAvoidConfig(config);
  const pt = (Number.isFinite(ip.x) && Number.isFinite(ip.z))
    ? { x: ip.x, z: ip.z }
    : (world ? world.tileToWorldCenter(ip.tx, ip.tz) : { x: ip.tx * 2 + 1, z: ip.tz * 2 + 1 });
  let guarded = false;
  let minDist = Infinity;
  let newestAge = Infinity;
  for (const z of body.memory.recall('zombie', body)) {
    if (z.state === 'DEAD') continue;
    const age = Number.isFinite(nowSec) && Number.isFinite(z.seenAt) ? Math.max(0, nowSec - z.seenAt) : 0;
    if (age > cfg.dangerClockSec) continue;
    const d = Math.hypot(z.x - pt.x, z.z - pt.z);
    if (d <= cfg.guardedTargetM) {
      guarded = true;
      if (d < minDist) minDist = d;
      if (age < newestAge) newestAge = age;
    }
  }
  const pack = isPackBlockingRoute(body, world, ip, nowSec, config);
  if (pack.blocked) guarded = true;
  return { guarded, minDist, newestSeenAge: newestAge, packCount: pack.packCount };
}

// === IS_TARGET_BLOCKED (avoid + guarded; T2 critical may use avoided target if not guarded) ===
export function isTargetBlocked(state, body, world, targetId, ip, nowSec, config = null, { isCritical = false } = {}) {
  if (ip && isGuardedByZombie(body, world, ip, nowSec, config).guarded) return true;
  if (!targetId) return false;
  if (!isAvoided(state, targetId, nowSec)) return false;
  return !isCritical;
}

export function serializeAvoidState(state) {
  const al = ensureAvoidState(state);
  return {
    entries: JSON.parse(JSON.stringify(al.entries)),
    failCounts: { ...al.failCounts },
  };
}

export function restoreAvoidState(data) {
  const out = createAvoidState();
  if (!data || typeof data !== 'object') return out;
  if (data.entries && typeof data.entries === 'object') {
    for (const [id, rec] of Object.entries(data.entries)) {
      if (rec && Number.isFinite(rec.until)) out.entries[id] = { until: Number(rec.until), reason: String(rec.reason || 'failed') };
    }
  }
  if (data.failCounts && typeof data.failCounts === 'object') {
    for (const [id, n] of Object.entries(data.failCounts)) {
      if (Number.isFinite(n) && n > 0) out.failCounts[id] = Math.floor(n);
    }
  }
  return out;
}

