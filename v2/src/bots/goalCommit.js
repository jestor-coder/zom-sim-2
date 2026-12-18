// === GOAL_COMMIT ===
// Single shared commitment gate for T2-T5 goals (N5):
// - A started T2-T5 goal holds for brain.ladder.commitMinTicks (10) ticks.
// - A running need errand (T2/T4 drink/eat/heal walk) finishes before T3 (capped at 400 ticks).
// - Only T1 (decided by dangerModel.js) or T2 critical may break a committed goal.
// - T1 never uses this gate: hide_close -> hide_barricade -> hide_wait and escape exits step freely.
// Zero Three.js, zero DOM, zero window.

export const NEED_ERRAND_MAX_TICKS = 400;
export const NEED_ERRAND_MAX_GAME_SEC = 1800;

export function getHeldTicks(state) {
  if (!state || !Number.isFinite(state.goalStartTick)) return Infinity;
  return Math.max(0, (Number(state.tickCount) || 0) - Number(state.goalStartTick));
}

export function getHeldGameSec(state) {
  if (!state || !Number.isFinite(state.goalStartGameSec)) return null;
  return Math.max(0, (Number(state.gameTimeSec) || 0) - Number(state.goalStartGameSec));
}

export function isRunningNeedErrand(state, body) {
  if (!state || !state.goal || state.step !== 'moving') return false;
  const g = state.goal;
  if (g.tier !== 2 && g.tier !== 4) return false;
  if (g.name !== 'drinkWater' && g.name !== 'eatFood' && g.name !== 'heal' && g.name !== 'cureInfection') return false;
  const heldSec = getHeldGameSec(state);
  if (heldSec !== null ? heldSec >= NEED_ERRAND_MAX_GAME_SEC : getHeldTicks(state) >= NEED_ERRAND_MAX_TICKS) return false;
  return Array.isArray(body?.path) && body.path.length > 0;
}

export function isCommitted(state, body, cfg) {
  if (!state || !state.goal || state.step === 'idle') return false;
  if (state.goal.tier === 1) return false;
  const minTicks = Math.max(1, Math.floor(Number(cfg?.ladder?.commitMinTicks ?? 10)));
  const heldSec = getHeldGameSec(state);
  if (heldSec !== null) { if (heldSec < minTicks * 12) return true; }
  else if (Number.isFinite(state.goalStartTick) && getHeldTicks(state) < minTicks) return true;
  return isRunningNeedErrand(state, body);
}

export function canInterrupt(currentGoal, pickedGoal) {
  if (!currentGoal || !pickedGoal) return true;
  const curTier = Number.isFinite(currentGoal.tier) ? currentGoal.tier : 5;
  const pickedTier = Number.isFinite(pickedGoal.tier) ? pickedGoal.tier : 5;
  if (curTier === 1) return true;
  return pickedTier === 1 || pickedTier === 2;
}
