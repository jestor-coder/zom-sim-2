// === GOAL_COMMIT ===
// Single shared commitment gate for T2-T5 goals (N5):
// - A started T2-T5 goal holds for brain.ladder.commitMinTicks (10) ticks.
// - A running need errand (T2/T4 drink/eat/heal walk) finishes before T3 (capped at 400 ticks).
// - Only T1 (decided by dangerModel.js) or T2 critical may break a committed goal.
// - T1 never uses this gate: hide_close -> hide_barricade -> hide_wait and escape exits step freely.
// Zero Three.js, zero DOM, zero window.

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


// === L3.20.18: STABLE CRITICAL EAT/DRINK WALK ===
// While a critical (T2) eat/drink walk is moving and its target is still valid (exists, not known empty/avoided, reachable),
// keep that target instead of switching to another T2 target. Danger (T1), an invalid target, arrival or failure still release it.
export function shouldKeepCriticalNeedTarget(state, body, world, picked, curTile) {
  const g = state?.goal;
  if (!g || g.tier !== 2 || state.step !== 'moving' || !g.targetId || !picked) return false;
  if (g.name !== 'eatFood' && g.name !== 'drinkWater') return false;
  if (Number(picked.tier) === 1 || picked.targetId === g.targetId) return false;
  if (g.name === 'eatFood' ? body.hasItem('food', 1) : body.hasItem('water_bottle', 1)) return false;
  if (picked.fromAiCommitment && picked.aiNamedBuilding) {
    const cur = world.getObject(g.targetId);
    const curBldg = cur ? (cur.kind === 'building' ? cur.id : cur.props?.buildingId || null) : null;
    if (curBldg !== picked.aiNamedBuilding) return false; // the AI named a different building
  }
  const obj = world.getObject(g.targetId);
  if (!obj || obj.props?.locked === true) return false;
  const al = state.avoidList?.entries?.[String(g.targetId)];
  if (al && Number(state.gameTimeSec || 0) < Number(al.until || 0)) return false;
  const e = body.memory?.recall ? body.memory.recall(null, body).find((m) => m.id === g.targetId) : null;
  if (e && (e.state === 'empty' || e.state === 'broken' || (g.name === 'eatFood' && e.state === 'nofood'))) return false;
  if (!g.ip || !world.isWalkable(g.ip.tx, g.ip.tz)) return false;
  if (curTile && !(curTile.tx === g.ip.tx && curTile.tz === g.ip.tz)) { const path = world.findPath(curTile, g.ip); if (!path || !path.length) return false; }
  return true;
}
