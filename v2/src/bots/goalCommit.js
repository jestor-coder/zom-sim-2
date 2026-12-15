// === GOAL_COMMIT ===
// Single shared commitment gate for survivor goals (used by needsBrain.js and goalLadder.js).
// Holds an active goal for at least brain.ladder.commitMinTicks brain ticks (and lets active
// moving T4 survival errands finish their walk), allowing interruption ONLY for real danger
// (fresh visible/heard zombie within commitInterruptM or a bite) or a critical need (T2).
// Zero Three.js, zero DOM, zero window.

import { findNearestThreatZombie, getRecentZombieDanger } from './targetFinders.js';

export function getHeldTicks(state) {
  if (!state || !Number.isFinite(state.goalStartTick)) return Infinity;
  return Math.max(0, (Number(state.tickCount) || 0) - Number(state.goalStartTick));
}

export function isGoalPathUsingDoor(body, doorObj) {
  if (!body || !doorObj || !Array.isArray(body.path) || !body.path.length) return false;
  const start = Math.max(0, Math.floor(Number(body.pathIndex) || 0));
  const inT = doorObj.props?.insideTile;
  const outT = doorObj.props?.outsideTile;
  for (let i = start; i < body.path.length; i += 1) {
    const wp = body.path[i];
    if (!wp) continue;
    if (wp.tx === doorObj.tx && wp.tz === doorObj.tz) return true;
    if (inT && wp.tx === inT.tx && wp.tz === inT.tz) return true;
    if (outT && wp.tx === outT.tx && wp.tz === outT.tz) return true;
  }
  return false;
}

export function isCommitted(state, body, ctx, cfg) {
  if (!state || !state.goal || state.step === 'idle') return false;
  const minTicks = Math.max(1, Math.floor(Number(cfg?.ladder?.commitMinTicks ?? 10)));
  if (Number.isFinite(state.goalStartTick) && getHeldTicks(state) < minTicks) return true;
  // Moving T4 survival errands stay committed until arrival/block so night shelter never yanks them mid-walk
  const g = state.goal;
  if (g.tier === 4 && state.step === 'moving' && getHeldTicks(state) < 400 && Array.isArray(body?.path) && body.path.length > 0 && // 400 ticks = ~2 game hours cap
      (g.name === 'drinkWater' || g.name === 'eatFood' || g.name === 'heal')) {
    return true;
  }
  return false;
}

function hasInterruptDanger(body, world, ctx, cfg) {
  if (ctx?.justBitten || ctx?.beingBitten) return true;
  if (!body) return false;
  const lc = cfg?.ladder || {};
  const interruptM = Math.max(2, Number(lc.commitInterruptM ?? 12));
  const freshSec = Math.max(5, Number(lc.threatFreshSec ?? 300));
  const nowSec = Number.isFinite(ctx?.gameTimeSec) ? ctx.gameTimeSec : 0;
  const indoorsClosed = Boolean(ctx?.indoorsClosed);

  if (indoorsClosed) {
    const nearZ = findNearestThreatZombie(body, interruptM, nowSec, freshSec);
    if (nearZ && (nearZ.dist <= cfg.escapeDoorThreatM || (typeof world?.hasLineOfSight === 'function' && world.hasLineOfSight({ x: body.x, z: body.z }, { x: nearZ.x, z: nearZ.z })))) {
      return true;
    }
    return getRecentZombieDanger(body, Math.min(interruptM, cfg.escapeDoorThreatM), nowSec, freshSec).detected;
  }

  const nearZ = findNearestThreatZombie(body, interruptM, nowSec, freshSec);
  if (nearZ && (nearZ.dist <= 3.5 || typeof world?.hasLineOfSight !== 'function' || world.hasLineOfSight({ x: body.x, z: body.z }, { x: nearZ.x, z: nearZ.z }))) {
    return true;
  }
  return getRecentZombieDanger(body, interruptM, nowSec, freshSec).detected;
}

export function canInterrupt(currentGoal, pickedGoal, ctx, cfg) {
  if (!currentGoal || !pickedGoal) return true;
  const curTier = Number.isFinite(currentGoal.tier) ? currentGoal.tier : 5;
  const pickedTier = Number.isFinite(pickedGoal.tier) ? pickedGoal.tier : 5;

  // (c) Critical need (T2) always interrupts
  if (pickedTier === 2) return true;

  // (a)/(b) Real danger (T1) — fresh visible/heard zombie within commitInterruptM or bite
  if (pickedTier === 1) {
    const danger = hasInterruptDanger(ctx?.body, ctx?.world, ctx, cfg);
    if (!danger) return false;
    if (curTier > 1) return true;
    // Within T1: allow switching into fight, indoor escape, or flee<->hide (governed by fleeHideHoldSec)
    if (pickedGoal.name === 'fight' && currentGoal.name !== 'fight') return true;
    if ((pickedGoal.plan === 'flee_escape_door' || pickedGoal.plan === 'flee_escape_window') && currentGoal.plan !== pickedGoal.plan) return true;
    if ((currentGoal.name === 'flee' && pickedGoal.name === 'hide') || (currentGoal.name === 'hide' && pickedGoal.name === 'flee')) return true;
    return false;
  }

  return false;
}
