// === WORLD_CHECK_L2_STEP6B ===
// Pure Layer 2 Step 6b light startup checks (NO Three.js, NO DOM, NO window):
// - WC-L2-42: blocked fence gap throughTile -> <= 4 CHASE<->ENTER_OPENING switches in 30s, ends WANDER/LOSE_TARGET.
// - WC-L2-43: full perimeter built w/ gates -> survivor paths in/out via gate; zombie outside cannot path in.
// - WC-L2-44: anomalyDetector reports STATE_LOOP for 25 CHASE/ENTER_OPENING switches in 60s.

import { createRng } from '../core/rng.js';
import { createEventBus } from '../core/events.js';
import { createGameClock } from '../clock/gameClock.js';
import { createWorld, parseMap, TAGS } from '../world/worldIndex.js';
import { computePerimeterLayout } from '../world/fencePerimeter.js';
import { createBotBody } from '../bots/botBody.js';
import { createBotManager } from '../bots/botManager.js';
import { buildFenceSegment } from '../bots/buildFence.js';
import { analyzeBotLog, formatAnomalySection } from '../bots/anomalyDetector.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { createZombieBrain } from '../zombies/zombieBrain.js';

function makeSandbox(options, seedOffset = 0) {
  const { rawMap, config, lootTables } = options;
  if (!rawMap) return null;
  const seed = (Number(options.seed) || 1337) + seedOffset;
  const events = createEventBus();
  const clock = createGameClock(config?.time || {}, { events });
  const rng = createRng(seed);
  const world = createWorld(parseMap(rawMap), { config, lootTables, clock, rng, events });
  const bots = createBotManager(world, { config, clock, rng, events, brain: 'needs' });
  return { world, bots, rng, clock, events, config };
}

// === WC-L2-42: BLOCKED FENCE GAP DOES NOT FLIP-FLOP CHASE <-> ENTER_OPENING ===
export function checkL2ZombieNoOpeningFlipFlop(options = {}) {
  const sb = makeSandbox(options, 1242);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;

  // Pick a clear 5x5 open area: place a broken fence gap whose far side (throughTile) is blocked by a solid fence
  const { size } = world.getMapInfo();
  let cx = null; let cz = null;
  for (let tz = 42; tz < size - 10 && cx === null; tz += 2) {
    for (let tx = 8; tx < 60 && cx === null; tx += 2) {
      let ok = true;
      for (let dz = -2; dz <= 2 && ok; dz += 1) {
        for (let dx = -2; dx <= 2 && ok; dx += 1) {
          if (!world.isWalkable(tx + dx, tz + dz, { mode: 'zombie' })) ok = false;
        }
      }
      if (ok) { cx = tx; cz = tz; }
    }
  }
  if (cx === null) return { pass: false, details: 'no 5x5 open area' };

  // Build an unbroken fence barrier sealing the survivor inside, plus a broken gap at (cx, cz-1)
  // whose far side (cx, cz) is ALSO sealed by solid fence so the zombie cannot reach the survivor through it
  const gapId = world.addFenceSegment({ tx: cx, tz: cz - 1, facing: 'N', material: 'wood', hp: 60 }, { silent: true });
  world.breakObject(gapId, { silent: true });
  // Place solid steel fence blocking the far side of the gap & enclosing the survivor at (cx, cz+1)
  const solidCoords = [
    [cx - 1, cz - 1], [cx + 1, cz - 1],
    [cx - 1, cz], [cx, cz], [cx + 1, cz],
    [cx - 1, cz + 1], [cx + 1, cz + 1],
    [cx - 1, cz + 2], [cx, cz + 2], [cx + 1, cz + 2],
  ];
  for (const [fx, fz] of solidCoords) {
    world.addFenceSegment({ tx: fx, tz: fz, facing: 'N', material: 'steel', hp: 9999 }, { silent: true });
  }

  const survW = world.tileToWorldCenter(cx, cz + 1);
  const zW = world.tileToWorldCenter(cx, cz - 2);
  const surv = createBotBody({ id: 'bot_trap', x: survW.x, z: survW.z, config });
  const z = createZombieBody({ id: 'z_loop', x: zW.x, z: zW.z, state: 'CHASE', targetId: surv.id, config });
  const zBrain = createZombieBrain();
  // Seed lastSeen on the unreachable survivor and force an immediate CHASE->ENTER_OPENING attempt
  zBrain.hearNoise({ x: survW.x, z: survW.z, kind: 'shout', sourceId: surv.id });

  let switches = 0;
  let prevState = z.state;
  for (let i = 0; i < 600; i += 1) { // 30 s @ 0.05 s
    zBrain.tick(z, world, 0.05, { survivors: [surv], perc: world, rng, botLog: bots.botLog, config });
    if ((prevState === 'CHASE' && z.state === 'ENTER_OPENING') ||
        (prevState === 'ENTER_OPENING' && z.state === 'CHASE')) {
      switches += 1;
    }
    prevState = z.state;
  }

  const endOk = z.state === 'WANDER' || z.state === 'LOSE_TARGET' || z.state === 'BREAK_BARRICADE';
  const pass = switches <= 4 && endOk;
  return {
    pass,
    details: pass
      ? `30s blocked gap: switches=${switches}<=4, endState=${z.state}`
      : `switches=${switches} endState=${z.state}`,
  };
}

