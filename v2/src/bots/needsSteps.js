// === NEEDS_STEPS === (Pure arrival/combat/moving steps; KEEP 1-3,19, N1/N2/N7, FIX 2 door stall)
import { isClosedDoor } from '../world/worldIndex.js';
import { moveTo, breakDoor, closeDoor, barricadeDoor, barricadeWindow, breakWindow, climbWindow, chopTree, fillWater, fillAllBottles, drinkFromSource, searchContainer, pickUp, drop, eat, drink, harvestGarden, tendGarden } from './botActions.js';
import { buildFenceSegment, upgradeFenceSegment, resolveFenceConfig } from './buildFence.js';
import { equipBest, hasGunWithAmmo, WEAPON_ITEM_IDS, ARMOUR_ITEM_IDS, COMBAT_LOOT_ITEMS } from './equip.js';
import { resolveValuesConfig, pickLowestValueDrop, valueNow } from './itemValue.js';
import { executeLookAroundArrival, executeLookAroundScan, executeBuildingEnterArrival } from './lookAround.js';
import { getTargetIp, canCloseDoor, isHideSafeToBreak } from './targetFinders.js';
import { resolveDangerConfig } from './dangerModel.js';
import { avoid } from './avoidList.js';
import { releaseNeedSpot, rememberEmptyNeedSpot } from './goalCommit.js';
import { attack, shouldThrowGrenade, throwGrenade, getZombiesForWorld } from './combat.js';
import { notifyHighlightPickup } from '../record/highlights.js'; import { executeSearchAntibioticsArrival, clearDoorwayTile } from './infection.js';
import { checkDoorClearForClose, stepAwayFromDoorIfBlocking } from './doorClearance.js'; import { topUpWaterAtSource } from './thirstHelper.js';
import { resolveEffectiveFleeHp } from './aiPlaceTarget.js';
export function tryCloseDoorSafe(body, world, doorId, botLog, state = null) {
  if (!doorId) return false;
  const t = world.getTime(); const nowH = t ? (t.day * 24 + t.hourFloat) : 0;
  if ((body.doorCloseWaitUntil?.[doorId] ?? 0) > nowH) return false; // still waiting after a blocked/clear wait
  const dObj = world.getObject(doorId);
  if (!dObj || dObj.kind !== 'door' || isClosedDoor(dObj) || dObj.props?.state !== 'intact') return false;
  const chk = checkDoorClearForClose(body, world, doorId, { zombies: getZombiesForWorld(world) });
  if (!chk.clear) {
    (body.doorCloseWaitUntil ||= {})[doorId] = nowH + (chk.approaching ? (2 / 60) : (1.5 / 60));
    if (botLog && (nowH - (body._doorWaitLogHour?.[doorId] ?? -Infinity)) >= 1) { (body._doorWaitLogHour ||= {})[doorId] = nowH; botLog.record(t, body.id, 'door_wait', `${doorId} (${chk.reason})`, { ok: true, reason: chk.reason }); }
    if (state?.goal) state.goal._doorWaited = true;
    return false;
  }
  const res = closeDoor(body, world, doorId);
  if (botLog) botLog.record(world.getTime(), body.id, 'closeDoor', doorId, res);
  if (!res.ok && res.reason === 'body_in_door') { (body.doorCloseWaitUntil ||= {})[doorId] = nowH + 0.5; } // blocked by a body: wait 30 game min before retrying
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
function failShelterDoor(state, body, g, avoidOpts, clearGoal) {
  if (g.plan === 'close_shelter_door' && g.doorId) avoid(state, `close:${g.doorId}`, 'failed', state.gameTimeSec, avoidOpts);
  else { if (g.doorId) avoid(state, g.doorId, 'failed', state.gameTimeSec, avoidOpts); if (g.targetId) avoid(state, g.targetId, 'failed', state.gameTimeSec, avoidOpts); }
  clearGoal(body);
}
const SINGLE_COPY_SET = new Set([...WEAPON_ITEM_IDS, ...ARMOUR_ITEM_IDS, 'backpack', 'flashlight']);
export function dropExcessEmptyBottles(body, world, config = null, botLog = null) {
  if (!body || !world) return 0;
  const keep = Math.max(1, Math.floor(Number(config?.brain?.keepEmptyBottles ?? 3)));
  let n = 0;
  for (let i = 0; i < 20 && body.countItem('empty_bottle') > keep; i += 1) {
    const r = drop(body, world, 'empty_bottle', null);
    if (botLog) botLog.record(world.getTime(), body.id, 'drop', 'empty_bottle', r);
    if (!r.ok) break;
    n += 1;
  }
  return n;
}
// === L3.20.18: FULL BAG WHILE HUNGRY/THIRSTY ===
const AMMO_FOR_GUN = { rifle_ammo: 'rifle', shotgun_ammo: 'shotgun', pistol_ammo: 'pistol' };
function isNeedUrgent(body, itemId, config) {
  const lowAt = Number(config?.needs?.lowAt ?? 30);
  if (itemId === 'food') return Number(body.hunger ?? 100) <= lowAt;
  if (itemId === 'water_bottle') return Number(body.thirst ?? 100) <= lowAt;
  return false;
}
// Lowest-value carried item that may be dropped to make room for food/water: never the held weapon, a gun's last ammo, a backpack, or the last empty bottle.
function pickUrgentNeedDrop(body, itemId) {
  const inv = body.getInventory();
  let best = null;
  for (const s of inv) {
    if (!s?.item || s.qty <= 0 || s.item === itemId || s.item === 'backpack') continue;
    if (WEAPON_ITEM_IDS.includes(s.item) && s.item === body.heldItem && body.countItem(s.item) <= 1) continue; // never drop the equipped weapon
    if (WEAPON_ITEM_IDS.includes(s.item) && body.countItem(s.item) <= 1 && WEAPON_ITEM_IDS.filter((w) => body.hasItem(w, 1)).length <= 1) continue;
    const gun = AMMO_FOR_GUN[s.item];
    if (gun && body.hasItem(gun, 1) && body.countItem(s.item) <= 1) continue;
    if (s.item === 'empty_bottle' && body.countItem('empty_bottle') <= 1 && !body.hasItem('water_bottle', 1) && itemId !== 'water_bottle') continue;
    if (s.item === 'food' && itemId !== 'food') continue;
    if (s.item === 'water_bottle' && itemId !== 'water_bottle') continue;
    const v = valueNow(body, s.item, { evaluatingCarried: true });
    const spare = ['wood', 'concrete', 'steel', 'empty_bottle'].includes(s.item) ? -1 : 0; // spare materials go first
    if (!best || spare < best.spare || (spare === best.spare && v < best.v)) best = { item: s.item, v, spare };
  }
  return best ? best.item : null;
}
// Drop from one stack until that stack is gone (a slot frees) — avoids dropping one unit at a time over many visits.
function dropStackForSlot(body, world, itemId, botLog, keep = 0) {
  let n = 0;
  for (let i = 0; i < 40 && body.countItem(itemId) > keep; i += 1) {
    const before = body.inventory.length;
    const r = drop(body, world, itemId, null);
    if (botLog) botLog.record(world.getTime(), body.id, 'drop', itemId, r);
    if (!r.ok) break;
    n += 1;
    if (body.inventory.length < before) break;
  }
  return n;
}
// Eat/drink straight from a container when the bag is full and nothing can be dropped.
export function consumeFromContainer(body, world, targetId, itemId, botLog, config) {
  const obj = world.getObject(targetId);
  if (!obj || !Array.isArray(obj.props?.contents) || !obj.props.contents.some((c) => c.item === itemId && c.qty > 0)) return false;
  if (world.takeFromContainer(targetId, itemId, 1) < 1) return false;
  if (itemId === 'food') { body.hp = Math.min(body.maxHp, body.hp + Number(config?.bots?.eatHealHp ?? 15)); body.hunger = Math.min(100, body.hunger + 35); }
  else { body.hp = Math.min(body.maxHp, body.hp + Number(config?.bots?.drinkHealHp ?? 5)); body.thirst = Math.min(100, body.thirst + 40); }
  if (botLog) botLog.record(world.getTime(), body.id, itemId === 'food' ? 'eat' : 'drink', targetId, { ok: true, reason: 'from_container' });
  return true;
}
export function makeRoomFor(body, world, itemId, config, ctx = {}, botLog = null) {
  if (!body || !world || !itemId) return false;
  if (body.canAddItem(itemId, 1)) return true;
  if (itemId !== 'empty_bottle') { dropExcessEmptyBottles(body, world, config, botLog); if (body.canAddItem(itemId, 1)) return true; }
  const simInv = body.getInventory();
  const simCount = (id) => simInv.reduce((t, s) => (s.item === id ? t + s.qty : t), 0);
  const simCanAdd = (id) => { const cp = (id === 'pistol_ammo' || id === 'shotgun_ammo' || id === 'rifle_ammo') ? (body.ammoMaxStack || 30) : body.maxStack; return simInv.some((s) => s.item === id && s.qty < cp) || simInv.length < body.maxSlots; };
  const simBody = { ...body, inventory: simInv, getInventory: () => simInv, countItem: simCount, hasItem: (id, q = 1) => simCount(id) >= q, canAddItem: simCanAdd };
  const plan = [];
  const urgent = isNeedUrgent(body, itemId, config); // L3.20.18
  for (let guard = 0; guard < 20 && !simCanAdd(itemId); guard += 1) {
    let swap = pickLowestValueDrop(simBody, itemId, config, ctx);
    if (!swap && urgent) { const u = pickUrgentNeedDrop(simBody, itemId); if (u) swap = { dropItem: u }; }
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
// L3.20.18: looting a floor pile, items dropped to make room land back in that same pile; remember them so they are not picked straight back up (drop/pickUp churn).
function invCounts(body) { const m = {}; for (const s of body.getInventory() || []) if (s?.item) m[s.item] = (m[s.item] || 0) + s.qty; return m; }
function isFloorDropId(targetId) { return String(targetId || '').startsWith('drop_floor'); }
export function floorPileSnapshot(body, targetId) { return isFloorDropId(targetId) ? invCounts(body) : null; }
export function noteDropsIntoFloorPile(body, targetId, before, droppedSet) {
  if (!before || !droppedSet || !isFloorDropId(targetId)) return;
  const after = invCounts(body);
  for (const k of Object.keys(before)) if ((after[k] || 0) < before[k]) droppedSet.add(k);
}
export function stockUpContainer(body, world, targetId, itemOrder, botLog, config, gameTimeSec) {
  let tookAny = false;
  const droppedBack = new Set(); // L3.20.18
  for (const item of itemOrder) {
    const keepEmpty = Math.max(1, Math.floor(Number(config?.brain?.keepEmptyBottles ?? 3))); const isAmmo = item === 'pistol_ammo' || item === 'shotgun_ammo' || item === 'rifle_ammo'; const maxTake = SINGLE_COPY_SET.has(item) ? (body.hasItem(item, 1) ? 0 : 1) : (item === 'empty_bottle' ? Math.max(0, keepEmpty - body.countItem('empty_bottle')) : (isAmmo ? 30 : 10));
    for (let n = 0; n < maxTake; n += 1) {
      const contents = world.getObject(targetId)?.props?.contents || [];
      if (droppedBack.has(item) || !contents.some((c) => c.item === item && c.qty > 0)) break;
      const snap = floorPileSnapshot(body, targetId);
      if (!makeRoomFor(body, world, item, config, { containerContents: contents }, botLog)) break;
      noteDropsIntoFloorPile(body, targetId, snap, droppedBack);
      if (droppedBack.has(item)) break;
      const r = pickUp(body, world, item, targetId);
      if (botLog) botLog.record(world.getTime(), body.id, 'pickUp', targetId, r);
      if (!r.ok) break; else notifyHighlightPickup(body.id, r.itemId, r.fromId, world);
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
  // dropping 1 from a stack frees no slot: keep dropping until water fits (keep 1 empty bottle)
  for (let guard = 0; guard < 20 && !body.canAddItem('water_bottle', 1); guard += 1) {
    let swap = pickLowestValueDrop(body, 'water_bottle', config, {});
    if (!swap && isNeedUrgent(body, 'water_bottle', config)) { const u = pickUrgentNeedDrop(body, 'water_bottle'); if (u) swap = { dropItem: u }; } // L3.20.18
    if (!swap || (swap.dropItem === 'empty_bottle' && body.countItem('empty_bottle') <= 1)) return;
    if (swap.dropItem !== 'empty_bottle' && body.countItem(swap.dropItem) > 1) { dropStackForSlot(body, world, swap.dropItem, botLog, AMMO_FOR_GUN[swap.dropItem] && body.hasItem(AMMO_FOR_GUN[swap.dropItem], 1) ? 1 : 0); continue; } // L3.20.18: clear the stack once
    const dRes = drop(body, world, swap.dropItem, null);
    if (botLog) botLog.record(world.getTime(), body.id, 'drop', swap.dropItem, dRes);
    if (!dRes.ok) return;
  }
}
export function executeArrivalStep(state, body, world, botLog, config, cfg, helpers) {
  const { clearGoal, recordFailure, recordSuccess } = helpers;
  const g = state.goal; if (!g) return;
  body.running = false;
  const avoidOpts = { config, botLog, botId: body.id, world }; if (g.plan === 'look_around_scan') { executeLookAroundScan(state, body, world, config, g.buildingId || g.targetId); clearGoal(body); return; }
  if (g.plan === 'look_around') { executeLookAroundArrival(state, body, world, botLog, config, cfg, helpers); return; }
  if (g.plan === 'search_antibiotics') { executeSearchAntibioticsArrival(state, body, world, botLog, config, cfg, helpers, makeRoomFor); return; }
  if (g.plan === 'gear_enter' || g.plan === 'food_enter' || g.plan === 'antibiotics_enter') { executeBuildingEnterArrival(state, body, world, botLog, config, cfg, helpers, { isGearTrip: g.plan === 'gear_enter', mode: g.plan === 'antibiotics_enter' ? 'medical' : (g.plan === 'gear_enter' ? 'gear' : 'food') }); return; }
  if (g.plan === 'explore' || g.plan === 'flee_away' || g.plan === 'flee_escape_door' || g.plan === 'go_helipad' || g.plan === 'squad_rally' || g.plan === 'squad_travel') {
    if (body.memory) body.memory.scan(body, world, world, state.gameTimeSec, config, { force: true });
    clearGoal(body); return;
  }
  if (g.plan === 'flee_escape_window') { const win = g.windowId ? world.getObject(g.windowId) : null; if (!win) { clearGoal(body); return; }
    if (win.props?.state !== 'broken' && win.props?.glass !== 'broken') {
      const bRes = breakWindow(body, world, g.windowId); if (botLog) botLog.record(world.getTime(), body.id, 'breakWindow', g.windowId, bRes);
      if (!bRes.ok) { recordFailure(body, world, g.windowId, bRes.reason, cfg, config, false, g.tier); clearGoal(body); return; }
    }
    const cRes = climbWindow(body, world, g.windowId); if (botLog) botLog.record(world.getTime(), body.id, 'climbWindow', g.windowId, cRes);
    if (!cRes.ok) recordFailure(body, world, g.windowId, cRes.reason, cfg, config, false, g.tier);
    clearGoal(body); return;
  }
  if (g.plan === 'flee_shelter' || g.plan === 'hide_close') { if (g.doorId && !ensureInsideDoorCentre(state, body, world, g.doorId) && body.path.length) return;
    if (g.doorId && tryCloseDoorSafe(body, world, g.doorId, botLog) && recordSuccess) recordSuccess(g.doorId);
    clearDoorwayTile(body, world, { botIndex: state.botIndex, includeDoorPad: true, stepDeeperDoorId: g.doorId });
    if (!state.dangerActive) { clearGoal(body); return; }
    state.step = 'hiding'; state.goal.name = 'hide'; state.goal.plan = 'hide_here'; state.goal.tier = 1; state.rethinkTimer = 0; body.clearPath(); body.currentAction = { type: 'idle', hiding: true, targetId: g.targetId }; return;
  }
  if (g.plan === 'hide_barricade') { if (g.doorId && body.countItem('wood') >= cfg.barricadeWood) {
      const bRes = barricadeDoor(body, world, g.doorId); if (botLog) botLog.record(world.getTime(), body.id, 'barricadeDoor', g.doorId, bRes);
      if (bRes.ok && recordSuccess) recordSuccess(g.doorId);
    }
    state.step = 'hiding'; state.goal.plan = 'hide_here'; state.rethinkTimer = 0; body.clearPath(); body.currentAction = { type: 'idle', hiding: true, targetId: g.targetId }; return;
  }
  if (g.plan === 'hide_barricade_window' || g.plan === 'home_barricade_window') {
    const minW = g.plan === 'home_barricade_window' ? 1 : cfg.barricadeWood;
    if (g.windowId && body.countItem('wood') >= minW) {
      const wRes = barricadeWindow(body, world, g.windowId); if (botLog) botLog.record(world.getTime(), body.id, 'barricadeWindow', g.windowId, wRes);
      if (wRes.ok) { if (recordSuccess) recordSuccess(g.windowId); if (body.memory) body.memory.update(g.windowId, { state: 'barricaded' }, state.gameTimeSec); }
      else recordFailure(body, world, g.windowId, wRes.reason, cfg, config, false, g.tier);
    }
    if (g.plan === 'home_barricade_window') { clearGoal(body); return; }
    state.step = 'hiding'; state.goal.plan = 'hide_here'; state.rethinkTimer = 0; body.clearPath(); body.currentAction = { type: 'idle', hiding: true, targetId: g.targetId }; return;
  }
  if (g.plan === 'home_barricade_door') { if (g.doorId && body.hasItem('wood', 1)) {
      tryCloseDoorSafe(body, world, g.doorId, botLog);
      if (isClosedDoor(world.getObject(g.doorId))) {
        const bRes = barricadeDoor(body, world, g.doorId); if (botLog) botLog.record(world.getTime(), body.id, 'barricadeDoor', g.doorId, bRes);
        if (bRes.ok) { if (recordSuccess) recordSuccess(g.doorId); if (body.memory) body.memory.update(g.doorId, { state: 'barricaded' }, state.gameTimeSec); }
      }
    }
    clearGoal(body); return;
  }
  if (g.plan === 'home_scan_windows') { executeLookAroundScan(state, body, world, config, g.targetId); clearGoal(body); return; }
  if (g.plan === 'fill_stock') { ensureWaterSlot(body, world, botLog, config); const fs = fillAllBottles(body, world, g.targetId, Math.max(1, resolveValuesConfig(config).waterCarryMax), botLog); dropExcessEmptyBottles(body, world, config, botLog); if (fs.ok && recordSuccess) recordSuccess(g.targetId); clearGoal(body); return; }
  if (g.plan === 'build_fence' || g.plan === 'upgrade_fence') { const fCfg = resolveFenceConfig(config); state.step = 'building'; state.buildTimerSec = fCfg.buildSec[g.material || 'wood'] || fCfg.buildSec.wood; body.clearPath(); if (g.fenceTile) { const c = world.tileToWorldCenter(g.fenceTile.tx, g.fenceTile.tz); body.facePoint(c.x, c.z); } body.currentAction = { type: 'barricade', targetId: g.fenceKey || null }; return; }
  if (g.plan === 'enter_rest') { if (g.doorId && !ensureInsideDoorCentre(state, body, world, g.doorId)) return;
    tryCloseDoorSafe(body, world, g.doorId, botLog); clearDoorwayTile(body, world, { botIndex: state.botIndex, includeDoorPad: true, stepDeeperDoorId: g.doorId });
    state.step = 'resting'; body.clearPath(); body.currentAction = { type: 'idle', resting: true, targetId: g.targetId }; return;
  }
  if (g.plan === 'enter_shelter' || g.plan === 'close_shelter_door') {
    if (g.doorId && !ensureInsideDoorCentre(state, body, world, g.doorId)) {
      g._centreTries = (Number(g._centreTries) || 0) + 1;
      if (!body.path.length || g._centreTries >= 3) failShelterDoor(state, body, g, avoidOpts, clearGoal);
      return;
    }
    if (g.doorId) {
      if (tryCloseDoorSafe(body, world, g.doorId, botLog, state)) { if (recordSuccess) { recordSuccess(g.doorId); recordSuccess(`close:${g.doorId}`); } }
      else if (g.plan === 'close_shelter_door' && !g._doorWaited && !isClosedDoor(world.getObject(g.doorId))) avoid(state, `close:${g.doorId}`, 'failed', state.gameTimeSec, avoidOpts);
      clearDoorwayTile(body, world, { botIndex: state.botIndex, includeDoorPad: true, stepDeeperDoorId: g.doorId });
    }
    clearGoal(body); return;
  }
  if (g.plan === 'break_out') { const res = breakDoor(body, world, g.doorId); if (botLog) botLog.record(world.getTime(), body.id, 'breakDoor', g.doorId, res);
    if (!res.ok) recordFailure(body, world, g.targetId, res.reason, cfg, config, false, g.tier);
    clearGoal(body); return;
  }
  if (g.plan === 'drink_source' || g.plan === 'fill_drink') {
    const res = topUpWaterAtSource(state, body, world, g.targetId, config, botLog, { plan: g.plan, ensureWaterSlot, dropExcessEmptyBottles, drinkFn: drink, drinkFromSourceFn: drinkFromSource, fillWaterFn: fillWater, fillAllBottlesFn: fillAllBottles });
    if (!res.ok) recordFailure(body, world, g.targetId, res.reason, cfg, config, false, g.tier);
    else if (recordSuccess) recordSuccess(g.targetId);
    if (res.ok) releaseNeedSpot(state, 'drinkWater'); else rememberEmptyNeedSpot(state, 'drinkWater', g.targetId, g.ip, state.gameTimeSec);
    clearGoal(body); return;
  }
  if (g.plan === 'chop') {
    if (body.memory) body.memory.scan(body, world, world, state.gameTimeSec, config, { force: true });
    const tObj = world.getObject(g.targetId);
    if (!tObj || tObj.kind !== 'tree' || tObj.props?.alive === false) {
      if (body.memory) body.memory.update(g.targetId, { kind: 'stump', state: 'chopped' }, state.gameTimeSec);
      avoid(state, g.targetId, 'failed', state.gameTimeSec, avoidOpts); clearGoal(body); return;
    }
    state.step = 'chopping'; state.chopTimerSec = Math.max(0, Number(config?.bots?.chopSec ?? 540)); body.clearPath();
    body.facePoint(tObj.pose.x, tObj.pose.z); body.currentAction = { type: 'chopTree', targetId: g.targetId }; return;
  }
  if (g.plan === 'gear_search' || g.plan === 'search_wood') { const sRes = searchContainer(body, world, g.targetId); if (botLog) botLog.record(world.getTime(), body.id, 'searchContainer', g.targetId, sRes);
    if (!sRes.ok) { recordFailure(body, world, g.targetId, sRes.reason, cfg, config, sRes.reason === 'container_locked', g.tier); clearGoal(body); return; }
    if (recordSuccess) recordSuccess(g.targetId);
    const lootList = g.plan === 'search_wood' ? ['wood', 'concrete', 'steel', ...COMBAT_LOOT_ITEMS, 'food', 'water_bottle'] : [...COMBAT_LOOT_ITEMS, 'concrete', 'steel', 'food', 'water_bottle'];
    const took = stockUpContainer(body, world, g.targetId, lootList, botLog, config, state.gameTimeSec);
    if (g.name === 'upgradeGear' || (g.plan === 'search_wood' && !took)) avoid(state, g.targetId, 'failed', state.gameTimeSec, avoidOpts);
    clearGoal(body); return;
  }
  if (g.plan === 'search_heal') { const sRes = searchContainer(body, world, g.targetId); if (botLog) botLog.record(world.getTime(), body.id, 'searchContainer', g.targetId, sRes);
    if (!sRes.ok) { recordFailure(body, world, g.targetId, sRes.reason, cfg, config, sRes.reason === 'container_locked', g.tier); clearGoal(body); return; }
    const isAi = Boolean(g.aiNamedBuilding || state.projects?.planSource === 'ai' || state.aiCommitment);
    const hasMk = isAi && Array.isArray(sRes.items) && sRes.items.some((it) => it.item === 'medkit' && it.qty > 0);
    const hasB = Array.isArray(sRes.items) && sRes.items.some((it) => it.item === 'bandage' && it.qty > 0);
    const healItem = hasMk ? 'medkit' : (hasB ? 'bandage' : null);
    if (healItem && makeRoomFor(body, world, healItem, config, { containerContents: sRes.items }, botLog)) {
      const pRes = pickUp(body, world, healItem, g.targetId); if (botLog) botLog.record(world.getTime(), body.id, 'pickUp', g.targetId, pRes);
      if (pRes.ok) {
        if (recordSuccess) recordSuccess(g.targetId);
        const left = (world.getObject(g.targetId)?.props?.contents || []).map((c) => ({ item: c.item, qty: c.qty }));
        if (body.memory) body.memory.update(g.targetId, { searched: true, contents: left, state: left.length ? (left.some((c) => c.item === 'food') ? 'has_loot' : 'nofood') : 'empty' }, state.gameTimeSec);
        state.step = 'post_action'; state.nextVerb = healItem === 'medkit' ? 'useMedkit' : 'useBandage'; return;
      }
    }
    avoid(state, g.targetId, 'failed', state.gameTimeSec, avoidOpts); clearGoal(body); return;
  }
  if (g.plan === 'search_drink') { const sRes = searchContainer(body, world, g.targetId); if (botLog) botLog.record(world.getTime(), body.id, 'searchContainer', g.targetId, sRes);
    if (!sRes.ok) { recordFailure(body, world, g.targetId, sRes.reason, cfg, config, sRes.reason === 'container_locked', g.tier); rememberEmptyNeedSpot(state, 'drinkWater', g.targetId, g.ip, state.gameTimeSec); clearGoal(body); return; }
    stockUpContainer(body, world, g.targetId, ['water_bottle', 'empty_bottle', 'food', ...COMBAT_LOOT_ITEMS], botLog, config, state.gameTimeSec);
    if (body.hasItem('water_bottle', 1)) { if (recordSuccess) recordSuccess(g.targetId); releaseNeedSpot(state, 'drinkWater'); state.step = 'post_action'; state.nextVerb = 'drink'; return; }
    if (!body.canAddItem('water_bottle', 1) && consumeFromContainer(body, world, g.targetId, 'water_bottle', botLog, config)) { state.lastEatDrinkHarvestSec = state.gameTimeSec; if (recordSuccess) recordSuccess(g.targetId); releaseNeedSpot(state, 'drinkWater'); clearGoal(body); return; } // L3.20.18
    if (body.memory && (!sRes.items || sRes.items.length === 0)) body.memory.update(g.targetId, { state: 'empty' }, state.gameTimeSec); // L3.20.19: remember a searched spot that is empty
    rememberEmptyNeedSpot(state, 'drinkWater', g.targetId, g.ip, state.gameTimeSec);
    avoid(state, g.targetId, 'failed', state.gameTimeSec, avoidOpts); clearGoal(body); return;
  }
  if (g.plan === 'harvest_garden') { const nowSec = Math.max(typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0, Number(state.gameTimeSec ?? 0));
    const res = harvestGarden(body, world, g.targetId, config, { nowGameSec: nowSec, makeRoom: () => makeRoomFor(body, world, 'food', config, {}, botLog) });
    if (res.reason === 'not_ripe') { if (body.memory) body.memory.update(g.targetId, { state: 'growing', readyAtGameSec: res.readyAtGameSec }, state.gameTimeSec); rememberEmptyNeedSpot(state, 'eatFood', g.targetId, g.ip, state.gameTimeSec); clearGoal(body); return; }
    if (botLog) botLog.record(world.getTime(), body.id, 'harvestGarden', g.targetId, res);
    if (res.ok) {
      releaseNeedSpot(state, 'eatFood');
      state.lastEatDrinkHarvestSec = state.gameTimeSec;
      if (recordSuccess) recordSuccess(g.targetId);
      if (body.memory) body.memory.update(g.targetId, { state: 'growing', readyAtGameSec: res.readyAtGameSec }, state.gameTimeSec);
      if (body.hunger < cfg.lowAt && body.hasItem('food', 1)) { state.step = 'post_action'; state.nextVerb = 'eat'; return; }
    } else if (res.reason !== 'inventory_full') recordFailure(body, world, g.targetId, res.reason, cfg, config, false, g.tier);
    if (!res.ok) rememberEmptyNeedSpot(state, 'eatFood', g.targetId, g.ip, state.gameTimeSec); // L3.20.19: harvest ended without food
    clearGoal(body); return;
  }
  if (g.plan === 'tend_garden') { const nowSec = Math.max(typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0, Number(state.gameTimeSec ?? 0));
    const res = tendGarden(body, world, g.targetId, config, { nowGameSec: nowSec });
    if (res.ok) {
      if (recordSuccess) recordSuccess(g.targetId);
      if (botLog) botLog.record(world.getTime(), body.id, 'tendGarden', g.targetId, res);
      if (body.memory) body.memory.update(g.targetId, { state: nowSec >= res.readyAtGameSec ? 'ripe' : 'growing', readyAtGameSec: res.readyAtGameSec }, state.gameTimeSec);
    } else if (res.reason === 'already_ripe' && body.memory) body.memory.update(g.targetId, { state: 'ripe', readyAtGameSec: nowSec }, state.gameTimeSec);
    clearGoal(body); return;
  }
  if (g.plan === 'search_eat') { const sRes = searchContainer(body, world, g.targetId); if (botLog) botLog.record(world.getTime(), body.id, 'searchContainer', g.targetId, sRes);
    if (!sRes.ok) { recordFailure(body, world, g.targetId, sRes.reason, cfg, config, sRes.reason === 'container_locked', g.tier); rememberEmptyNeedSpot(state, 'eatFood', g.targetId, g.ip, state.gameTimeSec); clearGoal(body); return; }
    const hasFood = Array.isArray(sRes.items) && sRes.items.some((it) => it.item === 'food' && it.qty > 0);
    if (!hasFood) {
      stockUpContainer(body, world, g.targetId, [...COMBAT_LOOT_ITEMS, 'water_bottle', 'empty_bottle'], botLog, config, state.gameTimeSec);
      if (body.memory) body.memory.update(g.targetId, { state: (!sRes.items || sRes.items.length === 0) ? 'empty' : 'nofood' }, state.gameTimeSec);
      rememberEmptyNeedSpot(state, 'eatFood', g.targetId, g.ip, state.gameTimeSec);
      avoid(state, g.targetId, 'failed', state.gameTimeSec, avoidOpts); clearGoal(body); return;
    }
    makeRoomFor(body, world, 'food', config, { containerContents: sRes.items }, botLog);
    if (!body.canAddItem('food', 1) && consumeFromContainer(body, world, g.targetId, 'food', botLog, config)) { state.lastEatDrinkHarvestSec = state.gameTimeSec; if (recordSuccess) recordSuccess(g.targetId); releaseNeedSpot(state, 'eatFood'); clearGoal(body); return; } // L3.20.18
    const pRes = pickUp(body, world, 'food', g.targetId); if (botLog) botLog.record(world.getTime(), body.id, 'pickUp', g.targetId, pRes);
    if (!pRes.ok) { recordFailure(body, world, g.targetId, pRes.reason, cfg, config, pRes.reason === 'inventory_full', g.tier); rememberEmptyNeedSpot(state, 'eatFood', g.targetId, g.ip, state.gameTimeSec); clearGoal(body); return; } // L3.20.18: full bag is recorded so the same fridge is not retried forever
    if (recordSuccess) recordSuccess(g.targetId);
    releaseNeedSpot(state, 'eatFood');
    stockUpContainer(body, world, g.targetId, ['food', 'water_bottle', 'empty_bottle', ...COMBAT_LOOT_ITEMS], botLog, config, state.gameTimeSec);
    if (body.hunger < cfg.lowAt || g.tier <= 2) { state.step = 'post_action'; state.nextVerb = 'eat'; } else clearGoal(body);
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
  const dCfg = resolveDangerConfig(config);
  const distToZ = Math.hypot(liveZ.x - body.x, liveZ.z - body.z);
  const canSeeZ = distToZ <= dCfg.exitM && (distToZ <= 3.5 || (perc || world).hasLineOfSight({ x: body.x, z: body.z }, { x: liveZ.x, z: liveZ.z }));
  if (canSeeZ) {
    if (body.memory) body.memory.update(targetId, { x: liveZ.x, z: liveZ.z, state: liveZ.state }, state.gameTimeSec);
    state.lastDangerSeenSec = state.gameTimeSec;
  } else {
    const zMem = body.memory ? body.memory.get(targetId) : null;
    const unseenSec = zMem && Number.isFinite(zMem.seenAt) ? (state.gameTimeSec - zMem.seenAt) : Infinity;
    if (unseenSec >= (state.goal?.need === 'cap_fight' && distToZ <= dCfg.exitM ? dCfg.chaseWaitSec : dCfg.clockSec)) { state.rethinkTimer = 0; clearGoal(body); return; }
  }
  const isAiMode = state?.projects?.planSource === 'ai';
  const keepShooting = Boolean(state.goal?.fromAiCommitment) || (!isAiMode && hasGunWithAmmo(body, config) && distToZ <= cfg.ladder.gunCloseKeepFightM);
  const effFleeHp = resolveEffectiveFleeHp(state, cfg, config);
  if (body.hp <= effFleeHp && !keepShooting) { if (isAiMode) state.disengagingFromCombat = true; state.rethinkTimer = 0; clearGoal(body, { keepDanger: true }); return; }
  equipBest(body, config, { botLog, world }); body.facePoint(liveZ.x, liveZ.z);
  const useGrenade = Boolean((state.goal?.forceGrenade && body.hasItem?.('grenade', 1) && distToZ >= 3.0) || (!isAiMode && !state.aiCommitment && shouldThrowGrenade(body, liveZ, zombies, config)));
  const res = useGrenade ? throwGrenade(body, world, liveZ, config, { zombies, perc: perc || world, rng, botLog }) : attack(body, world, liveZ, config, { zombies, perc: perc || world, rng, botLog });
  if (res.ok) { body.clearPath(); if (res.killed) { if (body.memory) body.memory.update(targetId, null); clearGoal(body); } else equipBest(body, config, { botLog, world }); return; }
  if (res.reason === 'target_dead') { if (body.memory) body.memory.update(targetId, null); clearGoal(body); return; }
  if (res.reason === 'no_ammo' || res.reason === 'no_weapon') { equipBest(body, config, { botLog, world }); state.rethinkTimer = 0; if (!body.heldItem) clearGoal(body); return; }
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
    const safeDt = Math.max(0, Math.min(Number(dt) || 0, 0.1));
    const step = Math.min(distToZ - meleeCloseM * 0.8, body.walkSpeedMps * safeDt);
    if (step > 0.005) {
      const r = world.sweepMove({ x: body.x, z: body.z }, { x: body.x + ((liveZ.x - body.x) / distToZ) * step, z: body.z + ((liveZ.z - body.z) / distToZ) * step }, body.radiusM);
      if (Number.isFinite(r.x) && Number.isFinite(r.z)) { body.x = r.x; body.z = r.z; }
    }
    body.clearPath();
  }
}
export function executeChoppingStep(state, body, world, stepGameSec, ctx, cfg, helpers) {
  const { botLog = null, config = null } = ctx; const { clearGoal, recordFailure, recordSuccess } = helpers;
  const g = state.goal; if (!g || !g.targetId) { clearGoal(body); return; }
  const tObj = world.getObject(g.targetId);
  if (!tObj || tObj.kind !== 'tree' || tObj.props?.alive === false) {
    if (body.memory) body.memory.update(g.targetId, { kind: 'stump', state: 'chopped' }, state.gameTimeSec);
    avoid(state, g.targetId, 'failed', state.gameTimeSec, { config, botLog, botId: body.id, world }); clearGoal(body); return;
  }
  body.running = false; body.facePoint(tObj.pose.x, tObj.pose.z); body.currentAction = { type: 'chopTree', targetId: g.targetId };
  state.chopTimerSec = Math.max(0, Number(state.chopTimerSec || 0) - stepGameSec);
  if (state.chopTimerSec > 0) return;
  const res = chopTree(body, world, g.targetId, config); if (botLog) botLog.record(world.getTime(), body.id, 'chopTree', g.targetId, res);
  if (!res.ok) recordFailure(body, world, g.targetId, res.reason, cfg, config, res.reason === 'already_chopped', g.tier);
  else { if (recordSuccess) recordSuccess(g.targetId); if (body.memory) body.memory.update(g.targetId, { kind: 'stump', state: 'chopped' }, state.gameTimeSec); }
  clearGoal(body);
}
export function executeBuildingStep(state, body, world, stepGameSec, ctx, cfg, helpers) {
  const { zombies = [], survivors = null, botLog = null, config = null } = ctx, { clearGoal, recordSuccess } = helpers;
  const g = state.goal; if (!g || (!g.fenceTile && !g.segmentId)) { clearGoal(body); return; }
  body.running = false; body.currentAction = { type: 'barricade', targetId: g.fenceKey || null };
  state.buildTimerSec = Math.max(0, Number(state.buildTimerSec || 0) - stepGameSec); if (state.buildTimerSec > 0) return;
  const isUpg = g.plan === 'upgrade_fence' && g.segmentId;
  const res = isUpg ? upgradeFenceSegment(body, world, g.segmentId, g.material, config) : buildFenceSegment(body, world, g.fenceTile, config, { zombies, survivors });
  if (botLog) botLog.record(world.getTime(), body.id, isUpg ? 'upgradeFence' : 'buildFence', isUpg ? `${g.segmentId} ${g.material || ''}`.trim() : `${g.fenceTile.tx},${g.fenceTile.tz}`, res);
  if (res.ok && recordSuccess) { recordSuccess(g.fenceKey); recordSuccess(g.targetId); }
  else if (!res.ok && g.fenceKey) avoid(state, g.fenceKey, 'failed', state.gameTimeSec, { config, botLog, botId: body.id, world });
  clearGoal(body);
}
export function executeHidingStep(state, body, world, cur, botLog, config, cfg) {
  stepAwayFromDoorIfBlocking(body, world, { botIndex: state.botIndex }); clearDoorwayTile(body, world, { botIndex: state.botIndex, includeDoorPad: true }); body.running = false; body.currentAction = { type: 'idle', hiding: true, targetId: state.goal?.targetId || null };
  if ((body.thirst <= cfg.hideBreakNeedAt || body.hunger <= cfg.hideBreakNeedAt) && isHideSafeToBreak(body, world, cfg, state.gameTimeSec, config)) state.rethinkTimer = 0;
}
export function executeMovingStep(state, body, world, dt, stepGameSec, botLog, config, cfg, helpers) {
  const { clearGoal, recordFailure } = helpers;
  if (state.goal?.name === 'upgradeGear' && state.goal.targetId) {
    const vc = resolveValuesConfig(config); state.stepWalkSec = (Number(state.stepWalkSec) || 0) + stepGameSec;
    if (state.stepWalkSec >= vc.upgradeTargetMaxGameSec) { avoid(state, state.goal.targetId, 'timeout', state.gameTimeSec, { config, botLog, botId: body.id, world }); clearGoal(body); return; }
  }
  const aiThirstRun = Boolean((state.projects?.planSource === 'ai' || state.aiCommitment) && Number(state.goal?.tier) === 2 && state.goal?.name === 'drinkWater' && Number(body.thirst ?? 100) <= 0);
  body.running = state.goal?.name === 'flee' || state.goal?.plan === 'go_helipad' || state.goal?.projectId === 'raid_army' || state.goal?.projectId === 'raid_police' || aiThirstRun;
  const prevX = body.x, prevZ = body.z;
  const st = body.stepMovement(world, dt, { botLog });
  if (!st.arrived && !st.blocked && state.goal?.doorId && (state.goal.plan === 'enter_shelter' || state.goal.plan === 'close_shelter_door')) {
    const dObj = world.getObject(state.goal.doorId), bt = body.getTile(world), moved = Math.hypot(body.x - prevX, body.z - prevZ);
    if (dObj && Math.abs(bt.tx - dObj.tx) + Math.abs(bt.tz - dObj.tz) <= 1 && moved < 0.05) {
      state.doorStallSec = (Number(state.doorStallSec) || 0) + stepGameSec;
      if (state.doorStallSec >= 180) { failShelterDoor(state, body, state.goal, { config, botLog, botId: body.id, world }, clearGoal); return; }
    } else if (moved >= 0.05) state.doorStallSec = 0;
  }
  if (st.arrived) { executeArrivalStep(state, body, world, botLog, config, cfg, helpers); }
  else if (st.blocked) {
    const curT = body.getTile(world), tId = state.goal?.targetId || (state.goal?.ip ? `${state.goal.ip.tx},${state.goal.ip.tz}` : '-');
    state.lastPathFailGameSec = state.gameTimeSec;
    if (botLog) botLog.record(world.getTime(), body.id, 'moveTo', tId, { ok: false, reason: 'path_blocked', targetId: tId, fromTile: curT, toTile: state.goal?.ip || null, goal: state.goal?.name || 'idle', tier: state.goal?.tier ?? null, step: state.step, gameTimeSec: state.gameTimeSec });
    if (state.goal?.name === 'lookAround' && state.goal.targetId) {
      if (state.sweep && !state.sweep.searchedIds.includes(state.goal.targetId)) state.sweep.searchedIds.push(state.goal.targetId);
      avoid(state, state.goal.targetId, 'failed', state.gameTimeSec, { config, botLog, botId: body.id, world });
    } else recordFailure(body, world, state.goal?.targetId, 'path_blocked', cfg, config, false, state.goal?.tier);
    if (state.goal?.name === 'eatFood' || state.goal?.name === 'drinkWater') releaseNeedSpot(state, state.goal.name); // L3.20.19: path blocked ends this spot
    clearGoal(body);
  }
}
