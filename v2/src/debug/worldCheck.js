// === WORLD_CHECK ===
// Pure generic map & world verification suite (no Three.js, no DOM, no window).
// Zero hardcoded map coordinates or place names — works on ANY loaded map.

import { TAGS, getMissingRequiredTags } from '../world/worldIndex.js';
import {
  runSafe, validatePathSteps, findHomeStartTile, findOneTileThrust, checkLootAndAntibiotics,
  checkBlockerBounds, checkWallAndWindowAlignment, checkBuildingFootprints, checkInteriors,
} from './worldCheckHelpers.js';
import { checkBreakablesMultiSeed, checkItemChartAllowlist } from './worldCheckBreakables.js';
import { checkClock, checkCameraClamp, checkScale } from './worldCheckStep8.js';
import { checkSnapshotAndSeed, checkLosAndPerception } from './worldCheckStep9.js';
import { checkBotsSpawnAndReach, checkBotActionsMatrix, checkBotInventoryRoundTrip, checkBotSnapshotMidAction } from './worldCheckBots.js';
import { checkOpeningFramesAligned, checkAllTownIpsReachable, checkDoorAwareWalking } from './worldCheckStep10Fix.js';
import {
  checkL2SurvivorModels, checkL2SkeletonIndependence, checkL2SurvivorHeight, checkL2AnimatorFallback,
  checkL2AnimatorPause, checkL2WeaponsHiddenOnSpawn, checkL2HeldItemAxeOnly, checkL2WindowVault,
} from './worldCheckL2Step1.js';
import {
  checkL2NeedsRates, checkL2NeedsSpeedAndPause, checkL2MemoryVision,
  checkL2MemoryUpdateAndStale, checkL2NeedsAndMemorySnapshot,
} from './worldCheckL2Step2.js';
import {
  checkL2DrinkWaterGoal, checkL2HungryExploreThenSearch,
  checkL2MemoryOnlyTargets, checkL2ThreeDaySurvival, checkL2TestBrainSwitch,
} from './worldCheckL2Step3.js';
import { runL2Step4Checks } from './worldCheckL2Step4.js';
import { runL2Step5Checks } from './worldCheckL2Step5.js';
import { runL2Step6Checks } from './worldCheckL2Step6.js';
import { runL2Step6bChecks } from './worldCheckL2Step6b.js';
import { runL2VisualChecks } from './worldCheckL2Visuals.js';
import { runL3Step1Checks } from './worldCheckL3Step1.js';
import { runL3Step2Checks } from './worldCheckL3Step2.js';
import { runL3Step3Checks } from './worldCheckL3Step3.js';
import { runL3ValueChecks } from './worldCheckL3Value.js';
import { runL3Fix2Checks } from './worldCheckL3Fix2.js';
import { runL3Fix3Checks } from './worldCheckL3Fix3.js';
import { runL3LadderChecks } from './worldCheckL3Ladder.js';
import { runL3GardenChecks } from './worldCheckL3Garden.js';
import { runL3BrainChecks } from './worldCheckL3Brain.js';
import { runL3StepAChecks } from './worldCheckL3StepA.js';
import { runL3StepBChecks } from './worldCheckL3StepB.js';
import { runL3StepCChecks } from './worldCheckL3StepC.js';
import { runL3Fix4Checks } from './worldCheckL3Fix4.js';
import { runL3Part2Checks } from './worldCheckL3Part2.js';
import { runL3HighlightsChecks } from './worldCheckL3Highlights.js'; import { runL3StoryModeChecks } from './worldCheckL3StoryMode.js';
import { runL3BroadcastChecks } from './worldCheckL3Broadcast.js'; import { runL3CinemaChecks } from './worldCheckL3Cinema.js'; import { runL3UiGfxChecks } from './worldCheckL3UiGfx.js'; import { runL3FinaleChecks } from './worldCheckL3Finale.js'; import { runL3SurvivalFixChecks } from './worldCheckL3SurvivalFix.js'; import { runL3DifficultyChecks } from './worldCheckL3Difficulty.js'; import { runL3DoorThirstChecks } from './worldCheckL3DoorThirst.js'; import { runL3AiDecidesChecks } from './worldCheckL3AiDecides.js'; import { runL3CameraFixChecks } from './worldCheckL3CameraFix.js'; import { runL3PerfChecks } from './worldCheckL3Perf.js'; import { runL3AgencyChecks } from './worldCheckL3Agency.js'; import { runL3WaterLoopChecks } from './worldCheckL3WaterLoop.js'; import { runL3AiOverridesChecks } from './worldCheckL3AiOverrides.js';
import { formatFailTracesFromReport } from './failTrace.js';
import { HEAVY_CHECK_IDS, isHeavyCheck, makeSkippedHeavyResult, runHeavyWorldChecks } from './heavyChecks.js';
export { HEAVY_CHECK_IDS, runHeavyWorldChecks };

