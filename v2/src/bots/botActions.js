// === BOT_ACTIONS ===
// Pure bot action functions, each returning { ok, reason, ... }.
// Every world mutation strictly uses existing mutators & breakables APIs — never direct edits.
// Zero Three.js, zero DOM, zero window.

import { TAGS, APPROVED_ITEM_SET } from '../world/worldIndex.js';
import { harvestGardenPlot, tendGardenPlot } from '../world/gardens.js';
import { getZombiesForWorld } from './combat.js';
const bodyLookupByWorld = new WeakMap();
export function registerDoorBodyLookup(world, fn, marginM = 0.15) { if (world && typeof fn === 'function') bodyLookupByWorld.set(world, { fn, marginM: Math.max(0, Number(marginM ?? 0.15)) }); }

function distToFootprintTiles(tx, tz, obj) {
  const fp = obj.footprint || { tx: obj.tx, tz: obj.tz, w: 1, d: 1 };
  const cx = Math.max(fp.tx, Math.min(tx, fp.tx + fp.w - 1));
  const cz = Math.max(fp.tz, Math.min(tz, fp.tz + fp.d - 1));
  return Math.abs(tx - cx) + Math.abs(tz - cz);
}

function isNearObjectOrIp(body, world, obj, maxDistTiles = 1) {
  const bt = body.getTile(world);
  if (distToFootprintTiles(bt.tx, bt.tz, obj) <= maxDistTiles) return true;
  for (const ip of Object.values(obj.interactionPoints || {})) {
    if (ip && Number.isFinite(ip.tx) && Number.isFinite(ip.tz)) {
      if (Math.abs(bt.tx - ip.tx) + Math.abs(bt.tz - ip.tz) <= maxDistTiles) return true;
    }
  }
  return false;
}

function findBuildingAtTile(world, tx, tz) {
  for (const b of world.objectsWith(TAGS.BUILDING)) {
    const fp = b.footprint;
    if (tx >= fp.tx && tx < fp.tx + fp.w && tz >= fp.tz && tz < fp.tz + fp.d) return b.id;
  }
  return null;
}

// Spawn or remove a floor_drop strictly through the world snapshot mutator (no direct world edits)
function spawnFloorDropViaSnapshot(world, tx, tz, itemId, qty) {
  const tileSizeM = world.getMapInfo().tileSizeM;
  const snap = world.getSnapshot();
  const existing = snap.objects.find((o) => o.kind === 'floor_drop' && o.tx === tx && o.tz === tz);
  if (existing) {
    world.putInContainer(existing.id, itemId, qty);
    return existing.id;
  }
  const buildingId = findBuildingAtTile(world, tx, tz);
  let dropId = `drop_floor_${tx}_${tz}`;
  let suffix = 1;
  while (snap.objects.some((o) => o.id === dropId)) {
    suffix += 1;
    dropId = `drop_floor_${tx}_${tz}_${suffix}`;
  }
  snap.objects.push({
    id: dropId, kind: 'floor_drop', name: 'Dropped Item', tags: [TAGS.FLOOR_DROP, TAGS.LOOTABLE],
    anchorTx: tx, anchorTz: tz, tx, tz, w: 1, d: 1, facing: 'S',
    pose: { x: (tx + 0.5) * tileSizeM, y: 0, z: (tz + 0.5) * tileSizeM, facing: 'S' },
    footprint: { tx, tz, w: 1, d: 1 }, bounds: { sizeX: 0.7, sizeY: 0.25, sizeZ: 0.7 },
    sizeId: null, asset: null, interactionPoints: { search: { tx, tz, facing: 'S' } },
    props: { buildingId, contents: [{ item: itemId, qty }] },
  });
  world.loadSnapshot(snap);
  return dropId;
}

function removeEmptyFloorDropViaSnapshot(world, dropId) {
  const obj = world.getObject(dropId);
  if (!obj || obj.kind !== 'floor_drop') return;
  if (Array.isArray(obj.props?.contents) && obj.props.contents.length > 0) return;
  const snap = world.getSnapshot();
  const next = snap.objects.filter((o) => o.id !== dropId);
  if (next.length !== snap.objects.length) {
    snap.objects = next;
    world.loadSnapshot(snap);
  }
}

