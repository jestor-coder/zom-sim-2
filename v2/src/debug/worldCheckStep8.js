// === WORLD_CHECK_STEP8 ===
// Pure verification suite for Step 8 (NO Three.js, NO DOM, NO window):
// - WC-13: Clock (240s at 1x = 1 day, phases, tab-clamp, speed 0/4x, ?day/?hour)
// - WC-14: cameraClamp (random poses + hidden roof collisions + zero wobble after settling)
// - WC-16: Scale (reference figure 1.75 m, vehicles & buildings within ±10%, sedan not toy-sized)

import { createRng } from '../core/rng.js';
import { createEventBus } from '../core/events.js';
import { createGameClock } from '../clock/gameClock.js';
import {
  clampCameraPosition,
  findCollidingVolumes,
  stepCriticallyDamped,
} from '../camera/cameraClamp.js';
import { TAGS } from '../world/worldIndex.js';

// === WC-13: CLOCK ===
export function checkClock(config) {
  const timeCfg = config?.time || {};
  const daySec = Number(timeCfg.dayRealSeconds) || 240;
  const maxDt = Number(timeCfg.maxDt) || 0.05;
  const events = createEventBus();
  let hoursFired = 0;
  let daysFired = 0;
  events.on('clock:hour', () => { hoursFired += 1; });
  events.on('clock:day', () => { daysFired += 1; });

  const clock = createGameClock(timeCfg, { events });
  const t0 = clock.getTime();
  if (t0.day !== 1 || t0.hour !== 8 || t0.phase !== 'day' || t0.isNight !== false) {
    return { pass: false, details: `unexpected start time: D${t0.day} ${t0.hour}:00 (${t0.phase})` };
  }

  // Advance exactly 1 full game day (240 real seconds at 1x using 0.05s steps)
  const steps = Math.round(daySec / maxDt);
  for (let i = 0; i < steps; i += 1) clock.advance(maxDt);
  const t1 = clock.getTime();
  if (t1.day !== 2 || t1.hour !== 8 || t1.minute !== 0 || hoursFired !== 24 || daysFired !== 1) {
    return { pass: false, details: `1-day advance mismatch: D${t1.day} ${t1.hour}:${t1.minute} hEvt=${hoursFired} dEvt=${daysFired}` };
  }

  // Tab-switch clamp: huge dt=10s must clamp to maxDt (0.05s -> <= 20 game seconds)
  const beforeClamp = clock.getState().totalGameSeconds;
  clock.advance(10);
  const clampDelta = clock.getState().totalGameSeconds - beforeClamp;
  if (clampDelta <= 0 || clampDelta > 25) {
    return { pass: false, details: `tab-switch clamp failed: delta=${clampDelta.toFixed(1)}s` };
  }

  // Pause (0x) must not advance; 4x must advance 4x faster (60 real sec = 1 game day)
  clock.setSpeed(0);
  const beforePause = clock.getState().totalGameSeconds;
  clock.advance(0.05);
  if (clock.getState().totalGameSeconds !== beforePause) {
    return { pass: false, details: 'speed 0 failed to pause clock' };
  }
  clock.setTime({ day: 1, hour: 8, minute: 0 });
  clock.setSpeed(4);
  const steps4x = Math.round((daySec / 4) / maxDt);
  for (let i = 0; i < steps4x; i += 1) clock.advance(maxDt);
  const t4x = clock.getTime();
  if (t4x.day !== 2 || t4x.hour !== 8) {
    return { pass: false, details: `4x speed mismatch: D${t4x.day} ${t4x.hour}:00` };
  }

  // Verify phases and ?day/?hour overrides
  const phaseCases = [
    { day: 3, hour: 6, phase: 'dawn', isNight: false },
    { day: 3, hour: 12, phase: 'day', isNight: false },
    { day: 3, hour: 18, phase: 'dusk', isNight: false },
    { day: 3, hour: 22, phase: 'night', isNight: true },
    { day: 4, hour: 3, phase: 'night', isNight: true },
  ];
  for (const c of phaseCases) {
    const cClock = createGameClock(timeCfg, { startDay: c.day, startHour: c.hour });
    const now = cClock.getTime();
    if (now.day !== c.day || now.hour !== c.hour || now.phase !== c.phase || now.isNight !== c.isNight) {
      return { pass: false, details: `phase/?day/?hour fail at D${c.day} ${c.hour}h -> ${now.phase}` };
    }
  }

  return {
    pass: true,
    details: `${daySec}s@1x=1 day (24h/1d events), 0x/4x, dt clamp, dawn/day/dusk/night & ?day/?hour verified`,
  };
}

