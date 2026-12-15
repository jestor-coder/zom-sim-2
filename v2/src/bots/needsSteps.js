// === NEEDS_STEPS ===
// Pure arrival & combat step execution helpers for needsBrain.js.
// Keeps needsBrain.js modular and strictly under 400 lines. Zero Three.js, zero DOM, zero window.

import { isClosedDoor } from '../world/worldIndex.js';
import { moveTo, breakDoor, closeDoor, barricadeDoor, barricadeWindow, breakWindow, climbWindow, chopTree, fillWater, fillAllBottles, drinkFromSource, searchContainer, pickUp, drop, eat, drink, harvestGarden, tendGarden } from './botActions.js';
import { buildFenceSegment, resolveFenceConfig } from './buildFence.js';
import { equipBest, hasGunWithAmmo, WEAPON_ITEM_IDS, ARMOUR_ITEM_IDS, COMBAT_LOOT_ITEMS } from './equip.js';
import { resolveValuesConfig, pickLowestValueDrop } from './itemValue.js';
import { executeLookAroundArrival, executeLookAroundScan, executeBuildingEnterArrival, isBuildingSwept, hasZombieWithinSafeM } from './lookAround.js';
import { getTargetIp, canCloseDoor, findIndoorsBuilding, getRecentZombieDanger, isHideSafeToBreak } from './needsTargets.js';
import { attack } from './combat.js';

export function tryCloseDoorSafe(body, world, doorId, botLog) {
  if (!doorId) return false;
  { const t = world.getTime(); if ((body.doorCloseWaitUntil?.[doorId] ?? 0) > t.day * 24 + t.hourFloat) return false; } // still waiting after a blocked close
  const dObj = world.getObject(doorId);
  if (!dObj || dObj.kind !== 'door' || isClosedDoor(dObj) || dObj.props?.state !== 'intact') return false;
  const res = closeDoor(body, world, doorId);
  if (botLog) botLog.record(world.getTime(), body.id, 'closeDoor', doorId, res);
  if (!res.ok && res.reason === 'body_in_door') { const t = world.getTime(); (body.doorCloseWaitUntil ||= {})[doorId] = t.day * 24 + t.hourFloat + 0.5; } // blocked by a body: wait 30 game min before retrying
  return res.ok;
}

function ensureInsideDoorCentre(state, body, world, doorId) {
  if (!doorId || !canCloseDoor(body, world, doorId)) return true;
  const dObj = world.getObject(doorId);
  const ip = getTargetIp(world, doorId, ['exit']);
  if (!dObj || !ip) return true;
  const bt = body.getTile(world);
  const c = world.tileToWorldCenter(ip.tx, ip.tz);
  if (bt.tx !== dObj.tx || bt.tz !== dObj.tz) {
    if (bt.tx === ip.tx && bt.tz === ip.tz && Math.hypot(body.x - c.x, body.z - c.z) <= 0.25) return true;
  }
  if (bt.tx === ip.tx && bt.tz === ip.tz) { body.setPath([ip], { type: 'moveTo', targetIp: ip, targetId: state.goal?.targetId || doorId }); state.step = 'moving'; return false; }
  const mv = moveTo(body, world, ip, { targetId: state.goal?.targetId || doorId });
  if (mv.ok) { state.step = 'moving'; return false; }
  return false; // never close while outside or on the door tile
}

const COMBAT_LOOT_SET = new Set(COMBAT_LOOT_ITEMS);
const SINGLE_COPY_SET = new Set([...WEAPON_ITEM_IDS, ...ARMOUR_ITEM_IDS, 'backpack', 'flashlight']);