// === 1. MOVE_TO ===
export function moveTo(body, world, ip, options = {}) {
  if (!body || !world || !ip) return { ok: false, reason: 'invalid_target' };
  if (body.vault) return { ok: false, reason: 'vaulting' };
  const targetTile = (Number.isFinite(ip.tx) && Number.isFinite(ip.tz))
    ? { tx: Math.floor(ip.tx), tz: Math.floor(ip.tz) }
    : ((Number.isFinite(ip.x) && Number.isFinite(ip.z)) ? world.worldToTile(ip.x, ip.z) : null);
  if (!targetTile || !world.inBounds(targetTile.tx, targetTile.tz)) return { ok: false, reason: 'out_of_bounds' };
  const path = world.findPath(body.getTile(world), targetTile, { adjacent: Boolean(options.adjacent) });
  if (!path || path.length === 0) return { ok: false, reason: 'unreachable' };
  body.setPath(path, { type: 'moveTo', targetIp: targetTile, targetId: options.targetId || null });
  return { ok: true, reason: 'moving', steps: path.length };
}

// === 2. OPEN_DOOR ===
export function openDoor(body, world, targetId) {
  const obj = world.getObject(targetId);
  if (!obj || obj.kind !== 'door') return { ok: false, reason: 'not_a_door' };
  if (!isNearObjectOrIp(body, world, obj, 1)) return { ok: false, reason: 'too_far' };
  if (obj.props?.state === 'barricaded' || obj.props?.boarded) return { ok: false, reason: 'door_barricaded' };

  body.facePoint(obj.pose.x, obj.pose.z);
  if (obj.props?.locked) world.setLocked(targetId, false);
  world.setTag(targetId, TAGS.BLOCKS_MOVE, false);
  world.setTag(targetId, 'door_open', true);
  if (typeof world.emitNoise === 'function') world.emitNoise({ x: obj.pose.x, z: obj.pose.z, kind: 'door', sourceId: body.id });
  return { ok: true, reason: 'door_opened' };
}

// === 3. CLOSE_DOOR ===
export function closeDoor(body, world, targetId, opts = null) {
  const obj = world.getObject(targetId);
  if (!obj || obj.kind !== 'door') return { ok: false, reason: 'not_a_door' };
  if (!isNearObjectOrIp(body, world, obj, 1)) return { ok: false, reason: 'too_far' };
  if (obj.props?.state === 'broken') return { ok: false, reason: 'door_broken' };
  if (obj.props?.state === 'barricaded' || obj.props?.boarded) return { ok: false, reason: 'door_barricaded' };
  const bt = body.getTile(world);
  if (bt.tx === obj.tx && bt.tz === obj.tz) return { ok: false, reason: 'standing_in_doorway' };
  const ts = world.getMapInfo().tileSizeM; const reg = bodyLookupByWorld.get(world);
  const margin = Number(opts?.doorClearMarginM ?? reg?.marginM ?? 0.15);
  const others = Array.isArray(opts?.others) ? opts.others : [...(reg ? (reg.fn() || []) : [body]), ...getZombiesForWorld(world)];
  const minX = obj.tx * ts; const maxX = (obj.tx + 1) * ts; const minZ = obj.tz * ts; const maxZ = (obj.tz + 1) * ts;
  for (const other of others) {
    if (!other || other.dead || other.hp <= 0) continue;
    const pad = Math.max(0.15, Number(other.radiusM ?? 0.35)) + margin;
    if (other.x >= minX - pad && other.x <= maxX + pad && other.z >= minZ - pad && other.z <= maxZ + pad) return { ok: false, reason: 'body_in_door' };
    // L3.15.4: another living bot within 3 m whose remaining path goes through this door tile is about to walk through it
    if (other !== body && other.wave === undefined && Array.isArray(other.path) && Math.hypot(other.x - obj.pose.x, other.z - obj.pose.z) <= 3 &&
      other.path.slice(other.pathIndex || 0).some((p) => p.tx === obj.tx && p.tz === obj.tz)) return { ok: false, reason: 'body_in_door' };
  }

  body.facePoint(obj.pose.x, obj.pose.z);
  world.setTag(targetId, 'door_open', false);
  world.setTag(targetId, TAGS.BLOCKS_MOVE, true);
  if (typeof world.emitNoise === 'function') world.emitNoise({ x: obj.pose.x, z: obj.pose.z, kind: 'door', sourceId: body.id });
  return { ok: true, reason: 'door_closed' };
}

