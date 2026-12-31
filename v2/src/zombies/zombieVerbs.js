// === ZOMBIE_VERBS ===
// Pure zombie action verbs (every verb returns { ok, reason }) and opening/blocker helpers.
// Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { scaled } from '../core/difficulty.js';
import { breakDoor, breakWindow } from '../bots/botActions.js';
import { getArmourReduction } from '../bots/equip.js';
import { formatClockStamp } from '../bots/botLog.js';
import { classifyDeathCause } from '../debug/deathTag.js';
import { recordBiteDamage, dropCorpseLoot, clearDoorwayTile } from '../bots/infection.js';

const biteHookByWorld = new WeakMap();
export function registerBiteHook(world, fn) { if (world && typeof fn === 'function') biteHookByWorld.set(world, fn); }

export function resolveZombieCfg(config) {
  const z = config?.zombies || {};
  return {
    walkSpeedMps: Math.max(0.2, Number(z.walkSpeedMps ?? 1.0)),
    chaseSpeedMps: Math.max(0.5, Number(scaled('zombies.chaseSpeedMps', config) ?? z.chaseSpeedMps ?? 2.2)),
    wanderRadiusM: Math.max(6, Number(z.wanderRadiusM ?? 30)),
    noticeSec: Math.max(0.05, Number(z.noticeSec ?? 1.5)),
    replanSec: Math.max(0.2, Number(z.replanSec ?? 2)),
    attackRangeM: Math.max(0.5, Number(z.attackRangeM ?? 1.1)),
    damage: Math.max(1, Number(scaled('zombies.damage', config) ?? z.damage ?? 8)),
    attackEverySec: Math.max(0.2, Number(scaled('zombies.attackEverySec', config) ?? z.attackEverySec ?? 1.5)),
    loseAfterSec: Math.max(1, Number(z.loseAfterSec ?? 20)),
    barricadeDamage: Math.max(1, Number(scaled('zombies.barricadeDamage', config) ?? z.barricadeDamage ?? 10)),
    fearOnBite: Math.max(0, Number(z.fearOnBite ?? 20)),
    failedOpeningSec: Math.max(1, Number(z.failedOpeningSec ?? 12)),
    flipLimit: Math.max(1, Math.floor(Number(z.flipLimit ?? 4))),
    flipWindowSec: Math.max(1, Number(z.flipWindowSec ?? 10)),
    ignoreTargetSec: Math.max(1, Number(z.ignoreTargetSec ?? 8)),
  };
}

export function moveZombieTo(body, world, targetTile, options = {}) {
  if (!body || !world || !targetTile) return { ok: false, reason: 'invalid_target' };
  const cur = body.getTile(world);
  if (cur.tx === targetTile.tx && cur.tz === targetTile.tz) {
    body.clearPath();
    return { ok: true, reason: 'already_there', steps: 1 };
  }
  const path = world.findPath(cur, targetTile, { mode: 'zombie', adjacent: Boolean(options.adjacent) });
  if (!path || path.length === 0) return { ok: false, reason: 'unreachable' };
  body.setPath(path, { type: 'moveTo', targetIp: { tx: targetTile.tx, tz: targetTile.tz } });
  return { ok: true, reason: 'moving', steps: path.length };
}

