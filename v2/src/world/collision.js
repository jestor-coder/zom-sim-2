// === COLLISION ===
// Pure single collision world (no Three.js, no DOM, no window).
// Every blocker's collision box uses its own post-autoScale rendered mesh bounds
// (`obj.meshBounds`, synced from the renderer; trunk-only for trees), falling back
// cleanly to settings.json bounds in headless check.html mode.

import { isObjectBlockingMove, isObjectBlockingSight, TAGS } from './tags.js';

const MAP_FOOTPRINT_KINDS = new Set(['building', 'landing_zone', 'spawn_marker', 'army_gate', 'floor_drop']);
const WALL_SLOT_KINDS = new Set(['door', 'window']);

function circleIntersectsAabb2D(cx, cz, radius, minX, minZ, maxX, maxZ) {
  const dx = cx - Math.max(minX, Math.min(cx, maxX));
  const dz = cz - Math.max(minZ, Math.min(cz, maxZ));
  return dx * dx + dz * dz < radius * radius;
}

// === COMPUTE_WALL_SLOT_POSE ===
export function computeWallSlotPose(tx, tz, facing, tileSizeM = 2, wallThicknessM = 0.34) {
  const f = String(facing || 'S').toUpperCase();
  const halfT = wallThicknessM * 0.5;
  let x = (tx + 0.5) * tileSizeM;
  let z = (tz + 0.5) * tileSizeM;
  if (f === 'N') z = tz * tileSizeM + halfT;
  else if (f === 'S') z = (tz + 1) * tileSizeM - halfT;
  else if (f === 'W') x = tx * tileSizeM + halfT;
  else if (f === 'E') x = (tx + 1) * tileSizeM - halfT;
  return { x, y: 0, z, facing: f };
}