// === WC-14: CAMERA CLAMP ===
export function checkCameraClamp(world, config, seed = 1337) {
  const volumes = world.getRuleVolumes();
  const mapInfo = world.getMapInfo();
  const camCfg = config?.camera || {};
  const margin = Number(camCfg.clampMarginM ?? 0.3);
  const minY = Number(camCfg.minCameraYM ?? 0.8);
  const clampOpts = { margin, minY };
  const rng = createRng((Number(seed) || 1337) ^ 0x51a7);
  const fails = [];

  // 1. 60 seeded random camera poses across map (0..worldSizeM, y 0..12 m)
  let randomTested = 0;
  for (let i = 0; i < 60; i += 1) {
    const target = { x: rng.range(2, mapInfo.worldSizeM - 2), z: rng.range(2, mapInfo.worldSizeM - 2) };
    const pos = { x: target.x + rng.range(-18, 18), y: rng.range(0.1, 11), z: target.z + rng.range(-18, 18) };
    const safe = clampCameraPosition(pos, target, volumes, clampOpts);
    randomTested += 1;
    const hits = findCollidingVolumes(safe, volumes, margin * 0.5);
    if (hits.length > 0 || safe.y < minY - 1e-4) {
      fails.push(`rand#${i}:inside(${hits[0]?.id || 'ground'})`);
      break;
    }
  }

  // 2. Deliberate poses INSIDE walls & roofs (including hidden home_base roof while target is inside)
  const roofs = volumes.filter((v) => v.kind === 'roof');
  const walls = volumes.filter((v) => v.kind === 'building_wall');
  const home = world.objectsWith(TAGS.HOME_BASE)[0];
  let hiddenRoofVerified = false;

  const homeRoof = home ? roofs.find((v) => v.objectId === home.id) : null;
  const roofSample = roofs.slice(0, 15);
  if (homeRoof && !roofSample.includes(homeRoof)) roofSample.push(homeRoof);
  for (const rv of roofSample) {
    const cx = (rv.minX + rv.maxX) * 0.5;
    const cy = (rv.minY + rv.maxY) * 0.5;
    const cz = (rv.minZ + rv.maxZ) * 0.5;
    // Camera target sits INSIDE the building footprint (so roof mesh is visually hidden)
    const safe = clampCameraPosition({ x: cx, y: cy, z: cz }, { x: cx, z: cz }, volumes, clampOpts);
    if (!safe.clamped || safe.y < rv.maxY || findCollidingVolumes(safe, volumes, margin * 0.5).length > 0) {
      fails.push(`roofClip:${rv.id}`);
      break;
    }
    if (home && rv.objectId === home.id) hiddenRoofVerified = true;
  }

  for (const wv of walls.slice(0, 15)) {
    const cx = (wv.minX + wv.maxX) * 0.5;
    const cy = Math.max(minY, (wv.minY + wv.maxY) * 0.5);
    const cz = (wv.minZ + wv.maxZ) * 0.5;
    const safe = clampCameraPosition({ x: cx, y: cy, z: cz }, { x: cx + 2, z: cz + 2 }, volumes, clampOpts);
    if (!safe.clamped || findCollidingVolumes(safe, volumes, margin * 0.5).length > 0) {
      fails.push(`wallClip:${wv.id}`);
      break;
    }
  }

  // 3. Critically damped settling: 180 frames to settle, then 30 frames must have 0 wobble (< 1e-4 m)
  const smoothTime = Number(camCfg.smoothTime ?? 0.14);
  let val = 0;
  let vel = 0;
  const targetVal = 42.5;
  let overshot = false;
  for (let f = 0; f < 180; f += 1) {
    const step = stepCriticallyDamped(val, vel, targetVal, smoothTime, 1 / 60);
    if (step.value > targetVal + 1e-4) overshot = true;
    val = step.value;
    vel = step.velocity;
  }
  let maxWobble = 0;
  for (let f = 0; f < 30; f += 1) {
    const step = stepCriticallyDamped(val, vel, targetVal, smoothTime, 1 / 60);
    const diff = Math.abs(step.value - val);
    if (diff > maxWobble) maxWobble = diff;
    val = step.value;
    vel = step.velocity;
  }
  if (overshot || maxWobble > 1e-4 || Math.abs(val - targetVal) > 1e-3) {
    fails.push(`wobble(overshot=${overshot},maxDelta=${maxWobble.toExponential(2)})`);
  }

  return {
    pass: roofs.length > 0 && hiddenRoofVerified && fails.length === 0,
    details: fails.length
      ? fails.slice(0, 4).join('; ')
      : `${randomTested} random + 15 hidden roofs + 15 walls clear, settle wobble=${maxWobble.toExponential(1)}m`,
  };
}

