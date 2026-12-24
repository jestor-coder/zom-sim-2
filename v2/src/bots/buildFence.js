// === BUILD_FENCE ===
// Pure verbs for building & upgrading fence segments along a computed perimeter,
// plus memory-only target pickers for buildFence and seen-window barricading.
// Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { computePerimeter, computePerimeterGates, computePerimeterLayout } from '../world/fencePerimeter.js';
import { getZombiesForWorld } from './combat.js';

const DEFAULT_ORDER = ['wood', 'concrete', 'steel'];
const DEFAULT_HP = { wood: 150, concrete: 300, steel: 500 };
const DEFAULT_BUILD_SEC = { wood: 25, concrete: 25, steel: 25 };

export function resolveFenceConfig(config) {
  const f = config?.fence || {};
  const b = config?.build || {};
  const order = Array.isArray(f.order) && f.order.length ? f.order : (Array.isArray(b.path) && b.path.length ? b.path : DEFAULT_ORDER);
  return {
    woodPerSegment: Math.max(1, Math.floor(Number(f.woodPerSegment ?? 4))),
    upgradeCost: Math.max(1, Math.floor(Number(f.upgradeCost ?? 2))),
    hostileDistM: Math.max(1.5, Number(f.hostileDistM ?? 3.2)),
    order,
    hp: {
      wood: Number(f.hp?.wood ?? b.hp?.[0] ?? DEFAULT_HP.wood),
      concrete: Number(f.hp?.concrete ?? b.hp?.[1] ?? DEFAULT_HP.concrete),
      steel: Number(f.hp?.steel ?? b.hp?.[2] ?? DEFAULT_HP.steel),
    },
    buildSec: {
      wood: Math.max(1, Number(f.buildSec?.wood ?? DEFAULT_BUILD_SEC.wood)),
      concrete: Math.max(1, Number(f.buildSec?.concrete ?? DEFAULT_BUILD_SEC.concrete)),
      steel: Math.max(1, Number(f.buildSec?.steel ?? DEFAULT_BUILD_SEC.steel)),
    },
  };
}

function isTileBlockedForFence(world, tx, tz) {
  if (!world.inBounds(tx, tz) || !world.isWalkable(tx, tz)) return true;
  const objs = world.objectAt(tx, tz);
  for (const o of objs) {
    if (o.kind === 'floor_drop' || o.tags?.includes(TAGS.RUG)) continue;
    if (o.kind === 'fence_segment' && o.props?.broken) continue;
    if (o.kind === 'tree' && o.props?.alive === false) continue;
    return true;
  }
  return false;
}

function hasUsableGateForBuilding(world, buildingId, excludeKey = null) {
  const gates = computePerimeterGates(world, buildingId);
  for (const g of gates) {
    if (excludeKey && `${g.tx},${g.tz}` === excludeKey) continue;
    if (world.isWalkable(g.tx, g.tz, { mode: 'survivor' })) return true;
  }
  return false;
}

function hasHostileAdjacent(world, tx, tz, config, options = {}) {
  const cfg = resolveFenceConfig(config);
  const zombies = Array.isArray(options.zombies) ? options.zombies : getZombiesForWorld(world);
  if (!zombies.length) return false;
  const tileW = world.tileToWorldCenter(tx, tz);
  for (const z of zombies) {
    if (!z || z.dead || z.hp <= 0) continue;
    const zt = world.worldToTile(z.x, z.z);
    if (Math.abs(zt.tx - tx) <= 1 && Math.abs(zt.tz - tz) <= 1) return true;
    if (Math.hypot(z.x - tileW.x, z.z - tileW.z) <= cfg.hostileDistM) return true;
  }
  return false;
}

