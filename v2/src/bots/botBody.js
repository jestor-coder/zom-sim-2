// === BOT_BODY ===
// Pure bot body state & movement along A* paths using mesh collision (world.sweepMove).
// Separated from the brain (testScript.js) so Layer 3 AI plugs directly into this body.
// Zero Three.js, zero DOM, zero window.

import { APPROVED_ITEM_SET, isClosedDoor } from '../world/worldIndex.js';
import { openDoor } from './botActions.js';

function cloneInv(list) {
  return list.map((slot) => ({ item: slot.item, qty: slot.qty }));
}

function cloneAction(act) {
  if (!act) return null;
  return JSON.parse(JSON.stringify(act));
}

export function createBotBody(opts = {}) {
  const botCfg = opts.config?.bots || {};
  const maxHp = Math.max(1, Number(botCfg.maxHp ?? 100));
  const maxSlots = Math.max(1, Number(botCfg.maxSlots ?? opts.config?.inventory?.slots ?? 8));
  const maxStack = Math.max(1, Number(botCfg.maxStack ?? 10));
  const walkSpeedMps = Math.max(0.5, Number(botCfg.walkSpeedMps ?? 2.4));
  const radiusM = Math.max(0.15, Number(botCfg.radiusM ?? 0.35));
  const defaultBotLog = opts.botLog || null;

  const body = {
    id: String(opts.id || 'bot1'),
    name: String(opts.name || opts.id || 'Bot 1'),
    color: String(opts.color || '#ff7a8a'),
    x: Number(opts.x ?? 0),
    z: Number(opts.z ?? 0),
    facing: Number(opts.facing ?? 0),
    hp: Math.min(maxHp, Math.max(1, Number(opts.hp ?? maxHp))),
    maxHp,
    hunger: Number(opts.hunger ?? 70),
    thirst: Number(opts.thirst ?? 70),
    maxSlots,
    maxStack,
    walkSpeedMps,
    radiusM,
    inventory: [],
    currentAction: null,
    path: [],
    pathIndex: 0,
    stuckTimeSec: 0,
    repathedOnce: false,
  };

  function getTile(world) {
    return world.worldToTile(body.x, body.z);
  }

  function countItem(itemId) {
    let total = 0;
    for (const s of body.inventory) {
      if (s.item === itemId) total += s.qty;
    }
    return total;
  }

  function hasItem(itemId, qty = 1) {
    return countItem(itemId) >= Math.max(1, Math.floor(Number(qty) || 1));
  }

  function canAddItem(itemId, qty = 1) {
    if (!APPROVED_ITEM_SET.has(itemId)) return false;
    let remaining = Math.max(1, Math.floor(Number(qty) || 1));
    for (const s of body.inventory) {
      if (s.item === itemId && s.qty < body.maxStack) {
        remaining -= (body.maxStack - s.qty);
        if (remaining <= 0) return true;
      }
    }
    const freeSlots = body.maxSlots - body.inventory.length;
    return freeSlots * body.maxStack >= remaining;
  }

  function addItem(itemId, qty = 1) {
    if (!APPROVED_ITEM_SET.has(itemId)) {
      return { ok: false, reason: 'invalid_item_id' };
    }
    let remaining = Math.max(1, Math.floor(Number(qty) || 1));
    if (!canAddItem(itemId, remaining)) {
      return { ok: false, reason: 'inventory_full' };
    }
    for (const s of body.inventory) {
      if (s.item === itemId && s.qty < body.maxStack) {
        const take = Math.min(remaining, body.maxStack - s.qty);
        s.qty += take;
        remaining -= take;
        if (remaining <= 0) return { ok: true, reason: 'added' };
      }
    }
    while (remaining > 0 && body.inventory.length < body.maxSlots) {
      const take = Math.min(remaining, body.maxStack);
      body.inventory.push({ item: itemId, qty: take });
      remaining -= take;
    }
    return { ok: true, reason: 'added' };
  }

  function removeItem(itemId, qty = 1) {
    let remaining = Math.max(1, Math.floor(Number(qty) || 1));
    if (!hasItem(itemId, remaining)) {
      return { ok: false, reason: 'not_in_inventory' };
    }
    for (let i = body.inventory.length - 1; i >= 0 && remaining > 0; i -= 1) {
      const s = body.inventory[i];
      if (s.item !== itemId) continue;
      const take = Math.min(remaining, s.qty);
      s.qty -= take;
      remaining -= take;
      if (s.qty <= 0) body.inventory.splice(i, 1);
    }
    return { ok: true, reason: 'removed' };
  }

  function setPath(path, actionMeta = null) {
    body.path = Array.isArray(path) ? path.map((p) => ({ tx: p.tx, tz: p.tz })) : [];
    body.pathIndex = body.path.length > 1 ? 1 : 0;
    body.stuckTimeSec = 0;
    body.repathedOnce = false;
    if (actionMeta !== undefined) {
      body.currentAction = cloneAction(actionMeta);
    }
  }

  function clearPath() {
    body.path = [];
    body.pathIndex = 0;
    body.stuckTimeSec = 0;
    body.repathedOnce = false;
  }

  function facePoint(txWorld, tzWorld) {
    const dx = txWorld - body.x;
    const dz = tzWorld - body.z;
    if (Math.hypot(dx, dz) > 1e-4) {
      body.facing = Math.atan2(dx, dz);
    }
  }

  // === STEP_MOVEMENT ===
  // Moves along current A* path at walkSpeedMps using world.sweepMove (mesh collision).
  // Automatically stops at closed doors on the next step, runs openDoor (logged), leaves
  // the door open, and continues walking on the next tick.
  function stepMovement(world, dt, options = {}) {
    if (!body.path.length || body.pathIndex >= body.path.length) {
      return { moving: false, arrived: true, blocked: false };
    }

    const safeDt = Math.max(0, Math.min(Number(dt) || 0, 0.1));
    const wp = body.path[body.pathIndex];
    const logSink = options.botLog || defaultBotLog;

    // Door-aware walking: if next step is a closed intact door, stop at the door & open it
    const closedDoor = world.objectAt(wp.tx, wp.tz).find((o) => isClosedDoor(o));
    if (closedDoor) {
      const curTile = world.worldToTile(body.x, body.z);
      const tileDist = Math.abs(curTile.tx - closedDoor.tx) + Math.abs(curTile.tz - closedDoor.tz);
      if (tileDist <= 1) {
        body.facePoint(closedDoor.pose.x, closedDoor.pose.z);
        const openRes = openDoor(body, world, closedDoor.id);
        if (logSink) logSink.record(world.getTime(), body.id, 'openDoor', closedDoor.id, openRes);
        body.stuckTimeSec = 0;
        if (openRes.ok) {
          return { moving: true, arrived: false, blocked: false, openedDoor: closedDoor.id };
        }
        clearPath();
        return { moving: false, arrived: false, blocked: true };
      }
    }
    const target = world.tileToWorldCenter(wp.tx, wp.tz);
    const dx = target.x - body.x;
    const dz = target.z - body.z;
    const dist = Math.hypot(dx, dz);

    if (dist <= 0.16) {
      body.x = target.x;
      body.z = target.z;
      body.pathIndex += 1;
      body.stuckTimeSec = 0;
      if (body.pathIndex >= body.path.length) {
        clearPath();
        return { moving: false, arrived: true, blocked: false };
      }
      return { moving: true, arrived: false, blocked: false };
    }

    body.facing = Math.atan2(dx, dz);
    const stepLen = Math.min(dist, body.walkSpeedMps * safeDt);
    const nextPos = {
      x: body.x + (dx / dist) * stepLen,
      z: body.z + (dz / dist) * stepLen,
    };

    const res = world.sweepMove({ x: body.x, z: body.z }, nextPos, body.radiusM);
    const moved = Math.hypot(res.x - body.x, res.z - body.z);
    body.x = res.x;
    body.z = res.z;

    if (Math.hypot(target.x - body.x, target.z - body.z) <= 0.2) {
      body.pathIndex += 1;
      body.stuckTimeSec = 0;
      if (body.pathIndex >= body.path.length) {
        clearPath();
        return { moving: false, arrived: true, blocked: false };
      }
      return { moving: true, arrived: false, blocked: false };
    }

    if (res.hit && moved < stepLen * 0.15) {
      body.stuckTimeSec += safeDt;
      if (body.stuckTimeSec >= 0.45) {
        const goal = body.path[body.path.length - 1];
        if (!body.repathedOnce && goal) {
          body.repathedOnce = true;
          body.stuckTimeSec = 0;
          const curTile = world.worldToTile(body.x, body.z);
          const fresh = world.findPath(curTile, goal);
          if (fresh && fresh.length > 0) {
            body.path = fresh.map((p) => ({ tx: p.tx, tz: p.tz }));
            body.pathIndex = fresh.length > 1 ? 1 : 0;
            return { moving: true, arrived: false, blocked: false };
          }
        }
        clearPath();
        return { moving: false, arrived: false, blocked: true };
      }
    } else {
      body.stuckTimeSec = 0;
    }

    return { moving: true, arrived: false, blocked: false };
  }

  function serialize() {
    return {
      id: body.id,
      name: body.name,
      color: body.color,
      x: body.x,
      z: body.z,
      facing: body.facing,
      hp: body.hp,
      maxHp: body.maxHp,
      hunger: body.hunger,
      thirst: body.thirst,
      inventory: cloneInv(body.inventory),
      currentAction: cloneAction(body.currentAction),
      path: body.path.map((p) => ({ tx: p.tx, tz: p.tz })),
      pathIndex: body.pathIndex,
      stuckTimeSec: body.stuckTimeSec,
      repathedOnce: body.repathedOnce,
    };
  }

  function restore(data) {
    if (!data || typeof data !== 'object') return false;
    body.x = Number(data.x ?? body.x);
    body.z = Number(data.z ?? body.z);
    body.facing = Number(data.facing ?? body.facing);
    body.hp = Number(data.hp ?? body.hp);
    body.maxHp = Number(data.maxHp ?? body.maxHp);
    body.hunger = Number(data.hunger ?? body.hunger);
    body.thirst = Number(data.thirst ?? body.thirst);
    body.inventory = Array.isArray(data.inventory) ? cloneInv(data.inventory) : [];
    body.currentAction = cloneAction(data.currentAction);
    body.path = Array.isArray(data.path) ? data.path.map((p) => ({ tx: p.tx, tz: p.tz })) : [];
    body.pathIndex = Number(data.pathIndex ?? 0);
    body.stuckTimeSec = Number(data.stuckTimeSec ?? 0);
    body.repathedOnce = Boolean(data.repathedOnce);
    return true;
  }

  if (Array.isArray(opts.startingItems)) {
    for (const entry of opts.startingItems) {
      if (entry && entry.item) addItem(entry.item, entry.qty ?? 1);
    }
  }

  return Object.assign(body, {
    getTile,
    countItem,
    hasItem,
    canAddItem,
    addItem,
    removeItem,
    getInventory: () => cloneInv(body.inventory),
    setPath,
    clearPath,
    facePoint,
    stepMovement,
    serialize,
    restore,
  });
}