export function makeRoomFor(body, world, itemId, config, ctx = {}, botLog = null) {
  if (!body || !world || !itemId) return false;
  if (body.canAddItem(itemId, 1)) return true;
  const day = Number(ctx.day ?? world.getTime?.()?.day ?? 1);
  const simInv = body.getInventory();
  const simCount = (id) => simInv.reduce((t, s) => (s.item === id ? t + s.qty : t), 0);
  const simCanAdd = (id) => simInv.some((s) => s.item === id && s.qty < body.maxStack) || simInv.length < body.maxSlots;
  const simBody = { ...body, inventory: simInv, getInventory: () => simInv, countItem: simCount, hasItem: (id, q = 1) => simCount(id) >= q, canAddItem: simCanAdd };
  const plan = [];
  for (let guard = 0; guard < 20 && !simCanAdd(itemId); guard += 1) {
    const swap = pickLowestValueDrop(simBody, itemId, config, { ...ctx, day });
    if (!swap || (ctx.keepLastEmptyBottle && swap.dropItem === 'empty_bottle' && simCount('empty_bottle') <= 1)) return false;
    const idx = simInv.findLastIndex ? simInv.findLastIndex((s) => s.item === swap.dropItem) : simInv.findIndex((s) => s.item === swap.dropItem);
    if (idx < 0) return false;
    simInv[idx].qty -= 1;
    if (simInv[idx].qty <= 0) simInv.splice(idx, 1);
    plan.push(swap.dropItem);
  }
  if (!simCanAdd(itemId)) return false;
  for (const dropItem of plan) {
    const dRes = drop(body, world, dropItem, null);
    if (botLog) botLog.record(world.getTime(), body.id, 'drop', dropItem, dRes);
    if (!dRes.ok) return false;
  }
  return body.canAddItem(itemId, 1);
}

export function stockUpContainer(body, world, targetId, itemOrder, botLog, config, gameTimeSec) {
  let tookAny = false;
  const day = Number(world.getTime?.()?.day ?? 1);
  for (const item of itemOrder) {
    const maxTake = SINGLE_COPY_SET.has(item) ? (body.hasItem(item, 1) ? 0 : 1) : 10;
    for (let n = 0; n < maxTake; n += 1) {
      const contents = world.getObject(targetId)?.props?.contents || [];
      if (!contents.some((c) => c.item === item && c.qty > 0)) break;
      if (!makeRoomFor(body, world, item, config, { day, containerContents: contents }, botLog)) break;
      const r = pickUp(body, world, item, targetId);
      if (botLog) botLog.record(world.getTime(), body.id, 'pickUp', targetId, r);
      if (!r.ok) break;
      tookAny = true;
    }
  }
  if (tookAny) equipBest(body, config, { botLog, world });
  const left = Array.isArray(world.getObject(targetId)?.props?.contents) ? world.getObject(targetId).props.contents.map((c) => ({ item: c.item, qty: c.qty })) : [];
  if (body.memory) {
    const st = left.length === 0 ? 'empty' : (left.some((c) => c.item === 'food') ? 'has_loot' : 'nofood');
    body.memory.update(targetId, { searched: true, contents: left, state: st }, gameTimeSec);
  }
  return tookAny;
}

function ensureWaterSlot(body, world, botLog, config) {
  if (body.canAddItem('water_bottle', 1) || body.countItem('empty_bottle') <= 1) return;
  const day = Number(world.getTime?.()?.day ?? 1);
  // dropping 1 from a stack frees no slot: keep dropping until water fits (keep 1 empty bottle)
  for (let guard = 0; guard < 20 && !body.canAddItem('water_bottle', 1); guard += 1) {
    const swap = pickLowestValueDrop(body, 'water_bottle', config, { day });
    if (!swap || (swap.dropItem === 'empty_bottle' && body.countItem('empty_bottle') <= 1)) return;
    const dRes = drop(body, world, swap.dropItem, null);
    if (botLog) botLog.record(world.getTime(), body.id, 'drop', swap.dropItem, dRes);
    if (!dRes.ok) return;
  }
}