// === RESOLVE_OBJECT_BOUNDS ===
export function resolveObjectBounds(obj, scaleTargets = {}, tileSizeM = 2, wallThicknessM = 0.34, wallHeightM = 3.0, windowCfg = null) {
  const facing = String(obj.facing || 'S').toUpperCase();
  const isNS = facing === 'N' || facing === 'S';
  const target = obj.sizeId ? scaleTargets[obj.sizeId] : null;

  if (obj.kind === 'water_source' && Array.isArray(obj.props?.tiles)) {
    const { tx, tz, w, d } = obj.footprint;
    return { footprint: { tx, tz, w, d }, pose: { x: (tx + w * 0.5) * tileSizeM, y: 0, z: (tz + d * 0.5) * tileSizeM, facing }, bounds: { sizeX: w * tileSizeM, sizeY: 0.5, sizeZ: d * tileSizeM }, fromScaleRule: false };
  }
  if (obj.kind === 'building') {
    const { tx, tz, w, d } = obj.footprint;
    return { footprint: { tx, tz, w, d }, pose: { x: (tx + w * 0.5) * tileSizeM, y: 0, z: (tz + d * 0.5) * tileSizeM, facing }, bounds: { sizeX: w * tileSizeM, sizeY: Number(wallHeightM) || 3.0, sizeZ: d * tileSizeM }, fromScaleRule: false };
  }
  if (MAP_FOOTPRINT_KINDS.has(obj.kind) || !target || target.mode === 'building') {
    const { tx, tz, w, d } = obj.footprint;
    return { footprint: { tx, tz, w, d }, pose: { x: (tx + w * 0.5) * tileSizeM, y: 0, z: (tz + d * 0.5) * tileSizeM, facing }, bounds: { sizeX: w * tileSizeM, sizeY: target?.height ?? 0.5, sizeZ: d * tileSizeM }, fromScaleRule: false };
  }

  const anchorTx = obj.anchorTx ?? obj.tx;
  const anchorTz = obj.anchorTz ?? obj.tz;
  if (WALL_SLOT_KINDS.has(obj.kind)) {
    const slotThickness = Number(wallThicknessM) || 0.34;
    const slotHeight = Number(wallHeightM) || 3.0;
    const pose = computeWallSlotPose(anchorTx, anchorTz, facing, tileSizeM, slotThickness);
    if (obj.kind === 'window') {
      const winSize = Math.min(Number(windowCfg?.size ?? 1.0), tileSizeM - 0.1);
      const sillH = Number(windowCfg?.sillHeight ?? 1.0);
      const fw = Number(windowCfg?.frameWidth ?? 0.08);
      return {
        footprint: { tx: anchorTx, tz: anchorTz, w: 1, d: 1 }, pose,
        bounds: { sizeX: isNS ? winSize : slotThickness, sizeY: winSize, sizeZ: isNS ? slotThickness : winSize, minY: sillH, openingSize: winSize, sillHeight: sillH, frameWidth: fw },
        fromScaleRule: true,
      };
    }
    return {
      footprint: { tx: anchorTx, tz: anchorTz, w: 1, d: 1 }, pose,
      bounds: { sizeX: isNS ? tileSizeM : slotThickness, sizeY: slotHeight, sizeZ: isNS ? slotThickness : tileSizeM },
      fromScaleRule: true,
    };
  }

  let sizeX;
  let sizeY;
  let sizeZ;
  if (target.mode === 'length') {
    const len = Number(target.length) || 2.0;
    const wid = Number(target.width) || Math.max(0.5, len * 0.42);
    sizeY = Number(target.height) || 1.5;
    sizeX = isNS ? wid : len;
    sizeZ = isNS ? len : wid;
  } else {
    sizeY = Number(target.height) || 1.5;
    const wid = Number(target.collisionWidth ?? target.width ?? 1.0);
    const dep = Number(target.collisionDepth ?? target.depth ?? wid);
    sizeX = isNS ? wid : dep;
    sizeZ = isNS ? dep : wid;
  }

  const w = Math.max(1, Math.ceil(sizeX / tileSizeM));
  const d = Math.max(1, Math.ceil(sizeZ / tileSizeM));
  const tx = anchorTx - Math.floor((w - 1) / 2);
  const tz = anchorTz - Math.floor((d - 1) / 2);

  return {
    footprint: { tx, tz, w, d },
    pose: { x: (tx + w * 0.5) * tileSizeM, y: 0, z: (tz + d * 0.5) * tileSizeM, facing },
    bounds: { sizeX, sizeY, sizeZ },
    fromScaleRule: true,
  };
}

export function applyScaleFootprints(objects, scaleTargets = {}, tileSizeM = 2, wallThicknessM = 0.34, wallHeightM = 3.0, windowCfg = null) {
  for (const obj of objects) {
    const res = resolveObjectBounds(obj, scaleTargets, tileSizeM, wallThicknessM, wallHeightM, windowCfg);
    obj.footprint = res.footprint;
    obj.tx = res.footprint.tx;
    obj.tz = res.footprint.tz;
    obj.w = res.footprint.w;
    obj.d = res.footprint.d;
    obj.pose = res.pose;
    obj.bounds = res.bounds;
    obj.fromScaleRule = res.fromScaleRule;
    if (obj.kind === 'window' && obj.interactionPoints) {
      const opening = {
        cx: res.pose.x, cy: (res.bounds.minY ?? 1.0) + res.bounds.sizeY * 0.5, cz: res.pose.z,
        size: res.bounds.openingSize ?? res.bounds.sizeY, sillHeight: res.bounds.sillHeight ?? res.bounds.minY ?? 1.0, frameWidth: res.bounds.frameWidth ?? 0.08,
      };
      obj.props.opening = opening;
      const isNSWin = res.pose.facing === 'N' || res.pose.facing === 'S';
      for (const ip of Object.values(obj.interactionPoints)) {
        if (!ip || !Number.isFinite(ip.tx) || !Number.isFinite(ip.tz)) continue;
        ip.x = isNSWin ? opening.cx : (ip.tx + 0.5) * tileSizeM;
        ip.y = opening.sillHeight;
        ip.z = isNSWin ? (ip.tz + 0.5) * tileSizeM : opening.cz;
        ip.openingSize = opening.size;
      }
    }
  }
}

