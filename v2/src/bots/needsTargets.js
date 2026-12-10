// === NEEDS_TARGETS ===
// Pure memory-only target resolution helpers for needsBrain.js.
// NEVER calls world.getObjects() or world.objectsWith() — only reads body.memory
// and single-ID lookups for objects the bot already remembers.
// Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';

export function getTargetIp(world, id, uses) {
  for (const use of uses) {
    const ip = world.interactionPoint(id, use);
    if (ip && world.isWalkable(ip.tx, ip.tz)) return { tx: ip.tx, tz: ip.tz };
  }
  return null;
}

export function isReachable(world, fromTile, ip) {
  if (!ip || !world.isWalkable(ip.tx, ip.tz)) return false;
  if (fromTile.tx === ip.tx && fromTile.tz === ip.tz) return true;
  const p = world.findPath(fromTile, ip);
  return Boolean(p && p.length > 0);
}

export function findWaterTarget(body, world, curTile, isBlacklisted) {
  const list = body.memory ? body.memory.recall('water_source', body) : [];
  for (const entry of list) {
    if (isBlacklisted(entry.id)) continue;
    const ip = getTargetIp(world, entry.id, ['use', 'access']);
    if (ip && isReachable(world, curTile, ip)) return { id: entry.id, ip };
  }
  return null;
}

export function findFoodContainerTarget(body, world, curTile, isBlacklisted) {
  const list = body.memory ? body.memory.recall(null, body) : [];
  for (const entry of list) {
    if (isBlacklisted(entry.id)) continue;
    if (entry.state === 'empty' || entry.state === 'broken' || entry.state === 'locked') continue;
    const obj = world.getObject(entry.id);
    if (!obj || !obj.tags.includes(TAGS.LOOTABLE) || obj.props?.locked === true) continue;
    const ip = getTargetIp(world, entry.id, ['search']);
    if (ip && isReachable(world, curTile, ip)) return { id: entry.id, ip };
  }
  return null;
}

export function findTreeTarget(body, world, curTile, isBlacklisted) {
  const list = body.memory ? body.memory.recall('tree', body) : [];
  for (const entry of list) {
    if (entry.state !== 'intact' || isBlacklisted(entry.id)) continue;
    const ip = getTargetIp(world, entry.id, ['chop']);
    if (ip && isReachable(world, curTile, ip)) return { id: entry.id, ip };
  }
  return null;
}

export function findRestTarget(body, world, curTile, isBlacklisted) {
  if (!body.memory) return null;
  const bldgs = body.memory.recall('building', body);
  for (const entry of bldgs) {
    const fp = world.getObject(entry.id)?.footprint;
    if (fp && curTile.tx > fp.tx && curTile.tx < fp.tx + fp.w - 1 &&
        curTile.tz > fp.tz && curTile.tz < fp.tz + fp.d - 1) {
      return { id: entry.id, ip: null, insideNow: true };
    }
  }
  for (const entry of body.memory.recall('door', body)) {
    if (isBlacklisted(entry.id) || entry.state === 'locked' || entry.state === 'barricaded') continue;
    const ip = getTargetIp(world, entry.id, ['exit']);
    if (ip && isReachable(world, curTile, ip)) return { id: entry.id, ip, insideNow: false };
  }
  for (const entry of bldgs) {
    if (isBlacklisted(entry.id)) continue;
    const doors = world.getObject(entry.id)?.props?.doors || [];
    for (const d of doors) {
      if (d.locked || !d.insideTile) continue;
      const doorObj = world.getObject(d.id);
      if (doorObj && (doorObj.props?.state === 'barricaded' || doorObj.props?.boarded)) continue;
      const ip = { tx: d.insideTile.tx, tz: d.insideTile.tz };
      if (isReachable(world, curTile, ip)) return { id: entry.id, ip, insideNow: false };
    }
  }
  return null;
}

export function pickExploreTile(body, world, rng, cfg, visitedSet, isBlacklisted, preferBuildings) {
  const curTile = body.getTile(world);
  const { size, tileSizeM } = world.getMapInfo();
  const rTiles = Math.max(3, Math.floor(cfg.exploreRadiusM / Math.max(1, tileSizeM)));

  // Enter unvisited remembered unlocked building interiors to discover indoor food/loot
  if (body.memory && (preferBuildings || (rng && rng.next() < 0.35))) {
    for (const d of body.memory.recall('door', body)) {
      if (isBlacklisted(d.id) || d.state === 'locked' || d.state === 'barricaded') continue;
      const inside = getTargetIp(world, d.id, ['exit']);
      if (!inside || visitedSet.has(`${inside.tx},${inside.tz}`)) continue;
      if (Math.hypot(inside.tx - curTile.tx, inside.tz - curTile.tz) <= rTiles && isReachable(world, curTile, inside)) {
        return inside;
      }
    }
  }

  const randInt = (lo, hi) => (rng ? rng.int(lo, hi) : lo + Math.floor((hi - lo) * 0.5));
  let fallback = null;
  for (let i = 0; i < 28; i += 1) {
    const tx = Math.max(1, Math.min(size - 2, curTile.tx + randInt(-rTiles, rTiles)));
    const tz = Math.max(1, Math.min(size - 2, curTile.tz + randInt(-rTiles, rTiles)));
    if ((tx === curTile.tx && tz === curTile.tz) || Math.hypot(tx - curTile.tx, tz - curTile.tz) > rTiles) continue;
    if (!world.isWalkable(tx, tz)) continue;
    const fresh = !visitedSet.has(`${tx},${tz}`);
    if (!fresh && i < 20) continue;
    if (isReachable(world, curTile, { tx, tz })) {
      if (fresh) return { tx, tz };
      fallback = { tx, tz };
    }
  }
  if (fallback) return fallback;
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2]]) {
    const cand = { tx: curTile.tx + dx, tz: curTile.tz + dz };
    if (world.isWalkable(cand.tx, cand.tz) && isReachable(world, curTile, cand)) return cand;
  }
  return null;
}
