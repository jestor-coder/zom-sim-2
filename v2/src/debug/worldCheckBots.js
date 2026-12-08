// === WORLD_CHECK_BOTS ===
// Pure Step 10 (Layer 1.5) World Checks (NO Three.js, NO DOM, NO window):
// - WC-21: all 4 bots spawn on walkable cells & reach 5 random IPs within a time limit.
// - WC-22: every action in botActions succeeds >=1x on valid target & fails cleanly on invalid.
// - WC-23: bot inventory pickup/drop round-trip; items appear/disappear; strictly 22 v2 IDs.
// - WC-24: snapshot save/load with bots mid-action restores exact positions & inventories.

import { createRng } from '../core/rng.js';
import { createEventBus } from '../core/events.js';
import { createGameClock } from '../clock/gameClock.js';
import { createWorld, parseMap, TAGS, APPROVED_ITEM_SET } from '../world/worldIndex.js';
import { createBotManager } from '../bots/botManager.js';
import {
  moveTo, openDoor, closeDoor, breakDoor, barricadeDoor,
  breakWindow, barricadeWindow, climbWindow, chopTree,
  fillWater, searchContainer, pickUp, drop, eat, drink,
  BOT_ACTION_NAMES,
} from '../bots/botActions.js';

function makeSandbox(options, seedOffset = 0) {
  const { rawMap, config, lootTables } = options;
  if (!rawMap) return null;
  const seed = (Number(options.seed) || 1337) + seedOffset;
  const events = createEventBus();
  const clock = createGameClock(config?.time || {}, { events });
  const rng = createRng(seed);
  const world = createWorld(parseMap(rawMap), { config, lootTables, clock, rng, events });
  const manager = createBotManager(world, { config, clock, rng });
  return { world, manager, rng, clock, config };
}

function collectReachableIps(world, fromTile) {
  const reach = world.floodFill(fromTile);
  const list = [];
  const seen = new Set();
  for (const obj of world.getObjects()) {
    if (!obj.interactionPoints) continue;
    for (const ip of Object.values(obj.interactionPoints)) {
      if (!ip || !Number.isFinite(ip.tx) || !Number.isFinite(ip.tz)) continue;
      const k = `${ip.tx},${ip.tz}`;
      if (seen.has(k) || !reach.has(k)) continue;
      seen.add(k);
      list.push({ tx: ip.tx, tz: ip.tz, objectId: obj.id });
    }
  }
  return list;
}

function teleportToIp(bot, world, ip) {
  const c = world.tileToWorldCenter(ip.tx, ip.tz);
  bot.x = c.x;
  bot.z = c.z;
  bot.clearPath();
}

// === WC-21: 4 BOTS SPAWN WALKABLE & REACH 5 RANDOM IPs WITHIN TIME LIMIT ===
export function checkBotsSpawnAndReach(options = {}) {
  const sb = makeSandbox(options, 101);
  if (!sb) return { pass: false, details: 'rawMap missing for WC-21' };
  const { world, manager, rng } = sb;

  const bots = manager.spawn();
  if (bots.length !== 4) return { pass: false, details: `expected 4 bots, got ${bots.length}` };

  for (const bot of bots) {
    const t = bot.getTile(world);
    if (!world.isWalkable(t.tx, t.tz)) return { pass: false, details: `${bot.id} spawned on blocked tile (${t.tx},${t.tz})` };
  }

  const ips = collectReachableIps(world, bots[0].getTile(world));
  if (ips.length < 5) return { pass: false, details: `only ${ips.length} reachable IPs` };

  // Pick 5 seeded random IPs (capped within reasonable town distance so all 4 bots reach within 150s sim time)
  const nearIps = ips.filter((ip) => {
    const c = world.tileToWorldCenter(ip.tx, ip.tz);
    return Math.hypot(c.x - bots[0].x, c.z - bots[0].z) <= 85;
  });
  const pool = nearIps.length >= 5 ? nearIps : ips;
  const targets = [];
  for (let i = 0; i < 5; i += 1) targets.push(rng.pick(pool));

  const timeLimitSec = 150;
  const dt = 0.05;
  let reachedTotal = 0;

  for (const bot of bots) {
    for (let ti = 0; ti < targets.length; ti += 1) {
      const target = targets[ti];
      const mv = moveTo(bot, world, target);
      if (!mv.ok) return { pass: false, details: `${bot.id} moveTo IP#${ti} failed: ${mv.reason}` };

      let elapsed = 0;
      let arrived = false;
      while (elapsed < timeLimitSec) {
        const st = bot.stepMovement(world, dt);
        elapsed += dt;
        const curT = bot.getTile(world);
        if (!world.isWalkable(curT.tx, curT.tz)) {
          return { pass: false, details: `${bot.id} stepped onto blocked tile (${curT.tx},${curT.tz})` };
        }
        if (st.arrived) { arrived = true; break; }
        if (st.blocked) return { pass: false, details: `${bot.id} blocked en route to IP#${ti}` };
      }
      if (!arrived) return { pass: false, details: `${bot.id} timed out reaching IP#${ti} (${timeLimitSec}s)` };
      reachedTotal += 1;
    }
  }

  return {
    pass: reachedTotal === 20,
    details: `4 bots spawned walkable and reached all 5 random IPs (${reachedTotal}/20 trips <= ${timeLimitSec}s)`,
  };
}