// === BUILD_HOLLOW_WALL_SEGMENTS ===
export function buildHollowWallSegments(bldg, slotTileSet, tileSizeM, heightM, wallThicknessM = 0.34) {
  const { tx, tz, w, d } = bldg.footprint;
  const bMinX = tx * tileSizeM;
  const bMaxX = (tx + w) * tileSizeM;
  const bMinZ = tz * tileSizeM;
  const bMaxZ = (tz + d) * tileSizeM;
  const t = Math.max(0.1, Number(wallThicknessM) || 0.34);
  const segments = [];
  let segIdx = 0;

  const pushSeg = (side, minX, minZ, maxX, maxZ) => {
    if (maxX - minX < 1e-4 || maxZ - minZ < 1e-4) return;
    segIdx += 1;
    segments.push({
      id: `${bldg.id}__wall_${segIdx}`,
      objectId: bldg.id,
      kind: 'building_wall',
      side,
      tags: [...bldg.tags],
      minX, minY: 0, minZ, maxX, maxY: heightM, maxZ,
      blocksMove: true,
      blocksSight: true,
      blocksCamera: true,
    });
  };

  const scanHoriz = (side, rowTz, z0, z1) => {
    let runStart = null;
    for (let x = tx; x <= tx + w; x += 1) {
      const blocked = x < tx + w && !slotTileSet.has(`${x},${rowTz}`);
      if (blocked && runStart === null) runStart = x;
      if (!blocked && runStart !== null) {
        pushSeg(side, runStart * tileSizeM, z0, x * tileSizeM, z1);
        runStart = null;
      }
    }
  };
  scanHoriz('N', tz, bMinZ, bMinZ + t);
  scanHoriz('S', tz + d - 1, bMaxZ - t, bMaxZ);

  const scanVert = (side, colTx, x0, x1) => {
    let runStart = null;
    for (let z = tz; z <= tz + d; z += 1) {
      const blocked = z < tz + d && !slotTileSet.has(`${colTx},${z}`);
      if (blocked && runStart === null) runStart = z;
      if (!blocked && runStart !== null) {
        const zEnd = z - 1;
        const segMinZ = runStart === tz ? bMinZ + t : runStart * tileSizeM;
        const segMaxZ = zEnd === tz + d - 1 ? bMaxZ - t : (zEnd + 1) * tileSizeM;
        pushSeg(side, x0, segMinZ, x1, segMaxZ);
        runStart = null;
      }
    }
  };
  scanVert('W', tx, bMinX, bMinX + t);
  scanVert('E', tx + w - 1, bMaxX - t, bMaxX);

  return segments;
}

