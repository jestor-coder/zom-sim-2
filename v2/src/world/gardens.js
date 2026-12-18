// === VEGETABLE_GARDENS ===
// Pure deterministic yard garden placement, on-demand / hourly regrowth math, harvest/tend
// verbs, and Download Log stats. Non-solid (walkable), persisted in snapshots, ignored by zombies.
// Zero Three.js, zero DOM, zero window.

import { createRng, hashSeed } from '../core/rng.js';
import { TAGS } from './tags.js';
import { computePerimeterLayout } from './fencePerimeter.js';

const SECONDS_PER_DAY = 86400;
const CARDINALS = [[1, 0, 'W'], [-1, 0, 'E'], [0, 1, 'N'], [0, -1, 'S']];
const BLOCKED_GARDEN_TERRAIN = new Set(['road', 'sidewalk', 'pad', 'water', 'jungle', 'park_lot']);

export function resolveGardenConfig(config = null) {
  const g = config?.garden || {};
  return {
    plotCount: Math.max(0, Math.min(8, Math.floor(Number(g.plotCount ?? 4)))),
    regrowDays: Math.max(0.25, Number(g.regrowDays ?? 3)),
    yield: Math.max(1, Math.floor(Number(g.yield ?? 4))),
    firstRipeDays: Math.max(0.1, Number(g.firstRipeDays ?? 2)),
    tendBoostPct: Math.max(1, Math.min(80, Number(g.tendBoostPct ?? 20))),
    tendCooldownSec: Math.max(60, Number(g.tendCooldownSec ?? 3600)),
    tendWish: Number(g.tendWish ?? 24),
  };
}

export function isPlotRipe(plot, nowGameSec) {
  if (!plot || plot.kind !== 'garden_plot') return false;
  const readyAt = Number(plot.props?.readyAtGameSec ?? Infinity);
  return Number.isFinite(nowGameSec) ? nowGameSec >= readyAt : plot.props?.state === 'ripe';
}

export function makeGardenPlotObject({ id, tx, tz, buildingId, searchIp, readyAtGameSec, ripe = false, yieldQty = 4 }, tileSizeM = 2) {
  return {
    id: String(id), kind: 'garden_plot', name: 'Vegetable Garden', tags: [TAGS.GARDEN],
    anchorTx: tx, anchorTz: tz, tx, tz, w: 1, d: 1, facing: 'S',
    pose: { x: (tx + 0.5) * tileSizeM, y: 0, z: (tz + 0.5) * tileSizeM, facing: 'S' },
    footprint: { tx, tz, w: 1, d: 1 }, bounds: { sizeX: 1.6, sizeY: 0.45, sizeZ: 1.6 },
    sizeId: null, asset: null,
    interactionPoints: { search: { tx: searchIp.tx, tz: searchIp.tz, facing: searchIp.facing || 'S' } },
    props: {
      buildingId: buildingId ? String(buildingId) : null,
      state: ripe ? 'ripe' : 'growing',
      readyAtGameSec: Number(readyAtGameSec) || 0,
      lastTendedAtGameSec: null,
      harvests: 0,
      contents: ripe ? [{ item: 'food', qty: Math.max(1, Math.floor(Number(yieldQty) || 4)) }] : [],
    },
  };
}

export function syncGardenPlotsRipeness(objects, nowGameSec, config = null, events = null) {
  if (!Array.isArray(objects) || !Number.isFinite(nowGameSec)) return 0;
  const gCfg = resolveGardenConfig(config);
  let changed = 0;
  for (const obj of objects) {
    if (!obj || obj.kind !== 'garden_plot') continue;
    const shouldBeRipe = isPlotRipe(obj, nowGameSec);
    const nextState = shouldBeRipe ? 'ripe' : 'growing';
    const hasFood = Array.isArray(obj.props?.contents) && obj.props.contents.some((c) => c.item === 'food' && c.qty > 0);
    if (obj.props.state !== nextState || (shouldBeRipe && !hasFood) || (!shouldBeRipe && hasFood)) {
      obj.props.state = nextState;
      obj.props.contents = shouldBeRipe ? [{ item: 'food', qty: gCfg.yield }] : [];
      changed += 1;
    }
  }
  if (changed > 0 && events && typeof events.emit === 'function') {
    events.emit('world:changed', { type: 'gardenRipen', kind: 'garden_plot', changed });
  }
  return changed;
}

function isNearPlot(body, world, obj) {
  const bt = body.getTile(world);
  if (Math.abs(bt.tx - obj.tx) + Math.abs(bt.tz - obj.tz) <= 1) return true;
  const ip = obj.interactionPoints?.search;
  return Boolean(ip && Math.abs(bt.tx - ip.tx) + Math.abs(bt.tz - ip.tz) <= 1);
}

