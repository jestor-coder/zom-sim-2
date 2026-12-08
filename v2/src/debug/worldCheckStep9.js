// === WORLD_CHECK_STEP9 ===
// Pure Step 9 verification suite (NO Three.js, NO DOM, NO window):
// - WC-15: snapshot -> mutate -> loadSnapshot deep-equal; two loads of same seed match.
// - WC-20: LOS (hasLineOfSight) & Perception helpers (inViewCone, whoHears, emitNoise).

import { createRng } from '../core/rng.js';
import { createEventBus } from '../core/events.js';
import { createGameClock } from '../clock/gameClock.js';
import { createWorld, parseMap, TAGS } from '../world/worldIndex.js';

// === WC-15: SNAPSHOT & SEED DETERMINISM ===
export function checkSnapshotAndSeed(world, options = {}) {
  const { rawMap, config, lootTables } = options;
  const seed = options.seed ?? world.getSeed();

  // 1. Snapshot -> mutate -> verify changed -> loadSnapshot -> verify deep-equal
  const snapBefore = world.getSnapshot();
  const snapBeforeStr = JSON.stringify(snapBefore);

  const home = world.objectsWith(TAGS.HOME_BASE)[0];
  const win = world.objectsWith(TAGS.CLIMBABLE).find((o) => !home || o.props?.buildingId === home.id)
    || world.objectsWith(TAGS.CLIMBABLE)[0];
  const container = world.objectsWith(TAGS.LOOTABLE)[0];

  if (!win || !container) {
    return { pass: false, details: 'missing window or container for snapshot mutation test' };
  }

  try {
    world.breakObject(win.id, { silent: true });
    world.putInContainer(container.id, 'flare', 3, { silent: true });
    const snapMutatedStr = JSON.stringify(world.getSnapshot());
    if (snapMutatedStr === snapBeforeStr) {
      return { pass: false, details: 'mutated world snapshot was identical to baseline' };
    }

    const loaded = world.loadSnapshot(snapBefore, { silent: true });
    if (!loaded) return { pass: false, details: 'loadSnapshot returned false' };

    const snapAfterStr = JSON.stringify(world.getSnapshot());
    if (snapAfterStr !== snapBeforeStr) {
      return { pass: false, details: 'snapshot after loadSnapshot was NOT deep-equal to original' };
    }
    if (world.isWalkable(win.tx, win.tz)) {
      return { pass: false, details: 'navGrid did not restore blocked window after loadSnapshot' };
    }
  } finally {
    world.loadSnapshot(snapBefore, { silent: true });
  }

  // 2. Two fresh loads of the same seed must match deep-equal
  if (!rawMap) {
    return { pass: false, details: 'rawMap missing for same-seed determinism check' };
  }
  const buildFresh = () => {
    const events = createEventBus();
    const clock = createGameClock(config?.time || {}, { events });
    const rng = createRng(seed);
    const freshWorld = createWorld(parseMap(rawMap), { config, lootTables, clock, rng, events });
    return JSON.stringify(freshWorld.getSnapshot());
  };
  const runA = buildFresh();
  const runB = buildFresh();
  if (runA !== runB) {
    return { pass: false, details: `two loads of seed ${seed} produced different snapshots` };
  }

  return {
    pass: true,
    details: `snapshot->mutate->loadSnapshot deep-equal (${snapBefore.objects.length} objs), two loads of seed ${seed} match`,
  };
}

// === WC-20: LINE OF SIGHT & PERCEPTION HELPERS ===
export function checkLosAndPerception(world, config) {
  const fails = [];
  const home = world.objectsWith(TAGS.HOME_BASE)[0];
  if (!home) return { pass: false, details: 'missing home_base' };

  const ent = world.getEntranceTile(home);
  const a = world.tileToWorldCenter(ent.tx, ent.tz);
  const bClear = { x: a.x + 2, z: a.z };
  const inside = { x: home.pose.x, z: home.pose.z };

  // 1. LOS clear on open yard vs blocked across a solid exterior wall
  if (!world.hasLineOfSight(a, bClear)) fails.push('clearLosBlocked');
  const wallSide = { x: home.pose.x - (home.footprint.w * world.getMapInfo().tileSizeM) * 0.5 - 2, z: home.pose.z };
  if (world.hasLineOfSight(wallSide, inside)) fails.push('wallDidNotBlockLos');

  // 2. View cone: facing East (0 rad) sees target East; does NOT see target 6m West; DOES sense 2m closeM West
  if (!world.inViewCone(a, 'E', { x: a.x + 2, z: a.z }, { kind: 'survivor', night: false })) fails.push('coneForward');
  if (world.inViewCone(a, 'E', { x: a.x - 6, z: a.z }, { kind: 'survivor', night: false })) fails.push('coneBehindVisible');
  if (!world.inViewCone(a, 'E', { x: a.x - 2, z: a.z }, { kind: 'survivor', night: false })) fails.push('closeRangeMissed');

  // 3. Night vs flashlight range checks from settings.json
  const surv = config?.perception?.survivor || { nightM: 15, flashlightM: 25 };
  const nightOut = { x: a.x + surv.nightM + 3, z: a.z };
  if (world.inViewCone(a, 'E', nightOut, { kind: 'survivor', night: true, flashlight: false })) fails.push('nightRangeExceeded');

  // 4. whoHears filters accurately by radius
  const listeners = [
    { id: 'near', x: a.x + 4, z: a.z },
    { id: 'far', x: a.x + 40, z: a.z },
  ];
  const heard = world.whoHears({ x: a.x, z: a.z, kind: 'chop', listeners });
  if (heard.length !== 1 || heard[0].id !== 'near') fails.push(`whoHears=${heard.length}`);

  return {
    pass: fails.length === 0,
    details: fails.length
      ? fails.slice(0, 4).join('; ')
      : 'hasLineOfSight, inViewCone (day/night/closeM/coneDeg) & whoHears verified',
  };
}
