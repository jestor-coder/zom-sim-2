// === WORLD_CHECK ===
// Pure generic map & world verification suite (no Three.js, no DOM, no window).
// Zero hardcoded map coordinates or place names — works on ANY loaded map.

import { TAGS, getMissingRequiredTags, isObjectBlockingMove } from '../world/worldIndex.js';

function runSafe(id, title, fn) {
  try {
    const res = fn();
    return { id, title, pass: Boolean(res.pass), details: String(res.details || '') };
  } catch (err) {
    return { id, title, pass: false, details: `EXCEPTION: ${err?.message || String(err)}` };
  }
}

function validatePathSteps(world, path, opts) {
  if (!Array.isArray(path) || path.length === 0) return 'empty path';
  for (let i = 0; i < path.length; i += 1) {
    const s = path[i];
    if (!world.isWalkable(s.tx, s.tz, opts)) return `blocked (${s.tx},${s.tz})@${i}`;
    if (i > 0) {
      const p = path[i - 1];
      const dx = s.tx - p.tx;
      const dz = s.tz - p.tz;
      if (Math.abs(dx) > 1 || Math.abs(dz) > 1) return `jump (${p.tx},${p.tz})->(${s.tx},${s.tz})`;
      if (dx !== 0 && dz !== 0 && (!world.isWalkable(p.tx + dx, p.tz, opts) || !world.isWalkable(p.tx, p.tz + dz, opts))) {
        return `corner-cut (${p.tx},${p.tz})->(${s.tx},${s.tz})`;
      }
    }
  }
  return null;
}

function findHomeStartTile(world) {
  const homes = world.objectsWith(TAGS.HOME_BASE);
  const pool = homes.length ? homes : world.objectsWith(TAGS.BUILDING);
  for (const b of pool) {
    const t = world.getEntranceTile(b);
    if (t && world.isWalkable(t.tx, t.tz)) return t;
  }
  return null;
}

function findOneTileThrust(world, objs, bothSides) {
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const obj of objs) {
    if (obj.footprint.w !== 1 || obj.footprint.d !== 1 || world.isWalkable(obj.tx, obj.tz)) continue;
    for (const [dx, dz] of dirs) {
      if (!world.isWalkable(obj.tx - dx, obj.tz - dz)) continue;
      if (bothSides && !world.isWalkable(obj.tx + dx, obj.tz + dz)) continue;
      return { obj, fromTx: obj.tx - dx, fromTz: obj.tz - dz, dx, dz };
    }
  }
  return null;
}

function expectedRealSize(obj, scaleTargets) {
  const t = obj.sizeId ? scaleTargets[obj.sizeId] : null;
  if (!t || t.mode === 'building') return null;
  const isNS = ['N', 'S'].includes(String(obj.facing || 'S').toUpperCase());
  if (t.mode === 'length') {
    const len = Number(t.length);
    const wid = Number(t.width ?? len * 0.42);
    return { x: isNS ? wid : len, y: Number(t.height ?? 1.5), z: isNS ? len : wid };
  }
  const wid = Number(t.collisionWidth ?? t.width ?? 1.0);
  const dep = Number(t.collisionDepth ?? t.depth ?? wid);
  return { x: isNS ? wid : dep, y: Number(t.height ?? 1.5), z: isNS ? dep : wid };
}

// === RUN_WORLD_CHECK ===
export function runWorldCheck(world, options = {}) {
  const version = options.version || 'v2.L1.0';
  const mapInfo = world.getMapInfo();
  const seed = options.seed ?? world.getSeed();
  const scaleTargets = options.config?.scale?.targets || {};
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
    const origG = s.props.glass; const origB = Boolean(s.props.boarded);
    let ruleOk = false;
    try {
      const b1 = !world.isWalkable(wt.tx, wt.tz);
      world.setGlass(s.id, 'broken', { silent: true });
      world.setBoarded(s.id, false, { silent: true });
      const b2 = world.isWalkable(wt.tx, wt.tz);
      world.setBoarded(s.id, true, { silent: true });
      const b3 = !world.isWalkable(wt.tx, wt.tz);
      ruleOk = b1 && b2 && b3;
    } finally {
      world.setGlass(s.id, origG, { silent: true });
      world.setBoarded(s.id, origB, { silent: true });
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
    const adjPool = [...world.objectsWith(TAGS.CHOPPABLE).slice(0, 6), ...world.objectsWith(TAGS.LOOTABLE).slice(0, 8)];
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

  results.push(runSafe('WC-12B', 'Blocker collision boxes & footprints match real size (±10%)', () => {
    const volByObj = new Map();
    for (const v of world.getRuleVolumes()) if (v.blocksMove && v.objectId) volByObj.set(v.objectId, v);
    const fails = []; let checked = 0; let rects = 0;
    for (const o of world.getObjects()) {
      if (o.kind === 'building' || !isObjectBlockingMove(o, 'survivor')) continue;
      const exp = expectedRealSize(o, scaleTargets);
      if (!exp) continue;
      checked += 1;
      const v = volByObj.get(o.id);
      if (!v) { fails.push(`noVol:${o.id}`); continue; }
      const vx = v.maxX - v.minX; const vy = v.maxY - v.minY; const vz = v.maxZ - v.minZ;
      if (Math.abs(vx - exp.x) / exp.x > 0.1 || Math.abs(vy - exp.y) / exp.y > 0.1 || Math.abs(vz - exp.z) / exp.z > 0.1) {
        fails.push(`size:${o.id}(${vx.toFixed(2)}x${vz.toFixed(2)} vs ${exp.x.toFixed(2)}x${exp.z.toFixed(2)})`);
      }
      if (o.kind !== 'door' && o.kind !== 'window') {
        const ew = Math.max(1, Math.ceil(exp.x / mapInfo.tileSizeM));
        const ed = Math.max(1, Math.ceil(exp.z / mapInfo.tileSizeM));
        if (o.footprint.w !== ew || o.footprint.d !== ed) fails.push(`fp:${o.id}(${o.footprint.w}x${o.footprint.d}!=${ew}x${ed})`);
        if (Math.abs(exp.x - exp.z) > 0.5) rects += 1;
      }
    }
    return { pass: checked > 0 && rects > 0 && fails.length === 0, details: fails.length ? fails.slice(0, 4).join('; ') : `${checked} blockers (${rects} rectangles) within ±10% of settings.json` };
  }));

  const allPass = results.every((r) => r.pass);
  return { version, mapId: mapInfo.id, seed, date: options.date || new Date().toISOString(), allPass, summary: allPass ? 'ALL PASS' : 'FAIL', results };
}

export function formatWorldCheckReport(report) {
  const lines = [
    `Zombie Sim World Check — ${report.version}`,
    `Map: ${report.mapId} | Seed: ${report.seed} | Date: ${report.date}`,
    `Summary: ${report.summary}`,
    '',
  ];
  for (const r of report.results) lines.push(`${r.pass ? 'PASS' : 'FAIL'}  ${r.id}  ${r.title}  (${r.details})`);
  return lines.join('\n') + '\n';
}