export function executeArrivalStep(state, body, world, botLog, config, cfg, helpers) {
  const { clearGoal, recordFailure, recordSuccess, blacklistId, markGearSearched, markUpgradeDone, recordUpgradeFail } = helpers;
  const g = state.goal;
  if (!g) return;
  body.running = false;

  if (g.plan === 'look_around_scan') { executeLookAroundScan(state, body, world, config, g.buildingId || g.targetId); clearGoal(body); return; }
  if (g.plan === 'look_around') { executeLookAroundArrival(state, body, world, botLog, config, cfg, helpers); return; }
  if (g.plan === 'gear_enter' || g.plan === 'food_enter') { executeBuildingEnterArrival(state, body, world, botLog, config, cfg, helpers, { isGearTrip: g.plan === 'gear_enter' }); return; }
  if (g.plan === 'explore' || g.plan === 'flee_away' || g.plan === 'flee_escape_door') {
    if (body.memory) body.memory.scan(body, world, world, state.gameTimeSec, config, { force: true });
    clearGoal(body); return;
  }
  if (g.plan === 'flee_escape_window') {
    const win = g.windowId ? world.getObject(g.windowId) : null; if (!win) { clearGoal(body); return; }
    if (win.props?.state !== 'broken' && win.props?.glass !== 'broken') {
      const bRes = breakWindow(body, world, g.windowId); if (botLog) botLog.record(world.getTime(), body.id, 'breakWindow', g.windowId, bRes);
      if (!bRes.ok) { recordFailure(body, world, g.windowId, bRes.reason, cfg, config, false, g.tier); clearGoal(body); return; }
    }
    const cRes = climbWindow(body, world, g.windowId); if (botLog) botLog.record(world.getTime(), body.id, 'climbWindow', g.windowId, cRes);
    if (!cRes.ok) recordFailure(body, world, g.windowId, cRes.reason, cfg, config, false, g.tier);
    clearGoal(body); return;
  }
  if (g.plan === 'flee_shelter' || g.plan === 'hide_close') {
    if (g.doorId && !ensureInsideDoorCentre(state, body, world, g.doorId)) return;
    if (g.doorId && tryCloseDoorSafe(body, world, g.doorId, botLog) && recordSuccess) recordSuccess(g.doorId);
    state.step = 'hiding'; state.goal.name = 'hide'; state.goal.plan = 'hide_here'; state.goal.tier = 1; state.rethinkTimer = 0;
    body.clearPath(); body.currentAction = { type: 'idle', hiding: true, targetId: g.targetId }; return;
  }
  if (g.plan === 'hide_barricade') {
    if (g.doorId && body.countItem('wood') >= cfg.barricadeWood) {
      const bRes = barricadeDoor(body, world, g.doorId); if (botLog) botLog.record(world.getTime(), body.id, 'barricadeDoor', g.doorId, bRes);
    }
    state.step = 'hiding'; state.goal.plan = 'hide_here'; state.rethinkTimer = 0; body.clearPath(); body.currentAction = { type: 'idle', hiding: true, targetId: g.targetId }; return;
  }
  if (g.plan === 'hide_barricade_window' || g.plan === 'home_barricade_window') {
    const minW = g.plan === 'home_barricade_window' ? 1 : cfg.barricadeWood;
    if (g.windowId && body.countItem('wood') >= minW) {
      const wRes = barricadeWindow(body, world, g.windowId); if (botLog) botLog.record(world.getTime(), body.id, 'barricadeWindow', g.windowId, wRes);
      if (wRes.ok) { if (recordSuccess) recordSuccess(g.windowId); if (body.memory) body.memory.update(g.windowId, { state: 'barricaded' }, state.gameTimeSec); }
      else if (!wRes.ok) recordFailure(body, world, g.windowId, wRes.reason, cfg, config, false, g.tier);
    }
    if (g.plan === 'home_barricade_window') { clearGoal(body); return; }
    state.step = 'hiding'; state.goal.plan = 'hide_here'; state.rethinkTimer = 0; body.clearPath(); body.currentAction = { type: 'idle', hiding: true, targetId: g.targetId }; return;
  }
  if (g.plan === 'home_barricade_door') {
    if (g.doorId && body.hasItem('wood', 1)) { tryCloseDoorSafe(body, world, g.doorId, botLog); if (isClosedDoor(world.getObject(g.doorId))) { const bRes = barricadeDoor(body, world, g.doorId); if (botLog) botLog.record(world.getTime(), body.id, 'barricadeDoor', g.doorId, bRes); if (bRes.ok) { if (recordSuccess) recordSuccess(g.doorId); if (body.memory) body.memory.update(g.doorId, { state: 'barricaded' }, state.gameTimeSec); } } }
    clearGoal(body); return;
  }
  if (g.plan === 'home_scan_windows') { executeLookAroundScan(state, body, world, config, g.targetId); clearGoal(body); return; }
  if (g.plan === 'fill_stock') { ensureWaterSlot(body, world, botLog, config); const fs = fillAllBottles(body, world, g.targetId, Math.max(1, resolveValuesConfig(config).waterCarryMax), botLog); if (fs.ok && recordSuccess) recordSuccess(g.targetId); clearGoal(body); return; }
  if (g.plan === 'build_fence') {
    state.step = 'building'; state.buildTimerSec = resolveFenceConfig(config).buildSec.wood; body.clearPath();
    if (g.fenceTile) { const c = world.tileToWorldCenter(g.fenceTile.tx, g.fenceTile.tz); body.facePoint(c.x, c.z); }
    body.currentAction = { type: 'barricade', targetId: g.fenceKey || null }; return;
  }
  if (g.plan === 'enter_rest') {
    tryCloseDoorSafe(body, world, g.doorId, botLog);
    state.step = 'resting'; body.clearPath(); body.currentAction = { type: 'idle', resting: true, targetId: g.targetId }; return;
  }
  if (g.plan === 'enter_shelter' || g.plan === 'close_shelter_door') {
    if (g.doorId && !ensureInsideDoorCentre(state, body, world, g.doorId)) return;
    if (g.doorId && tryCloseDoorSafe(body, world, g.doorId, botLog) && recordSuccess) recordSuccess(g.doorId);
    clearGoal(body); return;
  }
  if (g.plan === 'break_out') {
    const res = breakDoor(body, world, g.doorId); if (botLog) botLog.record(world.getTime(), body.id, 'breakDoor', g.doorId, res);
    if (!res.ok) recordFailure(body, world, g.targetId, res.reason, cfg, config, false, g.tier);
    clearGoal(body); return;
  }
  if (g.plan === 'drink_source') {
    const res = drinkFromSource(body, world, g.targetId, config); if (botLog) botLog.record(world.getTime(), body.id, 'drink', g.targetId, res);
    if (!res.ok) recordFailure(body, world, g.targetId, res.reason, cfg, config, false, g.tier); else if (recordSuccess) recordSuccess(g.targetId);
    clearGoal(body); return;
  }
  if (g.plan === 'fill_drink') {
    ensureWaterSlot(body, world, botLog, config);
    const res = fillWater(body, world, g.targetId); if (botLog) botLog.record(world.getTime(), body.id, 'fillWater', g.targetId, res);
    if (!res.ok) { recordFailure(body, world, g.targetId, res.reason, cfg, config, false, g.tier); clearGoal(body); return; }
    if (recordSuccess) recordSuccess(g.targetId);
    const dRes = drink(body, world, config); if (botLog) botLog.record(world.getTime(), body.id, 'drink', 'self', dRes);
    const vc = resolveValuesConfig(config);
    if (vc.waterCarryMax > 0 && body.hasItem('empty_bottle', 1)) { ensureWaterSlot(body, world, botLog, config); fillAllBottles(body, world, g.targetId, vc.waterCarryMax, botLog); }
    clearGoal(body); return;
  }
  if (g.plan === 'chop') {
    if (body.memory) body.memory.scan(body, world, world, state.gameTimeSec, config, { force: true });
    const tObj = world.getObject(g.targetId);
    if (!tObj || tObj.kind !== 'tree' || tObj.props?.alive === false) {
      if (body.memory) body.memory.update(g.targetId, { kind: 'stump', state: 'chopped' }, state.gameTimeSec);
      blacklistId(g.targetId, cfg); clearGoal(body); return;
    }
    const res = chopTree(body, world, g.targetId, config); if (botLog) botLog.record(world.getTime(), body.id, 'chopTree', g.targetId, res);
    if (!res.ok) recordFailure(body, world, g.targetId, res.reason, cfg, config, res.reason === 'already_chopped', g.tier);
    else { if (recordSuccess) recordSuccess(g.targetId); if (body.memory) body.memory.update(g.targetId, { kind: 'stump', state: 'chopped' }, state.gameTimeSec); }
    clearGoal(body); return;
  }
  if (g.plan === 'gear_search') {
    const sRes = searchContainer(body, world, g.targetId); if (botLog) botLog.record(world.getTime(), body.id, 'searchContainer', g.targetId, sRes);
    if (!sRes.ok) {
      if (g.name === 'upgradeGear' && recordUpgradeFail) recordUpgradeFail(g.targetId, resolveValuesConfig(config), body, world);
      recordFailure(body, world, g.targetId, sRes.reason, cfg, config, sRes.reason === 'container_locked', g.tier); clearGoal(body); return;
    }
    if (recordSuccess) recordSuccess(g.targetId);
    const took = stockUpContainer(body, world, g.targetId, [...COMBAT_LOOT_ITEMS, 'food', 'water_bottle'], botLog, config, state.gameTimeSec);
    const rem = world.getObject(g.targetId)?.props?.contents || [];
    if (markGearSearched && (!took || !rem.some((c) => COMBAT_LOOT_SET.has(c.item) && c.qty > 0))) markGearSearched(g.targetId);
    if (markUpgradeDone) markUpgradeDone(g.targetId);
    clearGoal(body); return;
  }
  if (g.plan === 'search_heal') {
    const sRes = searchContainer(body, world, g.targetId); if (botLog) botLog.record(world.getTime(), body.id, 'searchContainer', g.targetId, sRes);
    if (!sRes.ok) { recordFailure(body, world, g.targetId, sRes.reason, cfg, config, sRes.reason === 'container_locked', g.tier); clearGoal(body); return; }
    const hasB = Array.isArray(sRes.items) && sRes.items.some((it) => it.item === 'bandage' && it.qty > 0);
    if (hasB && makeRoomFor(body, world, 'bandage', config, { day: Number(world.getTime?.()?.day ?? 1), containerContents: sRes.items }, botLog)) {
      const pRes = pickUp(body, world, 'bandage', g.targetId); if (botLog) botLog.record(world.getTime(), body.id, 'pickUp', g.targetId, pRes);
      if (pRes.ok) {
        if (recordSuccess) recordSuccess(g.targetId);
        const left = (world.getObject(g.targetId)?.props?.contents || []).map((c) => ({ item: c.item, qty: c.qty }));
        if (body.memory) body.memory.update(g.targetId, { searched: true, contents: left, state: left.length ? (left.some((c) => c.item === 'food') ? 'has_loot' : 'nofood') : 'empty' }, state.gameTimeSec);
        state.step = 'post_action'; state.nextVerb = 'useBandage'; return;
      }
    }
    blacklistId(g.targetId, cfg); clearGoal(body); return;
  }
  if (g.plan === 'search_drink') {
    const sRes = searchContainer(body, world, g.targetId); if (botLog) botLog.record(world.getTime(), body.id, 'searchContainer', g.targetId, sRes);
    if (!sRes.ok) { recordFailure(body, world, g.targetId, sRes.reason, cfg, config, sRes.reason === 'container_locked', g.tier); clearGoal(body); return; }
    stockUpContainer(body, world, g.targetId, ['water_bottle', 'empty_bottle', 'food', ...COMBAT_LOOT_ITEMS], botLog, config, state.gameTimeSec);
    if (body.hasItem('water_bottle', 1)) { if (recordSuccess) recordSuccess(g.targetId); state.step = 'post_action'; state.nextVerb = 'drink'; return; }
    blacklistId(g.targetId, cfg); clearGoal(body); return;
  }
  if (g.plan === 'harvest_garden') {
    const nowSec = Math.max(typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0, Number(state.gameTimeSec ?? 0));
    const day = Number(world.getTime?.()?.day ?? 1);
    const res = harvestGarden(body, world, g.targetId, config, { nowGameSec: nowSec, makeRoom: () => makeRoomFor(body, world, 'food', config, { day }, botLog) });
    if (res.reason === 'not_ripe') { if (body.memory) body.memory.update(g.targetId, { state: 'growing', readyAtGameSec: res.readyAtGameSec }, state.gameTimeSec); clearGoal(body); return; }
    if (botLog) botLog.record(world.getTime(), body.id, 'harvestGarden', g.targetId, res);
    if (res.ok) {
      if (recordSuccess) recordSuccess(g.targetId);
      if (body.memory) body.memory.update(g.targetId, { state: 'growing', readyAtGameSec: res.readyAtGameSec }, state.gameTimeSec);
      if (body.hunger < cfg.lowAt && body.hasItem('food', 1)) { state.step = 'post_action'; state.nextVerb = 'eat'; return; }
    } else if (res.reason !== 'inventory_full') recordFailure(body, world, g.targetId, res.reason, cfg, config, false, g.tier);
    clearGoal(body); return;
  }
  if (g.plan === 'tend_garden') {
    const nowSec = Math.max(typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0, Number(state.gameTimeSec ?? 0));
    const res = tendGarden(body, world, g.targetId, config, { nowGameSec: nowSec });
    if (res.ok) {
      if (recordSuccess) recordSuccess(g.targetId);
      if (botLog) botLog.record(world.getTime(), body.id, 'tendGarden', g.targetId, res);
      if (body.memory) body.memory.update(g.targetId, { state: nowSec >= res.readyAtGameSec ? 'ripe' : 'growing', readyAtGameSec: res.readyAtGameSec }, state.gameTimeSec);
    } else if (res.reason === 'already_ripe' && body.memory) body.memory.update(g.targetId, { state: 'ripe', readyAtGameSec: nowSec }, state.gameTimeSec);
    clearGoal(body); return;
  }
  if (g.plan === 'search_eat') {
    const sRes = searchContainer(body, world, g.targetId); if (botLog) botLog.record(world.getTime(), body.id, 'searchContainer', g.targetId, sRes);
    if (!sRes.ok) { recordFailure(body, world, g.targetId, sRes.reason, cfg, config, sRes.reason === 'container_locked', g.tier); clearGoal(body); return; }
    const hasFood = Array.isArray(sRes.items) && sRes.items.some((it) => it.item === 'food' && it.qty > 0);
    if (!hasFood) {
      stockUpContainer(body, world, g.targetId, [...COMBAT_LOOT_ITEMS, 'water_bottle', 'empty_bottle'], botLog, config, state.gameTimeSec);
      if (body.memory) body.memory.update(g.targetId, { state: (!sRes.items || sRes.items.length === 0) ? 'empty' : 'nofood' }, state.gameTimeSec);
      if (markGearSearched && !(world.getObject(g.targetId)?.props?.contents || []).some((c) => COMBAT_LOOT_SET.has(c.item) && c.qty > 0)) markGearSearched(g.targetId);
      blacklistId(g.targetId, cfg); clearGoal(body); return;
    }
    makeRoomFor(body, world, 'food', config, { day: Number(world.getTime?.()?.day ?? 1), containerContents: sRes.items }, botLog);
    const pRes = pickUp(body, world, 'food', g.targetId); if (botLog) botLog.record(world.getTime(), body.id, 'pickUp', g.targetId, pRes);
    if (!pRes.ok) { if (pRes.reason !== 'inventory_full') recordFailure(body, world, g.targetId, pRes.reason, cfg, config, false, g.tier); clearGoal(body); return; }
    if (recordSuccess) recordSuccess(g.targetId);
    stockUpContainer(body, world, g.targetId, ['food', 'water_bottle', 'empty_bottle', ...COMBAT_LOOT_ITEMS], botLog, config, state.gameTimeSec);
    if (markGearSearched && !(world.getObject(g.targetId)?.props?.contents || []).some((c) => COMBAT_LOOT_SET.has(c.item) && c.qty > 0)) markGearSearched(g.targetId);
    state.step = 'post_action'; state.nextVerb = 'eat';
  }
}

