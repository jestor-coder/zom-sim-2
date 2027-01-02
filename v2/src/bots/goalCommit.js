// === GOAL_COMMIT ===
// Single shared commitment gate for T2-T5 goals (N5):
// - A started T2-T5 goal holds for brain.ladder.commitMinTicks (10) ticks.
// - A running need errand (T2/T4 drink/eat/heal walk) finishes before T3 (capped at 400 ticks).
// - Only T1 (decided by dangerModel.js) or T2 critical may break a committed goal.
// - T1 never uses this gate: hide_close -> hide_barricade -> hide_wait and escape exits step freely.
// Zero Three.js, zero DOM, zero window.

import { isAvoided } from './avoidList.js';

export const NEED_ERRAND_MAX_TICKS = 400;

export function getHeldTicks(state) {
  if (!state || !Number.isFinite(state.goalStartTick)) return Infinity;
  return Math.max(0, (Number(state.tickCount) || 0) - Number(state.goalStartTick));
}

export function isRunningNeedErrand(state, body) {
  if (!state || !state.goal || state.step !== 'moving') return false;
  const g = state.goal;
  if (g.tier !== 2 && g.tier !== 4) return false;
  if (g.name !== 'drinkWater' && g.name !== 'eatFood' && g.name !== 'heal' && g.name !== 'cureInfection') return false;
  if (getHeldTicks(state) >= NEED_ERRAND_MAX_TICKS) return false;
  return Array.isArray(body?.path) && body.path.length > 0;
}

export function isCommitted(state, body, cfg) {
  if (!state || !state.goal || state.step === 'idle') return false;
  if (state.goal.tier === 1) return false;
  const minTicks = Math.max(1, Math.floor(Number(cfg?.ladder?.commitMinTicks ?? 10)));
  if (Number.isFinite(state.goalStartTick) && getHeldTicks(state) < minTicks) return true;
  return isRunningNeedErrand(state, body);
}

export function canInterrupt(currentGoal, pickedGoal) {
  if (!currentGoal || !pickedGoal) return true;
  const curTier = Number.isFinite(currentGoal.tier) ? currentGoal.tier : 5;
  const pickedTier = Number.isFinite(pickedGoal.tier) ? pickedGoal.tier : 5;
  if (curTier === 1) return true;
  return pickedTier === 1 || pickedTier === 2;
}


// === L3.20.19: FOOD/WATER SPOT LOCK (replaces the L3.20.18 goal-level hold) ===
// Once a bot starts a walk to a spot (building, container or tile) for eat or drink (T2 or T4), it keeps that exact spot
// until the walk ends (arrival, failure, need met). During the walk no pick for the SAME need may switch it to another spot.
// A different need (e.g. eat carried food while walking for water), danger (T1) and other goals may still interrupt.
export function shouldKeepCriticalNeedTarget(state, body, world, picked, curTile) {
  const g = state?.goal;
  if (!g || state.step !== 'moving' || !picked) return false;
  if (g.name !== 'eatFood' && g.name !== 'drinkWater') return false;
  if (g.tier !== 2 && g.tier !== 4) return false;
  if (!g.targetId && !g.ip) return false;
  if (Number(picked.tier) === 1 || picked.name !== g.name) return false;
  if (g.name === 'eatFood' ? body.hasItem('food', 1) : body.hasItem('water_bottle', 1)) return false; // already carrying it: let it eat/drink
  const sameSpot = g.targetId ? picked.targetId === g.targetId : Boolean(picked.ip && g.ip && picked.ip.tx === g.ip.tx && picked.ip.tz === g.ip.tz);
  if (sameSpot) return false;
  if (g.targetId && !world.getObject(g.targetId)) return false;
  return true;
}

