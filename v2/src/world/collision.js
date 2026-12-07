// === COLLISION ===
// Pure single collision world (no Three.js, no DOM, no window).
// Owns rule volumes (footprints + roofs + walls + props), circle vs blocked tiles,
// sweepMove with <= 0.25-tile sub-steps and axis slide, and isSegmentClear.

import { isObjectBlockingMove, isObjectBlockingSight, TAGS } from './tags.js';

function cloneVolume(v) {
  return {
    ...v,
    tags: [...v.tags],
  };
}

function circleIntersectsAabb2D(cx, cz, radius, minX, minZ, maxX, maxZ) {
  const nearestX = Math.max(minX, Math.min(cx, maxX));
  const nearestZ = Math.max(minZ, Math.min(cz, maxZ));
  const dx = cx - nearestX;
  const dz = cz - nearestZ;
  return dx * dx + dz * dz < radius * radius;
}

export function createCollisionWorld(state, navGrid) {
  const { size, tileSizeM, worldSizeM } = state.map;
  const collCfg = state.config?.collision || {};
  const scaleTargets = state.config?.scale?.targets || {};

  const maxStepTiles = Number(collCfg.sweepMaxStepTiles) || 0.25;
  const maxStepM = maxStepTiles * tileSizeM;
  const roofThicknessM = Number(collCfg.roofThicknessM) || 0.35;
  const roofOverhangM = Number(collCfg.roofOverhangM) || 0.1;

  let ruleVolumes = [];

  function resolveHeight(obj) {
    const target = obj.sizeId ? scaleTargets[obj.sizeId] : null;
    if (obj.kind === 'building') {
      const floors = obj.props?.floors ?? target?.floors ?? 1;
      const storeyH = target?.storeyHeight ?? 3.5;
      return storeyH * floors;
    }
    if (target && Number.isFinite(target.height)) {
      return target.height;
    }
    if (obj.kind === 'army_wall') return 2.4;
    if (obj.kind === 'tree') return 10.0;
    if (obj.kind === 'vehicle') return 1.6;
    return 1.5;
  }

  // === BUILD_RULE_VOLUMES ===
  function rebuildVolumes() {
    const next = [];

    for (const obj of state.objects) {
      const { tx, tz, w, d } = obj.footprint;
      const minX = tx * tileSizeM;
      const minZ = tz * tileSizeM;
      const maxX = (tx + w) * tileSizeM;
      const maxZ = (tz + d) * tileSizeM;
      const heightM = resolveHeight(obj);

      if (obj.kind === 'building') {
        const blocksMove = isObjectBlockingMove(obj, 'survivor');
        const blocksSight = isObjectBlockingSight(obj);
        // Footprint volume (walls / hull)
        next.push({
          id: `${obj.id}__footprint`,
          objectId: obj.id,
          kind: 'building_footprint',
          tags: [...obj.tags],
          minX,
          minY: 0,
          minZ,
          maxX,
          maxY: heightM,
          maxZ,
          blocksMove,
          blocksSight,
          blocksCamera: true,
        });
        // Roof volume ALWAYS stays in getRuleVolumes() even if hidden visually
        next.push({
          id: `${obj.id}__roof`,
          objectId: obj.id,
          kind: 'roof',
          tags: [...obj.tags, TAGS.ROOF],
          minX: minX - roofOverhangM,
          minY: Math.max(0, heightM - roofThicknessM),
          minZ: minZ - roofOverhangM,
          maxX: maxX + roofOverhangM,
          maxY: heightM + 0.15,
          maxZ: maxZ + roofOverhangM,
          blocksMove: false,
          blocksSight: true,
          blocksCamera: true,
        });
      } else if (isObjectBlockingMove(obj, 'survivor') && obj.kind !== 'water_source') {
        next.push({
          id: `${obj.id}__vol`,
          objectId: obj.id,
          kind: obj.kind,
          tags: [...obj.tags],
          minX,
          minY: 0,
          minZ,
          maxX,
          maxY: heightM,
          maxZ,
          blocksMove: true,
          blocksSight: isObjectBlockingSight(obj),
          blocksCamera: obj.kind === 'army_wall',
        });
      }
    }

    ruleVolumes = next;
  }

  function getRuleVolumes() {
    return ruleVolumes.map(cloneVolume);
  }

  // === CIRCLE_VS_BLOCKED_TILES ===
  function findBlockingTile(cx, cz, radius, opts) {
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
        const boxMinX = tx * tileSizeM;
        const boxMinZ = tz * tileSizeM;
        const boxMaxX = boxMinX + tileSizeM;
        const boxMaxZ = boxMinZ + tileSizeM;
        if (r === 0) {
          if (cx >= boxMinX && cx <= boxMaxX && cz >= boxMinZ && cz <= boxMaxZ) {
            return { tx, tz, outOfBounds: false };
          }
        } else if (circleIntersectsAabb2D(cx, cz, r, boxMinX, boxMinZ, boxMaxX, boxMaxZ)) {
          return { tx, tz, outOfBounds: false };
        }
      }
    }
    return null;
  }

  function isCircleClear(x, z, radius = 0, options = {}) {
    const opts = { mode: options?.mode === 'zombie' ? 'zombie' : 'survivor' };
    return findBlockingTile(x, z, radius, opts) === null;
  }

  // === SWEEP_MOVE ===
  // Sub-steps <= 0.25 tile (0.5 m), circle vs blocked tiles, axis slide.
  function sweepMove(from, to, radius = 0.35, options = {}) {
    const opts = { mode: options?.mode === 'zombie' ? 'zombie' : 'survivor' };
    const r = Math.max(0, Number(radius) || 0);

    let curX = Number(from?.x ?? 0);
    let curZ = Number(from?.z ?? 0);
    const targetX = Number(to?.x ?? curX);
    const targetZ = Number(to?.z ?? curZ);

    // If starting inside a blocked tile, do not step further into blockers
    const startHit = findBlockingTile(curX, curZ, r, opts);
    if (startHit) {
      return {
        x: curX,
        z: curZ,
        hit: true,
        hitTile: { tx: startHit.tx, tz: startHit.tz },
        steps: 0,
      };
    }

    const totalDx = targetX - curX;
    const totalDz = targetZ - curZ;
    const totalDist = Math.hypot(totalDx, totalDz);
    if (totalDist < 1e-9) {
      return { x: curX, z: curZ, hit: false, hitTile: null, steps: 0 };
    }

    const steps = Math.max(1, Math.ceil(totalDist / maxStepM));
    const stepDx = totalDx / steps;
    const stepDz = totalDz / steps;

    let hit = false;
    let hitTile = null;

    for (let i = 0; i < steps; i += 1) {
      const nextX = curX + stepDx;
      const nextZ = curZ + stepDz;

      const directBlock = findBlockingTile(nextX, nextZ, r, opts);
      if (!directBlock) {
        curX = nextX;
        curZ = nextZ;
        continue;
      }

      hit = true;
      hitTile = { tx: directBlock.tx, tz: directBlock.tz };

      // Axis slide: try X only, then Z only
      let slid = false;
      if (Math.abs(stepDx) > 1e-9 && !findBlockingTile(nextX, curZ, r, opts)) {
        curX = nextX;
        slid = true;
      }
      if (Math.abs(stepDz) > 1e-9 && !findBlockingTile(curX, nextZ, r, opts)) {
        curZ = nextZ;
        slid = true;
      }

      if (!slid) {
        break;
      }
    }

    return {
      x: curX,
      z: curZ,
      hit,
      hitTile,
      steps,
    };
  }

  // === IS_SEGMENT_CLEAR ===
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
      const px = ax + (bx - ax) * t;
      const pz = az + (bz - az) * t;
      if (findBlockingTile(px, pz, r, opts) !== null) {
        return false;
      }
    }
    return true;
  }

  rebuildVolumes();

  return {
    rebuildVolumes,
    getRuleVolumes,
    isCircleClear,
    sweepMove,
    isSegmentClear,
  };
}
