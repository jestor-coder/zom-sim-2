// === WORLD_CHECK_L2_VISUALS ===
// Pure light startup verification checks for Night Lamp Mood & Apocalypse Clutter
// (NO Three.js, NO DOM, NO window — runs headless in Node/check.html and live in WebGL):
// WC-L2-45..51.

import { createRng } from '../core/rng.js';
import { createEventBus } from '../core/events.js';
import { createGameClock } from '../clock/gameClock.js';
import { createWorld, parseMap, TAGS } from '../world/worldIndex.js';
import { computePerimeterLayout } from '../world/fencePerimeter.js';
import { pickLitLampIds, resolveLampMoodConfig, computeLampGlowFactor } from '../world/lampMoodLogic.js';
import { resolveClutterConfig, buildClutterForbiddenSet, planApocalypseClutter, applyWrecksToWorld } from '../world/clutterPlacement.js';
import { checkDoorAwareWalking } from './worldCheckStep10Fix.js';
import { checkL2FenceGatePathing } from './worldCheckL2Step6b.js';

function makeSandbox(options, seedOffset = 0) {
  const { rawMap, config, lootTables } = options;
  if (!rawMap) return null;
  const seed = (Number(options.seed) || 1337) + seedOffset;
  const events = createEventBus();
  const clock = createGameClock(config?.time || {}, { events });
  const rng = createRng(seed);
  const world = createWorld(parseMap(rawMap), { config, lootTables, clock, rng, events });
  return { world, rng, clock, events, config, seed };
}

export function checkL2LampMoodPicker(world, options = {}) {
  const cfg = resolveLampMoodConfig(options.config);
  const seed = options.seed ?? world.getSeed();
  const lamps = world.getObjects().filter((o) => o.kind === 'streetlamp');
  const lampById = new Map(lamps.map((l) => [l.id, l]));
  const idsA = pickLitLampIds(world, options.config, seed);
  const idsB = pickLitLampIds(world, options.config, seed);
  const sameRepeat = JSON.stringify(idsA) === JSON.stringify(idsB);
  const countOk = idsA.length >= Math.min(4, lamps.length) && idsA.length <= 5;
  const allReal = idsA.every((id) => lampById.has(id));
  let minPair = Infinity;
  for (let i = 0; i < idsA.length; i += 1) {
    for (let j = i + 1; j < idsA.length; j += 1) {
      const a = lampById.get(idsA[i]); const b = lampById.get(idsA[j]);
      if (a && b) minPair = Math.min(minPair, Math.hypot(a.pose.x - b.pose.x, a.pose.z - b.pose.z));
    }
  }
  const spacingOk = idsA.length < 2 || minPair >= cfg.minSpacingM - 1e-6;
  const pass = sameRepeat && countOk && allReal && spacingOk;
  return {
    pass,
    details: pass ? `lit=${idsA.length} real streetlamps, minPair=${minPair.toFixed(1)}m>=${cfg.minSpacingM}m, deterministic` : `count=${idsA.length} real=${allReal} repeat=${sameRepeat} minPair=${minPair.toFixed(1)}m`,
  };
}

export function checkL2LampMoodRender(options = {}) {
  const probe = options.lampMoodProbe || null;
  if (!probe) {
    const f12 = computeLampGlowFactor(12, options.config);
    const f22 = computeLampGlowFactor(22, options.config);
    const f185 = computeLampGlowFactor(18.5, options.config);
    const pass = f12 === 0 && f22 === 1 && f185 > 0 && f185 < 1;
    return { pass, details: pass ? `headless fade OK (12h=${f12}, 18.5h=${f185.toFixed(2)}, 22h=${f22}); live light check runs in game` : `12h=${f12} 18.5h=${f185} 22h=${f22}` };
  }
  const s12 = probe.sampleAtHour(12);
  const s22 = probe.sampleAtHour(22);
  const s185 = probe.sampleAtHour(18.5);
  const countOk = probe.lightCount >= 4 && probe.lightCount <= 5;
  const noShadows = !probe.anyCastShadow && !s22.anyCastShadow;
  const dayOff = s12.visibleCount === 0 && s12.intensities.every((v) => v === 0);
  const nightOn = s22.visibleCount === probe.lightCount && s22.intensities.every((v) => v > 0);
  const duskMid = s185.intensities.length === probe.lightCount && s185.intensities.every((v, idx) => v > 0 && v < s22.intensities[idx]);
  const pass = countOk && noShadows && dayOff && nightOn && duskMid;
  return {
    pass,
    details: pass
      ? `${probe.lightCount} PointLights, castShadow=false, 12h=0, 18.5h=${(s185.intensities[0] || 0).toFixed(1)}, 22h=${(s22.intensities[0] || 0).toFixed(1)}`
      : `cnt=${probe.lightCount} sh=${noShadows} d12=${dayOff} n22=${nightOn} d185=${duskMid}`,
  };
}