// === HARVEST_GARDEN_PLOT ===
export function harvestGardenPlot(body, world, plotId, config = null, opts = null) {
  if (!body || !world) return { ok: false, reason: 'invalid_body' };
  const obj = world.getObject(plotId);
  if (!obj || obj.kind !== 'garden_plot') return { ok: false, reason: 'not_a_garden' };
  if (!isNearPlot(body, world, obj)) return { ok: false, reason: 'too_far' };
  const nowSec = Number.isFinite(opts?.nowGameSec) ? Number(opts.nowGameSec) : (typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0);
  const gCfg = resolveGardenConfig(config);
  if (!isPlotRipe(obj, nowSec)) return { ok: false, reason: 'not_ripe', readyAtGameSec: obj.props?.readyAtGameSec ?? 0 };
  body.facePoint(obj.pose.x, obj.pose.z);
  let taken = 0;
  for (let i = 0; i < gCfg.yield; i += 1) {
    if (!body.canAddItem('food', 1)) {
      if (typeof opts?.makeRoom === 'function') opts.makeRoom();
      if (!body.canAddItem('food', 1)) break;
    }
    if (body.addItem('food', 1).ok) taken += 1;
  }
  if (taken <= 0) return { ok: false, reason: 'inventory_full' };
  const overflow = Math.max(0, gCfg.yield - taken);
  if (overflow > 0 && typeof world.addFloorDrop === 'function') world.addFloorDrop(obj.tx, obj.tz, [{ item: 'food', qty: overflow }]);
  const nextReady = nowSec + gCfg.regrowDays * SECONDS_PER_DAY;
  world.updateGardenPlot(plotId, { state: 'growing', readyAtGameSec: nextReady, harvests: Number(obj.props?.harvests || 0) + 1, contents: [] });
  return { ok: true, reason: 'harvested', qty: taken, readyAtGameSec: nextReady };
}

// === TEND_GARDEN_PLOT ===
export function tendGardenPlot(body, world, plotId, config = null, opts = null) {
  if (!body || !world) return { ok: false, reason: 'invalid_body' };
  const obj = world.getObject(plotId);
  if (!obj || obj.kind !== 'garden_plot') return { ok: false, reason: 'not_a_garden' };
  if (!isNearPlot(body, world, obj)) return { ok: false, reason: 'too_far' };
  const nowSec = Number.isFinite(opts?.nowGameSec) ? Number(opts.nowGameSec) : (typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0);
  const gCfg = resolveGardenConfig(config);
  if (isPlotRipe(obj, nowSec)) return { ok: false, reason: 'already_ripe' };
  const lastTend = obj.props?.lastTendedAtGameSec;
  if (Number.isFinite(lastTend) && (nowSec - lastTend) < gCfg.tendCooldownSec) return { ok: false, reason: 'tend_cooldown' };
  body.facePoint(obj.pose.x, obj.pose.z);
  const rem = Math.max(0, Number(obj.props?.readyAtGameSec ?? nowSec) - nowSec);
  const nextReady = nowSec + rem * (1 - gCfg.tendBoostPct / 100);
  const ripeNow = nowSec >= nextReady;
  world.updateGardenPlot(plotId, {
    state: ripeNow ? 'ripe' : 'growing', readyAtGameSec: nextReady, lastTendedAtGameSec: nowSec,
    contents: ripeNow ? [{ item: 'food', qty: gCfg.yield }] : [],
  });
  return { ok: true, reason: 'tended', readyAtGameSec: nextReady };
}

function buildGardenForbidden(world) {
  const forb = new Set();
  const mark = (tx, tz) => forb.add(`${tx},${tz}`);
  for (const o of world.getObjects()) {
    const fp = o.footprint || { tx: o.tx, tz: o.tz, w: o.w || 1, d: o.d || 1 };
    for (let z = fp.tz; z < fp.tz + fp.d; z += 1) for (let x = fp.tx; x < fp.tx + fp.w; x += 1) mark(x, z);
    if (o.kind === 'door') {
      mark(o.tx, o.tz);
      if (o.props?.insideTile) mark(o.props.insideTile.tx, o.props.insideTile.tz);
      if (o.props?.outsideTile) mark(o.props.outsideTile.tx, o.props.outsideTile.tz);
    }
    if (o.kind === 'window') {
      mark(o.tx, o.tz);
      for (const side of [o.props?.insideTile, o.props?.outsideTile]) {
        if (!side) continue;
        mark(side.tx, side.tz);
        for (const [dx, dz] of CARDINALS) mark(side.tx + dx, side.tz + dz);
      }
    }
    for (const ip of Object.values(o.interactionPoints || {})) {
      if (ip && Number.isFinite(ip.tx) && Number.isFinite(ip.tz)) mark(ip.tx, ip.tz);
    }
  }
  for (const home of world.objectsWith(TAGS.HOME_BASE)) {
    const { fences, gates } = computePerimeterLayout(world, home.id);
    for (const p of fences) mark(p.tx, p.tz);
    for (const p of gates) mark(p.tx, p.tz);
  }
  return forb;
}