export function attackBarricade(body, world, targetId, config = null) {
  const obj = world.getObject(targetId);
  if (!obj || (obj.kind !== 'door' && obj.kind !== 'window' && obj.kind !== 'fence_segment')) return { ok: false, reason: 'not_breakable_opening' };
  const bt = body.getTile(world);
  if (Math.abs(bt.tx - obj.tx) + Math.abs(bt.tz - obj.tz) > 1) return { ok: false, reason: 'too_far' };
  if (world.isWalkable(obj.tx, obj.tz, { mode: 'zombie' })) return { ok: true, reason: 'already_open', broken: true };

  body.facePoint(obj.pose.x, obj.pose.z);
  const cfg = resolveZombieCfg(config);
  if (typeof world.emitNoise === 'function') {
    world.emitNoise({ x: obj.pose.x, z: obj.pose.z, kind: 'chop', sourceId: body.id });
  }

  const isBoarded = Boolean(obj.props?.boarded || obj.props?.state === 'barricaded');
  const curHp = Number(obj.props?.hp ?? 30);
  if (obj.kind !== 'fence_segment' && !isBoarded && curHp <= cfg.barricadeDamage) {
    const res = obj.kind === 'door' ? breakDoor(body, world, targetId) : breakWindow(body, world, targetId);
    return { ok: res.ok, reason: res.reason, broken: Boolean(res.ok) };
  }

  if (typeof world.damageBreakable === 'function') {
    const dmgRes = world.damageBreakable(targetId, cfg.barricadeDamage);
    return { ok: Boolean(dmgRes?.ok), reason: dmgRes?.broken ? 'opening_broken' : 'damaged', broken: Boolean(dmgRes?.broken) };
  }
  if (obj.kind === 'fence_segment') { const ok = world.breakObject(targetId); return { ok, reason: ok ? 'fence_broken' : 'break_rejected', broken: ok }; }
  const res = obj.kind === 'door' ? breakDoor(body, world, targetId) : breakWindow(body, world, targetId);
  return { ok: res.ok, reason: res.reason, broken: Boolean(res.ok) };
}

export function biteSurvivor(body, target, world, config = null, botLog = null) {
  if (!body || !target || target.dead || target.escaped || target.hp <= 0) return { ok: false, reason: 'invalid_target' };
  const cfg = resolveZombieCfg(config);
  const dist = Math.hypot(target.x - body.x, target.z - body.z);
  if (dist > cfg.attackRangeM * 1.2) return { ok: false, reason: 'out_of_range' };

  body.facePoint(target.x, target.z);
  const armourShare = getArmourReduction(target, config);
  const dmg = Math.max(0, cfg.damage * (1 - armourShare));
  target.hp = Math.max(0, Number(target.hp) - dmg);
  target.fear = Math.min(100, Number(target.fear || 0) + cfg.fearOnBite);
  target.lastBiteSeq = Math.max(0, Math.floor(Number(target.lastBiteSeq || 0))) + 1; target.lastBiteBy = String(body.id || 'zombie');
  const _bt = world?.getTime?.(); target.lastBiteGameSec = typeof world?.getGameTimeSec === 'function' ? Number(world.getGameTimeSec()) : (_bt ? (Math.max(1, Math.floor(Number(_bt.day ?? 1))) - 1) * 86400 + Number(_bt.hourFloat ?? _bt.hour ?? 0) * 3600 : null);
  const hpRound = Math.round(target.hp);

  if (botLog) botLog.record(world.getTime(), body.id, 'bite', `${target.id} hp ${hpRound}`, { ok: true, reason: 'bite' });
  if (typeof world.emitNoise === 'function') world.emitNoise({ x: target.x, z: target.z, kind: 'shout', sourceId: target.id });
  if (target.hp <= 0 && !target.dead) {
    target.dead = true;
    target.deathDay = Math.max(1, Math.floor(Number(world.getTime()?.day ?? 1)));
    target.deathCause = body.id;
    target.running = false;
    target.clearPath();
    target.currentAction = { type: 'death' };
    const dc = typeof target.getDeathContext === 'function' ? target.getDeathContext() : null;
    const causeTag = classifyDeathCause(dc ? { ...dc, nearZombie: true } : { nearZombie: true }, config);
    const dLine = `[death] ${target.id} ${formatClockStamp(world.getTime())} by ${body.id} at (${Math.round(target.x)},${Math.round(target.z)}) goal=${dc?.goal || 'idle'} tier=${dc?.tier ?? '-'} project=${dc?.project || '-'} lastSeenZombieSecAgo=${dc?.lastSeenZombieSecAgo ?? 'none'} cause=${causeTag}`;
    target.deathDiagLine = dLine;
    if (world) { clearDoorwayTile(target, world, { isCorpse: true }); dropCorpseLoot(target, world, botLog); }
    if (botLog) botLog.record(world.getTime(), target.id, 'death', body.id, { ok: true, reason: 'killed_by_zombie', deathDiag: dLine });
  }
  const infRes = recordBiteDamage(target, dmg, { world, config, botLog });
  const bh = world ? biteHookByWorld.get(world) : null; if (bh) bh(target, body);
  return { ok: true, reason: 'bitten', hp: target.hp, damage: dmg, infectedNow: infRes.infectedNow, turnedNow: infRes.turnedNow };
}

