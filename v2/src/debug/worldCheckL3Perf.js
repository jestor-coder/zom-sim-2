// === WORLD_CHECK_L3_PERF ===
// Light performance regression test for v2.L3.20.36 (WC-L3-194):
// Verifies zero-clone read-only world queries, O(1) tagIndex/tileGrid consistency across
// mutations & snapshot round-trips, and (when live in WebGL) batched building draw/shadow budgets.
// Pure (NO Three.js, NO DOM, NO window).

import { createRng } from '../core/rng.js';
import { createEventBus } from '../core/events.js';
import { createGameClock } from '../clock/gameClock.js';
import { createWorld, parseMap, TAGS } from '../world/worldIndex.js';

export function checkL3PerfSavings(world, options = {}) {
  const homes = world.objectsWith(TAGS.HOME_BASE);
  const sample = homes[0] || world.objectsWith(TAGS.BUILDING)[0];
  if (!sample) return { pass: false, details: 'missing building sample' };

  // 1. Zero-clone read-only references (eliminates per-frame cloneDeep & GC churn)
  const g1 = world.getObject(sample.id);
  const g2 = world.getObject(sample.id);
  const sameObjRef = g1 === g2 && g1 !== null;

  const at1 = world.objectAt(sample.tx, sample.tz);
  const at2 = world.objectAt(sample.tx, sample.tz);
  const sameTileBucket = at1 === at2 && at1.includes(g1);

  const b1 = world.objectsWith(TAGS.BUILDING);
  const b2 = world.objectsWith(TAGS.BUILDING);
  const tagIdxLiveRef = b1 !== b2 && b1.includes(g1) && b2.includes(g1);

  const t1 = world.getTerrainGrid();
  const t2 = world.getTerrainGrid();
  const sameTerrainRef = t1 === t2;

  // 2. Sandbox mutation & snapshot deep-equal consistency for tagIndex / tileGrid
  let indexSyncOk = true;
  if (options.rawMap) {
    const events = createEventBus();
    const clock = createGameClock(options.config?.time || {}, { events });
    const rng = createRng(Number(options.seed) || 1337);
    const sb = createWorld(parseMap(options.rawMap), {
      config: options.config, lootTables: options.lootTables, clock, rng, events,
    });
    const snapBefore = JSON.stringify(sb.getSnapshot());
    const door = sb.objectsWith(TAGS.ENTRANCE).find((o) => o.kind === 'door');
    if (door) {
      sb.setTag(door.id, 'perf_test_tag', true, { silent: true });
      const hasAdded = sb.objectsWith('perf_test_tag').some((o) => o.id === door.id);
      sb.setTag(door.id, 'perf_test_tag', false, { silent: true });
      const hasRemoved = !sb.objectsWith('perf_test_tag').some((o) => o.id === door.id);
      sb.loadSnapshot(JSON.parse(snapBefore), { silent: true });
      const snapAfter = JSON.stringify(sb.getSnapshot());
      indexSyncOk = hasAdded && hasRemoved && snapAfter === snapBefore;
    }
  }

  // 3. Live WebGL building batching & static matrix freeze budget (when running in game)
  const probe = options.perfProbe || null;
  let liveOk = true;
  let liveText = 'headless (live building batch check runs in game)';
  if (probe) {
    const drawsOk = Number(probe.buildingDrawObjects) > 0 && Number(probe.buildingDrawObjects) <= 120;
    const shadowOk = Number(probe.buildingShadowMeshes) <= 120;
    const frozenOk = Boolean(probe.staticFrozen);
    liveOk = drawsOk && shadowOk && frozenOk;
    liveText = `bldgDraws=${probe.buildingDrawObjects}<=120 shadowMeshes=${probe.buildingShadowMeshes}<=120 singleInst=${probe.singleInstanceBuildingMeshes} frozen=${frozenOk}`;
  }

  const pass = sameObjRef && sameTileBucket && tagIdxLiveRef && sameTerrainRef && indexSyncOk && liveOk;
  return {
    pass,
    details: pass
      ? `zero-clone queries + tag/tile indexes OK; ${liveText}`
      : `objRef=${sameObjRef} tileRef=${sameTileBucket} tagRef=${tagIdxLiveRef} terrainRef=${sameTerrainRef} idxSync=${indexSyncOk} ${liveText}`,
  };
}

export function runL3PerfChecks(world, results, runCheck, options = {}) {
  results.push(runCheck(
    'WC-L3-194',
    'L3: perf — zero-clone queries, O(1) indexes & batched buildings (<=120 draws/shadows)',
    () => checkL3PerfSavings(world, options)
  ));
}