// === L3.20.19: SPOT LOCK SURVIVES A MID-TRIP CLEAR ===
// The chosen food/water spot stays on the bot after the goal is cleared, until the bot arrives, the spot is empty, or the need is met.
// A new goal for the same need then goes back to that spot instead of picking a different one.
const EMPTY_SPOT_SEC = 6 * 3600;
function needLocks(state) { return (state.needSpotLocks ||= {}); }
export function getNeedSpotLock(state, name) {
  if (!state || !name) return null;
  return state.needSpotLocks?.[name] || (state.needSpotLock?.name === name ? state.needSpotLock : null);
}
export function noteNeedSpotStart(state, goal) {
  if (!state || !goal || (goal.name !== 'eatFood' && goal.name !== 'drinkWater')) return;
  if (goal.plan === 'eat' || goal.plan === 'drink' || (!goal.ip && !goal.targetId)) return;
  // L3.20.19: one lock per need, and it follows the spot this walk actually starts
  needLocks(state)[goal.name] = { name: goal.name, targetId: goal.targetId || null, ip: goal.ip ? { tx: goal.ip.tx, tz: goal.ip.tz } : null, goal: { ...goal, ip: goal.ip ? { tx: goal.ip.tx, tz: goal.ip.tz } : null } };
  state.needSpotLock = needLocks(state)[goal.name];
}
export function releaseNeedSpot(state, name = null) {
  if (!state) return;
  if (!name) { state.needSpotLocks = {}; state.needSpotLock = null; return; }
  if (state.needSpotLocks) delete state.needSpotLocks[name];
  if (state.needSpotLock?.name === name) state.needSpotLock = null;
}
export function rememberEmptyNeedSpot(state, name, targetId, ip, nowSec) {
  if (!state) return;
  releaseNeedSpot(state, name);
  const tiles = (state.emptyNeedTiles ||= {});
  const id = targetId ? String(targetId) : '';
  const building = /^(army_watchtower|army_barracks|army_armoury|st_jude_hospital|hardware_store|town_hall|police_station|pharmacy|diner|house_[1-8]|grocery|cafe|gas_station|pineview_motel|auto_garage|warehouse|church|maple_house)$/.test(id); // not water sources, gardens or containers
  const until = building ? Number.POSITIVE_INFINITY : Number(nowSec || 0) + EMPTY_SPOT_SEC; // L3.20.19: cleared buildings do not restock; gardens regrow
  if (targetId) tiles[`${name}:id:${targetId}`] = until;
  if (ip && Number.isFinite(ip.tx)) tiles[`${name}:tile:${ip.tx},${ip.tz}`] = building ? Number.POSITIVE_INFINITY : Number(nowSec || 0) + EMPTY_SPOT_SEC;
}
export function isEmptyNeedSpot(state, name, targetId, ip, nowSec) {
  const tiles = state?.emptyNeedTiles;
  if (!tiles) return false;
  const now = Number(nowSec || 0);
  if (targetId && Number(tiles[`${name}:id:${targetId}`] || 0) > now) return true;
  if (ip && Number.isFinite(ip.tx) && Number(tiles[`${name}:tile:${ip.tx},${ip.tz}`] || 0) > now) return true;
  return false;
}
export function lockedNeedSpotGoal(state, body, world, picked) {
  const lock = picked ? getNeedSpotLock(state, picked.name) : null;
  if (!lock || !picked || picked.name !== lock.name) return null;
  if (state.sweep || state.goal?.name === 'lookAround') return null; // L3.20.19: let an active building search finish
  if (Number(picked.tier) === 1) return null;
  if (picked.plan === 'eat' || picked.plan === 'drink') return null;
  if (lock.name === 'eatFood' ? body.hasItem('food', 1) : body.hasItem('water_bottle', 1)) { releaseNeedSpot(state, lock.name); return null; }
  const same = lock.targetId ? picked.targetId === lock.targetId : Boolean(picked.ip && lock.ip && picked.ip.tx === lock.ip.tx && picked.ip.tz === lock.ip.tz);
  if (same) return null;
  if (lock.targetId && !world.getObject(lock.targetId)) { releaseNeedSpot(state, lock.name); return null; }
  if (lock.targetId && body.memory && !body.memory.knows(lock.targetId)) { releaseNeedSpot(state, lock.name); return null; } // forgotten spot cannot be walked to
  if (isEmptyNeedSpot(state, lock.name, lock.targetId, lock.ip, state.gameTimeSec)) { releaseNeedSpot(state, lock.name); return null; }
  if ((state.projects?.planSource === 'ai' || state.aiCommitment) && ((lock.targetId && isAvoided(state, lock.targetId, state.gameTimeSec)) || (lock.goal?.buildingId && isAvoided(state, lock.goal.buildingId, state.gameTimeSec)))) { releaseNeedSpot(state, lock.name); return null; }
  return { ...lock.goal, tier: picked.tier ?? lock.goal.tier, score: picked.score ?? lock.goal.score, needVal: picked.needVal ?? lock.goal.needVal, need: picked.need ?? lock.goal.need };
}