// === WC-22: EVERY ACTION SUCCEEDS ON VALID TARGET & FAILS CLEANLY ON INVALID ===
export function checkBotActionsMatrix(options = {}) {
  const sb = makeSandbox(options, 202);
  if (!sb) return { pass: false, details: 'rawMap missing for WC-22' };
  const { world, manager, config } = sb;

  const bot = manager.spawn()[0];
  const fails = [];
  const passedActions = new Set();

  const assertAction = (name, okRes, badRes) => {
    if (!okRes || okRes.ok !== true) fails.push(`${name}:validFailed(${okRes?.reason})`);
    if (!badRes || badRes.ok !== false || !badRes.reason) fails.push(`${name}:invalidNotRejected`);
    if (okRes?.ok === true && badRes?.ok === false && badRes?.reason) passedActions.add(name);
  };

  // 1. moveTo
  const home = world.objectsWith(TAGS.HOME_BASE)[0];
  const homeEnt = world.getEntranceTile(home);
  assertAction('moveTo', moveTo(bot, world, homeEnt), moveTo(bot, world, { tx: -5, tz: -5 }));

  // 2. chopTree (also stocks bot with wood!)
  const tree = world.objectsWith(TAGS.CHOPPABLE)[0];
  teleportToIp(bot, world, tree.interactionPoints.chop);
  assertAction('chopTree', chopTree(bot, world, tree.id, config), chopTree(bot, world, 'nonexistent_tree', config));

  // 3-6. Doors: closeDoor, openDoor, breakDoor, barricadeDoor
  const door = world.objectsWith(TAGS.ENTRANCE).find((o) => o.kind === 'door' && !o.props?.locked);
  teleportToIp(bot, world, door.interactionPoints.enter);
  assertAction('closeDoor', closeDoor(bot, world, door.id), closeDoor(bot, world, 'bad_door'));
  assertAction('openDoor', openDoor(bot, world, door.id), openDoor(bot, world, 'bad_door'));
  assertAction('breakDoor', breakDoor(bot, world, door.id), breakDoor(bot, world, door.id));
  bot.addItem('wood', 2);
  assertAction('barricadeDoor', barricadeDoor(bot, world, door.id), barricadeDoor(bot, world, door.id));

  // 7-9. Windows: breakWindow, climbWindow, barricadeWindow
  const win = world.objectsWith(TAGS.CLIMBABLE)[0];
  teleportToIp(bot, world, win.interactionPoints.outside);
  const badClimbIntact = climbWindow(bot, world, win.id);
  assertAction('breakWindow', breakWindow(bot, world, win.id), breakWindow(bot, world, 'bad_win'));
  assertAction('climbWindow', climbWindow(bot, world, win.id), badClimbIntact);
  teleportToIp(bot, world, win.interactionPoints.outside);
  bot.addItem('wood', 2);
  assertAction('barricadeWindow', barricadeWindow(bot, world, win.id), barricadeWindow(bot, world, 'bad_win'));

  // 10. fillWater + 11. drink + 12. eat
  const ws = world.objectsWith(TAGS.WATER_SOURCE)[0];
  teleportToIp(bot, world, ws.interactionPoints.use || ws.interactionPoints.access);
  if (!bot.hasItem('empty_bottle', 1)) bot.addItem('empty_bottle', 1);
  assertAction('fillWater', fillWater(bot, world, ws.id), fillWater(bot, world, 'bad_water'));
  const drinkOk = drink(bot, world, config);
  while (bot.hasItem('water_bottle', 1)) bot.removeItem('water_bottle', 1);
  assertAction('drink', drinkOk, drink(bot, world, config));
  if (!bot.hasItem('food', 1)) bot.addItem('food', 1);
  const eatOk = eat(bot, world, config);
  while (bot.hasItem('food', 1)) bot.removeItem('food', 1);
  assertAction('eat', eatOk, eat(bot, world, config));

  // 13-15. searchContainer, pickUp, drop
  const cont = world.objectsWith(TAGS.LOOTABLE).find(
    (o) => o.props?.locked !== true && o.interactionPoints?.search && o.props?.contents?.length > 0
  );
  teleportToIp(bot, world, cont.interactionPoints.search);
  assertAction('searchContainer', searchContainer(bot, world, cont.id), searchContainer(bot, world, 'bad_cont'));
  const lootItem = cont.props.contents[0].item;
  assertAction('pickUp', pickUp(bot, world, lootItem, cont.id), pickUp(bot, world, 'invalid_item_xyz', cont.id));
  assertAction('drop', drop(bot, world, lootItem, null), drop(bot, world, 'invalid_item_xyz', null));

  const missing = BOT_ACTION_NAMES.filter((a) => !passedActions.has(a));
  if (missing.length) fails.push(`missing:${missing.join(',')}`);

  return {
    pass: fails.length === 0,
    details: fails.length
      ? fails.slice(0, 4).join('; ')
      : `all ${passedActions.size}/${BOT_ACTION_NAMES.length} botActions succeeded on valid & failed cleanly on invalid`,
  };
}

