// === CLUTTER_PLACEMENT ===
// Pure deterministic apocalypse clutter & wrecked-car placement (NO Three.js, NO DOM, NO window).
// Uses its own seeded RNG (never touches the shared world RNG), enforces all keep-clear rules
// (doors, windows, gates, fence perimeter, IPs, spawns, helipads, water, road centres, blockers),
// and registers wrecked cars as real blockers while preserving reachability of all doors & gates.

import { createRng, hashSeed } from '../core/rng.js';
import { TAGS } from './tags.js';
import { computePerimeterLayout } from './fencePerimeter.js';
import { resolveObjectBounds } from './collision.js';

const SHOULDERS = new Set(['sidewalk', 'park_lot', 'lawn', 'yard', 'army_ground']);

export function resolveClutterConfig(config, overrideDensity = undefined) {
  const c = config?.clutter || {};
  const maxD = Math.max(1, Number(c.maxDensity ?? 3));
  const rawD = overrideDensity !== undefined && Number.isFinite(Number(overrideDensity))
    ? Number(overrideDensity) : Number(c.density ?? 1.0);
  const density = Math.max(0, Math.min(maxD, Number.isFinite(rawD) ? rawD : 1.0));
  const baseMax = Math.max(1, Math.floor(Number(c.maxInstances ?? 450)));
  return {
    density,
    seedSalt: Number(c.seedSalt ?? 7919),
    maxInstances: density <= 0 ? 0 : Math.floor(baseMax * Math.max(1, density)),
    baseMaxInstances: baseMax,
    maxWrecks: Math.max(0, Math.floor(Number(c.maxWrecks ?? 8))),
    minWreckSpacingM: Math.max(2, Number(c.minWreckSpacingM ?? 6)),
    keepClearDoorTiles: Math.max(1, Math.floor(Number(c.keepClearDoorTiles ?? 2))),
    decalYMin: Number(c.decalYMin ?? 0.015),
    decalYMax: Number(c.decalYMax ?? 0.028),
    wreckMaxTiltRad: Math.max(0, Number(c.wreckMaxTiltRad ?? 0.08)),
    wreckTintHex: String(c.wreckTintHex || '#66625a'),
    maxDrawCalls: Math.max(1, Math.floor(Number(c.maxDrawCalls ?? 20))),
    types: c.types || {},
  };
}

export function makeWreckVehicleObject({ id, tx, tz, facing = 'E', sizeId = 'sedan', vehicleType = 'sedan', searchIp }, tileSizeM, config) {
  const raw = {
    id: String(id), kind: 'vehicle', name: `Wrecked ${vehicleType}`,
    tags: ['vehicle', 'wreck', TAGS.BLOCKS_MOVE, TAGS.LOOTABLE],
    anchorTx: tx, anchorTz: tz, tx, tz, w: 1, d: 1, facing,
    footprint: { tx, tz, w: 1, d: 1 }, sizeId, asset: null,
    interactionPoints: { search: { ...searchIp } },
    props: { vehicleType, isWreck: true, contents: [] },
  };
  const r = resolveObjectBounds(raw, config?.scale?.targets || {}, tileSizeM, Number(config?.collision?.wallThicknessM) || 0.34, Number(config?.buildings?.wallHeightM) || 3.0, config?.windows || null);
  return { ...raw, footprint: r.footprint, tx: r.footprint.tx, tz: r.footprint.tz, w: r.footprint.w, d: r.footprint.d, pose: r.pose, bounds: r.bounds };
}

export function isRoadCentreTile(grid, size, tx, tz) {
  if (tx < 0 || tz < 0 || tx >= size || tz >= size || grid[tz][tx] !== 'road') return false;
  const nR = tz > 0 && grid[tz - 1][tx] === 'road';
  const sR = tz + 1 < size && grid[tz + 1][tx] === 'road';
  const wR = tx > 0 && grid[tz][tx - 1] === 'road';
  const eR = tx + 1 < size && grid[tz][tx + 1] === 'road';
  if (nR && sR && wR && eR) return true;
  const hasShoulder = (tz > 0 && SHOULDERS.has(grid[tz - 1][tx])) || (tz + 1 < size && SHOULDERS.has(grid[tz + 1][tx])) ||
    (tx > 0 && SHOULDERS.has(grid[tz][tx - 1])) || (tx + 1 < size && SHOULDERS.has(grid[tz][tx + 1]));
  return !hasShoulder;
}

