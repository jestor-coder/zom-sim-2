// === THIRST_HELPER ===
// Pure water top-up, bottle carry-fill, critical bottle drinking (even while fleeing/hiding),
// and known-water-place fallback before exploring. Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { resolveValuesConfig } from './itemValue.js';
import { getTargetIp, isReachable } from './targetFinders.js';
import { isAvoided, isGuardedByZombie } from './avoidList.js';
import { stepAwayFromDoorIfBlocking } from './doorClearance.js';

export const THIRST_TOP_UP_TARGET = 90;

export function getCarryWaterTarget(config = null) {
  return Math.max(0, Math.floor(Number(config?.needs?.carryWaterBottles ?? 2)));
}

function hasZombieWithinRange(body, liveZombies, rangeM, nowSec) {
  if (Array.isArray(liveZombies)) {
    for (const z of liveZombies) {
      if (z && !z.dead && z.hp > 0 && Math.hypot(z.x - body.x, z.z - body.z) <= rangeM) return true;
    }
  }
  if (body?.memory) {
    for (const e of body.memory.recall('zombie', body)) {
      if ((nowSec - e.seenAt) <= 30 && Math.hypot(e.x - body.x, e.z - body.z) <= rangeM) return true;
    }
  }
  return false;
}

// Drinks carried water_bottle immediately when thirst <= criticalAt (or continuing top-up)
// unless a living zombie is within breakAttackRangeM (2 m). Does not abort flee/hide goals.
export function tryCriticalBottleDrink(state, body, world, cfg, botLog, config = null, liveZombies = null, opts = {}) {
  const { drinkFn = null, onDrank = null } = opts;
  if (!state || !body || !world || body.dead || typeof drinkFn !== 'function') return false;
  const critAt = Number(cfg?.criticalAt ?? config?.needs?.criticalAt ?? 10);
  const wantCrit = body.thirst <= critAt;
  const wantTopUp = Boolean(state.thirstTopUp && body.thirst < THIRST_TOP_UP_TARGET);
  if (!wantCrit && !wantTopUp) { state.thirstTopUp = false; return false; }
  if (!body.hasItem('water_bottle', 1)) { state.thirstTopUp = false; return false; }
  const breakRangeM = Math.max(0.5, Number(config?.brain?.needCommit?.breakAttackRangeM ?? 2.0));
  if (hasZombieWithinRange(body, liveZombies, breakRangeM, state.gameTimeSec)) return false;

  if (state.step !== 'moving') stepAwayFromDoorIfBlocking(body, world, { botIndex: state.botIndex });
  const r = drinkFn(body, world, config);
  if (botLog) botLog.record(world.getTime(), body.id, 'drink', 'self', r);
  if (!r.ok) { state.thirstTopUp = false; return false; }
  state.lastEatDrinkHarvestSec = state.gameTimeSec;
  if (typeof onDrank === 'function') onDrank();
  state.thirstTopUp = Boolean(body.thirst < THIRST_TOP_UP_TARGET && body.hasItem('water_bottle', 1));
  return true;
}

// At any water source (tap, pond, well, sink): drinks until thirst >= 90 and fills up to
// needs.carryWaterBottles (default 2) when bag slots are free (plus refills empty bottles).
export function topUpWaterAtSource(state, body, world, targetId, config, botLog, opts = {}) {
  const {
    plan = 'drink_source', ensureWaterSlot = null, dropExcessEmptyBottles = null,
    drinkFn = null, drinkFromSourceFn = null, fillWaterFn = null, fillAllBottlesFn = null,
  } = opts;
  const vc = resolveValuesConfig(config);
  const carryTarget = getCarryWaterTarget(config);
  const obj = targetId ? world.getObject(targetId) : null;
  if (!obj || !obj.tags?.includes(TAGS.WATER_SOURCE)) return { ok: false, reason: 'not_water_source' };

  if (plan === 'fill_drink') {
    if (typeof ensureWaterSlot === 'function') ensureWaterSlot(body, world, botLog, config);
    const fRes = fillWaterFn(body, world, targetId);
    if (botLog) botLog.record(world.getTime(), body.id, 'fillWater', targetId, fRes);
    if (!fRes.ok) return { ok: false, reason: fRes.reason };
    const dRes = drinkFn(body, world, config);
    if (botLog) botLog.record(world.getTime(), body.id, 'drink', 'self', dRes);
    if (dRes.ok) state.lastEatDrinkHarvestSec = state.gameTimeSec;
  } else {
    const first = drinkFromSourceFn(body, world, targetId, config);
    if (botLog) botLog.record(world.getTime(), body.id, 'drink', targetId, first);
    if (!first.ok) return { ok: false, reason: first.reason };
    state.lastEatDrinkHarvestSec = state.gameTimeSec;
  }

  for (let i = 0; i < 5 && body.thirst < THIRST_TOP_UP_TARGET; i += 1) {
    const sip = drinkFromSourceFn(body, world, targetId, config);
    if (botLog) botLog.record(world.getTime(), body.id, 'drink', targetId, sip);
    if (!sip.ok) break;
    state.lastEatDrinkHarvestSec = state.gameTimeSec;
  }

  const refillCap = Math.max(carryTarget, vc.waterCarryMax);
  if (refillCap > 0 && body.hasItem('empty_bottle', 1)) {
    if (typeof ensureWaterSlot === 'function') ensureWaterSlot(body, world, botLog, config);
    fillAllBottlesFn(body, world, targetId, refillCap, botLog);
  }
  for (let i = 0; i < 6 && body.countItem('water_bottle') < carryTarget && body.canAddItem('water_bottle', 1); i += 1) {
    const addRes = body.addItem('water_bottle', 1);
    if (botLog) botLog.record(world.getTime(), body.id, 'fillWater', targetId, { ok: addRes.ok, reason: addRes.ok ? 'filled_water' : addRes.reason });
    if (!addRes.ok) break;
  }
  if (typeof dropExcessEmptyBottles === 'function') dropExcessEmptyBottles(body, world, config, botLog);
  return { ok: true, reason: 'topped_up_water' };
}

