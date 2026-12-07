// === WORLD_CHECK ===
// Pure generic map & world verification suite (no Three.js, no DOM, no window).
// Zero hardcoded map coordinates or place names — works on ANY loaded map.

import { TAGS, getMissingRequiredTags } from '../world/worldIndex.js';

function runSafe(id, title, fn) {
  try {
    const res = fn();
    return {
      id,
      title,
      pass: Boolean(res.pass),
      details: String(res.details || ''),
    };
  } catch (err) {
    return {
      id,
      title,
      pass: false,
      details: `EXCEPTION: ${err?.message || String(err)}`,
    };
  }
}

function validatePathSteps(world, path, opts) {
  if (!Array.isArray(path) || path.length === 0) return 'empty path';
  for (let i = 0; i < path.length; i += 1) {
    const step = path[i];
    if (!world.isWalkable(step.tx, step.tz, opts)) {
      return `blocked tile (${step.tx},${step.tz}) at step ${i}`;
    }
    if (i > 0) {
      const prev = path[i - 1];
      const dx = step.tx - prev.tx;
      const dz = step.tz - prev.tz;
      if (Math.abs(dx) > 1 || Math.abs(dz) > 1) {
        return `non-adjacent jump (${prev.tx},${prev.tz})->(${step.tx},${step.tz})`;
      }
      if (dx !== 0 && dz !== 0) {
        if (!world.isWalkable(prev.tx + dx, prev.tz, opts) ||
            !world.isWalkable(prev.tx, prev.tz + dz, opts)) {
          return `diagonal corner cut (${prev.tx},${prev.tz})->(${step.tx},${step.tz})`;
        }
      }
    }
  }
  return null;
}

function findHomeStartTile(world) {
  const homes = world.objectsWith(TAGS.HOME_BASE);
  if (homes.length > 0) {
    const t = world.getEntranceTile(homes[0]);
    if (t && world.isWalkable(t.tx, t.tz)) return t;
  }
  const buildings = world.objectsWith(TAGS.BUILDING);
  for (const b of buildings) {
    const t = world.getEntranceTile(b);
    if (t && world.isWalkable(t.tx, t.tz)) return t;
  }
  return null;
}

function findOneTileThrustCandidate(world, objs, requireBothSidesWalkable) {
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  for (const obj of objs) {
    if (world.isWalkable(obj.tx, obj.tz)) continue;
    for (const [dx, dz] of dirs) {
      const fromTx = obj.tx - dx;
      const fromTz = obj.tz - dz;
      const farTx = obj.tx + dx;
      const farTz = obj.tz + dz;
      if (!world.isWalkable(fromTx, fromTz)) continue;
      if (requireBothSidesWalkable && !world.isWalkable(farTx, farTz)) continue;
      return { obj, fromTx, fromTz, dx, dz };
    }
  }
  return null;
}