// === RUN_WORLD_CHECK ===
export function runWorldCheck(world, options = {}) {
  const version = options.version || 'v2.L3.20.48';
  const skipHeavy = Boolean(options.skipHeavy);
  const runCheck = (id, title, fn) => {
    if (skipHeavy && isHeavyCheck(id)) return makeSkippedHeavyResult(id, title);
    const res = runSafe(id, title, fn);
    if (isHeavyCheck(id)) res.heavy = true;
    return res;
  };
  const mapInfo = world.getMapInfo();
  const seed = options.seed ?? world.getSeed();
  const renderedBounds = options.renderedBounds || null;
  const results = [];
  results.push(runSafe('WC-01', 'Map size, tileSizeM & grid coverage', () => {
    const grid = world.getTerrainGrid();
    const nav = world.getNavStats();
    const ok = mapInfo.size > 0 && mapInfo.tileSizeM > 0 && grid.length === mapInfo.size &&
      grid.every((r) => r.length === mapInfo.size) && nav.total === mapInfo.size * mapInfo.size;
    return { pass: ok, details: `map=${mapInfo.id} ${mapInfo.size}x${mapInfo.size}@${mapInfo.tileSizeM}m walkable=${nav.walkable} blocked=${nav.blocked}` };
  }));
  results.push(runSafe('WC-02', 'Unique object IDs & required tags', () => {
    const objs = world.getObjects();
    const seen = new Set();
    const fails = [];
    for (const o of objs) {
      if (seen.has(o.id)) fails.push(`dupe:${o.id}`);
      seen.add(o.id);
      const missing = getMissingRequiredTags(o);
      if (missing.length) fails.push(`${o.id}:[${missing.join(',')}]`);
    }
    return { pass: objs.length > 0 && fails.length === 0, details: fails.length ? fails.slice(0, 4).join('; ') : `${objs.length} objects verified` };
  }));
  results.push(runSafe('WC-03', 'Building entrances have distinct walkable inside & outside tiles', () => {
    const bldgs = world.objectsWith(TAGS.BUILDING);
    const doors = world.objectsWith(TAGS.ENTRANCE).filter((o) => o.kind === 'door');
    const byBldg = new Map();
    for (const d of doors) {
      const bid = d.props?.buildingId;
      if (!byBldg.has(bid)) byBldg.set(bid, []);
      byBldg.get(bid).push(d);
    }
    const fails = [];
    for (const b of bldgs) {
      const list = byBldg.get(b.id) || [];
      if (!list.length) { fails.push(`noDoor:${b.id}`); continue; }
      for (const d of list) {
        const it = d.props?.insideTile; const ot = d.props?.outsideTile;
        if (!it || !ot || !world.interactionPoint(d.id, 'enter') || !world.interactionPoint(d.id, 'exit')) { fails.push(`noIP:${d.id}`); continue; }
        if (it.tx === ot.tx && it.tz === ot.tz) fails.push(`sameTile:${d.id}`);
        if (!world.isWalkable(it.tx, it.tz) || !world.isWalkable(ot.tx, ot.tz)) fails.push(`blocked:${d.id}`);
      }
    }
    return { pass: bldgs.length > 0 && fails.length === 0, details: fails.length ? fails.slice(0, 4).join('; ') : `${bldgs.length} buildings, ${doors.length} doors verified` };
  }));
  results.push(runSafe('WC-04', 'Windows collinear with IPs & climbable walkability rule', () => {
    const wins = world.objectsWith(TAGS.CLIMBABLE);
    if (!wins.length) return { pass: false, details: 'no climbable windows' };
    const fails = [];
    for (const w of wins) {
      const { wallTile: wt, insideTile: it, outsideTile: ot } = w.props || {};
      if (!wt || !it || !ot || !world.interactionPoint(w.id, 'outside') || !world.interactionPoint(w.id, 'inside')) { fails.push(`missing:${w.id}`); continue; }
      const d1x = wt.tx - ot.tx; const d1z = wt.tz - ot.tz;
      if (Math.abs(d1x) + Math.abs(d1z) !== 1 || d1x !== it.tx - wt.tx || d1z !== it.tz - wt.tz) fails.push(`collinear:${w.id}`);
      if (!world.isWalkable(ot.tx, ot.tz) || !world.isWalkable(it.tx, it.tz)) fails.push(`blockedSide:${w.id}`);
    }
    const s = wins[0]; const wt = s.props.wallTile;
    let ruleOk = false;
    try {
      const b1 = !world.isWalkable(wt.tx, wt.tz);
      world.breakObject(s.id, { silent: true });
      const b2 = world.isWalkable(wt.tx, wt.tz);
      world.barricade(s.id, { silent: true });
      const b3 = !world.isWalkable(wt.tx, wt.tz);
      ruleOk = b1 && b2 && b3;
    } finally {
      world.resetBreakable(s.id, { silent: true });
    }
    if (!ruleOk) fails.push('climbable rule failed');
    return { pass: fails.length === 0, details: fails.length ? fails.slice(0, 4).join('; ') : `${wins.length} windows collinear & rule verified` };
  }));
  results.push(runSafe('WC-05', 'Choppable trees have reachable stand-beside IPs', () => {
    const start = findHomeStartTile(world);
    const trees = world.objectsWith(TAGS.CHOPPABLE);
    if (!start || !trees.length) return { pass: false, details: 'missing start or choppable trees' };
    const reach = world.floodFill(start);
    const fails = [];
    for (const t of trees) {
      const ip = world.interactionPoint(t.id, 'chop');
      if (!ip || Math.abs(ip.tx - t.tx) + Math.abs(ip.tz - t.tz) !== 1 || !reach.has(`${ip.tx},${ip.tz}`)) fails.push(t.id);
    }
    const p = world.findPath(start, world.interactionPoint(trees[0].id, 'chop'));
    if (!p || validatePathSteps(world, p)) fails.push('samplePath');
    return { pass: fails.length === 0, details: fails.length ? fails.slice(0, 4).join('; ') : `${trees.length} choppable trees reachable` };
  }));
  results.push(runSafe('WC-06', 'Loot containers have search IPs, tables/contents & 7 antibiotics', () => checkLootAndAntibiotics(world)));
  results.push(runSafe('WC-06B', 'All loot tables, drops & containers use ONLY the 22 v2 item IDs', () => checkItemChartAllowlist(world, options.config, options.lootTables)));
  results.push(runSafe('WC-07', 'Water sources have reachable access IPs (pond, well, filter)', () => {
    const start = findHomeStartTile(world);
    const sources = world.objectsWith(TAGS.WATER_SOURCE);
    if (!start || !sources.length) return { pass: false, details: 'no water sources' };
    const fails = [];
    for (const ws of sources) {
      const ip = world.interactionPoint(ws.id, 'use') || world.interactionPoint(ws.id, 'access');
      const p = ip ? world.findPath(start, ip) : null;
      if (!p || validatePathSteps(world, p)) fails.push(`bad:${ws.id}`);
    }
    for (const req of [TAGS.POND, TAGS.WELL, TAGS.WATER_FILTER]) {
      if (!sources.some((s) => s.tags.includes(req))) fails.push(`missing:${req}`);
    }
    return { pass: fails.length === 0, details: fails.length ? fails.join('; ') : `${sources.length} water sources reachable (pond, well, water_filter)` };
  }));
  results.push(runSafe('WC-08', 'Landing zones clear of blockers & reachable', () => {
    const start = findHomeStartTile(world);
    const pads = world.objectsWith(TAGS.LANDING_ZONE);
    if (!start || pads.length < 2) return { pass: false, details: `found ${pads.length} landing_zones` };
    const fails = [];
    for (const pad of pads) {
      const { tx, tz, w, d } = pad.footprint;
      for (let z = tz; z < tz + d; z += 1) {
        for (let x = tx; x < tx + w; x += 1) {
          if (!world.isWalkable(x, z)) fails.push(`blocked:${pad.id}@(${x},${z})`);
        }
      }
      const target = world.interactionPoint(pad.id, 'board') || { tx: tx + Math.floor(w / 2), tz: tz + Math.floor(d / 2) };
      const p = world.findPath(start, target);
      if (!p || validatePathSteps(world, p)) fails.push(`unreachable:${pad.id}`);
    }
    return { pass: fails.length === 0, details: fails.length ? fails.slice(0, 4).join('; ') : `${pads.length} landing zones clear & reachable` };
  }));

  results.push(runSafe('WC-09', 'Army wall closed ring & gate path', () => {
    const start = findHomeStartTile(world);
    const gates = world.objectsWith(TAGS.ARMY_GATE);
    const walls = world.objectsWith(TAGS.ARMY_WALL);
    if (!start) return { pass: false, details: 'no start' };
    if (!gates.length || !walls.length) return { pass: true, details: 'no army base on map' };
    const gatesOk = gates.every((g) => world.isWalkable(g.tx, g.tz));
    const gatePath = world.findPath(start, { tx: gates[0].tx, tz: gates[0].tz });
    const zNoGate = world.floodFill(start, { mode: 'zombie', extraBlocked: new Set(gates.map((g) => `${g.tx},${g.tz}`)) });
    const zGate = world.floodFill(start, { mode: 'zombie' });
    let leaked = false; let opened = false;
    for (const ab of world.objectsWith(TAGS.ARMY_BUILDING)) {
      const ent = world.getEntranceTile(ab);
      if (!ent) continue;
      if (zNoGate.has(`${ent.tx},${ent.tz}`)) leaked = true;
      if (zGate.has(`${ent.tx},${ent.tz}`)) opened = true;
    }
    const pass = gatesOk && Boolean(gatePath) && !validatePathSteps(world, gatePath) && !leaked && opened;
    return { pass, details: `walls=${walls.length} gates=${gates.length} gateSteps=${gatePath ? gatePath.length - 1 : 'null'} ringSealed=${!leaked}` };
  }));

  results.push(runSafe('WC-10', 'Open home yard (no pre-placed fences)', () => {
    const yards = world.getPlaces().filter((p) => p.tags.includes('yard'));
    const homes = world.objectsWith(TAGS.HOME_BASE);
    if (!yards.length || !homes.length) return { pass: false, details: 'missing home or yard' };
    const y = yards[0].bounds; const h = homes[0].footprint;
    const fences = world.objectsWith(TAGS.FENCE).filter((f) => f.tx >= y.tx - 1 && f.tx <= y.tx + y.w && f.tz >= y.tz - 1 && f.tz <= y.tz + y.d);
    let tiles = 0; let blocked = 0;
    for (let z = y.tz; z < y.tz + y.d; z += 1) {
      for (let x = y.tx; x < y.tx + y.w; x += 1) {
        if (x >= h.tx && x < h.tx + h.w && z >= h.tz && z < h.tz + h.d) continue;
        tiles += 1;
        if (!world.isWalkable(x, z)) blocked += 1;
      }
    }
    return { pass: !fences.length && tiles > 0 && blocked === 0, details: `yardTiles=${tiles} blocked=${blocked} fences=${fences.length}` };
  }));

  results.push(runSafe('WC-11', 'Pathfinding, locked doors, adjacent & corner-cut checks', () => {
    const start = findHomeStartTile(world);
    const bldgs = world.objectsWith(TAGS.BUILDING);
    if (!start || !bldgs.length) return { pass: false, details: 'missing start or buildings' };
    const fails = []; let count = 0;
    for (const b of bldgs) {
      const p = world.findPath(start, world.getEntranceTile(b));
      count += 1;
      const err = p ? validatePathSteps(world, p) : 'unreachable';
      if (err) fails.push(`${b.id}:${err}`);
      if (b.props?.locked && b.props.doors?.length) {
        const door = b.props.doors[0];
        if (world.findPath(start, door.insideTile) !== null) fails.push(`lockedOpen:${b.id}`);
        try {
          world.setLocked(door.id, false, { silent: true });
          const up = world.findPath(start, door.insideTile);
          if (!up || validatePathSteps(world, up)) fails.push(`unlockFail:${b.id}`);
        } finally {
          world.setLocked(door.id, true, { silent: true });
        }
      }
    }
    const adjPool = [...world.objectsWith(TAGS.CHOPPABLE).slice(0, 6), ...world.objectsWith(TAGS.LOOTABLE).filter((o) => o.kind === 'vehicle').slice(0, 8)];
    for (const o of adjPool) {
      const p = world.findPath(start, { tx: o.tx, tz: o.tz }, { adjacent: true });
      count += 1;
      if (!p || validatePathSteps(world, p)) fails.push(`adj:${o.id}`);
    }
    return { pass: fails.length === 0, details: fails.length ? fails.slice(0, 4).join('; ') : `${bldgs.length} buildings + locked unlock + ${adjPool.length} adjacent (${count} paths)` };
  }));

  results.push(runSafe('WC-12', 'sweepMove & collision volumes stop at blockers', () => {
    const startTile = findHomeStartTile(world);
    if (!startTile) return { pass: false, details: 'no start' };
    const r = 0.35;
    const vols = world.getRuleVolumes();
    const roofs = vols.filter((v) => v.kind === 'roof');
    const fails = [];
    const checkThrust = (cand, label, checkSeg) => {
      if (!cand) { fails.push(`noCand:${label}`); return; }
      const a = world.tileToWorldCenter(cand.fromTx, cand.fromTz);
      const b = { x: a.x + cand.dx * 12, z: a.z + cand.dz * 12 };
      const res = world.sweepMove(a, b, r);
      const c = world.tileToWorldCenter(cand.obj.tx, cand.obj.tz);
      if (!res.hit || (res.x - c.x) * cand.dx + (res.z - c.z) * cand.dz >= 0 || !world.isCircleClear(res.x, res.z, r)) {
        fails.push(`tunnel:${label}`);
      }
      if (checkSeg && world.isSegmentClear(a, b, r)) fails.push(`segClear:${label}`);
    };
    checkThrust(findOneTileThrust(world, world.objectsWith(TAGS.ARMY_WALL), false), 'army_wall', false);
    checkThrust(findOneTileThrust(world, world.objectsWith(TAGS.CHOPPABLE), true), '1tile_tree', true);
    const startW = world.tileToWorldCenter(startTile.tx, startTile.tz);
    for (let deg = 0; deg < 360; deg += 10) {
      const rad = (deg * Math.PI) / 180;
      const res = world.sweepMove(startW, { x: startW.x + Math.cos(rad) * 14, z: startW.z + Math.sin(rad) * 14 }, r);
      if (!world.isCircleClear(res.x, res.z, r)) { fails.push(`radial:${deg}`); break; }
    }
    return { pass: vols.length > 0 && roofs.length > 0 && fails.length === 0, details: fails.length ? fails.slice(0, 4).join('; ') : `${vols.length} vols (${roofs.length} roofs), wall, 1-tile & 36 radial sweeps OK` };
  }));

  results.push(runSafe('WC-12B', 'Blocker collision boxes equal rendered mesh bounds (±5%)', () => checkBlockerBounds(world, options.config, renderedBounds)));

  results.push(runSafe('WC-12C', 'Walls, windows & doors aligned on outer wall line (<=0.2m)', () => checkWallAndWindowAlignment(world, options.config, renderedBounds)));

  results.push(runSafe('WC-12D', 'Building rendered model bounds match footprint (<=0.3m)', () => checkBuildingFootprints(world, options.config, renderedBounds)));

  results.push(runSafe('WC-13', 'Clock: 240s@1x = 1 day, phases, clamp & ?day/?hour', () =>
    checkClock(options.config)
  ));

  results.push(runSafe('WC-14', 'cameraClamp: random poses, hidden roofs & zero settle wobble', () =>
    checkCameraClamp(world, options.config, seed)
  ));

  results.push(runSafe('WC-15', 'Snapshot round-trip deep-equal & same-seed determinism', () =>
    checkSnapshotAndSeed(world, options)
  ));

  results.push(runSafe('WC-16', 'Scale: 1.75m ref figure, vehicles & buildings within ±10%', () =>
    checkScale(world, options.config, options)
  ));

  results.push(runSafe('WC-18', 'Hollow furnished interiors, doorway clearance & floor reachability', () =>
    checkInteriors(world, options.config)
  ));

  results.push(runSafe('WC-19', 'Breakables (5 seeds): door, window & furniture break/drop/reset', () =>
    checkBreakablesMultiSeed(world, options)
  ));

  results.push(runSafe('WC-20', 'LOS & perception helpers (hasLineOfSight, inViewCone, whoHears)', () =>
    checkLosAndPerception(world, options.config)
  ));

  results.push(runSafe('WC-21', 'Bots: 4 spawn walkable & reach 5 random IPs within limit', () =>
    checkBotsSpawnAndReach(options)
  ));

  results.push(runSafe('WC-22', 'Bots: all 15 actions succeed valid & fail cleanly invalid', () =>
    checkBotActionsMatrix(options)
  ));

  results.push(runSafe('WC-23', 'Bots: pickup/drop round-trip & strict 22 v2 item IDs', () =>
    checkBotInventoryRoundTrip(options)
  ));

  results.push(runSafe('WC-24', 'Bots: mid-action snapshot save/load restores pos & inv', () =>
    checkBotSnapshotMidAction(options)
  ));

  results.push(runSafe('WC-25', 'Frames match openings (<=0.01m) & windows are square (width==height)', () =>
    checkOpeningFramesAligned(world, options.config, renderedBounds)
  ));

  results.push(runSafe('WC-26', 'Every town IP is reachable from home base & collision-clear', () =>
    checkAllTownIpsReachable(world, options.config)
  ));

  results.push(runSafe('WC-27', 'Door-aware walking: bot opens closed door & stops at barricaded', () =>
    checkDoorAwareWalking(options)
  ));
  results.push(runSafe('WC-L2-01', 'L2: 4 survivor models load with SkinnedMesh & required clips', () => checkL2SurvivorModels(options)));
  results.push(runSafe('WC-L2-02', 'L2: each bot has its own independent skeleton', () => checkL2SkeletonIndependence(options)));
  results.push(runSafe('WC-L2-03', 'L2: survivor height is 1.75 m ± 0.05 after scaling', () => checkL2SurvivorHeight(options)));
  results.push(runSafe('WC-L2-04', 'L2: animator falls back to Idle on unknown clip without throwing', () => checkL2AnimatorFallback(options)));
  results.push(runSafe('WC-L2-05', 'L2: animation mixer stops advancing while paused', () => checkL2AnimatorPause(options)));
  results.push(runSafe('WC-L2-06', 'L2: all weapon nodes hidden on all 4 survivors after spawn', () => checkL2WeaponsHiddenOnSpawn(options)));
  results.push(runSafe('WC-L2-07', 'L2: setHeldItem(obj, "Axe") shows only Axe', () => checkL2HeldItemAxeOnly(options)));
  results.push(runSafe('WC-L2-08', 'L2: broken window crossing produces vault arc & lands other side', () => checkL2WindowVault(options)));
  results.push(runSafe('WC-L2-09', 'L2: 1h needs drop matches settings (±0.5) & fear decays', () => checkL2NeedsRates(options)));
  results.push(runSafe('WC-L2-10', 'L2: needs freeze when paused & 4x speed = 4x change', () => checkL2NeedsSpeedAndPause(options)));
  results.push(runSafe('WC-L2-11', 'L2: tree in view remembered; behind body/wall ignored', () => checkL2MemoryVision(options)));
  results.push(runSafe('WC-L2-12', 'L2: chopped tree updates in memory & stale entries drop', () => checkL2MemoryUpdateAndStale(options)));
  results.push(runSafe('WC-L2-13', 'L2: snapshot save/load preserves needs & memory equal', () => checkL2NeedsAndMemorySnapshot(options)));
  results.push(runSafe('WC-L2-14', 'L2: thirsty bot w/ empty bottle & known water fills & drinks <= 2h', () => checkL2DrinkWaterGoal(options)));
  results.push(runSafe('WC-L2-15', 'L2: hungry bot explores w/o memory, searches after seeing container', () => checkL2HungryExploreThenSearch(options)));
  results.push(runCheck('WC-L2-16', 'L2: brain never targets unremembered object id (1 game day)', () => checkL2MemoryOnlyTargets(options)));
  results.push(runCheck('WC-L2-17', 'L2: 3 game days headless (4 bots): no starve/stuck/retry loops', () => checkL2ThreeDaySurvival(options)));
  results.push(runSafe('WC-L2-18', 'L2: ?brain=test drives testScript & WC-21..24 pass', () => checkL2TestBrainSwitch(options)));
  runL2Step4Checks(results, runCheck, options);
  runL2Step5Checks(world, results, runCheck, options);
  runL2Step6Checks(world, results, runCheck, options);
  runL2Step6bChecks(results, runCheck, options);
  runL2VisualChecks(world, results, runCheck, options);
  runL3Step1Checks(results, runCheck, options); runL3Step2Checks(results, runCheck, options); runL3Step3Checks(results, runCheck, options);
  runL3ValueChecks(results, runCheck, options); runL3Fix2Checks(results, runCheck, options); runL3Fix3Checks(results, runCheck, options);
  runL3LadderChecks(results, runCheck, options);
  runL3GardenChecks(results, runCheck, options);
  runL3BrainChecks(results, runCheck, options);
  runL3StepAChecks(results, runCheck, options);
  runL3StepBChecks(results, runCheck, options);
  runL3StepCChecks(results, runCheck, options);
  runL3Fix4Checks(results, runCheck, options);
  runL3Part2Checks(results, runCheck, options);
  runL3HighlightsChecks(results, runCheck, options);
  runL3StoryModeChecks(results, runCheck, options);
  runL3BroadcastChecks(results, runCheck, options); runL3CinemaChecks(results, runCheck, options); runL3UiGfxChecks(results, runCheck, options); runL3FinaleChecks(results, runCheck, options); runL3SurvivalFixChecks(results, runCheck, options); runL3DifficultyChecks(results, runCheck, options); runL3DoorThirstChecks(results, runCheck, options); runL3AiDecidesChecks(results, runCheck, options); runL3CameraFixChecks(results, runCheck, options); runL3PerfChecks(world, results, runCheck, options); runL3AgencyChecks(results, runCheck, options); runL3WaterLoopChecks(results, runCheck, options); runL3AiOverridesChecks(results, runCheck, options);
  const allPass = results.every((r) => r.pass);
  const failTraceMaxLines = Number(options.config?.debug?.failTraceMaxLines ?? 400);
  const failTraceMaxLinesPerCheck = Number(options.config?.debug?.failTraceMaxLinesPerCheck ?? 120);
  return { version, mapId: mapInfo.id, seed, date: options.date || new Date().toISOString(), allPass, summary: allPass ? 'ALL PASS' : 'FAIL', failTraceMaxLines, failTraceMaxLinesPerCheck, results };
}

export function formatWorldCheckReport(report) {
  const lines = [
    `Zombie Sim World Check — ${report.version}`,
    `Map: ${report.mapId} | Seed: ${report.seed} | Date: ${report.date}`,
    `Summary: ${report.summary}`,
  ];
  if (report.results.some((r) => r.skipped && (r.id === 'WC-L2-32' || r.id === 'WC-L2-33'))) lines.push('WC-L2-32/33: skipped (heavy, tap Run heavy checks)');
  lines.push('');
  for (const r of report.results) lines.push(`${r.skipped ? 'SKIP' : (r.pass ? 'PASS' : 'FAIL')}  ${r.id}  ${r.title}  (${r.details})`);
  const ft = formatFailTracesFromReport(report);
  if (ft.length) lines.push('', ...ft);
  return lines.join('\n') + '\n';
}