// === PLAN_GARDEN_PLOTS ===
export function planGardenPlots(world, config = null, rngOrSeed = null) {
  if (!world) return [];
  const gCfg = resolveGardenConfig(config);
  if (gCfg.plotCount <= 0) return [];
  const { size, tileSizeM } = world.getMapInfo();
  const baseSeed = typeof rngOrSeed === 'number'
    ? rngOrSeed
    : (rngOrSeed && typeof rngOrSeed.getSeed === 'function' ? rngOrSeed.getSeed() : world.getSeed());
  const gRng = createRng((hashSeed(baseSeed) ^ 0x6a2d4e1f) >>> 0);
  const forbidden = buildGardenForbidden(world);
  const botRadius = Number(config?.bots?.radiusM ?? 0.35);
  const homes = world.objectsWith(TAGS.HOME_BASE);
  const start = homes.length ? world.getEntranceTile(homes[0]) : null;
  const reach = start ? world.floodFill(start) : null;

  const houses = world.objectsWith(TAGS.BUILDING)
    .filter((b) => /^house_|^maple_house/.test(String(b.id || '')))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  if (!houses.length) return [];

  const maple = houses.filter((h) => h.id === 'maple_house');
  const others = houses.filter((h) => h.id !== 'maple_house');
  for (let i = others.length - 1; i > 0; i -= 1) {
    const j = gRng.int(0, i);
    const tmp = others[i]; others[i] = others[j]; others[j] = tmp;
  }
  const orderedHouses = [...maple, ...others];
  const startGameSec = typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 28800;
  const readyAt = startGameSec + gCfg.firstRipeDays * SECONDS_PER_DAY;
  const picked = [];

  for (const h of orderedHouses) {
    if (picked.length >= gCfg.plotCount) break;
    const fp = h.footprint;
    const cands = [];
    for (let z = Math.max(2, fp.tz - 3); z <= Math.min(size - 3, fp.tz + fp.d + 2); z += 1) {
      for (let x = Math.max(2, fp.tx - 3); x <= Math.min(size - 3, fp.tx + fp.w + 2); x += 1) {
        if (x >= fp.tx && x < fp.tx + fp.w && z >= fp.tz && z < fp.tz + fp.d) continue;
        const dFp = Math.max(0, fp.tx - x, x - (fp.tx + fp.w - 1)) + Math.max(0, fp.tz - z, z - (fp.tz + fp.d - 1));
        if (dFp < 1 || dFp > 3 || forbidden.has(`${x},${z}`)) continue;
        const tType = world.getTileType(x, z);
        if (!tType || BLOCKED_GARDEN_TERRAIN.has(tType) || !world.isWalkable(x, z)) continue;
        if (reach && !reach.has(`${x},${z}`)) continue;
        if (picked.some((p) => Math.hypot(p.tx - x, p.tz - z) < 5)) continue;
        let allNbrOk = true; let searchIp = null;
        for (const [dx, dz, face] of CARDINALS) {
          const nx = x + dx; const nz = z + dz;
          if (!world.isWalkable(nx, nz)) { allNbrOk = false; break; }
          if (!searchIp && (!reach || reach.has(`${nx},${nz}`))) {
            const c = world.tileToWorldCenter(nx, nz);
            if (typeof world.isCircleClear !== 'function' || world.isCircleClear(c.x, c.z, botRadius)) searchIp = { tx: nx, tz: nz, facing: face };
          }
        }
        if (!allNbrOk || !searchIp) continue;
        const pc = world.tileToWorldCenter(x, z);
        if (typeof world.isCircleClear === 'function' && !world.isCircleClear(pc.x, pc.z, botRadius)) continue;
        cands.push({ tx: x, tz: z, searchIp });
      }
    }
    if (!cands.length) continue;
    const chosen = cands[gRng.int(0, cands.length - 1)];
    picked.push({ id: `garden_plot_${picked.length + 1}`, tx: chosen.tx, tz: chosen.tz, buildingId: h.id, searchIp: chosen.searchIp, readyAtGameSec: readyAt, yieldQty: gCfg.yield, tileSizeM });
  }
  return picked;
}

export function getGardenStats(world, nowGameSec = null) {
  if (!world) return [];
  const now = Number.isFinite(nowGameSec) ? nowGameSec : (typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0);
  return world.objectsWith(TAGS.GARDEN).map((p) => {
    const ripe = isPlotRipe(p, now);
    const remSec = ripe ? 0 : Math.max(0, Number(p.props?.readyAtGameSec ?? 0) - now);
    return {
      id: p.id, buildingId: p.props?.buildingId || '-', state: ripe ? 'ripe' : 'growing',
      ripeInDays: Math.round((remSec / SECONDS_PER_DAY) * 100) / 100, harvests: Math.floor(Number(p.props?.harvests || 0)),
    };
  });
}

export function formatGardensSection(gardenStats = null) {
  if (!Array.isArray(gardenStats) || !gardenStats.length) return [];
  const lines = ['--- Gardens ---'];
  for (const g of gardenStats) {
    lines.push(`  ${g.id} (${g.buildingId}): ${g.state} | ${g.state === 'ripe' ? 'ripe now' : `ripe in ${Number(g.ripeInDays).toFixed(2)}d`} | harvests=${g.harvests}`);
  }
  return lines;
}