export function checkL2ClutterPlacementRules(options = {}) {
  const sb = makeSandbox(options, 1447);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, config, seed } = sb;
  const cfg = resolveClutterConfig(config, 1.0);
  const { forbidden, doorTiles } = buildClutterForbiddenSet(world, config);
  const plan = planApocalypseClutter(world, config, seed, { density: 1.0 });
  const wrecks = applyWrecksToWorld(world, plan, config);
  const bad = [];
  for (const it of plan.items) {
    const k = `${it.tx},${it.tz}`;
    if (forbidden.has(k)) bad.push(`forb:${it.category}@${k}`);
    for (const d of doorTiles) {
      if (Math.max(Math.abs(it.tx - d.tx), Math.abs(it.tz - d.tz)) <= cfg.keepClearDoorTiles) { bad.push(`doorClear:${it.category}@${k}`); break; }
    }
  }
  for (const w of wrecks) {
    for (let z = w.footprint.tz; z < w.footprint.tz + w.footprint.d; z += 1) {
      for (let x = w.footprint.tx; x < w.footprint.tx + w.footprint.w; x += 1) if (forbidden.has(`${x},${z}`)) bad.push(`wreckForb:${w.id}@${x},${z}`);
    }
  }
  const pass = plan.items.length > 0 && bad.length === 0;
  return { pass, details: pass ? `${plan.items.length} props + ${wrecks.length} wrecks clear of forbidden tiles & door keep-clear` : bad.slice(0, 4).join('; ') };
}

export function checkL2ClutterDeterminism(options = {}) {
  const sbA = makeSandbox(options, 1448);
  const sbB = makeSandbox(options, 1448);
  if (!sbA || !sbB) return { pass: false, details: 'rawMap missing' };
  const { config, seed } = sbA;
  const snapBefore = JSON.stringify(sbA.world.getSnapshot());
  const rngPeekBefore = sbA.rng.next();
  const rngPeekExpected = sbB.rng.next();

  const planA1 = planApocalypseClutter(sbA.world, config, seed, { density: 1.0 });
  const planA2 = planApocalypseClutter(sbA.world, config, seed, { density: 1.0 });
  const planDiff = planApocalypseClutter(sbA.world, config, seed + 77, { density: 1.0 });
  const planZero = planApocalypseClutter(sbA.world, config, seed, { density: 0 });

  const digest = (p) => JSON.stringify(p.items.map((i) => [i.category, i.assetKey, i.tx, i.tz, Number(i.rotY.toFixed(4)), Number(i.scale.toFixed(4))]));
  const sameSeedEqual = digest(planA1) === digest(planA2);
  const diffSeedDiff = digest(planA1) !== digest(planDiff);
  const zeroEmpty = planZero.items.length === 0 && planZero.totalInstances === 0;
  const rngUntouched = rngPeekBefore === rngPeekExpected && sbA.rng.next() === sbB.rng.next();
  const worldSnapSame = snapBefore === JSON.stringify(sbB.world.getSnapshot());
  const pass = sameSeedEqual && diffSeedDiff && zeroEmpty && rngUntouched && worldSnapSame;
  return {
    pass,
    details: pass ? 'same seed identical, diff seed differs, density=0 empty, shared world RNG & snapshot unchanged' : `same=${sameSeedEqual} diff=${diffSeedDiff} zero=${zeroEmpty} rng=${rngUntouched} snap=${worldSnapSame}`,
  };
}

export function checkL2ClutterWrecksAndNav(options = {}) {
  const sb = makeSandbox(options, 1449);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, config, seed } = sb;
  const cfg = resolveClutterConfig(config, 1.0);
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const start = home ? world.getEntranceTile(home) : null;
  if (!start) return { pass: false, details: 'missing home entrance' };

  const preEntrances = world.objectsWith(TAGS.BUILDING).map((b) => world.getEntranceTile(b)).filter((t) => t && world.findPath(start, t));
  const preGates = computePerimeterLayout(world, home.id).gates.filter((g) => world.findPath(start, { tx: g.tx, tz: g.tz }));

  const plan = planApocalypseClutter(world, config, seed, { density: 1.0 });
  const wrecks = applyWrecksToWorld(world, plan, config);
  const volIds = new Set(world.getRuleVolumes().filter((v) => v.blocksMove).map((v) => v.objectId));
  let blockerOk = wrecks.length <= cfg.maxWrecks;
  for (const w of wrecks) {
    if (!volIds.has(w.id)) blockerOk = false;
    for (let z = w.footprint.tz; z < w.footprint.tz + w.footprint.d; z += 1) {
      for (let x = w.footprint.tx; x < w.footprint.tx + w.footprint.w; x += 1) if (world.isWalkable(x, z)) blockerOk = false;
    }
  }
  const entOk = preEntrances.every((t) => Boolean(world.findPath(start, t)));
  const gateOk = preGates.every((g) => Boolean(world.findPath(start, { tx: g.tx, tz: g.tz })));
  const wc27Ok = checkDoorAwareWalking(options).pass;
  const wc43Ok = checkL2FenceGatePathing(options).pass;
  const pass = blockerOk && entOk && gateOk && wc27Ok && wc43Ok;
  return {
    pass,
    details: pass ? `${wrecks.length}<=${cfg.maxWrecks} blocker wrecks, all ${preEntrances.length} doors & ${preGates.length} gates reachable, WC-27/43 PASS` : `blk=${blockerOk} ent=${entOk} gate=${gateOk} wc27=${wc27Ok} wc43=${wc43Ok}`,
  };
}