export function executeFightStep(state, body, world, dt, ctx, cfg, helpers) {
  const { zombies = [], perc = null, rng = null, botLog = null, config = null } = ctx;
  const { clearGoal, recordFailure } = helpers;
  let targetId = state.goal?.targetId; if (!targetId) { clearGoal(body); return; }
  let liveZ = Array.isArray(zombies) ? zombies.find((z) => z && z.id === targetId && !z.dead && z.hp > 0) : null;
  if (Array.isArray(zombies) && body.memory) {
    let bestD = liveZ ? Math.hypot(liveZ.x - body.x, liveZ.z - body.z) : Infinity;
    for (const z of zombies) {
      if (!z || z.dead || z.hp <= 0 || !body.memory.knows(z.id)) continue;
      const d = Math.hypot(z.x - body.x, z.z - body.z);
      if (d < 2.2 && d < bestD - 0.5) { liveZ = z; targetId = z.id; state.goal.targetId = z.id; bestD = d; }
    }
  }
  if (!liveZ || liveZ.dead || liveZ.hp <= 0) { if (body.memory) body.memory.update(targetId, null); clearGoal(body); return; }
  const lc = cfg.ladder;
  const distToZ = Math.hypot(liveZ.x - body.x, liveZ.z - body.z);
  const canSeeZ = distToZ <= lc.dangerClearM && (distToZ <= 3.5 || (perc || world).hasLineOfSight({ x: body.x, z: body.z }, { x: liveZ.x, z: liveZ.z }));
  if (canSeeZ) {
    if (body.memory) body.memory.update(targetId, { x: liveZ.x, z: liveZ.z, state: liveZ.state }, state.gameTimeSec);
    state.lastDangerSeenSec = state.gameTimeSec;
  } else {
    const zMem = body.memory ? body.memory.get(targetId) : null;
    const unseenSec = zMem && Number.isFinite(zMem.seenAt) ? (state.gameTimeSec - zMem.seenAt) : Infinity;
    if (!getRecentZombieDanger(body, lc.dangerClearM, state.gameTimeSec, lc.threatFreshSec).detected && unseenSec >= lc.dangerClearSec) { state.rethinkTimer = 0; clearGoal(body); return; }
  }
  const keepShooting = hasGunWithAmmo(body, config) && distToZ <= lc.gunCloseKeepFightM;
  if (body.hp <= cfg.fleeHp && !keepShooting) { state.rethinkTimer = 0; return; }

  equipBest(body, config, { botLog, world }); body.facePoint(liveZ.x, liveZ.z);
  const res = attack(body, world, liveZ, config, { zombies, perc: perc || world, rng, botLog });
  if (res.ok) { body.clearPath(); if (res.killed) { if (body.memory) body.memory.update(targetId, null); clearGoal(body); } else equipBest(body, config, { botLog, world }); return; }
  if (res.reason === 'target_dead') { if (body.memory) body.memory.update(targetId, null); clearGoal(body); return; }
  if (res.reason === 'no_ammo' || res.reason === 'no_weapon') { equipBest(body, config, { botLog, world }); state.rethinkTimer = 0; return; }
  if (res.reason === 'cooldown') return;

  const meleeCloseM = Math.max(0.8, Number(config?.combat?.meleeRangeM ?? 1.4) - 0.15);
  if (!body.path.length) {
    const cur = body.getTile(world); const zTile = world.worldToTile(liveZ.x, liveZ.z);
    let mv = moveTo(body, world, zTile, { targetId });
    if (!mv.ok) mv = moveTo(body, world, zTile, { adjacent: true, targetId });
    if (!mv.ok && distToZ > 2.6) {
      if (botLog) botLog.record(world.getTime(), body.id, 'moveTo', targetId, { ...mv, targetId, fromTile: cur, toTile: zTile, goal: 'fight', tier: 1, step: 'fighting' });
      recordFailure(body, world, targetId, mv.reason, cfg, config, false, 1); clearGoal(body); return;
    }
  }
  body.running = false;
  if (body.path.length > 1 || (body.path.length === 1 && (body.path[0].tx !== body.getTile(world).tx || body.path[0].tz !== body.getTile(world).tz))) {
    if (body.stepMovement(world, dt, { botLog }).blocked) body.clearPath();
  } else if (distToZ > meleeCloseM) {
    // Already on zTile or adjacent tile (2.0m center > 1.4m meleeRangeM): close directly via sweepMove
    const safeDt = Math.max(0, Math.min(Number(dt) || 0, 0.1));
    const step = Math.min(distToZ - meleeCloseM * 0.8, body.walkSpeedMps * safeDt);
    if (step > 0.005) {
      const r = world.sweepMove({ x: body.x, z: body.z }, { x: body.x + ((liveZ.x - body.x) / distToZ) * step, z: body.z + ((liveZ.z - body.z) / distToZ) * step }, body.radiusM);
      if (Number.isFinite(r.x) && Number.isFinite(r.z)) { body.x = r.x; body.z = r.z; }
    }
    body.clearPath();
  }
}