// === BUILD_FENCE_SEGMENT ===
export function buildFenceSegment(body, world, tile, config = null, options = {}) {
  if (!body || !world || !tile || !Number.isFinite(tile.tx) || !Number.isFinite(tile.tz)) {
    return { ok: false, reason: 'blocked' };
  }
  const tx = Math.floor(tile.tx);
  const tz = Math.floor(tile.tz);
  const cfg = resolveFenceConfig(config);

  if (!body.hasItem('wood', cfg.woodPerSegment)) {
    return { ok: false, reason: 'not enough wood' };
  }
  if (hasHostileAdjacent(world, tx, tz, config, options)) {
    return { ok: false, reason: 'hostile nearby' };
  }
  const wantGate = Boolean(tile.isGate);
  if (tile.buildingId) {
    const reservedGates = computePerimeterGates(world, tile.buildingId);
    const isReservedGate = reservedGates.some((g) => g.tx === tx && g.tz === tz);
    if (!wantGate && isReservedGate) return { ok: false, reason: 'blocked' };
    if (!wantGate && !hasUsableGateForBuilding(world, tile.buildingId, `${tx},${tz}`)) {
      return { ok: false, reason: 'blocked' };
    }
  }
  if (isTileBlockedForFence(world, tx, tz)) {
    return { ok: false, reason: 'blocked' };
  }
  const ts = Number(world.getMapInfo?.()?.tileSizeM) || 2;
  const fMinX = tx * ts, fMaxX = (tx + 1) * ts, fMinZ = tz * ts, fMaxZ = (tz + 1) * ts;
  const survs = Array.isArray(options.survivors) ? options.survivors : [body];
  const nudges = [];
  for (const s of survs) {
    if (!s || s.dead) continue;
    const st = world.worldToTile(s.x, s.z);
    if (st.tx === tx && st.tz === tz) return { ok: false, reason: 'blocked' };
    const rad = Math.max(0.15, Number(s.radiusM ?? 0.35)), r = rad + 0.05;
    const cx = Math.max(fMinX, Math.min(s.x, fMaxX)), cz = Math.max(fMinZ, Math.min(s.z, fMaxZ));
    if ((s.x - cx) * (s.x - cx) + (s.z - cz) * (s.z - cz) < r * r) {
      const sc = world.tileToWorldCenter(st.tx, st.tz);
      const scx = Math.max(fMinX, Math.min(sc.x, fMaxX)), scz = Math.max(fMinZ, Math.min(sc.z, fMaxZ));
      const okCenter = ((sc.x - scx) * (sc.x - scx) + (sc.z - scz) * (sc.z - scz) >= r * r) && world.isWalkable(st.tx, st.tz) && (typeof world.isCircleClear !== 'function' || world.isCircleClear(sc.x, sc.z, rad));
      if (!okCenter) return { ok: false, reason: 'blocked' };
      nudges.push({ s, x: sc.x, z: sc.z });
    }
  }
  for (const n of nudges) { n.s.x = n.x; n.s.z = n.z; }

  const pos = world.tileToWorldCenter(tx, tz);
  body.facePoint(pos.x, pos.z);
  const removed = body.removeItem('wood', cfg.woodPerSegment);
  if (!removed.ok) return { ok: false, reason: 'not enough wood' };

  const segId = world.addFenceSegment({
    tx, tz,
    facing: tile.facing || 'N',
    material: 'wood',
    hp: cfg.hp.wood,
    buildingId: tile.buildingId || null,
    isGate: wantGate,
  });
  if (!segId) {
    body.addItem('wood', cfg.woodPerSegment);
    return { ok: false, reason: 'blocked' };
  }

  if (typeof world.emitNoise === 'function') {
    world.emitNoise({ x: pos.x, z: pos.z, kind: 'hammer', sourceId: body.id });
  }
  return { ok: true, reason: 'built', segmentId: segId, material: 'wood', hp: cfg.hp.wood, buildSec: cfg.buildSec.wood };
}

