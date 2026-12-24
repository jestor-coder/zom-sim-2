// === BOT_BODY ===
// Pure bot body state & movement along A* paths using mesh collision (world.sweepMove),
// closed-door auto-open, broken-window linear vaulting, door-pin UNPIN recovery + diagnostic,
// needs fields, and perception memory. Zero Three.js, zero DOM, zero window.

import { APPROVED_ITEM_SET, isClosedDoor, isObjectBlockingMove } from '../world/worldIndex.js';
import { openDoor } from './botActions.js';
import { createMemory } from './memory.js';

const cloneInv = (list) => list.map((s) => ({ item: s.item, qty: s.qty }));
const cloneAction = (act) => (act ? JSON.parse(JSON.stringify(act)) : null);
const cloneVault = (v) => (v && typeof v === 'object' ? {
  t: Number(v.t ?? 0), dur: Number(v.dur ?? 0.9),
  startX: Number(v.startX ?? 0), startZ: Number(v.startZ ?? 0),
  endX: Number(v.endX ?? 0), endZ: Number(v.endZ ?? 0), windowId: v.windowId || null,
} : null);

function isPassableWindowObj(obj) {
  if (!obj || obj.kind !== 'window') return false;
  if (obj.props?.state === 'barricaded' || obj.props?.boarded === true) return false;
  return obj.props?.state === 'broken' || obj.props?.glass === 'broken';
}

