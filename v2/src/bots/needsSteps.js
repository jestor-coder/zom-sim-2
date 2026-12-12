// === NEEDS_STEPS ===
// Pure arrival & combat step execution helpers for needsBrain.js.
// Keeps needsBrain.js modular and strictly under 400 lines. Zero Three.js, zero DOM, zero window.

import { isClosedDoor } from '../world/worldIndex.js';
import { moveTo, breakDoor, closeDoor, barricadeDoor, barricadeWindow, breakWindow, climbWindow, chopTree, fillWater, searchContainer, pickUp, drop } from './botActions.js';
import { buildFenceSegment, resolveFenceConfig } from './buildFence.js';
import { equipBest, hasUsableWeapon, WEAPON_ITEM_IDS, COMBAT_LOOT_ITEMS } from './equip.js';
import { attack } from './combat.js';

export function tryCloseDoorSafe(body, world, doorId, botLog) {
  if (!doorId) return false;
  const dObj = world.getObject(doorId);
  if (!dObj || dObj.kind !== 'door' || isClosedDoor(dObj) || dObj.props?.state !== 'intact') return false;
  const res = closeDoor(body, world, doorId);
  if (botLog) botLog.record(world.getTime(), body.id, 'closeDoor', doorId, res);
  return res.ok;
}

const EXPENDABLE_FOR_WEAPON = Object.freeze(['flare', 'flashlight', 'concrete', 'steel', 'wood', 'empty_bottle', 'bandage']);
const AMMO_FOR_GUN = Object.freeze({ pistol_ammo: 'pistol', shotgun_ammo: 'shotgun', rifle_ammo: 'rifle' });
const COMBAT_LOOT_SET = new Set(COMBAT_LOOT_ITEMS);

function makeRoomForWeaponIfFull(body, world, itemId, targetId, botLog, config) {
  const isWeapon = WEAPON_ITEM_IDS.includes(itemId);
  const matchingGun = AMMO_FOR_GUN[itemId] || null;
  const needsAmmo = Boolean(matchingGun && body.hasItem(matchingGun, 1));
  if ((!isWeapon && !needsAmmo) || (isWeapon && hasUsableWeapon(body, config)) || body.canAddItem(itemId, 1)) return;
  const src = world.getObject(targetId);
  if (!src?.props?.contents?.some((c) => c.item === itemId && c.qty > 0)) return;
  const victim = EXPENDABLE_FOR_WEAPON.find((id) => body.hasItem(id, 1));
  if (!victim) return;
  const dRes = drop(body, world, victim, null);
  if (botLog) botLog.record(world.getTime(), body.id, 'drop', victim, dRes);
}

export function stockUpContainer(body, world, targetId, itemOrder, botLog, config, gameTimeSec) {
  let tookAny = false;
  for (const item of itemOrder) {
    makeRoomForWeaponIfFull(body, world, item, targetId, botLog, config);
    for (let n = 0; n < 10; n += 1) {
      const r = pickUp(body, world, item, targetId);
      if (!r.ok) break;
      tookAny = true;
      if (botLog) botLog.record(world.getTime(), body.id, 'pickUp', targetId, r);
    }
  }
  if (tookAny) equipBest(body, config, { botLog, world });
  const afterObj = world.getObject(targetId);
  const left = afterObj?.props?.contents || [];
  if (body.memory && (!afterObj || left.length === 0)) {
    body.memory.update(targetId, { state: 'empty' }, gameTimeSec);
  }
  return tookAny;
}