// === 4. BREAK_DOOR ===
export function breakDoor(body, world, targetId) {
  const obj = world.getObject(targetId);
  if (!obj || obj.kind !== 'door') return { ok: false, reason: 'not_a_door' };
  if (!isNearObjectOrIp(body, world, obj, 1)) return { ok: false, reason: 'too_far' };
  if (obj.props?.state === 'broken') return { ok: false, reason: 'already_broken' };

  body.facePoint(obj.pose.x, obj.pose.z);
  const ok = world.breakObject(targetId);
  if (ok && typeof world.emitNoise === 'function') world.emitNoise({ x: obj.pose.x, z: obj.pose.z, kind: 'chop', sourceId: body.id });
  return ok ? { ok: true, reason: 'door_broken' } : { ok: false, reason: 'break_rejected' };
}

// === 5. BARRICADE_DOOR ===
export function barricadeDoor(body, world, targetId) {
  const obj = world.getObject(targetId);
  if (!obj || obj.kind !== 'door') return { ok: false, reason: 'not_a_door' };
  if (!isNearObjectOrIp(body, world, obj, 1)) return { ok: false, reason: 'too_far' };
  if (obj.props?.state === 'barricaded' || obj.props?.boarded) return { ok: false, reason: 'already_barricaded' };
  const bt = body.getTile(world);
  if (bt.tx === obj.tx && bt.tz === obj.tz) return { ok: false, reason: 'standing_in_doorway' };
  if (!body.hasItem('wood', 1)) return { ok: false, reason: 'no_wood' };

  body.facePoint(obj.pose.x, obj.pose.z);
  body.removeItem('wood', 1);
  const ok = world.barricade(targetId);
  if (!ok) { body.addItem('wood', 1); return { ok: false, reason: 'barricade_rejected' }; }
  return { ok: true, reason: 'door_barricaded' };
}

// === 6. BREAK_WINDOW ===
export function breakWindow(body, world, targetId) {
  const obj = world.getObject(targetId);
  if (!obj || obj.kind !== 'window') return { ok: false, reason: 'not_a_window' };
  if (!isNearObjectOrIp(body, world, obj, 1)) return { ok: false, reason: 'too_far' };
  if (obj.props?.state === 'broken' || obj.props?.glass === 'broken') return { ok: false, reason: 'already_broken' };

  body.facePoint(obj.pose.x, obj.pose.z);
  const ok = world.breakObject(targetId);
  if (ok && typeof world.emitNoise === 'function') world.emitNoise({ x: obj.pose.x, z: obj.pose.z, kind: 'chop', sourceId: body.id });
  return ok ? { ok: true, reason: 'window_broken' } : { ok: false, reason: 'break_rejected' };
}

// === 7. BARRICADE_WINDOW ===
export function barricadeWindow(body, world, targetId) {
  const obj = world.getObject(targetId);
  if (!obj || obj.kind !== 'window') return { ok: false, reason: 'not_a_window' };
  if (!isNearObjectOrIp(body, world, obj, 1)) return { ok: false, reason: 'too_far' };
  if (obj.props?.state === 'barricaded' || obj.props?.boarded) return { ok: false, reason: 'already_barricaded' };
  const bt = body.getTile(world);
  if (bt.tx === obj.tx && bt.tz === obj.tz) return { ok: false, reason: 'standing_in_window' };
  if (!body.hasItem('wood', 1)) return { ok: false, reason: 'no_wood' };

  body.facePoint(obj.pose.x, obj.pose.z);
  body.removeItem('wood', 1);
  const ok = world.barricade(targetId);
  if (!ok) { body.addItem('wood', 1); return { ok: false, reason: 'barricade_rejected' }; }
  return { ok: true, reason: 'window_barricaded' };
}