export function executeBuildingStep(state, body, world, stepGameSec, ctx, cfg, helpers) {
  const { zombies = [], botLog = null, config = null } = ctx;
  const { clearGoal, blacklistId, recordSuccess } = helpers;
  const g = state.goal; if (!g || !g.fenceTile) { clearGoal(body); return; }
  body.running = false; body.currentAction = { type: 'barricade', targetId: g.fenceKey || null };
  state.buildTimerSec = Math.max(0, Number(state.buildTimerSec || 0) - stepGameSec);
  if (state.buildTimerSec > 0) return;
  const res = buildFenceSegment(body, world, g.fenceTile, config, { zombies });
  if (botLog) botLog.record(world.getTime(), body.id, 'buildFence', `${g.fenceTile.tx},${g.fenceTile.tz}`, res);
  if (res.ok && recordSuccess) { recordSuccess(g.fenceKey); recordSuccess(g.targetId); } else if (!res.ok && g.fenceKey) blacklistId(g.fenceKey, cfg);
  clearGoal(body);
}

export function executeHidingStep(state, body, world, cur, botLog, config, cfg) {
  body.running = false; body.currentAction = { type: 'idle', hiding: true, targetId: state.goal?.targetId || null };
  const lc = cfg.ladder;
  if ((body.thirst <= cfg.hideBreakNeedAt || body.hunger <= cfg.hideBreakNeedAt) && isHideSafeToBreak(body, world, cfg, state.gameTimeSec, config)) {
    state.rethinkTimer = 0;
  } else if (lc.hideSafeSweep) {
    const vc = resolveValuesConfig(config); const ind = findIndoorsBuilding(body, world, cur);
    const danger = getRecentZombieDanger(body, lc.dangerClearM, state.gameTimeSec, lc.threatFreshSec);
    if (ind?.obj?.id && !isBuildingSwept(body, state, ind.obj.id) && !danger.detected && !hasZombieWithinSafeM(body, vc.lookAroundSafeM, state.gameTimeSec, lc.dangerClearSec)) state.rethinkTimer = 0;
  }
}