function getRoadCurbOffset(grid, size, tx, tz, tileSizeM) {
  const push = tileSizeM * 0.28;
  if (tz > 0 && SHOULDERS.has(grid[tz - 1][tx])) return { ox: 0, oz: -push };
  if (tz + 1 < size && SHOULDERS.has(grid[tz + 1][tx])) return { ox: 0, oz: push };
  if (tx > 0 && SHOULDERS.has(grid[tz][tx - 1])) return { ox: -push, oz: 0 };
  if (tx + 1 < size && SHOULDERS.has(grid[tz][tx + 1])) return { ox: push, oz: 0 };
  return { ox: 0, oz: 0 };
}

export function buildClutterForbiddenSet(world, config = null) {
  const cfg = resolveClutterConfig(config);
  const { size } = world.getMapInfo();
  const grid = world.getTerrainGrid();
  const forbidden = new Set();
  const doorTiles = [];
  const mark = (tx, tz) => { if (tx >= 0 && tz >= 0 && tx < size && tz < size) forbidden.add(`${tx},${tz}`); };
  const markRect = (tx, tz, w, d) => { for (let z = tz; z < tz + d; z += 1) for (let x = tx; x < tx + w; x += 1) mark(x, z); };

  for (const obj of world.getObjects()) {
    const fp = obj.footprint || { tx: obj.tx, tz: obj.tz, w: obj.w || 1, d: obj.d || 1 };
    if (obj.kind !== 'floor_drop') markRect(fp.tx, fp.tz, fp.w, fp.d);
    if (obj.kind === 'water_source' && Array.isArray(obj.props?.tiles)) for (const pt of obj.props.tiles) mark(pt[0], pt[1]);
    if (obj.kind === 'door') {
      doorTiles.push({ tx: obj.tx, tz: obj.tz });
      if (obj.props?.insideTile) mark(obj.props.insideTile.tx, obj.props.insideTile.tz);
      if (obj.props?.outsideTile) mark(obj.props.outsideTile.tx, obj.props.outsideTile.tz);
      for (let dz = -cfg.keepClearDoorTiles; dz <= cfg.keepClearDoorTiles; dz += 1) {
        for (let dx = -cfg.keepClearDoorTiles; dx <= cfg.keepClearDoorTiles; dx += 1) mark(obj.tx + dx, obj.tz + dz);
      }
    }
    if (obj.kind === 'window' && obj.props?.wallTile) mark(obj.props.wallTile.tx, obj.props.wallTile.tz);
    for (const ip of Object.values(obj.interactionPoints || {})) {
      if (ip && Number.isFinite(ip.tx) && Number.isFinite(ip.tz)) mark(ip.tx, ip.tz);
    }
  }
  for (const home of world.objectsWith(TAGS.HOME_BASE)) {
    const { fences, gates } = computePerimeterLayout(world, home.id);
    for (const p of fences) mark(p.tx, p.tz);
    for (const p of gates) mark(p.tx, p.tz);
  }
  for (let z = 0; z < size; z += 1) {
    for (let x = 0; x < size; x += 1) {
      const t = grid[z][x];
      if (t === 'water' || t === 'jungle' || t === 'pad' || !world.isWalkable(x, z) || isRoadCentreTile(grid, size, x, z)) forbidden.add(`${x},${z}`);
    }
  }
  return { forbidden, doorTiles };
}

function buildPlaceTagMap(world) {
  const byTile = new Map();
  for (const pl of world.getPlaces()) {
    const b = pl.bounds;
    if (!b || !Array.isArray(pl.tags)) continue;
    for (let z = b.tz; z < b.tz + b.d; z += 1) {
      for (let x = b.tx; x < b.tx + b.w; x += 1) {
        const k = `${x},${z}`;
        if (!byTile.has(k)) byTile.set(k, new Set());
        const set = byTile.get(k);
        for (const t of pl.tags) set.add(t);
      }
    }
  }
  return byTile;
}

function shuffleInPlace(arr, rng) {
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = rng.int(0, i);
    const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
  }
  return arr;
}