// === WC-23: BOT INVENTORY PICKUP/DROP ROUND-TRIP & STRICT 22-ITEM ALLOWLIST ===
export function checkBotInventoryRoundTrip(options = {}) {
  const sb = makeSandbox(options, 303);
  if (!sb) return { pass: false, details: 'rawMap missing for WC-23' };
  const { world, manager } = sb;

  const bots = manager.spawn();
  const bot = bots[0];
  const fails = [];

  // 1. All starting items across all 4 bots must be within the 22 v2 IDs
  for (const b of bots) {
    for (const s of b.getInventory()) {
      if (!APPROVED_ITEM_SET.has(s.item)) fails.push(`badStartItem:${b.id}:${s.item}`);
    }
  }

  // 2. Reject removed/unapproved item IDs cleanly
  for (const badId of ['canned_food', 'knife', 'hammer', 'painkillers', 'ammo', 'axe']) {
    if (bot.addItem(badId, 1).ok) fails.push(`acceptedBadAdd:${badId}`);
    if (drop(bot, world, badId).ok) fails.push(`acceptedBadDrop:${badId}`);
    if (pickUp(bot, world, badId).ok) fails.push(`acceptedBadPick:${badId}`);
  }

  // 3. Floor drop -> appears in world -> pickUp -> disappears from world & restored in inventory
  const woodBefore = bot.countItem('wood');
  const tile = bot.getTile(world);
  const dRes = drop(bot, world, 'wood');
  if (!dRes.ok || bot.countItem('wood') !== woodBefore - 1) fails.push(`floorDropFail:${dRes.reason}`);

  const dropObj = world.getObject(dRes.targetId);
  if (!dropObj || dropObj.kind !== 'floor_drop' || dropObj.tx !== tile.tx || dropObj.tz !== tile.tz ||
      !dropObj.props?.contents?.some((c) => c.item === 'wood' && c.qty >= 1)) {
    fails.push('droppedItemMissingInWorld');
  }

  const pRes = pickUp(bot, world, 'wood');
  if (!pRes.ok || bot.countItem('wood') !== woodBefore) fails.push(`floorPickFail:${pRes.reason}`);
  if (world.getObject(dRes.targetId) !== null) fails.push('emptyFloorDropNotRemoved');

  // 4. Container pickUp -> drop back into container round-trip
  const cont = world.objectsWith(TAGS.LOOTABLE).find(
    (o) => o.kind === 'furniture' && o.props?.locked !== true && o.interactionPoints?.search && o.props?.contents?.length > 0
  );
  if (cont) {
    teleportToIp(bot, world, cont.interactionPoints.search);
    const targetItem = cont.props.contents[0].item;
    const beforeContQty = cont.props.contents.find((c) => c.item === targetItem).qty;
    const beforeBotQty = bot.countItem(targetItem);

    const p2 = pickUp(bot, world, targetItem, cont.id);
    const midContQty = world.getObject(cont.id)?.props?.contents?.find((c) => c.item === targetItem)?.qty || 0;
    if (!p2.ok || midContQty !== beforeContQty - 1 || bot.countItem(targetItem) !== beforeBotQty + 1) {
      fails.push('containerPickMismatch');
    }

    const d2 = drop(bot, world, targetItem, cont.id);
    const afterContQty = world.getObject(cont.id)?.props?.contents?.find((c) => c.item === targetItem)?.qty || 0;
    if (!d2.ok || afterContQty !== beforeContQty || bot.countItem(targetItem) !== beforeBotQty) {
      fails.push('containerDropMismatch');
    }
  }

  return {
    pass: fails.length === 0,
    details: fails.length
      ? fails.slice(0, 4).join('; ')
      : 'floor & container pickup/drop round-trips match world state; non-22 IDs rejected',
  };
}