export function createCollisionWorld(state, navGrid) {
  const { size, tileSizeM, worldSizeM } = state.map;
  const collCfg = state.config?.collision || {};
  const scaleTargets = state.config?.scale?.targets || {};
  const wallHeightM = Number(state.config?.buildings?.wallHeightM) || 3.0;
  const windowCfg = state.config?.windows || null;

  const maxStepM = (Number(collCfg.sweepMaxStepTiles) || 0.25) * tileSizeM;
  const roofThicknessM = Number(collCfg.roofThicknessM) || 0.35;
  const roofOverhangM = Number(collCfg.roofOverhangM) || 0.1;
  const wallThicknessM = Number(collCfg.wallThicknessM) || 0.34;

  let ruleVolumes = [];
  let moveBlockerVolumes = [];

  // === BUILD_RULE_VOLUMES ===
  function rebuildVolumes() {
    const next = [];
    const slotTilesByBldg = new Map();

    for (const obj of state.objects) {
      if ((obj.kind === 'door' || obj.kind === 'window') && obj.props?.buildingId) {
        const bid = obj.props.buildingId;
        if (!slotTilesByBldg.has(bid)) slotTilesByBldg.set(bid, new Set());
        slotTilesByBldg.get(bid).add(`${obj.tx},${obj.tz}`);
      }
    }

    for (const obj of state.objects) {
      const bounds = obj.bounds || resolveObjectBounds(obj, scaleTargets, tileSizeM, wallThicknessM, wallHeightM, windowCfg).bounds;
      const { tx, tz, w, d } = obj.footprint;
      const minX = tx * tileSizeM;
      const minZ = tz * tileSizeM;
      const maxX = (tx + w) * tileSizeM;
      const maxZ = (tz + d) * tileSizeM;

      if (obj.kind === 'building') {
        const heightM = wallHeightM;
        const storeysCfg = state.config?.storeys || {};
        const storeyKeys = [obj.id, ...(obj.tags || []), obj.props?.category, obj.sizeId];
        let storeys = Number(storeysCfg.default) || 1;
        for (const k of storeyKeys) { if (k && Number.isFinite(storeysCfg[k])) { storeys = storeysCfg[k]; break; } }
        const roofTopY = heightM * Math.max(1, Math.floor(storeys));
        if (obj.props?.hollow) {
          next.push(...buildHollowWallSegments(obj, slotTilesByBldg.get(obj.id) || new Set(), tileSizeM, heightM, wallThicknessM));
          if (roofTopY > heightM + 0.1) {
            const wt = wallThicknessM;
            next.push(
              { id: `${obj.id}__upN`, objectId: obj.id, kind: 'building_upper_wall', side: 'N', tags: [...obj.tags], minX, minY: heightM, minZ, maxX, maxY: roofTopY, maxZ: minZ + wt, blocksMove: false, blocksSight: false, blocksCamera: true },
              { id: `${obj.id}__upS`, objectId: obj.id, kind: 'building_upper_wall', side: 'S', tags: [...obj.tags], minX, minY: heightM, minZ: maxZ - wt, maxX, maxY: roofTopY, maxZ, blocksMove: false, blocksSight: false, blocksCamera: true },
              { id: `${obj.id}__upW`, objectId: obj.id, kind: 'building_upper_wall', side: 'W', tags: [...obj.tags], minX, minY: heightM, minZ, maxX: minX + wt, maxY: roofTopY, maxZ, blocksMove: false, blocksSight: false, blocksCamera: true },
              { id: `${obj.id}__upE`, objectId: obj.id, kind: 'building_upper_wall', side: 'E', tags: [...obj.tags], minX: maxX - wt, minY: heightM, minZ, maxX, maxY: roofTopY, maxZ, blocksMove: false, blocksSight: false, blocksCamera: true }
            );
          }
        } else {
          next.push({
            id: `${obj.id}__footprint`, objectId: obj.id, kind: 'building_footprint', tags: [...obj.tags],
            minX, minY: 0, minZ, maxX, maxY: heightM, maxZ,
            blocksMove: isObjectBlockingMove(obj, 'survivor'), blocksSight: isObjectBlockingSight(obj), blocksCamera: true,
          });
        }
        next.push({
          id: `${obj.id}__roof`, objectId: obj.id, kind: 'roof', tags: [...obj.tags, TAGS.ROOF],
          minX: minX - roofOverhangM, minY: Math.max(0, roofTopY - roofThicknessM), minZ: minZ - roofOverhangM,
          maxX: maxX + roofOverhangM, maxY: roofTopY + 0.25, maxZ: maxZ + roofOverhangM,
          blocksMove: false, blocksSight: true, blocksCamera: true,
        });
      } else if (isObjectBlockingMove(obj, 'survivor')) {
        if (obj.kind === 'water_source' && Array.isArray(obj.props?.tiles)) continue;
        // COLLISION = MESH: prefer exact synced post-autoScale mesh bounds when available!
        const mb = obj.meshBounds;
        const halfX = bounds.sizeX * 0.5;
        const halfZ = bounds.sizeZ * 0.5;
        next.push({
          id: `${obj.id}__vol`,
          objectId: obj.id,
          buildingId: obj.props?.buildingId || null,
          kind: obj.kind,
          sizeId: obj.sizeId || null,
          facing: obj.facing,
          tags: [...obj.tags],
          minX: mb ? mb.minX : obj.pose.x - halfX,
          minY: mb ? mb.minY : (bounds.minY ?? 0),
          minZ: mb ? mb.minZ : obj.pose.z - halfZ,
          maxX: mb ? mb.maxX : obj.pose.x + halfX,
          maxY: mb ? mb.maxY : (bounds.minY ?? 0) + bounds.sizeY,
          maxZ: mb ? mb.maxZ : obj.pose.z + halfZ,
          fromMesh: Boolean(mb),
          blocksMove: true,
          blocksSight: isObjectBlockingSight(obj),
          blocksCamera: obj.kind === 'army_wall' || obj.kind === 'door' || obj.kind === 'window' || obj.kind === 'fence_segment' || obj.kind === 'vehicle' || obj.kind === 'tree',
        });
      } else if (obj.kind === 'streetlamp') {
        const mb = obj.meshBounds;
        const halfX = Math.max(0.2, (bounds.sizeX || 0.4) * 0.5);
        const halfZ = Math.max(0.2, (bounds.sizeZ || 0.4) * 0.5);
        next.push({
          id: `${obj.id}__vol`,
          objectId: obj.id,
          buildingId: null,
          kind: 'streetlamp',
          sizeId: obj.sizeId || 'streetlamp',
          facing: obj.facing,
          tags: [...obj.tags],
          minX: mb ? mb.minX : obj.pose.x - halfX,
          minY: mb ? mb.minY : 0,
          minZ: mb ? mb.minZ : obj.pose.z - halfZ,
          maxX: mb ? mb.maxX : obj.pose.x + halfX,
          maxY: mb ? mb.maxY : (bounds.sizeY || 5.0),
          maxZ: mb ? mb.maxZ : obj.pose.z + halfZ,
          fromMesh: Boolean(mb),
          blocksMove: false,
          blocksSight: false,
          blocksCamera: true,
        });
      }
    }

    ruleVolumes = next;
    moveBlockerVolumes = next.filter((v) => v.blocksMove);
  }

  function getRuleVolumes() {
    return ruleVolumes.map((v) => ({ ...v, tags: [...v.tags] }));
  }

  function findBlockingHit(cx, cz, radius, opts) {
    const r = Math.max(0, Number(radius) || 0);
    if (cx - r < 0 || cz - r < 0 || cx + r > worldSizeM || cz + r > worldSizeM) {
      return { tx: Math.floor(cx / tileSizeM), tz: Math.floor(cz / tileSizeM), outOfBounds: true };
    }
    const minTx = Math.max(0, Math.floor((cx - r) / tileSizeM));
    const maxTx = Math.min(size - 1, Math.floor((cx + r) / tileSizeM));
    const minTz = Math.max(0, Math.floor((cz - r) / tileSizeM));
    const maxTz = Math.min(size - 1, Math.floor((cz + r) / tileSizeM));

    for (let tz = minTz; tz <= maxTz; tz += 1) {
      for (let tx = minTx; tx <= maxTx; tx += 1) {
        if (navGrid.isWalkable(tx, tz, opts)) continue;
        const bMinX = tx * tileSizeM;
        const bMinZ = tz * tileSizeM;
        const hit = r === 0
          ? (cx >= bMinX && cx <= bMinX + tileSizeM && cz >= bMinZ && cz <= bMinZ + tileSizeM)
          : circleIntersectsAabb2D(cx, cz, r, bMinX, bMinZ, bMinX + tileSizeM, bMinZ + tileSizeM);
        if (hit) return { tx, tz, outOfBounds: false };
      }
    }
    for (const v of moveBlockerVolumes) {
      if (cx + r < v.minX || cx - r > v.maxX || cz + r < v.minZ || cz - r > v.maxZ) continue;
      if (r === 0 || circleIntersectsAabb2D(cx, cz, r, v.minX, v.minZ, v.maxX, v.maxZ)) {
        return { tx: Math.floor(cx / tileSizeM), tz: Math.floor(cz / tileSizeM), volumeId: v.id };
      }
    }
    return null;
  }

  function isCircleClear(x, z, radius = 0, options = {}) {
    return findBlockingHit(x, z, radius, { mode: options?.mode === 'zombie' ? 'zombie' : 'survivor' }) === null;
  }

  function sweepMove(from, to, radius = 0.35, options = {}) {
    const opts = { mode: options?.mode === 'zombie' ? 'zombie' : 'survivor' };
    const r = Math.max(0, Number(radius) || 0);
    let curX = Number(from?.x ?? 0);
    let curZ = Number(from?.z ?? 0);
    const targetX = Number(to?.x ?? curX);
    const targetZ = Number(to?.z ?? curZ);

    const startHit = findBlockingHit(curX, curZ, r, opts);
    if (startHit) return { x: curX, z: curZ, hit: true, hitTile: { tx: startHit.tx, tz: startHit.tz }, steps: 0 };

    const totalDx = targetX - curX;
    const totalDz = targetZ - curZ;
    const totalDist = Math.hypot(totalDx, totalDz);
    if (totalDist < 1e-9) return { x: curX, z: curZ, hit: false, hitTile: null, steps: 0 };

    const steps = Math.max(1, Math.ceil(totalDist / maxStepM));
    const stepDx = totalDx / steps;
    const stepDz = totalDz / steps;
    let hit = false;
    let hitTile = null;

    for (let i = 0; i < steps; i += 1) {
      const nextX = curX + stepDx;
      const nextZ = curZ + stepDz;
      const block = findBlockingHit(nextX, nextZ, r, opts);
      if (!block) { curX = nextX; curZ = nextZ; continue; }
      hit = true;
      hitTile = { tx: block.tx, tz: block.tz };
      let slid = false;
      if (Math.abs(stepDx) > 1e-9 && !findBlockingHit(nextX, curZ, r, opts)) { curX = nextX; slid = true; }
      if (Math.abs(stepDz) > 1e-9 && !findBlockingHit(curX, nextZ, r, opts)) { curZ = nextZ; slid = true; }
      if (!slid) break;
    }
    return { x: curX, z: curZ, hit, hitTile, steps };
  }

  function isSegmentClear(a, b, radius = 0, options = {}) {
    const opts = { mode: options?.mode === 'zombie' ? 'zombie' : 'survivor' };
    const r = Math.max(0, Number(radius) || 0);
    const ax = Number(a?.x ?? 0);
    const az = Number(a?.z ?? 0);
    const bx = Number(b?.x ?? ax);
    const bz = Number(b?.z ?? az);
    const dist = Math.hypot(bx - ax, bz - az);
    const sampleStep = r > 0 ? Math.min(maxStepM, Math.max(0.15, r * 0.5)) : maxStepM;
    const steps = Math.max(1, Math.ceil(dist / sampleStep));
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      if (findBlockingHit(ax + (bx - ax) * t, az + (bz - az) * t, r, opts) !== null) return false;
    }
    return true;
  }

  rebuildVolumes();
  const getRuleVolumesRaw = () => ruleVolumes;
  return { rebuildVolumes, getRuleVolumes, getRuleVolumesRaw, isCircleClear, sweepMove, isSegmentClear };
}