// === PLAN_APOCALYPSE_CLUTTER ===
export function planApocalypseClutter(world, config = null, seed = null, options = {}) {
  const cfg = resolveClutterConfig(config, options.density);
  if (!world || cfg.density <= 0) {
    return { density: 0, items: [], wreckCandidates: [], wrecks: [], wrkTarget: 0, drawGroupCount: 0, totalInstances: 0 };
  }

  const baseSeed = Number.isFinite(seed) ? seed : world.getSeed();
  const cRng = createRng((hashSeed(baseSeed) ^ hashSeed(cfg.seedSalt)) >>> 0);
  const { size, tileSizeM } = world.getMapInfo();
  const grid = world.getTerrainGrid();
  const { forbidden, doorTiles } = buildClutterForbiddenSet(world, config);
  const placeTags = buildPlaceTagMap(world);

  const bldgTiles = new Set();
  for (const b of world.objectsWith(TAGS.BUILDING)) {
    const fp = b.footprint;
    for (let z = fp.tz; z < fp.tz + fp.d; z += 1) for (let x = fp.tx; x < fp.tx + fp.w; x += 1) bldgTiles.add(`${x},${z}`);
  }
  const nearBuilding = (x, z) => bldgTiles.has(`${x - 1},${z}`) || bldgTiles.has(`${x + 1},${z}`) || bldgTiles.has(`${x},${z - 1}`) || bldgTiles.has(`${x},${z + 1}`);
  const nearDoorApproach = (x, z) => doorTiles.some((d) => { const ch = Math.max(Math.abs(x - d.tx), Math.abs(z - d.tz)); return ch >= cfg.keepClearDoorTiles + 1 && ch <= cfg.keepClearDoorTiles + 2; });

  const pools = { wallAndAlley: [], sidewalkAndRoadEdge: [], industrial: [], rubbleZone: [], bloodZone: [], barrierZone: [], wreckZone: [] };
  for (let z = 1; z < size - 1; z += 1) {
    for (let x = 1; x < size - 1; x += 1) {
      const k = `${x},${z}`;
      if (forbidden.has(k)) continue;
      const t = grid[z][x];
      const pTags = placeTags.get(k);
      const isAlley = Boolean(pTags && (pTags.has('alley') || pTags.has('junkyard')));
      const isParking = t === 'park_lot' || Boolean(pTags && pTags.has('parking'));
      const isArmy = t === 'army_ground';
      const adjBldg = nearBuilding(x, z);
      const tileRec = { tx: x, tz: z, terrain: t, adjBldg, isAlley, isParking, isArmy };

      if (t === 'sidewalk' || isAlley || adjBldg) pools.wallAndAlley.push(tileRec);
      if (t === 'sidewalk' || t === 'road' || isAlley || isParking) pools.sidewalkAndRoadEdge.push(tileRec);
      if (isAlley || isParking || isArmy) pools.industrial.push(tileRec);
      if (adjBldg || isAlley || t === 'lawn' || t === 'yard' || t === 'park') pools.rubbleZone.push(tileRec);
      if (t === 'sidewalk' || t === 'yard' || isAlley || nearDoorApproach(x, z)) pools.bloodZone.push(tileRec);
      if (t === 'road' || t === 'sidewalk' || isParking || isArmy) pools.barrierZone.push(tileRec);
      if (isParking || isAlley || (t === 'road' && !isRoadCentreTile(grid, size, x, z))) pools.wreckZone.push(tileRec);
    }
  }
  for (const key of Object.keys(pools)) shuffleInPlace(pools[key], cRng);

  const items = [];
  const used = new Set();
  const wrkTarget = Math.min(cfg.maxWrecks, Math.round(Math.max(0, Number(cfg.types.wrecks?.count ?? 6)) * cfg.density));
  const limit = Math.max(0, cfg.maxInstances - wrkTarget);

  const pushProp = (category, assetKey, tile, opts = {}) => {
    if (items.length >= limit) return false;
    const k = `${tile.tx},${tile.tz}`;
    if (!opts.allowShare && used.has(k)) return false;
    if (!opts.allowShare) used.add(k);
    const c = world.tileToWorldCenter(tile.tx, tile.tz);
    const curb = tile.terrain === 'road' ? getRoadCurbOffset(grid, size, tile.tx, tile.tz, tileSizeM) : { ox: 0, oz: 0 };
    const jitter = opts.jitterM ?? 0.35;
    items.push({
      category, assetKey, tx: tile.tx, tz: tile.tz,
      x: c.x + curb.ox + (jitter > 0 ? cRng.range(-jitter, jitter) : 0),
      y: opts.y ?? 0,
      z: c.z + curb.oz + (jitter > 0 ? cRng.range(-jitter, jitter) : 0),
      rotX: opts.rotX ?? 0, rotY: opts.rotY ?? cRng.range(0, Math.PI * 2), rotZ: opts.rotZ ?? 0,
      scale: opts.scale ?? 1, tipped: Boolean(opts.tipped), decal: Boolean(opts.decal),
    });
    return true;
  };

  const scatter = (pool, typeKey, defCount, defProb, buildFn) => {
    const tCfg = cfg.types[typeKey] || {};
    const tgt = Math.round(Math.max(0, Number(tCfg.count ?? defCount)) * cfg.density);
    const prob = Math.min(1, Math.max(0.01, Number(tCfg.prob ?? defProb) * cfg.density));
    for (let i = 0, cnt = 0; i < pool.length && cnt < tgt && items.length < limit; i += 1) {
      if (cRng.next() > prob) continue;
      const spec = buildFn(tCfg);
      if (pushProp(typeKey, spec.assetKey, pool[i], spec.opts)) cnt += 1;
    }
  };

  // === CLUTTER_TYPES: TRASH_BAGS, LITTER, TIPPED_BINS, CRATES_PALLETS, TIRES, RUBBLE, CAR_DEBRIS, BARRIERS, BLOOD_STAINS ===
  scatter(pools.wallAndAlley, 'trashBags', 48, 0.14, (c) => ({
    assetKey: cRng.next() < 0.55 ? 'clut_trashbag_1' : 'clut_trashbag_2',
    opts: { scale: cRng.range(Number(c.scaleMin ?? 0.8), Number(c.scaleMax ?? 1.2)) },
  }));
  scatter(pools.sidewalkAndRoadEdge, 'litter', 110, 0.28, (c) => ({
    assetKey: 'litter_paper',
    opts: { scale: cRng.range(Number(c.scaleMin ?? 0.16), Number(c.scaleMax ?? 0.3)), y: cRng.range(cfg.decalYMin, cfg.decalYMax), decal: true, allowShare: true, jitterM: 0.5 },
  }));
  scatter(pools.wallAndAlley, 'tippedBins', 28, 0.09, (c) => {
    const isCan = cRng.next() < 0.6;
    const tipped = isCan || cRng.next() < 0.65;
    return { assetKey: isCan ? 'clut_trashcan' : 'clut_barrel', opts: { scale: cRng.range(Number(c.scaleMin ?? 0.9), Number(c.scaleMax ?? 1.05)), rotZ: tipped ? Math.PI * 0.5 : 0, tipped } };
  });
  scatter(pools.industrial, 'cratesPallets', 32, 0.12, (c) => ({
    assetKey: cRng.next() < 0.5 ? 'clut_pallet_broken' : 'clut_box_open',
    opts: { scale: cRng.range(Number(c.scaleMin ?? 0.9), Number(c.scaleMax ?? 1.1)) },
  }));
  scatter(pools.industrial, 'tires', 30, 0.1, (c) => ({
    assetKey: cRng.next() < 0.65 ? 'clut_wheel' : 'clut_wheels_stack',
    opts: { scale: cRng.range(Number(c.scaleMin ?? 0.9), Number(c.scaleMax ?? 1.1)) },
  }));
  scatter(pools.rubbleZone, 'rubble', 44, 0.12, (c) => ({
    assetKey: cRng.next() < 0.45 ? 'clut_cinderblock' : 'clut_rubble',
    opts: { scale: cRng.range(Number(c.scaleMin ?? 0.85), Number(c.scaleMax ?? 1.2)) },
  }));
  scatter(pools.sidewalkAndRoadEdge, 'carDebris', 26, 0.08, (c) => ({
    assetKey: cRng.next() < 0.55 ? 'clut_car_bumper' : 'clut_car_door',
    opts: { scale: cRng.range(Number(c.scaleMin ?? 0.9), Number(c.scaleMax ?? 1.2)) },
  }));
  scatter(pools.barrierZone, 'barriers', 16, 0.06, (c) => {
    const tipped = cRng.next() < 0.35;
    return { assetKey: 'clut_barrier_plastic', opts: { scale: cRng.range(Number(c.scaleMin ?? 0.95), Number(c.scaleMax ?? 1.05)), rotZ: tipped ? Math.PI * 0.5 : 0, tipped } };
  });
  scatter(pools.bloodZone, 'bloodStains', 38, 0.1, (c) => {
    const idx = cRng.int(1, 3);
    const sc = idx === 1 ? cRng.range(Number(c.scale1Min ?? 0.3), Number(c.scale1Max ?? 0.5)) : cRng.range(Number(c.scale23Min ?? 0.4), Number(c.scale23Max ?? 0.7));
    return { assetKey: `clut_blood_${idx}`, opts: { scale: sc, y: cRng.range(cfg.decalYMin, cfg.decalYMax), decal: true, allowShare: true, jitterM: 0.25 } };
  });

  // === CLUTTER_TYPE: WRECK_CANDIDATES ===
  const wreckCandidates = [];
  const vehPosList = world.getObjects().filter((o) => o.kind === 'vehicle').map((o) => ({ x: o.pose.x, z: o.pose.z }));
  const scaleTargets = config?.scale?.targets || {};
  const wallT = Number(config?.collision?.wallThicknessM) || 0.34;
  const wallH = Number(config?.buildings?.wallHeightM) || 3.0;

  for (const tile of pools.wreckZone) {
    if (wreckCandidates.length >= wrkTarget * 3) break;
    const isEW = tile.terrain === 'road' ? (grid[tile.tz][tile.tx - 1] === 'road' && grid[tile.tz][tile.tx + 1] === 'road') : cRng.next() < 0.5;
    const facing = isEW ? (cRng.next() < 0.5 ? 'E' : 'W') : (cRng.next() < 0.5 ? 'N' : 'S');
    const isPickup = cRng.next() < 0.35;
    const sizeId = isPickup ? 'pickup' : 'sedan';
    const assetKey = isPickup ? 'veh_pickup' : 'veh_sedan';
    const tmpObj = { kind: 'vehicle', tx: tile.tx, tz: tile.tz, anchorTx: tile.tx, anchorTz: tile.tz, w: 1, d: 1, facing, sizeId, footprint: { tx: tile.tx, tz: tile.tz, w: 1, d: 1 } };
    const resolved = resolveObjectBounds(tmpObj, scaleTargets, tileSizeM, wallT, wallH, config?.windows || null);
    const fp = resolved.footprint;

    let fpOk = true;
    for (let z = fp.tz; z < fp.tz + fp.d && fpOk; z += 1) for (let x = fp.tx; x < fp.tx + fp.w && fpOk; x += 1) if (forbidden.has(`${x},${z}`)) fpOk = false;
    if (!fpOk) continue;

    const cx = resolved.pose.x; const cz = resolved.pose.z;
    if (vehPosList.some((v) => Math.hypot(v.x - cx, v.z - cz) < cfg.minWreckSpacingM) ||
        wreckCandidates.some((w) => Math.hypot(w.x - cx, w.z - cz) < cfg.minWreckSpacingM)) continue;

    wreckCandidates.push({ tx: tile.tx, tz: tile.tz, x: cx, z: cz, facing, sizeId, assetKey, footprint: fp, bounds: resolved.bounds, tiltZ: cRng.range(-cfg.wreckMaxTiltRad, cfg.wreckMaxTiltRad) });
  }

  const drawGroups = new Set(items.map((it) => it.assetKey));
  for (const w of wreckCandidates.slice(0, wrkTarget)) drawGroups.add(w.assetKey);
  return { density: cfg.density, items, wreckCandidates, wrecks: [], wrkTarget, drawGroupCount: drawGroups.size, totalInstances: items.length, seed: baseSeed };
}