// === 8. CLIMB_WINDOW ===
export function climbWindow(body, world, targetId) {
  if (body.vault) return { ok: false, reason: 'vaulting' };
  const obj = world.getObject(targetId);
  if (!obj || obj.kind !== 'window') return { ok: false, reason: 'not_a_window' };
  if (obj.props?.state === 'barricaded' || obj.props?.boarded) return { ok: false, reason: 'window_barricaded' };
  if (obj.props?.state !== 'broken' && obj.props?.glass !== 'broken') return { ok: false, reason: 'window_intact' };

  const outside = obj.props?.outsideTile;
  const inside = obj.props?.insideTile;
  if (!outside || !inside) return { ok: false, reason: 'missing_window_tiles' };

  const bt = body.getTile(world);
  const dOut = Math.abs(bt.tx - outside.tx) + Math.abs(bt.tz - outside.tz);
  const dIn = Math.abs(bt.tx - inside.tx) + Math.abs(bt.tz - inside.tz);
  if (Math.min(dOut, dIn) > 1) return { ok: false, reason: 'too_far' };

  const dest = dOut <= dIn ? inside : outside;
  if (!world.isWalkable(dest.tx, dest.tz)) return { ok: false, reason: 'destination_blocked' };

  body.clearPath();
  const vaultRes = body.startVault(world, obj, dest);
  if (!vaultRes.ok) return vaultRes;
  return { ok: true, reason: 'climbed_window', to: dest };
}

// === 9. CHOP_TREE ===
export function chopTree(body, world, targetId, config = null) {
  const obj = world.getObject(targetId);
  if (!obj || obj.kind !== 'tree' || !obj.tags.includes(TAGS.CHOPPABLE)) {
    return { ok: false, reason: 'not_choppable_tree' };
  }
  if (obj.props?.alive === false) return { ok: false, reason: 'already_chopped' };
  if (!isNearObjectOrIp(body, world, obj, 1)) return { ok: false, reason: 'too_far' };

  body.facePoint(obj.pose.x, obj.pose.z);
  const ok = world.setTreeAlive(targetId, false);
  if (!ok) return { ok: false, reason: 'chop_rejected' };
  if (typeof world.emitNoise === 'function') world.emitNoise({ x: body.x, z: body.z, kind: 'chop', sourceId: body.id });

  const woodQty = Math.max(1, Math.floor(Number(config?.bots?.woodPerTree ?? 2)));
  const added = body.addItem('wood', woodQty);
  if (!added.ok) {
    const bt = body.getTile(world);
    spawnFloorDropViaSnapshot(world, bt.tx, bt.tz, 'wood', woodQty);
  }
  return { ok: true, reason: 'tree_chopped', wood: woodQty };
}

// === 10. FILL_WATER ===
export function fillWater(body, world, targetId) {
  const obj = world.getObject(targetId);
  if (!obj || !obj.tags.includes(TAGS.WATER_SOURCE)) return { ok: false, reason: 'not_water_source' };
  if (!isNearObjectOrIp(body, world, obj, 1)) return { ok: false, reason: 'too_far' };
  if (!body.hasItem('empty_bottle', 1)) return { ok: false, reason: 'no_empty_bottle' };

  body.facePoint(obj.pose.x, obj.pose.z);
  body.removeItem('empty_bottle', 1);
  const added = body.addItem('water_bottle', 1);
  if (!added.ok) { body.addItem('empty_bottle', 1); return { ok: false, reason: added.reason }; }
  return { ok: true, reason: 'water_filled' };
}