// When thirst <= criticalAt and no water_source/container target was found, route to the nearest
// known water place (Maple House team_stash water, or a remembered building with a sink/water_source
// or high water rep) before falling back to blind exploration. Strictly memory-safe for WC-L2-16.
export function findCriticalKnownWaterTarget(body, world, curTile, isBlacklisted, config, state, indoorsBldgId = null) {
  if (!body?.memory || !world) return null;
  const nowSec = Number(state?.gameTimeSec ?? 0);

  for (const home of (world.objectsWith?.(TAGS.HOME_BASE) || [])) {
    if (!home || !body.memory.knows(home.id)) continue;
    for (const o of (world.objectsWith?.(TAGS.LOOTABLE) || [])) {
      if (o?.props?.buildingId !== home.id || (!o.tags?.includes('team_stash') && o.props?.furnitureType !== 'team_stash')) continue;
      if (!Array.isArray(o.props?.contents) || !o.props.contents.some((c) => c && c.item === 'water_bottle' && c.qty > 0)) continue;
      if (typeof isBlacklisted === 'function' && isBlacklisted(o.id)) continue;
      const ip = getTargetIp(world, o.id, ['search']);
      if (!ip || isGuardedByZombie(body, world, ip, nowSec, config).guarded || !isReachable(world, curTile, ip)) continue;
      if (!body.memory.knows(o.id)) {
        const left = o.props.contents.map((c) => ({ item: c.item, qty: c.qty }));
        body.memory.seed({ id: o.id, kind: o.kind || 'team_stash', x: Number(o.pose?.x) || 0, z: Number(o.pose?.z) || 0, buildingId: home.id, searched: true, contents: left, state: 'has_loot', lootable: true, seenAt: nowSec });
      }
      return { id: o.id, buildingId: home.id, ip, plan: 'search_drink' };
    }
  }

  const waterSourceBldgs = new Set(
    (world.objectsWith?.(TAGS.WATER_SOURCE) || []).map((w) => w?.props?.buildingId).filter(Boolean),
  );
  const cands = [];
  for (const b of body.memory.recall('building', body)) {
    if (!b || b.id === indoorsBldgId) continue;
    if (typeof isBlacklisted === 'function' && isBlacklisted(b.id)) continue;
    const hasSink = waterSourceBldgs.has(b.id);
    const waterRep = Number(b.rep?.water ?? 0);
    if (!hasSink && (b.swept || waterRep <= 0)) continue;
    const bObj = world.getObject(b.id);
    if (!bObj || bObj.props?.locked === true) continue;
    const ip = getTargetIp(world, b.id, ['enter']) || world.getEntranceTile?.(bObj);
    if (!ip || isGuardedByZombie(body, world, ip, nowSec, config).guarded || !isReachable(world, curTile, ip)) continue;
    const dist = Math.hypot((Number(b.x) || 0) - body.x, (Number(b.z) || 0) - body.z);
    cands.push({ id: b.id, ip, hasSink, waterRep, avoided: isAvoided(state, b.id, nowSec), dist });
  }
  cands.sort((a, b) => Number(a.avoided) - Number(b.avoided) || Number(b.hasSink) - Number(a.hasSink) || (a.dist - b.dist));
  return cands.length ? { id: cands[0].id, buildingId: cands[0].id, ip: cands[0].ip, plan: 'food_enter' } : null;
}