function findHomeStart(world) {
  const homes = world.objectsWith(TAGS.HOME_BASE);
  for (const b of (homes.length ? homes : world.objectsWith(TAGS.BUILDING))) {
    const ent = world.getEntranceTile(b);
    if (ent && world.isWalkable(ent.tx, ent.tz)) return ent;
  }
  return null;
}

function pickWreckSearchIp(world, fp, botRadius) {
  const ring = [];
  for (let x = fp.tx; x < fp.tx + fp.w; x += 1) ring.push({ tx: x, tz: fp.tz - 1, facing: 'S' }, { tx: x, tz: fp.tz + fp.d, facing: 'N' });
  for (let z = fp.tz; z < fp.tz + fp.d; z += 1) ring.push({ tx: fp.tx - 1, tz: z, facing: 'E' }, { tx: fp.tx + fp.w, tz: z, facing: 'W' });
  for (const pt of ring) {
    if (!world.isWalkable(pt.tx, pt.tz)) continue;
    const c = world.tileToWorldCenter(pt.tx, pt.tz);
    if (world.isCircleClear(c.x, c.z, botRadius)) return pt;
  }
  return null;
}

// === APPLY_WRECKS_TO_WORLD ===
export function applyWrecksToWorld(world, plan, config = null) {
  if (!world || !plan || !plan.wreckCandidates?.length || plan.density <= 0) return [];
  const cfg = resolveClutterConfig(config, plan.density);
  const botRadius = Number(config?.bots?.radiusM ?? 0.35);
  const start = findHomeStart(world);
  if (!start) return [];

  const baseReach = world.floodFill(start);
  const mustReach = [];
  for (const b of world.objectsWith(TAGS.BUILDING)) {
    const ent = world.getEntranceTile(b);
    if (ent && baseReach.has(`${ent.tx},${ent.tz}`)) mustReach.push(ent);
  }
  for (const home of world.objectsWith(TAGS.HOME_BASE)) {
    for (const g of computePerimeterLayout(world, home.id).gates) if (baseReach.has(`${g.tx},${g.tz}`)) mustReach.push({ tx: g.tx, tz: g.tz });
  }
  const existingIps = [];
  for (const o of world.getObjects()) {
    for (const ip of Object.values(o.interactionPoints || {})) {
      if (ip && Number.isFinite(ip.tx) && Number.isFinite(ip.tz) && baseReach.has(`${ip.tx},${ip.tz}`)) existingIps.push({ tx: ip.tx, tz: ip.tz });
    }
  }

  const placed = [];
  const target = Math.min(cfg.maxWrecks, plan.wrkTarget || cfg.maxWrecks);
  for (const cand of plan.wreckCandidates) {
    if (placed.length >= target) break;
    if (placed.some((p) => Math.hypot(p.x - cand.x, p.z - cand.z) < cfg.minWreckSpacingM)) continue;
    let clear = true;
    for (let z = cand.footprint.tz; z < cand.footprint.tz + cand.footprint.d && clear; z += 1) {
      for (let x = cand.footprint.tx; x < cand.footprint.tx + cand.footprint.w && clear; x += 1) if (!world.isWalkable(x, z)) clear = false;
    }
    if (!clear) continue;

    const id = `wreck_${String(placed.length + 1).padStart(2, '0')}`;
    const provisionalIp = pickWreckSearchIp(world, cand.footprint, botRadius);
    if (!provisionalIp) continue;
    const addedId = world.addWreckVehicle({ id, tx: cand.tx, tz: cand.tz, facing: cand.facing, sizeId: cand.sizeId, vehicleType: cand.sizeId, searchIp: provisionalIp }, { silent: true });
    if (!addedId) continue;

    const afterReach = world.floodFill(start);
    const wreckIpC = world.tileToWorldCenter(provisionalIp.tx, provisionalIp.tz);
    const allOk = afterReach.has(`${provisionalIp.tx},${provisionalIp.tz}`) &&
      world.isCircleClear(wreckIpC.x, wreckIpC.z, botRadius) &&
      mustReach.every((pt) => afterReach.has(`${pt.tx},${pt.tz}`)) &&
      existingIps.every((pt) => afterReach.has(`${pt.tx},${pt.tz}`) && world.isCircleClear(world.tileToWorldCenter(pt.tx, pt.tz).x, world.tileToWorldCenter(pt.tx, pt.tz).z, botRadius));

    if (!allOk) { world.removeWreckVehicle(id, { silent: true }); continue; }
    placed.push({ ...cand, id, searchIp: provisionalIp });
  }

  plan.wrecks = placed;
  const groups = new Set(plan.items.map((it) => it.assetKey));
  for (const w of placed) groups.add(w.assetKey);
  plan.drawGroupCount = groups.size;
  plan.totalInstances = plan.items.length + placed.length;
  return placed;
}