// === UPGRADE_FENCE_SEGMENT ===
// Supports upgradeFenceSegment(body, world, id, config) OR upgradeFenceSegment(body, world, id, targetMat, config)
export function upgradeFenceSegment(body, world, segmentId, configOrMat = null, maybeOpts = null) {
  if (!body || !world || !segmentId) return { ok: false, reason: 'not a segment' };
  const obj = world.getObject(segmentId);
  if (!obj || obj.kind !== 'fence_segment') return { ok: false, reason: 'not a segment' };

  let config = configOrMat;
  let requestedMat = null;
  if (typeof configOrMat === 'string') {
    requestedMat = configOrMat;
    config = maybeOpts && typeof maybeOpts === 'object' ? maybeOpts : null;
  } else if (maybeOpts && typeof maybeOpts === 'object') {
    requestedMat = maybeOpts.material || maybeOpts.targetMaterial || null;
  }

  const cfg = resolveFenceConfig(config);
  const curMat = String(obj.props?.material || 'wood');
  const curIdx = cfg.order.indexOf(curMat);
  if (curIdx < 0 || curIdx + 1 >= cfg.order.length) {
    return { ok: false, reason: 'must upgrade in order' };
  }
  const nextMat = cfg.order[curIdx + 1];
  if (requestedMat && requestedMat !== nextMat) {
    return { ok: false, reason: 'must upgrade in order' };
  }
  if (!body.hasItem(nextMat, cfg.upgradeCost)) {
    return { ok: false, reason: 'not enough material' };
  }

  body.facePoint(obj.pose.x, obj.pose.z);
  const rem = body.removeItem(nextMat, cfg.upgradeCost);
  if (!rem.ok) return { ok: false, reason: 'not enough material' };

  const nextHp = Number(cfg.hp[nextMat] ?? (nextMat === 'concrete' ? 300 : 500));
  const ok = world.upgradeFenceSegmentObj(segmentId, nextMat, nextHp);
  if (!ok) {
    body.addItem(nextMat, cfg.upgradeCost);
    return { ok: false, reason: 'not a segment' };
  }
  if (typeof world.emitNoise === 'function') {
    world.emitNoise({ x: obj.pose.x, z: obj.pose.z, kind: 'hammer', sourceId: body.id });
  }
  return { ok: true, reason: 'upgraded', segmentId, material: nextMat, hp: nextHp };
}

// === MEMORY-ONLY TARGET PICKER FOR BUILD_FENCE ===
export function findFenceBuildTarget(body, world, curTile, isBlacklisted) {
  if (!body.memory) return null;
  const bldgs = body.memory.recall('building', body);
  if (!bldgs.length) return null;
  const baseEntry = bldgs.find((e) => world.getObject(e.id)?.tags?.includes(TAGS.HOME_BASE)) || bldgs[0];
  const { fences, gates } = computePerimeterLayout(world, baseEntry.id);
  if (!fences.length && !gates.length) return null;
  // Never build a solid segment if doing so would leave zero survivor-usable gates
  const hasGateExit = hasUsableGateForBuilding(world, baseEntry.id);

  const freeTiles = [];
  for (const pt of gates) {
    const k = `fence_${pt.tx}_${pt.tz}`;
    if (isBlacklisted(k)) continue;
    if (isTileBlockedForFence(world, pt.tx, pt.tz)) continue;
    const d = (pt.tx - curTile.tx) ** 2 + (pt.tz - curTile.tz) ** 2;
    freeTiles.push({ ...pt, isGate: true, d, key: k });
  }
  if (hasGateExit) {
    for (const pt of fences) {
      const k = `fence_${pt.tx}_${pt.tz}`;
      if (isBlacklisted(k)) continue;
      if (isTileBlockedForFence(world, pt.tx, pt.tz)) continue;
      const d = (pt.tx - curTile.tx) ** 2 + (pt.tz - curTile.tz) ** 2;
      freeTiles.push({ ...pt, isGate: false, d, key: k });
    }
  }
  freeTiles.sort((a, b) => a.d - b.d);

  for (const pt of freeTiles.slice(0, 12)) {
    const p = world.findPath(curTile, { tx: pt.tx, tz: pt.tz }, { adjacent: true });
    if (p && p.length > 0) {
      const stand = p[p.length - 1];
      if (stand.tx === pt.tx && stand.tz === pt.tz) {
        const adj = [[1, 0], [-1, 0], [0, 1], [0, -1]]
          .map(([dx, dz]) => ({ tx: pt.tx + dx, tz: pt.tz + dz }))
          .find((c) => world.isWalkable(c.tx, c.tz) && world.findPath(curTile, c));
        if (!adj) continue;
        return { baseId: baseEntry.id, key: pt.key, tile: pt, ip: adj };
      }
      return { baseId: baseEntry.id, key: pt.key, tile: pt, ip: stand };
    }
  }
  return null;
}