function findBuildingContaining(world, tile) {
  for (const b of world.objectsWith(TAGS.BUILDING)) {
    const fp = b.footprint;
    if (tile.tx >= fp.tx && tile.tx < fp.tx + fp.w && tile.tz >= fp.tz && tile.tz < fp.tz + fp.d) return b;
  }
  return null;
}

function pickSidesForOpening(body, world, obj) {
  const out = obj.props?.outsideTile;
  const ins = obj.props?.insideTile;
  if (!out || !ins) return null;
  const outW = world.tileToWorldCenter(out.tx, out.tz);
  const inW = world.tileToWorldCenter(ins.tx, ins.tz);
  return Math.hypot(body.x - outW.x, body.z - outW.z) <= Math.hypot(body.x - inW.x, body.z - inW.z)
    ? { approach: out, through: ins }
    : { approach: ins, through: out };
}

function pickSidesForFence(body, world, seg, targetTile) {
  const curW = { x: body.x, z: body.z };
  const tgtW = world.tileToWorldCenter(targetTile.tx, targetTile.tz);
  // Prefer opposite cardinal sides across the fence so the zombie crosses cleanly to the far side
  const axes = [[[0, -1], [0, 1]], [[-1, 0], [1, 0]]];
  let bestOpp = null;
  let bestOppScore = Infinity;
  for (const [d1, d2] of axes) {
    const a = { tx: seg.tx + d1[0], tz: seg.tz + d1[1] };
    const b = { tx: seg.tx + d2[0], tz: seg.tz + d2[1] };
    if (!world.isWalkable(a.tx, a.tz, { mode: 'zombie' }) || !world.isWalkable(b.tx, b.tz, { mode: 'zombie' })) continue;
    const aw = world.tileToWorldCenter(a.tx, a.tz);
    const bw = world.tileToWorldCenter(b.tx, b.tz);
    const s1 = Math.hypot(aw.x - curW.x, aw.z - curW.z) + Math.hypot(bw.x - tgtW.x, bw.z - tgtW.z);
    const s2 = Math.hypot(bw.x - curW.x, bw.z - curW.z) + Math.hypot(aw.x - tgtW.x, aw.z - tgtW.z);
    if (s1 < bestOppScore) { bestOppScore = s1; bestOpp = { approach: a, through: b }; }
    if (s2 < bestOppScore) { bestOppScore = s2; bestOpp = { approach: b, through: a }; }
  }
  if (bestOpp) return bestOpp;

  const walkable = [];
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const tx = seg.tx + dx; const tz = seg.tz + dz;
    if (world.isWalkable(tx, tz, { mode: 'zombie' })) walkable.push({ tx, tz });
  }
  if (!walkable.length) return null;
  let approach = null; let bestA = Infinity;
  for (const c of walkable) {
    const cw = world.tileToWorldCenter(c.tx, c.tz);
    const d = Math.hypot(cw.x - curW.x, cw.z - curW.z);
    if (d < bestA) { bestA = d; approach = c; }
  }
  let through = null; let bestT = Infinity;
  for (const c of walkable) {
    if (c.tx === approach.tx && c.tz === approach.tz) continue;
    const cw = world.tileToWorldCenter(c.tx, c.tz);
    const d = Math.hypot(cw.x - tgtW.x, cw.z - tgtW.z);
    if (d < bestT) { bestT = d; through = c; }
  }
  return { approach, through: through || { tx: seg.tx, tz: seg.tz } };
}