export function executeArrivalStep(state, body, world, botLog, config, cfg, helpers) {
  const { clearGoal, recordFailure, blacklistId, markGearSearched } = helpers;
  const g = state.goal;
  if (!g) return;
  body.running = false;

  if (g.plan === 'explore' || g.plan === 'flee_away' || g.plan === 'flee_escape_door' || g.plan === 'gear_enter') {
    if (g.plan === 'gear_enter' && g.targetId) {
      const bObj = world.getObject(g.targetId);
      if (bObj?.pose) body.facePoint(bObj.pose.x, bObj.pose.z);
    }
    if (body.memory) body.memory.scan(body, world, world, state.gameTimeSec, config, { force: true });
    clearGoal(body);
    return;
  }
  if (g.plan === 'flee_escape_window') {
    const win = g.windowId ? world.getObject(g.windowId) : null;
    if (!win) { clearGoal(body); return; }
    if (win.props?.state !== 'broken' && win.props?.glass !== 'broken') {
      const bRes = breakWindow(body, world, g.windowId);
      if (botLog) botLog.record(world.getTime(), body.id, 'breakWindow', g.windowId, bRes);
      if (!bRes.ok) { recordFailure(body, world, g.windowId, bRes.reason, cfg, config); clearGoal(body); return; }
    }
    const cRes = climbWindow(body, world, g.windowId);
    if (botLog) botLog.record(world.getTime(), body.id, 'climbWindow', g.windowId, cRes);
    if (!cRes.ok) recordFailure(body, world, g.windowId, cRes.reason, cfg, config);
    clearGoal(body);
    return;
  }
  if (g.plan === 'flee_shelter' || g.plan === 'hide_close') {
    tryCloseDoorSafe(body, world, g.doorId, botLog);
    state.step = 'hiding';
    state.goal.name = 'hide';
    state.goal.plan = 'hide_here';
    body.clearPath();
    body.currentAction = { type: 'idle', hiding: true, targetId: g.targetId };
    return;
  }
  if (g.plan === 'hide_barricade') {
    if (g.doorId && body.countItem('wood') >= cfg.barricadeWood) {
      const bRes = barricadeDoor(body, world, g.doorId);
      if (botLog) botLog.record(world.getTime(), body.id, 'barricadeDoor', g.doorId, bRes);
    }
    state.step = 'hiding';
    state.goal.plan = 'hide_here';
    state.rethinkTimer = 0;
    body.clearPath();
    body.currentAction = { type: 'idle', hiding: true, targetId: g.targetId };
    return;
  }
  if (g.plan === 'hide_barricade_window') {
    if (g.windowId && body.countItem('wood') >= cfg.barricadeWood) {
      const wRes = barricadeWindow(body, world, g.windowId);
      if (botLog) botLog.record(world.getTime(), body.id, 'barricadeWindow', g.windowId, wRes);
      if (wRes.ok && body.memory) body.memory.update(g.windowId, { state: 'barricaded' }, state.gameTimeSec);
      else if (!wRes.ok) recordFailure(body, world, g.windowId, wRes.reason, cfg, config, false);
    }
    state.step = 'hiding';
    state.goal.plan = 'hide_here';
    state.rethinkTimer = 0;
    body.clearPath();
    body.currentAction = { type: 'idle', hiding: true, targetId: g.targetId };
    return;
  }
  if (g.plan === 'build_fence') {
    const fCfg = resolveFenceConfig(config);
    state.step = 'building';
    state.buildTimerSec = fCfg.buildSec.wood;
    body.clearPath();
    if (g.fenceTile) {
      const c = world.tileToWorldCenter(g.fenceTile.tx, g.fenceTile.tz);
      body.facePoint(c.x, c.z);
    }
    body.currentAction = { type: 'barricade', targetId: g.fenceKey || null };
    return;
  }
  if (g.plan === 'enter_rest') {
    tryCloseDoorSafe(body, world, g.doorId, botLog);
    state.step = 'resting';
    body.clearPath();
    body.currentAction = { type: 'idle', resting: true, targetId: g.targetId };
    return;
  }
  if (g.plan === 'break_out') { // sealed in by own barricade: break the door open
    const res = breakDoor(body, world, g.doorId);
    if (botLog) botLog.record(world.getTime(), body.id, 'breakDoor', g.doorId, res);
    if (!res.ok) recordFailure(body, world, g.targetId, res.reason, cfg, config);
    clearGoal(body);
    return;
  }
  if (g.plan === 'fill_drink') {
    const res = fillWater(body, world, g.targetId);
    if (botLog) botLog.record(world.getTime(), body.id, 'fillWater', g.targetId, res);
    if (!res.ok) { recordFailure(body, world, g.targetId, res.reason, cfg, config); clearGoal(body); return; }
    delete state.failStreaks[g.targetId];
    state.step = 'post_action';
    state.nextVerb = 'drink';
    return;
  }
  if (g.plan === 'chop') {
    const res = chopTree(body, world, g.targetId, config);
    if (botLog) botLog.record(world.getTime(), body.id, 'chopTree', g.targetId, res);
    if (!res.ok) recordFailure(body, world, g.targetId, res.reason, cfg, config, res.reason === 'already_chopped');
    else {
      delete state.failStreaks[g.targetId];
      if (body.memory) body.memory.update(g.targetId, { kind: 'stump', state: 'chopped' }, state.gameTimeSec);
    }
    clearGoal(body);
    return;
  }
  if (g.plan === 'gear_search') {
    const sRes = searchContainer(body, world, g.targetId);
    if (botLog) botLog.record(world.getTime(), body.id, 'searchContainer', g.targetId, sRes);
    if (!sRes.ok) { recordFailure(body, world, g.targetId, sRes.reason, cfg, config, sRes.reason === 'container_locked'); clearGoal(body); return; }
    delete state.failStreaks[g.targetId];
    stockUpContainer(body, world, g.targetId, [...COMBAT_LOOT_ITEMS, 'food', 'water_bottle'], botLog, config, state.gameTimeSec);
    const rem = world.getObject(g.targetId)?.props?.contents || [];
    if (markGearSearched && !rem.some((c) => COMBAT_LOOT_SET.has(c.item) && c.qty > 0)) markGearSearched(g.targetId);
    blacklistId(g.targetId, cfg);
    clearGoal(body);
    return;
  }
  if (g.plan === 'search_eat') {
    const sRes = searchContainer(body, world, g.targetId);
    if (botLog) botLog.record(world.getTime(), body.id, 'searchContainer', g.targetId, sRes);
    if (!sRes.ok) { recordFailure(body, world, g.targetId, sRes.reason, cfg, config, sRes.reason === 'container_locked'); clearGoal(body); return; }
    const hasFood = Array.isArray(sRes.items) && sRes.items.some((it) => it.item === 'food' && it.qty > 0);
    if (!hasFood) {
      stockUpContainer(body, world, g.targetId, [...COMBAT_LOOT_ITEMS, 'water_bottle', 'empty_bottle'], botLog, config, state.gameTimeSec);
      if (body.memory) body.memory.update(g.targetId, { state: (!sRes.items || sRes.items.length === 0) ? 'empty' : 'nofood' }, state.gameTimeSec); // remember 'no food here' so hungry bots explore instead of re-searching
      if (markGearSearched && !(world.getObject(g.targetId)?.props?.contents || []).some((c) => COMBAT_LOOT_SET.has(c.item) && c.qty > 0)) markGearSearched(g.targetId);
      blacklistId(g.targetId, cfg);
      clearGoal(body);
      return;
    }
    const pRes = pickUp(body, world, 'food', g.targetId);
    if (botLog) botLog.record(world.getTime(), body.id, 'pickUp', g.targetId, pRes);
    if (!pRes.ok) { recordFailure(body, world, g.targetId, pRes.reason, cfg, config); clearGoal(body); return; }
    delete state.failStreaks[g.targetId];
    // === STOCK UP: take remaining food, water, weapons, ammo and armour ===
    stockUpContainer(body, world, g.targetId, ['food', 'water_bottle', 'empty_bottle', ...COMBAT_LOOT_ITEMS], botLog, config, state.gameTimeSec);
    if (markGearSearched && !(world.getObject(g.targetId)?.props?.contents || []).some((c) => COMBAT_LOOT_SET.has(c.item) && c.qty > 0)) markGearSearched(g.targetId);
    state.step = 'post_action';
    state.nextVerb = 'eat';
  }
}