// === WC-24: SNAPSHOT SAVE/LOAD WITH BOTS MID-ACTION ===
export function checkBotSnapshotMidAction(options = {}) {
  const sb = makeSandbox(options, 404);
  if (!sb) return { pass: false, details: 'rawMap missing for WC-24' };
  const { world, manager } = sb;

  manager.spawn();

  // Advance 25 ticks (1.25s) so all 4 bots are actively mid-action / walking along A* paths
  for (let i = 0; i < 25; i += 1) manager.update(0.05);

  const midMoving = manager.getBots().some((b) => b.path.length > 0 || b.currentAction !== null);
  if (!midMoving) return { pass: false, details: 'bots were not mid-action when snapshot was taken' };

  const snap = manager.getSnapshot();
  const snapJson = JSON.stringify(snap);

  // Advance another 60 ticks + mutate bot inventory & world so state clearly diverges
  for (let i = 0; i < 60; i += 1) manager.update(0.05);
  const b0 = manager.getBots()[0];
  b0.addItem('flare', 2);
  const win = world.objectsWith(TAGS.CLIMBABLE)[0];
  if (win) world.breakObject(win.id, { silent: true });

  const divergedJson = JSON.stringify(manager.getSnapshot());
  if (divergedJson === snapJson) return { pass: false, details: 'world+bots did not diverge after snapshot' };

  // Restore snapshot and verify exact positions, inventories, paths, actions, and world match
  if (!manager.loadSnapshot(snap, { silent: true })) {
    return { pass: false, details: 'manager.loadSnapshot returned false' };
  }
  const restoredJson = JSON.stringify(manager.getSnapshot());
  if (restoredJson !== snapJson) {
    return { pass: false, details: 'restored world+bot snapshot is not deep-equal to saved snapshot' };
  }

  return {
    pass: true,
    details: `mid-action snapshot save/load restored all 4 bot positions, paths, actions & inventories deep-equal`,
  };
}