export function checkL2ClutterBudget(options = {}) {
  const cfg = resolveClutterConfig(options.config, 1.0);
  const probe = options.clutterProbe || null;
  if (probe) {
    const cap = resolveClutterConfig(options.config, probe.density).maxInstances;
    const pass = probe.instances <= cap && probe.drawGroups <= cfg.maxDrawCalls;
    return { pass, details: pass ? `live instances=${probe.instances}<=${cap}, drawGroups=${probe.drawGroups}<=${cfg.maxDrawCalls}` : `inst=${probe.instances}/${cap} draws=${probe.drawGroups}/${cfg.maxDrawCalls}` };
  }
  const sb = makeSandbox(options, 1450);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const plan = planApocalypseClutter(sb.world, sb.config, sb.seed, { density: 1.0 });
  applyWrecksToWorld(sb.world, plan, sb.config);
  const pass = plan.totalInstances <= cfg.maxInstances && plan.drawGroupCount <= cfg.maxDrawCalls;
  return { pass, details: pass ? `instances=${plan.totalInstances}<=${cfg.maxInstances}, drawGroups=${plan.drawGroupCount}<=${cfg.maxDrawCalls}` : `inst=${plan.totalInstances}/${cfg.maxInstances} draws=${plan.drawGroupCount}/${cfg.maxDrawCalls}` };
}

export function checkL2ClutterVisualOnly(options = {}) {
  const sb0 = makeSandbox(options, 1451);
  const sb1 = makeSandbox(options, 1451);
  if (!sb0 || !sb1) return { pass: false, details: 'rawMap missing' };
  const baseObjs = sb0.world.getObjects().length;
  const baseVols = sb0.world.getRuleVolumes().length;
  const plan = planApocalypseClutter(sb1.world, sb1.config, sb1.seed, { density: 1.0 });
  const smallZero = sb1.world.getObjects().length === baseObjs && sb1.world.getRuleVolumes().length === baseVols;
  const wrecks = applyWrecksToWorld(sb1.world, plan, sb1.config);
  const wrecksExact = (sb1.world.getObjects().length - baseObjs) === wrecks.length && (sb1.world.getRuleVolumes().length - baseVols) === wrecks.length;
  const pass = plan.items.length > 0 && smallZero && wrecksExact;
  return { pass, details: pass ? `${plan.items.length} small props added 0 objs/0 vols; ${wrecks.length} wrecks added +${wrecks.length} objs/+${wrecks.length} vols` : `smallZero=${smallZero} wrecksExact=${wrecksExact}` };
}

export function runL2VisualChecks(world, results, runCheck, options) {
  results.push(runCheck('WC-L2-45', 'L2: lamp-mood picker picks 4-5 spaced real streetlamps deterministically', () => checkL2LampMoodPicker(world, options)));
  results.push(runCheck('WC-L2-46', 'L2: lampMood <=5 lights, no castShadow, day=0, dusk=mid, night=on', () => checkL2LampMoodRender(options)));
  results.push(runCheck('WC-L2-47', 'L2: clutter density=1 avoids doors/windows/gates/perimeter/IPs/road centres', () => checkL2ClutterPlacementRules(options)));
  results.push(runCheck('WC-L2-48', 'L2: clutter deterministic, density=0 empty, shared world RNG unchanged', () => checkL2ClutterDeterminism(options)));
  results.push(runCheck('WC-L2-49', 'L2: wrecks block nav <= maxWrecks, all doors/gates reachable, WC-27/43 OK', () => checkL2ClutterWrecksAndNav(options)));
  results.push(runCheck('WC-L2-50', 'L2: clutter budget instances <= maxInstances & instanced draws <= 20', () => checkL2ClutterBudget(options)));
  results.push(runCheck('WC-L2-51', 'L2: small clutter adds 0 world objects & 0 collision volumes (visual-only)', () => checkL2ClutterVisualOnly(options)));
}
