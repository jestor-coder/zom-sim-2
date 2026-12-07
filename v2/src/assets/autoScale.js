// === AUTO_SCALE ===
// Auto-normalizes 3D models to real-world metres using settings.json -> scale.targets.
// 1 world unit = 1 metre. Never uses per-file magic fudge factors.

import * as THREE from 'three';

const EPS = 1e-6;

export function createAutoScale(config, logger = null) {
  const scaleCfg = config.scale || {};
  const targets = scaleCfg.targets || {};
  const tileSizeM = Number(config.tileSizeM) || 2;
  const toleranceRatio = (Number(scaleCfg.tolerancePct) || 10) / 100;
  const vehicleHeightWarnRatio = (Number(scaleCfg.vehicleHeightWarnPct) || 30) / 100;
  const minBuildingHeightM = Number(scaleCfg.minBuildingHeightM) || 2.6;

  const scaleCache = new Map();

  function logWarn(tag, msg, data) {
    if (logger) logger.warn(tag, msg, data);
  }

  function resolveTarget(sizeId, tags = []) {
    if (sizeId && targets[sizeId]) return { sizeId, target: targets[sizeId] };
    if (Array.isArray(tags)) {
      for (const tag of tags) {
        if (targets[tag]) return { sizeId: tag, target: targets[tag] };
      }
    }
    return null;
  }

  function pickTargetValue(fixedVal, rangePair, rng) {
    if (Array.isArray(rangePair) && rangePair.length === 2 && rng) {
      return rng.range(rangePair[0], rangePair[1]);
    }
    if (Number.isFinite(fixedVal)) return fixedVal;
    if (Array.isArray(rangePair) && rangePair.length === 2) {
      return (rangePair[0] + rangePair[1]) * 0.5;
    }
    return 1;
  }

  // === COMPUTE_SCALE ===
  function computeUniformScale(rawSize, sizeId, options = {}) {
    const resolved = resolveTarget(sizeId, options.tags);
    if (!resolved) {
      const msg = `Missing scale target for sizeId="${sizeId}"`;
      logWarn('SCALE_WARN', msg, { sizeId, assetKey: options.assetKey });
      return {
        sizeId: sizeId || 'unknown',
        scale: 1,
        scaleVec: { x: 1, y: 1, z: 1 },
        mode: 'unknown',
        primaryDim: 'height',
        targetPrimary: rawSize.y,
        targetHeight: rawSize.y,
        warnings: [msg],
      };
    }

    const { sizeId: matchedId, target } = resolved;
    const warnings = [];
    const rx = Math.max(rawSize.x, EPS);
    const ry = Math.max(rawSize.y, EPS);
    const rz = Math.max(rawSize.z, EPS);
    const rng = options.rng || null;
    const fitBox = Boolean(options.fitBox);
    const useCache = Boolean(options.assetKey) && !Array.isArray(target.heightRange) &&
      !Array.isArray(target.lengthRange) && target.mode !== 'building';
    const cacheKey = `${matchedId}::${options.assetKey || ''}::${fitBox ? 'box' : 'uni'}`;

    if (useCache && scaleCache.has(cacheKey)) {
      return { ...scaleCache.get(cacheKey), cached: true };
    }

    let scale = 1;
    let scaleVec = { x: 1, y: 1, z: 1 };
    let primaryDim = 'height';
    let targetPrimary = 1;
    let targetHeight = target.height ?? null;

    if (target.mode === 'building') {
      // Match the building footprint's exact width & depth from town.json, keeping height proportional
      const footprintW = options.footprintM?.w ?? (options.footprintTiles?.w ?? 4) * tileSizeM;
      const footprintD = options.footprintM?.d ?? (options.footprintTiles?.d ?? 4) * tileSizeM;
      const sx = footprintW / rx;
      const sz = footprintD / rz;
      let sy = Math.min(sx, sz);
      if (ry * sy < minBuildingHeightM) {
        sy = minBuildingHeightM / ry;
      }
      scale = sy;
      scaleVec = { x: sx, y: sy, z: sz };
      primaryDim = 'footprint';
      targetPrimary = Math.min(footprintW, footprintD);
      targetHeight = ry * sy;
    } else if (fitBox) {
      // Furniture / exact-box props: match settings.json dimensions on all 3 axes so mesh === collision box
      let tA;
      let tB;
      let tY;
      if (target.mode === 'length') {
        tA = pickTargetValue(target.length, target.lengthRange, rng);
        tB = Number(target.width) || Math.max(0.4, tA * 0.5);
        tY = Number(target.height) || 1.0;
        primaryDim = 'length';
        targetPrimary = tA;
      } else {
        tY = pickTargetValue(target.height, target.heightRange, rng);
        tA = Number(target.collisionWidth ?? target.width ?? 1.0);
        tB = Number(target.collisionDepth ?? target.depth ?? tA);
        primaryDim = 'height';
        targetPrimary = tY;
      }
      targetHeight = tY;
      const tLong = Math.max(tA, tB);
      const tShort = Math.min(tA, tB);
      const targetX = rx >= rz ? tLong : tShort;
      const targetZ = rx >= rz ? tShort : tLong;
      const sx = targetX / rx;
      const sy = tY / ry;
      const sz = targetZ / rz;
      scale = sy;
      scaleVec = { x: sx, y: sy, z: sz };
    } else if (target.mode === 'height') {
      targetPrimary = pickTargetValue(target.height, target.heightRange, rng);
      targetHeight = targetPrimary;
      primaryDim = 'height';
      scale = targetPrimary / ry;
      scaleVec = { x: scale, y: scale, z: scale };
    } else if (target.mode === 'length') {
      targetPrimary = pickTargetValue(target.length, target.lengthRange, rng);
      primaryDim = 'length';
      const rawLongestHoriz = Math.max(rx, rz);
      scale = targetPrimary / rawLongestHoriz;
      scaleVec = { x: scale, y: scale, z: scale };

      if (Number.isFinite(target.height)) {
        const scaledHeight = ry * scale;
        const diffRatio = Math.abs(scaledHeight - target.height) / Math.max(target.height, EPS);
        if (diffRatio > vehicleHeightWarnRatio) {
          const msg =
            `SCALE_WARN ${matchedId} (${options.assetKey || 'model'}): ` +
            `height ${scaledHeight.toFixed(2)} m vs target ${target.height.toFixed(2)} m ` +
            `(${Math.round(diffRatio * 100)}% diff)`;
          warnings.push(msg);
          logWarn('SCALE_WARN', msg, { sizeId: matchedId, scaledHeight, targetHeight: target.height });
        }
      }
    }

    const result = {
      sizeId: matchedId,
      scale,
      scaleVec,
      mode: target.mode,
      primaryDim,
      targetPrimary,
      targetHeight,
      target,
      warnings,
      cached: false,
    };

    if (useCache) scaleCache.set(cacheKey, result);
    return result;
  }

  // === MEASURE_OBJECT ===
  function measureObject(object3D) {
    object3D.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(object3D);
    const size = new THREE.Vector3();
    box.getSize(size);
    return {
      width: size.x,
      height: size.y,
      depth: size.z,
      length: Math.max(size.x, size.z),
      minY: box.min.y,
      maxY: box.max.y,
    };
  }

  // === VERIFY_SCALE ===
  function verifyMeasured(measured, spec) {
    let actualPrimary = measured.height;
    if (spec.primaryDim === 'length') actualPrimary = measured.length;
    else if (spec.primaryDim === 'footprint') actualPrimary = Math.min(measured.width, measured.depth);
    const targetPrimary = Math.max(spec.targetPrimary, EPS);
    const errorRatio = Math.abs(actualPrimary - targetPrimary) / targetPrimary;
    return {
      pass: errorRatio <= toleranceRatio,
      primaryDim: spec.primaryDim,
      actualPrimary,
      targetPrimary,
      errorPct: errorRatio * 100,
    };
  }

  // === NORMALIZE_MODEL ===
  // Wraps rawObject inside an unrotated fitPivot so world-aligned scaleVec (sx, sy, sz)
  // always aligns with world X/Y/Z even when rawObject carries a facing rotation.
  function normalizeModel(rawObject, options = {}) {
    const fitPivot = new THREE.Group();
    fitPivot.name = 'scale_pivot';
    fitPivot.add(rawObject);
    fitPivot.updateMatrixWorld(true);

    const rawBox = new THREE.Box3().setFromObject(fitPivot);
    const rawSize = new THREE.Vector3();
    rawBox.getSize(rawSize);

    const spec = computeUniformScale(rawSize, options.sizeId, options);

    const root = new THREE.Group();
    root.name = options.name || `scaled_${spec.sizeId}`;

    fitPivot.scale.set(spec.scaleVec.x, spec.scaleVec.y, spec.scaleVec.z);
    root.add(fitPivot);
    root.updateMatrixWorld(true);

    const scaledBox = new THREE.Box3().setFromObject(fitPivot);
    const center = new THREE.Vector3();
    scaledBox.getCenter(center);
    fitPivot.position.x -= center.x;
    fitPivot.position.z -= center.z;
    fitPivot.position.y -= scaledBox.min.y;

    const measured = measureObject(root);
    const check = verifyMeasured(measured, spec);

    root.userData.autoScale = {
      sizeId: spec.sizeId,
      assetKey: options.assetKey || null,
      scale: spec.scale,
      scaleVec: { ...spec.scaleVec },
      measured,
      check,
      warnings: spec.warnings,
    };

    return { root, scale: spec.scale, scaleVec: spec.scaleVec, spec, measured, check, warnings: spec.warnings };
  }

  // === PLACEHOLDER_BOX ===
  function createPlaceholderBox(options = {}) {
    const resolved = resolveTarget(options.sizeId, options.tags);
    const target = resolved ? resolved.target : { mode: 'height', height: 1.5, width: 1.0, depth: 1.0 };
    const sizeId = resolved ? resolved.sizeId : (options.sizeId || 'unknown');

    if (options.logMissingAsset !== false) {
      logWarn('ASSET_FAIL', `Missing asset for ${sizeId} (${options.assetKey || 'placeholder'}); using real-size box`, {
        sizeId,
        assetKey: options.assetKey || null,
      });
    }

    let boxX = target.width ?? 1.0;
    let boxY = target.height ?? 1.5;
    let boxZ = target.depth ?? 1.0;

    if (target.mode === 'length') {
      boxX = pickTargetValue(target.length, target.lengthRange, options.rng);
      boxY = target.height ?? 1.5;
      boxZ = target.width ?? Math.max(0.5, boxX * 0.42);
    } else if (target.mode === 'height') {
      boxY = pickTargetValue(target.height, target.heightRange, options.rng);
      boxX = target.width ?? Math.max(0.4, boxY * 0.35);
      boxZ = target.depth ?? boxX;
    } else if (target.mode === 'building') {
      const floors = options.floors ?? target.floors ?? 1;
      boxX = options.footprintM?.w ?? (options.footprintTiles?.w ?? 4) * tileSizeM;
      boxZ = options.footprintM?.d ?? (options.footprintTiles?.d ?? 4) * tileSizeM;
      boxY = (target.storeyHeight ?? 3.0) * floors;
    }

    const geometry = new THREE.BoxGeometry(boxX, boxY, boxZ);
    const material = new THREE.MeshLambertMaterial({ color: new THREE.Color(options.color || '#d9534f') });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.y = boxY / 2;

    const root = new THREE.Group();
    root.name = options.name || `placeholder_${sizeId}`;
    root.add(mesh);

    const spec = {
      sizeId,
      scale: 1,
      scaleVec: { x: 1, y: 1, z: 1 },
      mode: target.mode,
      primaryDim: target.mode === 'length' ? 'length' : (target.mode === 'building' ? 'footprint' : 'height'),
      targetPrimary: target.mode === 'length' ? boxX : (target.mode === 'building' ? Math.min(boxX, boxZ) : boxY),
      targetHeight: boxY,
      target,
      warnings: [],
    };
    const measured = measureObject(root);
    const check = verifyMeasured(measured, spec);

    root.userData.autoScale = {
      sizeId,
      assetKey: options.assetKey || 'placeholder_box',
      scale: 1,
      isPlaceholder: true,
      measured,
      check,
      warnings: [],
    };

    return { root, scale: 1, spec, measured, check, warnings: [] };
  }

  return {
    resolveTarget,
    computeUniformScale,
    measureObject,
    verifyMeasured,
    normalizeModel,
    createPlaceholderBox,
    getCacheSize: () => scaleCache.size,
    clearCache: () => scaleCache.clear(),
  };
}