// === TARGET PICKER FOR CONCRETE/STEEL FENCE UPGRADES ===
export function findFenceUpgradeTarget(body, world, curTile, homeId, isBlacklisted, config = null) {
  if (!body || !world || !curTile || !homeId) return null;
  const cfg = resolveFenceConfig(config);
  const canConc = body.hasItem('concrete', cfg.upgradeCost);
  const canSteel = body.hasItem('steel', cfg.upgradeCost);
  if (!canConc && !canSteel) return null;
  const cands = [];
  for (const obj of world.objectsWith(TAGS.FENCE)) {
    if (!obj || obj.kind !== 'fence_segment' || obj.props?.broken || obj.props?.state === 'broken') continue;
    if (obj.props?.buildingId && obj.props.buildingId !== homeId) continue;
    const mat = String(obj.props?.material || 'wood');
    const nextMat = mat === 'wood' && canConc ? 'concrete' : (mat === 'concrete' && canSteel ? 'steel' : null);
    if (!nextMat) continue;
    const k = `upg_${obj.id}`;
    if (typeof isBlacklisted === 'function' && (isBlacklisted(k) || isBlacklisted(obj.id))) continue;
    const d = (obj.tx - curTile.tx) ** 2 + (obj.tz - curTile.tz) ** 2;
    cands.push({ baseId: homeId, segmentId: obj.id, key: k, tx: obj.tx, tz: obj.tz, material: nextMat, d });
  }
  cands.sort((a, b) => a.d - b.d);
  for (const c of cands.slice(0, 10)) {
    const p = world.findPath(curTile, { tx: c.tx, tz: c.tz }, { adjacent: true });
    if (p && p.length > 0) {
      const stand = p[p.length - 1];
      if (stand.tx === c.tx && stand.tz === c.tz) {
        const adj = [[1, 0], [-1, 0], [0, 1], [0, -1]]
          .map(([dx, dz]) => ({ tx: c.tx + dx, tz: c.tz + dz }))
          .find((t) => world.isWalkable(t.tx, t.tz) && world.findPath(curTile, t));
        if (!adj) continue;
        return { baseId: c.baseId, segmentId: c.segmentId, key: c.key, material: c.material, tile: { tx: c.tx, tz: c.tz }, ip: adj };
      }
      return { baseId: c.baseId, segmentId: c.segmentId, key: c.key, material: c.material, tile: { tx: c.tx, tz: c.tz }, ip: stand };
    }
  }
  return null;
}

// === MEMORY-ONLY TARGET PICKER FOR SEEN-WINDOW BARRICADE (Part C) ===
export function findSeenWindowToBarricade(body, world, curTile, buildingId, isBlacklisted) {
  if (!body.memory || !buildingId) return null;
  for (const entry of body.memory.recall('window', body)) {
    if (isBlacklisted(entry.id) || entry.state === 'barricaded') continue;
    const obj = world.getObject(entry.id);
    if (!obj || obj.kind !== 'window' || obj.props?.buildingId !== buildingId) continue;
    if (obj.props?.state === 'barricaded' || obj.props?.boarded) continue;
    const ip = world.interactionPoint(entry.id, 'inside');
    if (!ip || !world.isWalkable(ip.tx, ip.tz)) continue;
    if (curTile.tx === ip.tx && curTile.tz === ip.tz) return { id: entry.id, ip };
    const p = world.findPath(curTile, ip);
    if (p && p.length > 0) return { id: entry.id, ip };
  }
  return null;
}

