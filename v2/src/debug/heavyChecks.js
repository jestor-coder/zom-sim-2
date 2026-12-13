// === HEAVY_CHECKS ===
// Registry and on-demand runners for heavy World Checks (> ~1s on phones).
// Startup skips these so phones never hang; the debug panel's "Run heavy checks" runs them.
// Zero Three.js, zero DOM, zero window.

import { runSafe } from './worldCheckHelpers.js';
import { checkL2MemoryOnlyTargets, checkL2ThreeDaySurvival } from './worldCheckL2Step3.js';
import { checkL2OneDayWithZombies } from './worldCheckL2Step4.js';
import { checkL2TwoDayCombatRun, checkL2FollowCamIndoors } from './worldCheckL2Step5.js';
import { checkL2ThirtyDayHeadless } from './worldCheckL2Step6.js';
import { checkL3OneDayMockAiRun } from './worldCheckL3Step2Heavy.js';
import { checkL3MultiDayWeaponsRun } from './worldCheckL3Step3Heavy.js';
import { checkL3ValueMultiDayRun } from './worldCheckL3ValueHeavy.js';
import { checkL3Fix3FiveDayRun } from './worldCheckL3Fix3Heavy.js';
import { checkL3LadderThreeDaySwitches } from './worldCheckL3LadderHeavy.js';
import { checkL3GardenTwentyDaySurvival } from './worldCheckL3GardenHeavy.js';
import { checkL3BrainFiveDayBase, checkL3BrainTenDayWaves } from './worldCheckL3BrainHeavy.js';

export const HEAVY_CHECK_IDS = Object.freeze([
  'WC-L2-16',
  'WC-L2-17',
  'WC-L2-24',
  'WC-L2-32',
  'WC-L2-33',
  'WC-L2-41',
  'WC-L3-18',
  'WC-L3-25',
  'WC-L3-33',
  'WC-L3-42',
  'WC-L3-50',
  'WC-L3-55',
  'WC-L3-62',
  'WC-L3-63',
]);

const HEAVY_CHECK_SET = new Set(HEAVY_CHECK_IDS);

export const HEAVY_SKIP_REASON = 'skipped (heavy, tap Run heavy checks)';

export function isHeavyCheck(id) {
  return HEAVY_CHECK_SET.has(String(id || ''));
}

export function makeSkippedHeavyResult(id, title) {
  return {
    id,
    title,
    pass: true,
    skipped: true,
    heavy: true,
    details: HEAVY_SKIP_REASON,
  };
}

function buildHeavySpecs(world, options) {
  return [
    { id: 'WC-L2-16', title: 'L2: brain never targets unremembered object id (1 game day)', fn: () => checkL2MemoryOnlyTargets(options) },
    { id: 'WC-L2-17', title: 'L2: 3 game days headless (4 bots): no starve/stuck/retry loops', fn: () => checkL2ThreeDaySurvival(options) },
    { id: 'WC-L2-24', title: 'L2: 1d headless 4b+6z walkable, no NaN, no stuck CHASE, snap OK', fn: () => checkL2OneDayWithZombies(options) },
    { id: 'WC-L2-32', title: 'L2: 2d headless 4b+6z kill, ammo>=0, walkable, snap OK', fn: () => checkL2TwoDayCombatRun(options) },
    { id: 'WC-L2-33', title: 'L2: follow cam indoors stays in building & clear of walls (200f)', fn: () => checkL2FollowCamIndoors(world, options.config) },
    { id: 'WC-L2-41', title: 'L2: 30-day headless run (no NaN, walkable, snap, summary)', fn: () => checkL2ThirtyDayHeadless(options) },
    { id: 'WC-L3-18', title: 'L3: 1d headless mock-AI run within caps & <= base+1 anomalies', fn: () => checkL3OneDayMockAiRun(options) },
    { id: 'WC-L3-25', title: 'L3: 2d headless run arms >=1 bot via looting w/ clean anomalies', fn: () => checkL3MultiDayWeaponsRun(options) },
    { id: 'WC-L3-33', title: 'L3: 5d headless run (AI off) visits police_station, 0 unneeded starve deaths', fn: () => checkL3ValueMultiDayRun(options) },
    { id: 'WC-L3-42', title: 'L3: 5d headless run (4 bots, seed 1337, AI off): >=1 alive, 0 rest-under-attack deaths', fn: () => checkL3Fix3FiveDayRun(options) },
    { id: 'WC-L3-50', title: 'L3: 3d headless run (seed 1337, AI off): <=6 tier switches/hr & 0 stale T1 holds', fn: () => checkL3LadderThreeDaySwitches(options) },
    { id: 'WC-L3-55', title: 'L3: 20d headless run (seed 1337, 4 bots, AI off): 0 starve/thirst deaths & <=6h hunger=0', fn: () => checkL3GardenTwentyDaySurvival(options) },
    { id: 'WC-L3-62', title: 'L3: 5d headless (seed 1337, waves ON, AI off): safe room barricaded & >=80% fenced', fn: () => checkL3BrainFiveDayBase(options) },
    { id: 'WC-L3-63', title: 'L3: 10d headless (seed 1337, waves ON, AI off): 0 starve/thirst deaths & <=6 sw/hr', fn: () => checkL3BrainTenDayWaves(options) },
  ];
}

export function runSingleHeavyCheck(id, world, options = {}) {
  const spec = buildHeavySpecs(world, options).find((s) => s.id === id);
  if (!spec) return null;
  return { ...runSafe(spec.id, spec.title, spec.fn), heavy: true, skipped: false };
}

export function runHeavyWorldChecks(world, options = {}) {
  return buildHeavySpecs(world, options).map((s) => ({ ...runSafe(s.id, s.title, s.fn), heavy: true, skipped: false }));
}

export async function runHeavyChecksMerged(report, world, options = {}) {
  const nextResults = (report?.results || []).map((r) => ({ ...r }));
  for (const id of HEAVY_CHECK_IDS) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    const fresh = runSingleHeavyCheck(id, world, options);
    if (!fresh) continue;
    const idx = nextResults.findIndex((r) => r.id === id);
    if (idx >= 0) nextResults[idx] = fresh;
    else nextResults.push(fresh);
  }
  const allPass = nextResults.every((r) => r.pass);
  return { ...report, results: nextResults, allPass, summary: allPass ? 'ALL PASS' : 'FAIL' };
}