export function findOpeningOrBlocker(body, world, curTile, targetTile, failedOpenings = null) {
  const isFailed = (id) => Boolean(id && failedOpenings && Number(failedOpenings[id]) > 0);
  const canReachTargetFrom = (through) => Boolean(
    through && world.isWalkable(through.tx, through.tz, { mode: 'zombie' }) &&
    (
      (through.tx === targetTile.tx && through.tz === targetTile.tz) ||
      world.findPath(through, targetTile, { mode: 'zombie', adjacent: true })
    )
  );

  // 0. Check built fence segments scoped to target's building or immediate yard
  const bldg = findBuildingContaining(world, targetTile);
  const fences = world.objectsWith(TAGS.FENCE).filter((o) => o.kind === 'fence_segment' && (!o.props?.buildingId || (bldg ? o.props.buildingId === bldg.id : Math.hypot(o.tx - targetTile.tx, o.tz - targetTile.tz) <= 10)));
  if (fences.length) {
    const openFences = [];
    const intactFences = [];
    for (const seg of fences) {
      if (isFailed(seg.id)) continue;
      const sides = pickSidesForFence(body, world, seg, targetTile);
      if (!sides) continue;
      const dist = Math.hypot(seg.pose.x - body.x, seg.pose.z - body.z);
      if (world.isWalkable(seg.tx, seg.tz, { mode: 'zombie' })) openFences.push({ obj: seg, sides, dist });
      else intactFences.push({ obj: seg, sides, dist });
    }
    openFences.sort((a, b) => a.dist - b.dist);
    for (const c of openFences) {
      if (canReachTargetFrom(c.sides.through) && world.findPath(curTile, c.sides.approach, { mode: 'zombie' })) {
        return { kind: 'opening', obj: c.obj, approach: c.sides.approach, through: c.sides.through };
      }
    }
    intactFences.sort((a, b) => a.dist - b.dist);
    for (const c of intactFences) {
      if (world.findPath(curTile, c.sides.approach, { mode: 'zombie' })) {
        return { kind: 'blocker', obj: c.obj, approach: c.sides.approach, through: c.sides.through };
      }
    }
  }

  if (bldg) {
    const ids = [...(bldg.props?.doorIds || []), ...(bldg.props?.windowIds || [])];
    const openCandidates = [];
    const blockedCandidates = [];
    for (const id of ids) {
      if (isFailed(id)) continue;
      const obj = world.getObject(id);
      if (!obj) continue;
      const sides = pickSidesForOpening(body, world, obj);
      if (!sides) continue;
      const dist = Math.hypot(obj.pose.x - body.x, obj.pose.z - body.z);
      if (world.isWalkable(obj.tx, obj.tz, { mode: 'zombie' })) openCandidates.push({ obj, sides, dist });
      else blockedCandidates.push({ obj, sides, dist });
    }
    // Opening rule: NEVER retarget a barricade while any reachable opening exists!
    openCandidates.sort((a, b) => a.dist - b.dist);
    for (const c of openCandidates) {
      if (canReachTargetFrom(c.sides.through) && world.findPath(curTile, c.sides.approach, { mode: 'zombie' })) {
        return { kind: 'opening', obj: c.obj, approach: c.sides.approach, through: c.sides.through };
      }
    }
    blockedCandidates.sort((a, b) => a.dist - b.dist);
    for (const c of blockedCandidates) {
      if (world.findPath(curTile, c.sides.approach, { mode: 'zombie' })) {
        return { kind: 'blocker', obj: c.obj, approach: c.sides.approach, through: c.sides.through };
      }
    }
  }

  const survPath = world.findPath(curTile, targetTile, { mode: 'survivor', adjacent: true });
  if (survPath) {
    for (const step of survPath) {
      const blocker = world.objectAt(step.tx, step.tz).find(
        (o) => (o.kind === 'door' || o.kind === 'window' || o.kind === 'fence_segment') &&
          !world.isWalkable(o.tx, o.tz, { mode: 'zombie' }) && !isFailed(o.id)
      );
      if (blocker) {
        const sides = blocker.kind === 'fence_segment'
          ? pickSidesForFence(body, world, blocker, targetTile)
          : pickSidesForOpening(body, world, blocker);
        if (sides && world.findPath(curTile, sides.approach, { mode: 'zombie' })) {
          return { kind: 'blocker', obj: blocker, approach: sides.approach, through: sides.through };
        }
      }
    }
  }
  return null;
}