export function executeMovingStep(state, body, world, dt, stepGameSec, botLog, config, cfg, helpers) {
  const { clearGoal, recordFailure, blacklistId, noteTileGoalFail, markUpgradeDone, recordUpgradeFail } = helpers;
  if (state.goal?.name === 'upgradeGear' && state.goal.targetId) {
    const vc = resolveValuesConfig(config); const tid = state.goal.targetId;
    state.upgradeWalkSec[tid] = (state.upgradeWalkSec[tid] || 0) + stepGameSec;
    if (state.upgradeWalkSec[tid] >= vc.upgradeTargetMaxGameSec) { markUpgradeDone(tid); blacklistId(tid, cfg); clearGoal(body); return; }
  }
  body.running = state.goal?.name === 'flee';
  const st = body.stepMovement(world, dt, { botLog });
  if (st.arrived) {
    const prevNm = state.goal?.name;
    executeArrivalStep(state, body, world, botLog, config, cfg, helpers);
    if (prevNm === 'flee' && state.goal?.name === 'hide') state.fleeHideSinceSec = state.gameTimeSec;
  } else if (st.blocked) {
    const curT = body.getTile(world);
    const tId = state.goal?.targetId || (state.goal?.ip ? `${state.goal.ip.tx},${state.goal.ip.tz}` : '-');
    state.lastPathFailGameSec = state.gameTimeSec; if (botLog) botLog.record(world.getTime(), body.id, 'moveTo', tId, { ok: false, reason: 'path_blocked', targetId: tId, fromTile: curT, toTile: state.goal?.ip || null, goal: state.goal?.name || 'idle', tier: state.goal?.tier ?? null, step: state.step, gameTimeSec: state.gameTimeSec });
    if (state.goal?.name === 'lookAround' && state.goal.targetId) {
      if (state.sweep && !state.sweep.searchedIds.includes(state.goal.targetId)) state.sweep.searchedIds.push(state.goal.targetId);
      blacklistId(state.goal.targetId, cfg);
    } else {
      if (noteTileGoalFail) noteTileGoalFail(curT, state.goal?.name, state.goal?.targetId, cfg);
      if (state.goal?.name === 'upgradeGear' && recordUpgradeFail) recordUpgradeFail(state.goal.targetId, resolveValuesConfig(config), body, world);
      recordFailure(body, world, state.goal?.targetId, 'path_blocked', cfg, config, false, state.goal?.tier);
    }
    clearGoal(body);
  }
}