// === RUN_WORLD_CHECK ===
export function runWorldCheck(world, options = {}) {
  const version = options.version || 'v2.L1.0';
  const mapInfo = world.getMapInfo();
  const seed = options.seed ?? world.getSeed();
  const results = [];

  // WC-01: Map dimensions & navGrid coverage
  results.push(runSafe('WC-01', 'Map size, tileSizeM & grid coverage', () => {
    const terrain = world.getTerrainGrid();
    const navStats = world.getNavStats();
    const expectedTotal = mapInfo.size * mapInfo.size;
    const rowsOk = terrain.length === mapInfo.size && terrain.every((r) => r.length === mapInfo.size);
    const pass = mapInfo.size > 0 && mapInfo.tileSizeM > 0 && rowsOk && navStats.total === expectedTotal;
    return {
      pass,
      details: `map=${mapInfo.id} size=${mapInfo.size}x${mapInfo.size} tile=${mapInfo.tileSizeM}m walkable=${navStats.walkable} blocked=${navStats.blocked}`,
    };
  }));

  // WC-02: Unique object IDs & required tags
  results.push(runSafe('WC-02', 'Unique object IDs & required tags', () => {
    const objects = world.getObjects();
    const seen = new Set();
    const dupes = [];
    const badTags = [];
    for (const obj of objects) {
      if (seen.has(obj.id)) dupes.push(obj.id);
      seen.add(obj.id);
      const missing = getMissingRequiredTags(obj);
      if (missing.length > 0) badTags.push(`${obj.id}:missing[${missing.join(',')}]`);
    }
    const pass = objects.length > 0 && dupes.length === 0 && badTags.length === 0;
    return {
      pass,
      details: pass
        ? `${objects.length} objects verified, 0 duplicate IDs, 0 missing required tags`
        : `dupes=${dupes.length} badTags=${badTags.slice(0, 4).join('; ')}`,
    };
  }));

  // WC-09: Army wall closed ring & gate reachability
  results.push(runSafe('WC-09', 'Army wall closed ring & gate path', () => {
    const start = findHomeStartTile(world);
    const gates = world.objectsWith(TAGS.ARMY_GATE);
    const armyWalls = world.objectsWith(TAGS.ARMY_WALL);
    const armyBuildings = world.objectsWith(TAGS.ARMY_BUILDING);
    if (!start) return { pass: false, details: 'no walkable home_base start tile' };
    if (gates.length === 0 || armyWalls.length === 0) {
      return { pass: true, details: 'map has no army base (skipped)' };
    }

    const gatesWalkable = gates.every((g) => world.isWalkable(g.tx, g.tz));
    const gatePath = world.findPath(start, { tx: gates[0].tx, tz: gates[0].tz });
    const pathErr = gatePath ? validatePathSteps(world, gatePath) : 'unreachable';

    const closedGates = new Set(gates.map((g) => `${g.tx},${g.tz}`));
    const zombieReachWithoutGate = world.floodFill(start, { mode: 'zombie', extraBlocked: closedGates });
    const zombieReachWithGate = world.floodFill(start, { mode: 'zombie' });

    let interiorLeaked = false;
    let interiorReachableWithGate = false;
    for (const ab of armyBuildings) {
      const ent = world.getEntranceTile(ab);
      if (!ent) continue;
      const key = `${ent.tx},${ent.tz}`;
      if (zombieReachWithoutGate.has(key)) interiorLeaked = true;
      if (zombieReachWithGate.has(key)) interiorReachableWithGate = true;
    }

    const pass = gatesWalkable && Boolean(gatePath) && !pathErr && !interiorLeaked && interiorReachableWithGate;
    return {
      pass,
      details: `walls=${armyWalls.length} gates=${gates.length} walkable=${gatesWalkable} gatePathSteps=${gatePath ? gatePath.length - 1 : 'null'} ringSealed=${!interiorLeaked} interiorOpenViaGate=${interiorReachableWithGate}`,
    };
  }));

  // WC-10: No pre-placed fence slots around home_base; yard tiles walkable
  results.push(runSafe('WC-10', 'Open home yard (no pre-placed fences)', () => {
    const yards = world.getPlaces().filter((p) => p.tags.includes('yard'));
    const fences = world.objectsWith(TAGS.FENCE);
    const homes = world.objectsWith(TAGS.HOME_BASE);
    if (yards.length === 0 || homes.length === 0) {
      return { pass: false, details: 'missing home_base or yard place in map' };
    }

    const yard = yards[0].bounds;
    const home = homes[0].footprint;
    const fencesInYard = fences.filter((f) =>
      f.tx >= yard.tx - 1 && f.tx <= yard.tx + yard.w &&
      f.tz >= yard.tz - 1 && f.tz <= yard.tz + yard.d
    );

    let yardExteriorTiles = 0;
    const blockedYardTiles = [];
    for (let z = yard.tz; z < yard.tz + yard.d; z += 1) {
      for (let x = yard.tx; x < yard.tx + yard.w; x += 1) {
        const insideHome = x >= home.tx && x < home.tx + home.w && z >= home.tz && z < home.tz + home.d;
        if (insideHome) continue;
        yardExteriorTiles += 1;
        if (!world.isWalkable(x, z)) {
          blockedYardTiles.push(`(${x},${z})`);
        }
      }
    }

    const pass = fencesInYard.length === 0 && yardExteriorTiles > 0 && blockedYardTiles.length === 0;
    return {
      pass,
      details: `yardTiles=${yardExteriorTiles} blocked=${blockedYardTiles.length} prePlacedFences=${fencesInYard.length}`,
    };
  }));

  // WC-11: Paths to all building entrances, locked interiors blocked, adjacent pathing, no corner cuts
  results.push(runSafe('WC-11', 'Pathfinding, locked blockers, adjacent & corner-cut checks', () => {
    const start = findHomeStartTile(world);
    if (!start) return { pass: false, details: 'no walkable home_base start tile' };

    const buildings = world.objectsWith(TAGS.BUILDING);
    let checkedPaths = 0;
    const failures = [];

    for (const b of buildings) {
      const ent = world.getEntranceTile(b);
      const path = world.findPath(start, ent);
      checkedPaths += 1;
      if (!path) {
        failures.push(`unreachable:${b.id}`);
      } else {
        const err = validatePathSteps(world, path);
        if (err) failures.push(`${b.id}:${err}`);
      }

      if (b.props?.locked === true) {
        const cx = b.footprint.tx + Math.floor(b.footprint.w / 2);
        const cz = b.footprint.tz + Math.floor(b.footprint.d / 2);
        const lockedPath = world.findPath(start, { tx: cx, tz: cz });
        if (lockedPath !== null) {
          failures.push(`lockedInteriorReachable:${b.id}`);
        }
      }
    }

    const adjTargets = [
      ...world.objectsWith(TAGS.CHOPPABLE).filter((t) =>
        [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => world.isWalkable(t.tx + dx, t.tz + dz))
      ).slice(0, 8),
      ...world.objectsWith(TAGS.LOOTABLE).slice(0, 8),
    ];

    let adjOk = 0;
    for (const obj of adjTargets) {
      const path = world.findPath(start, { tx: obj.tx, tz: obj.tz }, { adjacent: true });
      checkedPaths += 1;
      if (!path) {
        failures.push(`adjUnreachable:${obj.id}`);
        continue;
      }
      const err = validatePathSteps(world, path);
      if (err) {
        failures.push(`adjBad:${obj.id}:${err}`);
      } else {
        adjOk += 1;
      }
    }

    const pass = buildings.length > 0 && adjOk > 0 && failures.length === 0;
    return {
      pass,
      details: pass
        ? `${buildings.length} buildings + ${adjOk} adjacent targets reached (${checkedPaths} paths, 0 blocked tiles, 0 corner cuts)`
        : failures.slice(0, 5).join('; '),
    };
  }));

  // WC-12: sweepMove never ends inside blocked tile; long moves stop at walls/trees/buildings
  results.push(runSafe('WC-12', 'sweepMove & collision volumes stop at blockers', () => {
    const startTile = findHomeStartTile(world);
    if (!startTile) return { pass: false, details: 'no walkable start tile' };

    const radius = 0.35;
    const volumes = world.getRuleVolumes();
    const roofVolumes = volumes.filter((v) => v.kind === 'roof');
    const failures = [];

    // 1. Long 16 m thrust into the home_base building footprint from its entrance
    const home = world.objectsWith(TAGS.HOME_BASE)[0];
    const startWorld = world.tileToWorldCenter(startTile.tx, startTile.tz);
    const dirX = Math.sign(home.pose.x - startWorld.x);
    const dirZ = Math.sign(home.pose.z - startWorld.z);
    const thrustTarget = { x: startWorld.x + dirX * 16, z: startWorld.z + dirZ * 16 };
    const bldgSweep = world.sweepMove(startWorld, thrustTarget, radius);
    if (!bldgSweep.hit || !world.isCircleClear(bldgSweep.x, bldgSweep.z, radius)) {
      failures.push('building thrust failed to stop cleanly');
    }
    if (world.isSegmentClear(startWorld, thrustTarget, radius)) {
      failures.push('isSegmentClear reported clear through building');
    }

    // 2. Long 12 m thrust into a 1-tile army wall (must stop before wall face, hit:true)
    const wallCand = findOneTileThrustCandidate(world, world.objectsWith(TAGS.ARMY_WALL), false);
    if (!wallCand) {
      failures.push('no army_wall thrust candidate found');
    } else {
      const a = world.tileToWorldCenter(wallCand.fromTx, wallCand.fromTz);
      const b = { x: a.x + wallCand.dx * 12, z: a.z + wallCand.dz * 12 };
      const res = world.sweepMove(a, b, radius);
      const wallCenter = world.tileToWorldCenter(wallCand.obj.tx, wallCand.obj.tz);
      const dotPast = (res.x - wallCenter.x) * wallCand.dx + (res.z - wallCenter.z) * wallCand.dz;
      if (!res.hit || dotPast >= 0 || !world.isCircleClear(res.x, res.z, radius)) {
        failures.push(`failed to stop at army_wall ${wallCand.obj.id}`);
      }
    }

    // 3. Long 12 m anti-tunneling thrust across a 1-tile blocker with walkable tiles on BOTH sides
    const singleTilePool = [
      ...world.objectsWith(TAGS.CHOPPABLE),
      ...world.objectsWith(TAGS.LOOTABLE),
    ];
    const antiTunnelCand = findOneTileThrustCandidate(world, singleTilePool, true);
    if (!antiTunnelCand) {
      failures.push('no 1-tile anti-tunnel candidate found');
    } else {
      const a = world.tileToWorldCenter(antiTunnelCand.fromTx, antiTunnelCand.fromTz);
      const b = { x: a.x + antiTunnelCand.dx * 12, z: a.z + antiTunnelCand.dz * 12 };
      const res = world.sweepMove(a, b, radius);
      const blockerCenter = world.tileToWorldCenter(antiTunnelCand.obj.tx, antiTunnelCand.obj.tz);
      const dotPast = (res.x - blockerCenter.x) * antiTunnelCand.dx + (res.z - blockerCenter.z) * antiTunnelCand.dz;
      if (!res.hit || dotPast >= 0 || !world.isCircleClear(res.x, res.z, radius)) {
        failures.push(`tunneled through 1-tile blocker ${antiTunnelCand.obj.id}`);
      }
      if (world.isSegmentClear(a, b, radius)) {
        failures.push(`isSegmentClear missed 1-tile blocker ${antiTunnelCand.obj.id}`);
      }
    }

    // 4. 36-angle radial 14 m sweeps from startTile — never ends inside blocked tile
    for (let deg = 0; deg < 360; deg += 10) {
      const rad = (deg * Math.PI) / 180;
      const target = {
        x: startWorld.x + Math.cos(rad) * 14,
        z: startWorld.z + Math.sin(rad) * 14,
      };
      const res = world.sweepMove(startWorld, target, radius);
      if (!world.isCircleClear(res.x, res.z, radius)) {
        failures.push(`radial ${deg}deg ended inside blocker`);
        break;
      }
    }

    const pass = volumes.length > 0 && roofVolumes.length > 0 && failures.length === 0;
    return {
      pass,
      details: pass
        ? `${volumes.length} rule volumes (${roofVolumes.length} roofs), wall & 1-tile anti-tunnel & 36 radial sweeps all stopped cleanly`
        : failures.slice(0, 4).join('; '),
    };
  }));

  const allPass = results.every((r) => r.pass);
  const timestamp = options.date || new Date().toISOString();

  return {
    version,
    mapId: mapInfo.id,
    seed,
    date: timestamp,
    allPass,
    summary: allPass ? 'ALL PASS' : 'FAIL',
    results,
  };
}

export function formatWorldCheckReport(report) {
  const lines = [
    `Zombie Sim World Check — ${report.version}`,
    `Map: ${report.mapId} | Seed: ${report.seed} | Date: ${report.date}`,
    `Summary: ${report.summary}`,
    '',
  ];
  for (const r of report.results) {
    const tag = r.pass ? 'PASS' : 'FAIL';
    lines.push(`${tag}  ${r.id}  ${r.title}  (${r.details})`);
  }
  return lines.join('\n') + '\n';
}