export function executeFightStep(state, body, world, dt, ctx, cfg, helpers) {
  const { zombies = [], perc = null, rng = null, botLog = null, config = null } = ctx;
  const { clearGoal, recordFailure } = helpers;
  const targetId = state.goal?.targetId;
  if (!targetId) { clearGoal(body); return; }
  const liveZ = Array.isArray(zombies) ? zombies.find((z) => z && z.id === targetId) : null;
  if (!liveZ || liveZ.dead || liveZ.hp <= 0) {
    if (body.memory) body.memory.update(targetId, null);
    clearGoal(body);
    return;
  }
  if (body.memory) body.memory.update(targetId, { x: liveZ.x, z: liveZ.z, state: liveZ.state }, state.gameTimeSec);
  if (body.hp <= cfg.fleeHp) { state.rethinkTimer = 0; return; }

  equipBest(body, config, { botLog, world });
  body.facePoint(liveZ.x, liveZ.z);
  const res = attack(body, world, liveZ, config, { zombies, perc: perc || world, rng, botLog });

  if (res.ok) {
    body.clearPath();
    if (res.killed) { if (body.memory) body.memory.update(targetId, null); clearGoal(body); }
    else equipBest(body, config, { botLog, world });
    return;
  }
  if (res.reason === 'target_dead') { if (body.memory) body.memory.update(targetId, null); clearGoal(body); return; }
  if (res.reason === 'no_ammo' || res.reason === 'no_weapon') { equipBest(body, config, { botLog, world }); state.rethinkTimer = 0; return; }
  if (res.reason === 'cooldown') return;

  if (!body.path.length) {
    const zTile = world.worldToTile(liveZ.x, liveZ.z);
    const mv = moveTo(body, world, zTile, { adjacent: true, targetId });
    if (!mv.ok) { recordFailure(body, world, targetId, mv.reason, cfg, config, false); clearGoal(body); return; }
  }
  body.running = false;
  const st = body.stepMovement(world, dt, { botLog });
  if (st.blocked) body.clearPath();
}

export function executeBuildingStep(state, body, world, stepGameSec, ctx, cfg, helpers) {
  const { zombies = [], botLog = null, config = null } = ctx;
  const { clearGoal, blacklistId } = helpers;
  const g = state.goal;
  if (!g || !g.fenceTile) { clearGoal(body); return; }

  body.running = false;
  body.currentAction = { type: 'barricade', targetId: g.fenceKey || null };
  state.buildTimerSec = Math.max(0, Number(state.buildTimerSec || 0) - stepGameSec);
  if (state.buildTimerSec > 0) return;

  const res = buildFenceSegment(body, world, g.fenceTile, config, { zombies });
  if (botLog) botLog.record(world.getTime(), body.id, 'buildFence', `${g.fenceTile.tx},${g.fenceTile.tz}`, res);
  if (!res.ok && g.fenceKey) blacklistId(g.fenceKey, cfg);
  clearGoal(body);
}
