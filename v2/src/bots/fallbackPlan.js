// === FALLBACK_PLAN ===
// Single BACKUP project order (KEEP 12) plus its 3 written rules (N3 / A4 / L11 / P26 / P28),
// used when AI is off, failed, or its plan is finished. Zero Three.js, zero DOM, zero window.

export const FALLBACK_PLAN = Object.freeze([
  'localWeapon',
  'secureHome',
  'foodStock',
  'waterStock',
  'gardenUpkeep',
]);

export const BACKUP_HOME_PROJECTS = Object.freeze(new Set(['secureHome', 'gardenUpkeep']));
export const BACKUP_LOOT_PROJECTS = Object.freeze(new Set(['localWeapon', 'foodStock', 'gearUpgrade', 'explore']));
const INDOOR_PLANS = new Set(['home_barricade_window', 'home_barricade_door', 'home_scan_windows', 'look_around_scan', 'look_around', 'shelter_wait']);

// Rule (a)/(b) clock: 18:00 (shelterHour - shelterLeadHours) through night until dawn (06:00)
export function isBackupEvening(world, config = null) {
  const t = world?.getTime?.();
  if (!t) return false;
  const lc = config?.brain?.ladder || {};
  const shelterHour = Number(lc.shelterHour ?? 19);
  const leadHours = Number(lc.shelterLeadHours ?? 1);
  const dawn = Number(config?.time?.dawn ?? 6);
  const hourFloat = Number.isFinite(t.hourFloat) ? t.hourFloat : (Number(t.hour ?? 8) + Number(t.minute ?? 0) / 60);
  return Boolean(t.isNight || hourFloat >= Math.max(0, shelterHour - leadHours) || hourFloat < dawn);
}

// Rule (a) & (b): from 18:00 on fallback, block new loot trips and allow only home projects
export function isBackupProjectAllowed(projectId, { evening = false } = {}) {
  if (!evening) return true;
  if (BACKUP_LOOT_PROJECTS.has(projectId)) return false;
  return BACKUP_HOME_PROJECTS.has(projectId);
}

// Rule (c) / N1: while the danger clock runs, no outdoor plan step may start
export function isOutdoorPlanStep(step) {
  if (!step || !step.plan) return false;
  return !INDOOR_PLANS.has(step.plan);
}

export function isStepBlockedByDangerClock(step, dangerClockRunning) {
  return Boolean(dangerClockRunning && isOutdoorPlanStep(step));
}

// Rule (a): from 18:00 on fallback, if outdoors, head home
export function buildBackupEveningHomeGoal(body, world, curTile, state, config, { findRestTarget, isReachable }) {
  if (!body || !world || !curTile) return null;
  const sh = findRestTarget(body, world, curTile, null, state, config);
  if (!sh || !sh.ip || !isReachable(world, curTile, sh.ip)) return null;
  const hourNow = Math.round(Number(world.getTime?.()?.hourFloat ?? 18));
  return {
    tier: 5,
    name: 'shelter',
    score: 50,
    need: 'evening',
    needVal: hourNow,
    targetId: sh.id,
    doorId: sh.doorId,
    ip: sh.ip,
    plan: 'enter_shelter',
    projectId: 'secureHome',
  };
}