export function createBotBody(opts = {}) {
  const botCfg = opts.config?.bots || {};
  const animCfg = opts.config?.anim || {};
  const maxHp = Math.max(1, Number(botCfg.maxHp ?? 100));
  const baseMaxSlots = Math.max(1, Number(botCfg.maxSlots ?? opts.config?.inventory?.slots ?? 8));
  const backpackSlots = Math.max(baseMaxSlots, Number(opts.config?.inventory?.backpackSlots ?? 12));
  const maxSlots = baseMaxSlots;
  const maxStack = Math.max(1, Number(botCfg.maxStack ?? 10));
  const ammoMaxStack = Math.max(maxStack, Number(botCfg.ammoMaxStack ?? opts.config?.inventory?.ammoMaxStack ?? 30));
  const stackCap = (id) => (id === 'pistol_ammo' || id === 'shotgun_ammo' || id === 'rifle_ammo') ? ammoMaxStack : maxStack;
  const walkSpeedMps = Math.max(0.5, Number(botCfg.walkSpeedMps ?? 2.4));
  const runSpeedMps = Math.max(walkSpeedMps, Number(botCfg.runSpeedMps ?? 3.0));
  const radiusM = Math.max(0.15, Number(botCfg.radiusM ?? 0.35));
  const doorClearMarginM = Math.max(0, Number(botCfg.doorClearMarginM ?? 0.15));
  const vaultDurationSec = Math.max(0.1, Number(animCfg.vaultDuration ?? 0.45));
  const defaultBotLog = opts.botLog || null;

  const body = {
    id: String(opts.id || 'bot1'), name: String(opts.name || opts.id || 'Bot 1'), color: String(opts.color || '#ff7a8a'),
    x: Number(opts.x ?? 0), z: Number(opts.z ?? 0), facing: Number(opts.facing ?? 0),
    hp: Math.min(maxHp, Math.max(0, Number(opts.hp ?? maxHp))), maxHp,
    dead: Boolean(opts.dead), deathCause: opts.deathCause || null, deathDay: Number.isFinite(opts.deathDay) ? Number(opts.deathDay) : null,
    infected: Boolean(opts.infected), infectionProgress: Math.max(0, Math.min(100, Number(opts.infectionProgress ?? 0))), biteDamageAccum: Math.max(0, Number(opts.biteDamageAccum ?? 0)), turned: Boolean(opts.turned),
    escaped: Boolean(opts.escaped), escapedDay: Number.isFinite(opts.escapedDay) ? Number(opts.escapedDay) : null, escapedAtStamp: opts.escapedAtStamp || null, running: Boolean(opts.running), runSpeedMps,
    heldItem: opts.heldItem || null, attackCooldownSec: Math.max(0, Number(opts.attackCooldownSec ?? 0)),
    lastAttackSeq: 0, lastAttackWeapon: null,
    lastBiteSeq: Math.max(0, Math.floor(Number(opts.lastBiteSeq ?? 0))), lastBiteGameSec: Number.isFinite(opts.lastBiteGameSec) ? Number(opts.lastBiteGameSec) : null, lastBiteBy: opts.lastBiteBy ? String(opts.lastBiteBy) : null,
    hunger: Number(opts.hunger ?? 70), thirst: Number(opts.thirst ?? 70), energy: Number(opts.energy ?? 100), fear: Number(opts.fear ?? 0),
    memory: createMemory(opts.memory || null),
    maxSlots, maxStack, ammoMaxStack, walkSpeedMps, radiusM, inventory: [], currentAction: null, vault: null,
    path: [], pathIndex: 0, stuckTimeSec: 0, repathedOnce: false, footstepNoiseTimer: 0,
    lastBlockedTileKey: '', consecBlocksOnTile: 0,
  };

  const getTile = (world) => world.worldToTile(body.x, body.z);
  function countItem(itemId) { let t = 0; for (const s of body.inventory) if (s.item === itemId) t += s.qty; return t; }
  const hasItem = (itemId, qty = 1) => countItem(itemId) >= Math.max(1, Math.floor(Number(qty) || 1));
  const syncMaxSlots = () => { body.maxSlots = hasItem('backpack', 1) ? backpackSlots : baseMaxSlots; };

  function canAddItem(itemId, qty = 1) {
    if (!APPROVED_ITEM_SET.has(itemId)) return false;
    let rem = Math.max(1, Math.floor(Number(qty) || 1));
    const cap = stackCap(itemId);
    for (const s of body.inventory) {
      if (s.item === itemId && s.qty < cap) { rem -= (cap - s.qty); if (rem <= 0) return true; }
    }
    return (body.maxSlots - body.inventory.length) * cap >= rem;
  }

  function addItem(itemId, qty = 1) {
    if (!APPROVED_ITEM_SET.has(itemId)) return { ok: false, reason: 'invalid_item_id' };
    let rem = Math.max(1, Math.floor(Number(qty) || 1));
    if (!canAddItem(itemId, rem)) return { ok: false, reason: 'inventory_full' };
    const cap = stackCap(itemId);
    for (const s of body.inventory) {
      if (s.item === itemId && s.qty < cap) {
        const take = Math.min(rem, cap - s.qty); s.qty += take; rem -= take;
        if (rem <= 0) return { ok: true, reason: 'added' };
      }
    }
    while (rem > 0 && body.inventory.length < body.maxSlots) {
      const take = Math.min(rem, cap); body.inventory.push({ item: itemId, qty: take }); rem -= take;
    }
    syncMaxSlots();
    return { ok: true, reason: 'added' };
  }

  function removeItem(itemId, qty = 1) {
    let rem = Math.max(1, Math.floor(Number(qty) || 1));
    if (!hasItem(itemId, rem)) return { ok: false, reason: 'not_in_inventory' };
    for (let i = body.inventory.length - 1; i >= 0 && rem > 0; i -= 1) {
      const s = body.inventory[i]; if (s.item !== itemId) continue;
      const take = Math.min(rem, s.qty); s.qty -= take; rem -= take;
      if (s.qty <= 0) body.inventory.splice(i, 1);
    }
    syncMaxSlots();
    return { ok: true, reason: 'removed' };
  }

  function setPath(path, actionMeta = null) {
    if (body.vault) return false;
    body.path = Array.isArray(path) ? path.map((p) => ({ tx: p.tx, tz: p.tz })) : [];
    body.pathIndex = body.path.length > 1 ? 1 : 0; body.stuckTimeSec = 0; body.repathedOnce = false;
    if (actionMeta !== undefined) body.currentAction = cloneAction(actionMeta);
    return true;
  }
  function clearPath() { body.path = []; body.pathIndex = 0; body.stuckTimeSec = 0; body.repathedOnce = false; }
  function tickCooldown(dt) { const s = Math.max(0, Math.min(Number(dt) || 0, 0.1)); if (body.attackCooldownSec > 0) body.attackCooldownSec = Math.max(0, body.attackCooldownSec - s); }
  function facePoint(txW, tzW) { const dx = txW - body.x; const dz = tzW - body.z; if (Math.hypot(dx, dz) > 1e-4) body.facing = Math.atan2(dx, dz); }

  function startVault(world, win, destTile, options = {}) {
    if (!world || !win || !destTile) return { ok: false, reason: 'invalid_vault' };
    if (body.vault) return { ok: false, reason: 'vaulting' };
    if (!world.isWalkable(destTile.tx, destTile.tz)) return { ok: false, reason: 'destination_blocked' };
    const endW = world.tileToWorldCenter(destTile.tx, destTile.tz);
    const dur = Math.max(0.1, Number(options.duration ?? vaultDurationSec));
    facePoint(endW.x, endW.z);
    body.vault = { t: 0, dur, startX: body.x, startZ: body.z, endX: endW.x, endZ: endW.z, windowId: win.id };
    body.stuckTimeSec = 0;
    const logSink = options.botLog || defaultBotLog;
    if (logSink) logSink.record(world.getTime(), body.id, 'vault', win.id, { ok: true, reason: 'ok' });
    return { ok: true, reason: 'vaulting', to: destTile };
  }

  function pickVaultEndTile(world, win) {
    const out = win.props?.outsideTile; const ins = win.props?.insideTile;
    if (!out || !ins) return null;
    const outW = world.tileToWorldCenter(out.tx, out.tz); const inW = world.tileToWorldCenter(ins.tx, ins.tz);
    return Math.hypot(body.x - outW.x, body.z - outW.z) <= Math.hypot(body.x - inW.x, body.z - inW.z) ? ins : out;
  }

  // === PIN_DIAGNOSTIC & UNPIN (FIX 4b + 4d) ===
  function buildPinDiag(world, curTile) {
    const c = world.tileToWorldCenter(curTile.tx, curTile.tz);
    const seenIds = new Set(); const blkList = [];
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        for (const o of world.objectAt(curTile.tx + dx, curTile.tz + dz)) {
          if (!o || seenIds.has(o.id) || !isObjectBlockingMove(o, 'survivor')) continue;
          seenIds.add(o.id);
          const oc = o.kind === 'door' ? (isClosedDoor(o) ? 'closed' : 'open') : (o.props?.state || 'solid');
          const bar = (o.props?.state === 'barricaded' || o.props?.boarded) ? ',bar' : '';
          blkList.push(`${o.id}(${o.kind}:${oc}${bar})`);
        }
      }
    }
    const ts = world.getMapInfo().tileSizeM;
    const dirs = [['N', 0, -ts], ['S', 0, ts], ['E', ts, 0], ['W', -ts, 0]].map(([k, dx, dz]) =>
      `${k}:${world.sweepMove({ x: body.x, z: body.z }, { x: body.x + dx, z: body.z + dz }, body.radiusM).hit ? 'hit' : 'ok'}`
    );
    return `tile=(${curTile.tx},${curTile.tz}) off=(${(body.x - c.x).toFixed(2)},${(body.z - c.z).toFixed(2)}) blk=[${blkList.join(',') || 'none'}] sweep=[${dirs.join(' ')}]`;
  }

  function tryUnpinOnSecondBlock(world, curTile, logSink) {
    const key = `${curTile.tx},${curTile.tz}`;
    body.consecBlocksOnTile = body.lastBlockedTileKey === key ? (body.consecBlocksOnTile + 1) : 1;
    body.lastBlockedTileKey = key;
    if (body.consecBlocksOnTile < 2) return false;
    if (logSink) logSink.record(world.getTime(), body.id, 'pinDiag', key, { ok: false, reason: 'pinned', detail: buildPinDiag(world, curTile), fromTile: curTile });

    const ts = world.getMapInfo().tileSizeM;
    const pad = body.radiusM + doorClearMarginM;
    let nearDoor = null;
    for (let dz = -1; dz <= 1 && !nearDoor; dz += 1) {
      for (let dx = -1; dx <= 1 && !nearDoor; dx += 1) {
        if (Math.abs(dx) + Math.abs(dz) > 1) continue;
        for (const o of world.objectAt(curTile.tx + dx, curTile.tz + dz)) {
          if (!isClosedDoor(o)) continue;
          const overlap = body.x >= o.tx * ts - pad && body.x <= (o.tx + 1) * ts + pad && body.z >= o.tz * ts - pad && body.z <= (o.tz + 1) * ts + pad;
          if (Math.abs(dx) + Math.abs(dz) <= 1 || overlap) { nearDoor = o; break; }
        }
      }
    }
    if (nearDoor) {
      const oRes = openDoor(body, world, nearDoor.id);
      if (logSink) logSink.record(world.getTime(), body.id, 'openDoor', nearDoor.id, oRes);
      if (oRes.ok) {
        if (logSink) logSink.record(world.getTime(), body.id, 'unpin', nearDoor.id, { ok: true, reason: 'opened_adjacent_door' });
        body.stuckTimeSec = 0; body.repathedOnce = false; body.consecBlocksOnTile = 0;
        return true;
      }
    }
    const solidHere = world.objectAt(curTile.tx, curTile.tz).some((o) => isObjectBlockingMove(o, 'survivor'));
    if (world.isWalkable(curTile.tx, curTile.tz) && !solidHere) {
      const c = world.tileToWorldCenter(curTile.tx, curTile.tz);
      if (Math.hypot(c.x - body.x, c.z - body.z) > 0.05 && world.isCircleClear(c.x, c.z, body.radiusM)) {
        body.x = c.x; body.z = c.z; body.stuckTimeSec = 0; body.repathedOnce = false; body.consecBlocksOnTile = 0;
        if (logSink) logSink.record(world.getTime(), body.id, 'unpin', key, { ok: true, reason: 'snapped_tile_center' });
        return true;
      }
    }
    return false;
  }

  // === STEP_MOVEMENT ===
  function stepMovement(world, dt, options = {}) {
    if (body.dead || body.escaped) return { moving: false, arrived: false, blocked: false };
    const safeDt = Math.max(0, Math.min(Number(dt) || 0, 0.1));
    const logSink = options.botLog || defaultBotLog;

    if (body.vault) {
      const v = body.vault; v.t = Math.min(v.dur, v.t + safeDt);
      const u = v.dur > 0 ? Math.min(1, v.t / v.dur) : 1;
      body.x = v.startX + (v.endX - v.startX) * u; body.z = v.startZ + (v.endZ - v.startZ) * u;
      if (Math.hypot(v.endX - v.startX, v.endZ - v.startZ) > 1e-4) body.facing = Math.atan2(v.endX - v.startX, v.endZ - v.startZ);
      if (v.t >= v.dur) {
        body.x = v.endX; body.z = v.endZ; body.vault = null; body.stuckTimeSec = 0;
        if (!body.path.length || body.pathIndex >= body.path.length) { clearPath(); return { moving: false, arrived: true, blocked: false, vaulted: true }; }
        return { moving: true, arrived: false, blocked: false, vaulted: true };
      }
      return { moving: true, arrived: false, blocked: false, vaulting: true };
    }

    if (!body.path.length || body.pathIndex >= body.path.length) return { moving: false, arrived: true, blocked: false };

    const wp = body.path[body.pathIndex];
    const curTile = world.worldToTile(body.x, body.z);
    const passableWin = world.objectAt(wp.tx, wp.tz).find((o) => isPassableWindowObj(o));
    if (passableWin && Math.abs(curTile.tx - passableWin.tx) + Math.abs(curTile.tz - passableWin.tz) <= 1) {
      const endTile = pickVaultEndTile(world, passableWin);
      if (endTile && world.isWalkable(endTile.tx, endTile.tz)) {
        const nextWp = body.path[body.pathIndex + 1];
        body.pathIndex += (nextWp && nextWp.tx === endTile.tx && nextWp.tz === endTile.tz) ? 2 : 1;
        startVault(world, passableWin, endTile, { botLog: logSink });
        return { moving: true, arrived: false, blocked: false, vaulting: true, startedVault: passableWin.id };
      }
    }

    const closedDoor = world.objectAt(curTile.tx, curTile.tz).find((o) => isClosedDoor(o)) ||
      world.objectAt(wp.tx, wp.tz).find((o) => isClosedDoor(o));
    if (closedDoor && Math.abs(curTile.tx - closedDoor.tx) + Math.abs(curTile.tz - closedDoor.tz) <= 1) {
      body.facePoint(closedDoor.pose.x, closedDoor.pose.z);
      const openRes = openDoor(body, world, closedDoor.id);
      if (logSink) logSink.record(world.getTime(), body.id, 'openDoor', closedDoor.id, openRes);
      body.stuckTimeSec = 0;
      if (openRes.ok) return { moving: true, arrived: false, blocked: false, openedDoor: closedDoor.id };
      clearPath(); return { moving: false, arrived: false, blocked: true };
    }

    const target = world.tileToWorldCenter(wp.tx, wp.tz);
    const dx = target.x - body.x; const dz = target.z - body.z; const dist = Math.hypot(dx, dz);
    if (dist <= 0.16) {
      body.x = target.x; body.z = target.z; body.pathIndex += 1; body.stuckTimeSec = 0; body.consecBlocksOnTile = 0;
      if (body.pathIndex >= body.path.length) { clearPath(); return { moving: false, arrived: true, blocked: false }; }
      return { moving: true, arrived: false, blocked: false };
    }

    body.facing = Math.atan2(dx, dz);
    const stepLen = Math.min(dist, (body.running ? body.runSpeedMps : body.walkSpeedMps) * safeDt);
    const res = world.sweepMove({ x: body.x, z: body.z }, { x: body.x + (dx / dist) * stepLen, z: body.z + (dz / dist) * stepLen }, body.radiusM);
    const moved = Math.hypot(res.x - body.x, res.z - body.z);
    if (Number.isFinite(res.x) && Number.isFinite(res.z)) { body.x = res.x; body.z = res.z; }
    if (body.running && moved > 0.03) {
      body.footstepNoiseTimer = Math.max(0, (body.footstepNoiseTimer || 0) - safeDt);
      if (body.footstepNoiseTimer <= 0 && typeof world.emitNoise === 'function') {
        body.footstepNoiseTimer = 0.5; world.emitNoise({ x: body.x, z: body.z, kind: 'footstep', sourceId: body.id });
      }
    }

    const nextDist = Math.hypot(target.x - body.x, target.z - body.z);
    if (nextDist <= 0.2) {
      body.pathIndex += 1; body.stuckTimeSec = 0; body.consecBlocksOnTile = 0;
      if (body.pathIndex >= body.path.length) { clearPath(); return { moving: false, arrived: true, blocked: false }; }
      return { moving: true, arrived: false, blocked: false };
    }

    if (res.hit && (moved < stepLen * 0.15 || (dist - nextDist) <= stepLen * 0.05)) {
      body.stuckTimeSec += safeDt;
      if (body.stuckTimeSec >= 0.45) {
        const goal = body.path[body.path.length - 1];
        if (!body.repathedOnce && goal) {
          body.repathedOnce = true; body.stuckTimeSec = 0;
          const fresh = world.findPath(world.worldToTile(body.x, body.z), goal);
          if (fresh && fresh.length > 0) {
            body.path = fresh.map((p) => ({ tx: p.tx, tz: p.tz }));
            const curCenter = world.tileToWorldCenter(fresh[0].tx, fresh[0].tz);
            body.pathIndex = (Math.hypot(curCenter.x - body.x, curCenter.z - body.z) <= 0.25 && fresh.length > 1) ? 1 : 0;
            return { moving: true, arrived: false, blocked: false };
          }
        }
        if (tryUnpinOnSecondBlock(world, world.worldToTile(body.x, body.z), logSink)) {
          return { moving: true, arrived: false, blocked: false, unpinned: true };
        }
        clearPath(); return { moving: false, arrived: false, blocked: true };
      }
    } else {
      body.stuckTimeSec = 0;
      if (moved > 0.08) body.consecBlocksOnTile = 0;
    }
    return { moving: true, arrived: false, blocked: false };
  }

  function serialize() {
    return {
      id: body.id, name: body.name, color: body.color, x: body.x, z: body.z, facing: body.facing,
      hp: body.hp, maxHp: body.maxHp, dead: body.dead, deathCause: body.deathCause, deathDay: body.deathDay, infected: body.infected, infectionProgress: body.infectionProgress, biteDamageAccum: body.biteDamageAccum, turned: body.turned, escaped: body.escaped, escapedDay: body.escapedDay, escapedAtStamp: body.escapedAtStamp, running: body.running,
      heldItem: body.heldItem || null, attackCooldownSec: body.attackCooldownSec,
      lastBiteSeq: Math.max(0, Math.floor(Number(body.lastBiteSeq || 0))), lastBiteGameSec: Number.isFinite(body.lastBiteGameSec) ? Number(body.lastBiteGameSec) : null, lastBiteBy: body.lastBiteBy || null,
      hunger: body.hunger, thirst: body.thirst, energy: body.energy, fear: body.fear,
      memory: body.memory.serialize(), inventory: cloneInv(body.inventory),
      currentAction: cloneAction(body.currentAction), vault: cloneVault(body.vault),
      path: body.path.map((p) => ({ tx: p.tx, tz: p.tz })), pathIndex: body.pathIndex,
      stuckTimeSec: body.stuckTimeSec, repathedOnce: body.repathedOnce,
    };
  }

  function restore(data) {
    if (!data || typeof data !== 'object') return false;
    body.x = Number(data.x ?? body.x); body.z = Number(data.z ?? body.z); body.facing = Number(data.facing ?? body.facing);
    body.hp = Number(data.hp ?? body.hp); body.maxHp = Number(data.maxHp ?? body.maxHp);
    body.dead = Boolean(data.dead); body.deathCause = data.deathCause || null; body.deathDay = Number.isFinite(data.deathDay) ? Number(data.deathDay) : null;
    body.infected = Boolean(data.infected); body.infectionProgress = Math.max(0, Math.min(100, Number(data.infectionProgress ?? 0))); body.biteDamageAccum = Math.max(0, Number(data.biteDamageAccum ?? 0)); body.turned = Boolean(data.turned);
    body.escaped = Boolean(data.escaped); body.escapedDay = Number.isFinite(data.escapedDay) ? Number(data.escapedDay) : null; body.escapedAtStamp = data.escapedAtStamp || null; body.running = Boolean(data.running);
    body.heldItem = data.heldItem || null; body.attackCooldownSec = Math.max(0, Number(data.attackCooldownSec ?? 0));
    body.lastBiteSeq = Math.max(0, Math.floor(Number(data.lastBiteSeq ?? 0))); body.lastBiteGameSec = Number.isFinite(data.lastBiteGameSec) ? Number(data.lastBiteGameSec) : null; body.lastBiteBy = data.lastBiteBy ? String(data.lastBiteBy) : null;
    body.hunger = Number(data.hunger ?? body.hunger); body.thirst = Number(data.thirst ?? body.thirst);
    body.energy = Number(data.energy ?? 100); body.fear = Number(data.fear ?? 0);
    if (data.memory) body.memory.restore(data.memory); else body.memory.clear();
    body.inventory = Array.isArray(data.inventory) ? cloneInv(data.inventory) : []; syncMaxSlots();
    body.currentAction = cloneAction(data.currentAction); body.vault = cloneVault(data.vault);
    body.path = Array.isArray(data.path) ? data.path.map((p) => ({ tx: p.tx, tz: p.tz })) : [];
    body.pathIndex = Number(data.pathIndex ?? 0); body.stuckTimeSec = Number(data.stuckTimeSec ?? 0);
    body.repathedOnce = Boolean(data.repathedOnce); body.lastBlockedTileKey = ''; body.consecBlocksOnTile = 0;
    return true;
  }

  if (Array.isArray(opts.startingItems)) {
    for (const entry of opts.startingItems) if (entry && entry.item) addItem(entry.item, entry.qty ?? 1);
  }

  return Object.assign(body, {
    getTile, countItem, hasItem, canAddItem, addItem, removeItem,
    getInventory: () => cloneInv(body.inventory), setPath, clearPath, facePoint, tickCooldown,
    startVault, stepMovement, serialize, restore, toJSON: serialize, load: restore,
  });
}