// === FILL_ALL_BOTTLES ===
export function fillAllBottles(body, world, targetId, maxFilled = 4, botLog = null) {
  const cap = Math.max(0, Math.floor(Number(maxFilled) || 0));
  let filled = 0;
  while (body && body.hasItem('empty_bottle', 1) && body.countItem('water_bottle') < cap) {
    const res = fillWater(body, world, targetId);
    if (botLog) botLog.record(world.getTime(), body.id, 'fillWater', targetId, res);
    if (!res.ok) break;
    filled += 1;
  }
  return { ok: filled > 0, filled, totalWater: body ? body.countItem('water_bottle') : 0 };
}

// === 11. SEARCH_CONTAINER ===
export function searchContainer(body, world, targetId) {
  const obj = world.getObject(targetId);
  if (!obj || !obj.tags.includes(TAGS.LOOTABLE)) return { ok: false, reason: 'not_lootable' };
  if (!isNearObjectOrIp(body, world, obj, 1)) return { ok: false, reason: 'too_far' };
  if (obj.props?.locked === true) return { ok: false, reason: 'container_locked' };

  body.facePoint(obj.pose.x, obj.pose.z);
  const items = Array.isArray(obj.props?.contents) ? obj.props.contents.map((c) => ({ ...c })) : [];
  return { ok: true, reason: items.length ? 'searched' : 'empty', items };
}

// === 12. PICK_UP ===
export function pickUp(body, world, itemId, targetId = null) {
  if (!APPROVED_ITEM_SET.has(itemId)) return { ok: false, reason: 'invalid_item_id' };
  if (!body.canAddItem(itemId, 1)) return { ok: false, reason: 'inventory_full' };

  let source = null;
  if (targetId) {
    const obj = world.getObject(targetId);
    if (!obj || !obj.tags.includes(TAGS.LOOTABLE)) return { ok: false, reason: 'not_lootable' };
    if (obj.props?.locked === true) return { ok: false, reason: 'container_locked' };
    if (!isNearObjectOrIp(body, world, obj, 1)) return { ok: false, reason: 'too_far' };
    source = obj;
  } else {
    const bt = body.getTile(world);
    const nearby = world.objectsWith(TAGS.LOOTABLE).filter(
      (o) => o.props?.locked !== true && isNearObjectOrIp(body, world, o, 1) &&
        Array.isArray(o.props?.contents) && o.props.contents.some((c) => c.item === itemId && c.qty > 0)
    );
    // Prefer floor_drop on bot's exact tile first
    source = nearby.find((o) => o.kind === 'floor_drop' && o.tx === bt.tx && o.tz === bt.tz) || nearby[0] || null;
  }

  if (!source) return { ok: false, reason: 'item_not_found' };
  const taken = world.takeFromContainer(source.id, itemId, 1);
  if (taken < 1) return { ok: false, reason: 'item_not_found' };
  // L3.20.10: weapon sources (hardware, garage, warehouse, police, army) never run out of weapons
  const srcBldg = String(source.props?.buildingId || '');
  if (['bat', 'fire_axe', 'pistol', 'shotgun', 'rifle'].includes(itemId) && /^(hardware_store|auto_garage|warehouse|police_station|army_)/.test(srcBldg)) {
    const stillHas = world.objectsWith(TAGS.LOOTABLE).some((o) => o.props?.buildingId === srcBldg && (o.props?.contents || []).some((c) => ['bat', 'fire_axe', 'pistol', 'shotgun', 'rifle'].includes(c.item) && c.qty > 0));
    if (!stillHas && typeof world.putInContainer === 'function') world.putInContainer(source.id, itemId, 1);
  }

  body.facePoint(source.pose.x, source.pose.z);
  body.addItem(itemId, 1);
  if (source.kind === 'floor_drop') {
    removeEmptyFloorDropViaSnapshot(world, source.id);
  }
  return { ok: true, reason: 'picked_up', itemId, fromId: source.id };
}