// === WC-L2-43: FULL FENCE PERIMETER WITH GATES LETS SURVIVORS PASS & BLOCKS ZOMBIES ===
export function checkL2FenceGatePathing(options = {}) {
  const sb = makeSandbox(options, 1243);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  if (!home) return { pass: false, details: 'missing home_base' };
  const { fences, gates } = computePerimeterLayout(world, home.id);
  if (gates.length < 2) return { pass: false, details: `only ${gates.length} gates reserved` };

  const builder = createBotBody({ id: 'b_gate', x: home.pose.x, z: home.pose.z, config });
  let builtFences = 0;
  let builtGates = 0;

  // Build every solid fence segment and every gate segment along the full perimeter
  for (const pt of fences) {
    if (!world.isWalkable(pt.tx, pt.tz)) continue;
    builder.addItem('wood', 4);
    const r = buildFenceSegment(builder, world, pt, config);
    if (r.ok) builtFences += 1;
  }
  for (const pt of gates) {
    if (!world.isWalkable(pt.tx, pt.tz)) continue;
    builder.addItem('wood', 4);
    const r = buildFenceSegment(builder, world, pt, config);
    if (r.ok) builtGates += 1;
  }

  // Pick a walkable inside tile (inside home door) and a walkable outside tile well outside the perimeter
  const door = home.props?.doors?.[0];
  const insideTile = door?.insideTile || { tx: home.footprint.tx + 1, tz: home.footprint.tz + 1 };
  const { size } = world.getMapInfo();
  let outsideTile = null;
  const maxZ = Math.min(size - 4, home.footprint.tz + home.footprint.d + 4);
  const minZ = Math.max(4, home.footprint.tz - 5);
  for (const tz of [minZ, maxZ]) {
    for (let tx = Math.max(4, home.footprint.tx - 4); tx <= Math.min(size - 4, home.footprint.tx + home.footprint.w + 4); tx += 1) {
      if (world.isWalkable(tx, tz, { mode: 'zombie' }) && world.isWalkable(tx, tz, { mode: 'survivor' })) {
        outsideTile = { tx, tz };
        break;
      }
    }
    if (outsideTile) break;
  }
  if (!outsideTile) return { pass: false, details: 'no outside test tile' };

  // Also ensure home door is open so zombie test tests the fence+gate perimeter specifically
  if (door?.id) world.setTag(door.id, TAGS.BLOCKS_MOVE, false, { silent: true });

  const survOut = world.findPath(insideTile, outsideTile, { mode: 'survivor' });
  const survBack = world.findPath(outsideTile, insideTile, { mode: 'survivor' });
  const zombIn = world.findPath(outsideTile, insideTile, { mode: 'zombie' });

  const pass = builtFences >= 10 && builtGates >= 2 &&
    Boolean(survOut && survOut.length > 0) &&
    Boolean(survBack && survBack.length > 0) &&
    zombIn === null;
  return {
    pass,
    details: pass
      ? `built ${builtFences} fences + ${builtGates} gates; surv out/back OK, zombie blocked`
      : `f=${builtFences} g=${builtGates} sOut=${Boolean(survOut)} sIn=${Boolean(survBack)} zIn=${Boolean(zombIn)}`,
  };
}

// === WC-L2-44: ANOMALY DETECTOR REPORTS STATE_LOOP FOR 25 SWITCHES IN 60S ===
export function checkL2StateLoopAnomaly() {
  const fakeEntries = [];
  for (let i = 0; i < 26; i += 1) {
    const st = i % 2 === 0 ? 'CHASE' : 'ENTER_OPENING';
    fakeEntries.push({
      seq: i + 1,
      time: 'D3 20:51',
      gameTimeSec: 2000 + i * 2, // 25 switches in 50 game-seconds (<= 60s)
      botId: 'zombie3',
      action: 'zombie',
      target: `${st} fence_23_80`,
      ok: true,
      reason: st,
    });
  }
  const analysis = analyzeBotLog(fakeEntries, {}, null);
  const formatted = formatAnomalySection(analysis).join('\n');
  const pass = analysis.anomalies.STATE_LOOP >= 1 &&
    analysis.summary.stateLoops >= 1 &&
    formatted.includes('STATE_LOOP') &&
    formatted.includes('zombie3');
  return {
    pass,
    details: pass
      ? `STATE_LOOP=${analysis.anomalies.STATE_LOOP} reported for 25 switches in 50s`
      : `loops=${analysis.anomalies.STATE_LOOP} hasText=${formatted.includes('STATE_LOOP')}`,
  };
}

export function runL2Step6bChecks(results, runCheck, options) {
  results.push(runCheck('WC-L2-42', 'L2: blocked fence gap stops CHASE<->ENTER_OPENING loop (<=4)', () => checkL2ZombieNoOpeningFlipFlop(options)));
  results.push(runCheck('WC-L2-43', 'L2: full fence perimeter w/ gates lets survivor pass & blocks zombie', () => checkL2FenceGatePathing(options)));
  results.push(runCheck('WC-L2-44', 'L2: anomalyDetector reports STATE_LOOP for 25 switches in 60s', () => checkL2StateLoopAnomaly()));
}