// === WC-16: SCALE ===
export function checkScale(world, config, options = {}) {
  const tolPct = Number(config?.scale?.tolerancePct ?? 10);
  const targets = config?.scale?.targets || {};
  const scaleReport = options.scaleReport || null;
  const fails = [];

  if (scaleReport && Array.isArray(scaleReport.rows) && scaleReport.rows.length > 0) {
    for (const row of scaleReport.rows) {
      if (!row.pass) fails.push(`${row.label}(err=${row.errorPct.toFixed(1)}%)`);
    }
    const figRow = scaleReport.rows.find((r) => r.label === 'refFigure');
    const sedanRow = scaleReport.rows.find((r) => r.label === 'sedan' || r.label === 'police_car');
    if (!figRow || Math.abs(figRow.measured.height - 1.75) > 0.175) {
      fails.push('refFigure!=1.75m');
    }
    if (sedanRow && figRow && sedanRow.measured.length < figRow.measured.height * 2.0) {
      fails.push(`sedanToySized(${sedanRow.measured.length.toFixed(2)}m vs ${figRow.measured.height.toFixed(2)}m)`);
    }
    return {
      pass: fails.length === 0,
      details: fails.length
        ? fails.slice(0, 4).join('; ')
        : `${scaleReport.rows.length} live scale samples (ref ${figRow.measured.height.toFixed(2)}m, sedan ${sedanRow ? sedanRow.measured.length.toFixed(2) : '?'}m) within ±${tolPct}%`,
    };
  }

  // Headless (check.html) verification from settings.json + world object bounds
  const figH = Number(targets.refFigure?.height ?? 0);
  if (Math.abs(figH - 1.75) / 1.75 > tolPct / 100) fails.push(`refFigure=${figH}`);

  const seenVeh = new Set();
  let sedanLen = 0;
  for (const o of world.getObjects()) {
    if (o.kind !== 'vehicle') continue;
    const vType = o.sizeId || 'sedan';
    if (seenVeh.has(vType)) continue;
    seenVeh.add(vType);
    const tSpec = targets[vType];
    if (!tSpec) { fails.push(`noTarget:${vType}`); continue; }
    const actualLen = Math.max(o.bounds?.sizeX ?? 0, o.bounds?.sizeZ ?? 0);
    const err = Math.abs(actualLen - tSpec.length) / Math.max(tSpec.length, 1e-5);
    if (err > tolPct / 100) fails.push(`${vType}(${actualLen.toFixed(2)} vs ${tSpec.length})`);
    if (vType === 'sedan' || vType === 'police_car') sedanLen = actualLen;
  }

  if (sedanLen < figH * 2.0) fails.push(`sedanToySized(${sedanLen.toFixed(2)}m vs ${figH.toFixed(2)}m)`);

  const { tileSizeM } = world.getMapInfo();
  const bldgs = world.objectsWith(TAGS.BUILDING);
  for (const b of bldgs) {
    const expW = b.footprint.w * tileSizeM;
    const expD = b.footprint.d * tileSizeM;
    const err = Math.max(Math.abs((b.bounds?.sizeX ?? 0) - expW) / expW, Math.abs((b.bounds?.sizeZ ?? 0) - expD) / expD);
    if (err > tolPct / 100) fails.push(`bldg:${b.id}`);
  }

  return {
    pass: seenVeh.size > 0 && bldgs.length > 0 && fails.length === 0,
    details: fails.length
      ? fails.slice(0, 4).join('; ')
      : `refFigure=${figH.toFixed(2)}m, ${seenVeh.size} vehicle types (sedan=${sedanLen.toFixed(2)}m), ${bldgs.length} buildings within ±${tolPct}%`,
  };
}