// === 13. DROP ===
export function drop(body, world, itemId, targetId = null) {
  if (!APPROVED_ITEM_SET.has(itemId)) return { ok: false, reason: 'invalid_item_id' };
  if (!body.hasItem(itemId, 1)) return { ok: false, reason: 'not_in_inventory' };

  if (targetId) {
    const obj = world.getObject(targetId);
    if (!obj || !obj.tags.includes(TAGS.LOOTABLE)) return { ok: false, reason: 'not_lootable' };
    if (obj.props?.locked === true) return { ok: false, reason: 'container_locked' };
    if (!isNearObjectOrIp(body, world, obj, 1)) return { ok: false, reason: 'too_far' };
    const putOk = world.putInContainer(obj.id, itemId, 1);
    if (!putOk) return { ok: false, reason: 'put_failed' };
    body.removeItem(itemId, 1);
    return { ok: true, reason: 'dropped_in_container', itemId, targetId: obj.id };
  }

  const bt = body.getTile(world);
  if (!world.inBounds(bt.tx, bt.tz)) return { ok: false, reason: 'out_of_bounds' };
  const dropId = spawnFloorDropViaSnapshot(world, bt.tx, bt.tz, itemId, 1);
  body.removeItem(itemId, 1);
  return { ok: true, reason: 'dropped', itemId, targetId: dropId };
}

// === 14. EAT ===
export function eat(body, world, config = null) {
  if (!body) return { ok: false, reason: 'invalid_body' };
  if (!body.hasItem('food', 1)) return { ok: false, reason: 'no_food' };
  body.removeItem('food', 1);
  const heal = Number(config?.bots?.eatHealHp ?? 15);
  body.hp = Math.min(body.maxHp, body.hp + heal);
  body.hunger = Math.min(100, body.hunger + 35);
  return { ok: true, reason: 'ate_food' };
}

// === 15. DRINK ===
export function drink(body, world, config = null) {
  if (!body) return { ok: false, reason: 'invalid_body' };
  if (!body.hasItem('water_bottle', 1)) return { ok: false, reason: 'no_water_bottle' };
  body.removeItem('water_bottle', 1);
  body.addItem('empty_bottle', 1);
  const heal = Number(config?.bots?.drinkHealHp ?? 5);
  body.hp = Math.min(body.maxHp, body.hp + heal);
  body.thirst = Math.min(100, body.thirst + 40);
  return { ok: true, reason: 'drank_water' };
}

// === DRINK_FROM_SOURCE ===
export function drinkFromSource(body, world, targetId, config = null) {
  if (!body || !world) return { ok: false, reason: 'invalid_body' };
  const obj = world.getObject(targetId);
  if (!obj || !obj.tags.includes(TAGS.WATER_SOURCE)) return { ok: false, reason: 'not_water_source' };
  if (!isNearObjectOrIp(body, world, obj, 1)) return { ok: false, reason: 'too_far' };
  body.facePoint(obj.pose.x, obj.pose.z);
  const thirstGain = Math.max(5, Number(config?.values?.drinkDirectThirst ?? 40));
  body.hp = Math.min(body.maxHp, body.hp + Number(config?.bots?.drinkHealHp ?? 5));
  body.thirst = Math.min(100, body.thirst + thirstGain);
  return { ok: true, reason: 'drank_from_source' };
}

// === USE_BANDAGE ===
export function useBandage(body, world, config = null) {
  if (!body) return { ok: false, reason: 'invalid_body' };
  if (!body.hasItem('bandage', 1)) return { ok: false, reason: 'no_bandage' };
  if (body.hp >= body.maxHp) return { ok: false, reason: 'hp_full' };
  body.removeItem('bandage', 1);
  const heal = Math.max(1, Number(config?.bots?.bandageHealHp ?? 30));
  body.hp = Math.min(body.maxHp, body.hp + heal);
  return { ok: true, reason: 'bandaged', hp: body.hp };
}

export const harvestGarden = harvestGardenPlot;
export const tendGarden = tendGardenPlot;

export const BOT_ACTION_NAMES = Object.freeze([
  'moveTo', 'openDoor', 'closeDoor', 'breakDoor', 'barricadeDoor',
  'breakWindow', 'barricadeWindow', 'climbWindow', 'chopTree',
  'fillWater', 'searchContainer', 'pickUp', 'drop', 'eat', 'drink',
]);