export function pickWanderTile(body, world, rng, wanderRadiusM) {
  const cur = body.getTile(world);
  const { size, tileSizeM } = world.getMapInfo();
  const rTiles = Math.max(3, Math.floor(wanderRadiusM / Math.max(1, tileSizeM)));
  const gb = body.isGarrison ? body.garrisonBounds : null;
  const minX = gb ? Math.max(1, Math.floor(gb.tx + 1)) : 1;
  const maxX = gb ? Math.min(size - 2, Math.floor(gb.tx + gb.w - 2)) : (size - 2);
  const minZ = gb ? Math.max(1, Math.floor(gb.tz + 1)) : 1;
  const maxZ = gb ? Math.min(size - 2, Math.floor(gb.tz + gb.d - 2)) : (size - 2);
  const randInt = (lo, hi) => (rng ? rng.int(lo, hi) : lo + Math.floor((hi - lo) * 0.5));
  for (let i = 0; i < 20; i += 1) {
    const tx = gb ? randInt(minX, Math.max(minX, maxX)) : Math.max(1, Math.min(size - 2, cur.tx + randInt(-rTiles, rTiles)));
    const tz = gb ? randInt(minZ, Math.max(minZ, maxZ)) : Math.max(1, Math.min(size - 2, cur.tz + randInt(-rTiles, rTiles)));
    if (tx === cur.tx && tz === cur.tz) continue;
    if (!gb && Math.hypot(tx - cur.tx, tz - cur.tz) > rTiles) continue;
    if (!world.isWalkable(tx, tz, { mode: 'zombie' })) continue;
    if (world.findPath(cur, { tx, tz }, { mode: 'zombie' })) return { tx, tz };
  }
  return null;
}

// === PICK_DRIFT_TOWARD_TILE (Idea 2: nocturnal drift for stale distant WANDER zombies) ===
export function pickDriftTowardTile(body, world, targetTile, rng, stepM = 20) {
  if (!body || !world || !targetTile) return null;
  const cur = body.getTile(world);
  const { size, tileSizeM } = world.getMapInfo();
  const dx = Number(targetTile.tx) - cur.tx;
  const dz = Number(targetTile.tz) - cur.tz;
  const distTiles = Math.hypot(dx, dz);
  if (distTiles < 2) return null;
  const stepTiles = Math.min(distTiles, Math.max(4, Math.floor(stepM / Math.max(1, tileSizeM))));
  const ux = dx / distTiles;
  const uz = dz / distTiles;
  const randInt = (lo, hi) => (rng ? rng.int(lo, hi) : 0);
  for (let i = 0; i < 16; i += 1) {
    const frac = i < 8 ? 1.0 : 0.6;
    const jx = i === 0 ? 0 : randInt(-3, 3);
    const jz = i === 0 ? 0 : randInt(-3, 3);
    const tx = Math.max(1, Math.min(size - 2, Math.round(cur.tx + ux * stepTiles * frac) + jx));
    const tz = Math.max(1, Math.min(size - 2, Math.round(cur.tz + uz * stepTiles * frac) + jz));
    if (tx === cur.tx && tz === cur.tz) continue;
    if (Math.hypot(tx - targetTile.tx, tz - targetTile.tz) >= distTiles - 1) continue;
    if (!world.isWalkable(tx, tz, { mode: 'zombie' })) continue;
    if (world.findPath(cur, { tx, tz }, { mode: 'zombie' })) return { tx, tz };
  }
  const full = world.findPath(cur, targetTile, { mode: 'zombie' });
  if (full && full.length > 2) return full[Math.min(full.length - 1, stepTiles)];
  return null;
}

