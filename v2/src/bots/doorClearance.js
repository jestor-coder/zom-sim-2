// === DOOR_CLEARANCE ===
// Read-only doorway occupancy check matching botActions.js:closeDoor (without touching botActions.js)
// plus stationary-bot doorway step-aside helper. Zero Three.js, zero DOM, zero window.

import { TAGS, isClosedDoor } from '../world/worldIndex.js';

const lookupByWorld = new WeakMap();

export function registerDoorClearanceLookup(world, fn, marginM = 0.15) {
  if (world && typeof fn === 'function') {
    lookupByWorld.set(world, { fn, marginM: Math.max(0, Number(marginM ?? 0.15)) });
  }
}

export function checkDoorClearForClose(body, world, doorId, opts = null) {
  if (!body || !world || !doorId) return { clear: false, reason: 'invalid_args', approaching: false };
  const obj = world.getObject(doorId);
  if (!obj || obj.kind !== 'door') return { clear: false, reason: 'not_a_door', approaching: false };
  if (isClosedDoor(obj) || obj.props?.state !== 'intact' || obj.props?.boarded || obj.props?.locked) {
    return { clear: false, reason: 'door_not_closable', approaching: false };
  }
  const bt = body.getTile(world);
  if (bt.tx === obj.tx && bt.tz === obj.tz) {
    return { clear: false, reason: 'standing_in_doorway', approaching: false, blockerId: body.id || null };
  }

  const ts = world.getMapInfo().tileSizeM;
  const reg = lookupByWorld.get(world);
  const margin = Number(opts?.doorClearMarginM ?? reg?.marginM ?? 0.15);
  const zombies = Array.isArray(opts?.zombies) ? opts.zombies : [];
  const others = Array.isArray(opts?.others)
    ? opts.others
    : [...(reg ? (reg.fn() || []) : [body]), ...zombies];

  const minX = obj.tx * ts;
  const maxX = (obj.tx + 1) * ts;
  const minZ = obj.tz * ts;
  const maxZ = (obj.tz + 1) * ts;

  for (const other of others) {
    if (!other || other.dead || other.hp <= 0) continue;
    const pad = Math.max(0.15, Number(other.radiusM ?? 0.35)) + margin;
    if (other.x >= minX - pad && other.x <= maxX + pad && other.z >= minZ - pad && other.z <= maxZ + pad) {
      return { clear: false, reason: 'body_in_door', approaching: false, blockerId: other.id || null };
    }
    if (other !== body && other.wave === undefined && Array.isArray(other.path) &&
        Math.hypot(other.x - obj.pose.x, other.z - obj.pose.z) <= 3 &&
        other.path.slice(other.pathIndex || 0).some((p) => p.tx === obj.tx && p.tz === obj.tz)) {
      return { clear: false, reason: 'approaching_door', approaching: true, blockerId: other.id || null };
    }
  }
  return { clear: true, reason: 'clear', approaching: false };
}

export function isDoorClearForClose(body, world, doorId, opts = null) {
  return checkDoorClearForClose(body, world, doorId, opts).clear;
}

// Steps a stationary bot off a door tile or its immediate insideTile (1-2 tiles deeper inside)
// without disturbing outdoor bots on outsideTile.
export function stepAwayFromDoorIfBlocking(body, world, { botIndex = 0 } = {}) {
  if (!body || body.dead || !world || typeof world.objectsWith !== 'function') return false;
  const bt = typeof body.getTile === 'function' ? body.getTile(world) : world.worldToTile(body.x, body.z);
  const doors = world.objectsWith(TAGS.ENTRANCE).filter((o) => o && o.kind === 'door');
  const hit = doors.find((d) => {
    if (d.tx === bt.tx && d.tz === bt.tz) return true;
    return false; // a bot on insideTile does not block closeDoor; only the door tile itself does
  });
  if (!hit) return false;

  const ts = world.getMapInfo?.()?.tileSizeM || 2;
  const pad = Math.max(0.15, Number(body.radiusM ?? 0.35)) + 0.2;
  const doorKeys = new Set(doors.map((d) => `${d.tx},${d.tz}`));
  const clearOfDoors = (tx, tz) => {
    if (doorKeys.has(`${tx},${tz}`) || !world.inBounds(tx, tz) || !world.isWalkable(tx, tz)) return false;
    const c = world.tileToWorldCenter(tx, tz);
    if (typeof world.isCircleClear === 'function' && !world.isCircleClear(c.x, c.z, Number(body.radiusM ?? 0.35))) return false;
    for (const d of doors) {
      const minX = d.tx * ts; const maxX = (d.tx + 1) * ts;
      const minZ = d.tz * ts; const maxZ = (d.tz + 1) * ts;
      if (c.x >= minX - pad && c.x <= maxX + pad && c.z >= minZ - pad && c.z <= maxZ + pad) return false;
    }
    return true;
  };

  const bObj = hit.props?.buildingId ? world.getObject(hit.props.buildingId) : null;
  const fp = bObj?.footprint || null;
  const deepCands = []; const fallbackCands = [];
  if (fp) {
    for (let tz = fp.tz + 1; tz < fp.tz + fp.d - 1; tz += 1) {
      for (let tx = fp.tx + 1; tx < fp.tx + fp.w - 1; tx += 1) {
        if (!clearOfDoors(tx, tz)) continue;
        const dDoor = Math.abs(tx - hit.tx) + Math.abs(tz - hit.tz);
        (dDoor >= 2 ? deepCands : fallbackCands).push({ tx, tz, d: dDoor });
      }
    }
  }
  const pool = deepCands.length ? deepCands : fallbackCands;
  if (!pool.length) return false;
  pool.sort((a, b) => a.d - b.d || (a.tx - b.tx) || (a.tz - b.tz));
  const pick = pool[Math.abs(Math.floor(Number(botIndex) || 0)) % Math.min(4, pool.length)];
  const dest = world.tileToWorldCenter(pick.tx, pick.tz);
  body.x = dest.x;
  body.z = dest.z;
  return true;
}
