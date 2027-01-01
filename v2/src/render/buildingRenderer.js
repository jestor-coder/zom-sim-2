// === BUILDING_RENDERER ===
// L3.20.36: Builds ALL buildings using global town-wide InstancedMesh & merged wall/roof
// batches (~50 draw calls total instead of ~1,335), while preserving exact Kenney modular
// pieces, per-building tinting, multi-storey upper floors, code roofs, live breakables,
// 30 m furniture culling, and per-side/corner indoor dollhouse fading.

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';
import {
  addBoxes, addWallBoxes, addColoredBoxes, addColoredWallBoxes, alignRotationForBounds,
  clearGroup, collectBuildingDynamicData, buildSingleSideOpenings, createDynamicBuildingBatches,
} from './buildingOpenings.js';
import { resolveBuildingStyle, buildBatchedRoofs } from './roofBuilder.js';
import { appendCodeWindow, getWindowSpec, WINDOW_FRAME_COLOR } from './windowBuilder.js';
import { getSidingTexture, getSidingBumpTexture, getTownWallTexture, getTownWallBumpTexture } from './proceduralTextures.js';
import { freezeStaticSubtree } from './worldRenderer.js';

export { alignRotationForBounds };

function computeCornerRotY(cornerQuad, wantX, wantZ) {
  const qx = cornerQuad?.x ?? -1;
  const qz = cornerQuad?.z ?? -1;
  for (const k of [0, 1, 2, 3]) {
    const a = k * Math.PI * 0.5;
    const rx = Math.round(qx * Math.cos(a) + qz * Math.sin(a));
    const rz = Math.round(-qx * Math.sin(a) + qz * Math.cos(a));
    if (rx === wantX && rz === wantZ) return a;
  }
  return 0;
}

function makePerimeterBandItems(bldgId, poseX, poseZ, widthM, depthM, yCenter, heightM, hex) {
  const thick = 0.09;
  return [
    { groupKey: bldgId, color: hex, x: poseX, y: yCenter, z: poseZ - depthM * 0.5 - thick * 0.4, sx: widthM + thick * 2, sy: heightM, sz: thick },
    { groupKey: bldgId, color: hex, x: poseX, y: yCenter, z: poseZ + depthM * 0.5 + thick * 0.4, sx: widthM + thick * 2, sy: heightM, sz: thick },
    { groupKey: bldgId, color: hex, x: poseX - widthM * 0.5 - thick * 0.4, y: yCenter, z: poseZ, sx: thick, sy: heightM, sz: depthM },
    { groupKey: bldgId, color: hex, x: poseX + widthM * 0.5 + thick * 0.4, y: yCenter, z: poseZ, sx: thick, sy: heightM, sz: depthM },
  ];
}

function makeInstBatchController() {
  const instRecs = [];
  const wallRecs = [];
  const hiddenKeys = new Set();

  function addInstMeshes(meshes, list) {
    const byKey = new Map();
    for (let i = 0; i < list.length; i += 1) {
      const k = list[i].groupKey;
      if (!k) continue;
      let arr = byKey.get(k);
      if (!arr) { arr = []; byKey.set(k, arr); }
      arr.push(i);
    }
    for (const mesh of meshes) {
      instRecs.push({ mesh, orig: new Float32Array(mesh.instanceMatrix.array), byKey });
    }
  }

  function addBoxRec(rec) { if (rec) instRecs.push(rec); }
  function addWallRec(rec) { if (rec) wallRecs.push(rec); }

  function setVisible(key, visible) {
    const wantHidden = !visible;
    if (wantHidden === hiddenKeys.has(key)) return;
    if (wantHidden) hiddenKeys.add(key); else hiddenKeys.delete(key);
    for (const r of instRecs) {
      const indices = r.byKey.get(key);
      if (!indices) continue;
      const arr = r.mesh.instanceMatrix.array;
      for (let k = 0; k < indices.length; k += 1) {
        const off = indices[k] * 16;
        if (wantHidden) arr.fill(0, off, off + 16);
        else arr.set(r.orig.subarray(off, off + 16), off);
      }
      r.mesh.instanceMatrix.needsUpdate = true;
    }
    for (const w of wallRecs) {
      const slices = w.slicesByKey.get(key);
      if (!slices) continue;
      const idxArr = w.mesh.geometry.index.array;
      for (const s of slices) {
        if (wantHidden) idxArr.fill(0, s.start, s.start + s.count);
        else idxArr.set(w.origIdx.subarray(s.start, s.start + s.count), s.start);
      }
      w.mesh.geometry.index.needsUpdate = true;
    }
  }

  return { addInstMeshes, addBoxRec, addWallRec, setVisible, getMeshes: () => [...instRecs.map((r) => r.mesh), ...wallRecs.map((w) => w.mesh)] };
}

// === BUILD_ALL_BUILDINGS ===
export function buildAllBuildings(root, world, config, gltfCache, disposables) {
  const { tileSizeM } = world.getMapInfo();
  const colors = config.mapColors;
  const collCfg = config.collision || {};
  const bldgCfg = config.buildings || {};
  const wallHeightM = Number(bldgCfg.wallHeightM) || 3.0;
  const wallT = Number(collCfg.wallThicknessM) || 0.34;
  const floorTrimH = Number(bldgCfg.floorTrimHeightM) || 0.14;

  const renderedWalls = [];
  const renderedWindows = [];
  const renderedDoors = [];
  const renderedBuildings = [];
  const renderedBlockers = [];
  const renderedOpeningFrames = [];

  const wallVolsByBldg = new Map();
  for (const v of world.getRuleVolumesRaw()) {
    if (v.kind !== 'building_wall') continue;
    let list = wallVolsByBldg.get(v.objectId);
    if (!list) { list = []; wallVolsByBldg.set(v.objectId, list); }
    list.push(v);
  }

  const openingKeysByBldg = new Map();
  const objsByBldg = new Map();
  for (const o of world.getObjects()) {
    const bid = o.props?.buildingId;
    if (!bid) continue;
    let bList = objsByBldg.get(bid);
    if (!bList) { bList = []; objsByBldg.set(bid, bList); }
    bList.push(o);
    if (o.kind === 'door' || o.kind === 'window') {
      let set = openingKeysByBldg.get(bid);
      if (!set) { set = new Set(); openingKeysByBldg.set(bid, set); }
      set.add(`${o.tx},${o.tz}`);
    }
  }

  const group = new THREE.Group();
  group.name = 'map_buildings';
  root.add(group);

  const groundWallsGroup = new THREE.Group();
  groundWallsGroup.name = 'map_ground_walls_batched';
  const upperGroupAll = new THREE.Group();
  upperGroupAll.name = 'map_upper_storeys_batched';
  const fadeOverlayGroup = new THREE.Group();
  fadeOverlayGroup.name = 'map_dollhouse_overlays';
  group.add(groundWallsGroup, upperGroupAll, fadeOverlayGroup);

  const modFloors = [];
  const fbFloors = [];
  const cornerQuad = gltfCache?.getEntry('mod_wallCorner')?.cornerQuad || { x: -1, z: -1 };
  const hasModFloor = Boolean(gltfCache?.has('mod_floorFull'));
  const hasModWall = Boolean(gltfCache?.has('mod_wall'));
  const hasModCorner = Boolean(gltfCache?.has('mod_wallCorner'));

  const records = [];
  const recordById = new Map();
  const roofEntries = [];
  const winSpec = getWindowSpec(config);

  const gHouseWalls = [], gTownWalls = [];
  const gHouseCorners = [], gTownCorners = [];
  const gHouseFbWalls = [], gTownFbWalls = [];
  const gStripes = [];

  const uHouseWalls = [], uTownWalls = [];
  const uHouseCorners = [], uTownCorners = [];
  const uHouseFbWalls = [], uTownFbWalls = [];
  const uTrimBoxes = [], uFrameBoxes = [], uGlassBoxes = [];

  for (const b of world.objectsWith(TAGS.BUILDING)) {
    const { tx, tz, w, d } = b.footprint;
    const widthM = w * tileSizeM;
    const depthM = d * tileSizeM;
    const minX = tx * tileSizeM;
    const maxX = minX + widthM;
    const minZ = tz * tileSizeM;
    const maxZ = minZ + depthM;
    const style = resolveBuildingStyle(b, config);
    const openingKeys = openingKeysByBldg.get(b.id) || new Set();

    // 1. Ground floor slab / tiles
    if (hasModFloor) {
      const inset = 0.04;
      for (let z = tz; z < tz + d; z += 1) {
        const edgeN = z === tz;
        const edgeS = z === tz + d - 1;
        const szM = tileSizeM - (edgeN ? inset : 0) - (edgeS ? inset : 0);
        const czOff = ((edgeN ? inset : 0) - (edgeS ? inset : 0)) * 0.5;
        for (let x = tx; x < tx + w; x += 1) {
          const edgeW = x === tx;
          const edgeE = x === tx + w - 1;
          const sxM = tileSizeM - (edgeW ? inset : 0) - (edgeE ? inset : 0);
          const cxOff = ((edgeW ? inset : 0) - (edgeE ? inset : 0)) * 0.5;
          modFloors.push({
            x: (x + 0.5) * tileSizeM + cxOff, y: 0, z: (z + 0.5) * tileSizeM + czOff,
            rotY: 0, sx: sxM / tileSizeM, sy: 1, sz: szM / tileSizeM,
          });
        }
      }
    } else {
      const floorHex = colors.floors?.[b.props?.category] || colors.floors?.default || '#b5afa4';
      fbFloors.push({ x: b.pose.x, y: 0.04, z: b.pose.z, sx: widthM - 0.1, sy: 0.08, sz: depthM - 0.1, color: floorHex });
    }

    // 2. Ground-floor modular walls & corners
    const wallTileCoords = [
      ...Array.from({ length: w }, (_, i) => ({ wx: tx + i, wz: tz, side: 'N' })),
      ...Array.from({ length: w }, (_, i) => ({ wx: tx + i, wz: tz + d - 1, side: 'S' })),
      ...Array.from({ length: Math.max(0, d - 2) }, (_, i) => ({ wx: tx, wz: tz + 1 + i, side: 'W' })),
      ...Array.from({ length: Math.max(0, d - 2) }, (_, i) => ({ wx: tx + w - 1, wz: tz + 1 + i, side: 'E' })),
    ];

    const wallsBySide = { N: [], S: [], E: [], W: [] };
    const cornersByKey = { NW: [], NE: [], SW: [], SE: [] };
    const fbWallsBySide = { N: [], S: [], E: [], W: [] };
    const stripesBySide = { N: [], S: [], E: [], W: [] };

    for (const { wx, wz, side } of wallTileCoords) {
      if (openingKeys.has(`${wx},${wz}`)) continue;
      const isCorner = (wx === tx || wx === tx + w - 1) && (wz === tz || wz === tz + d - 1);
      if (isCorner && hasModCorner) {
        const cKey = `${wz === tz ? 'N' : 'S'}${wx === tx ? 'W' : 'E'}`;
        const tr = {
          x: (wx + 0.5) * tileSizeM, y: 0, z: (wz + 0.5) * tileSizeM,
          rotY: computeCornerRotY(cornerQuad, wx === tx ? -1 : 1, wz === tz ? -1 : 1),
        };
        cornersByKey[cKey].push(tr);
        (style.isHouse ? gHouseCorners : gTownCorners).push({ ...tr, color: style.wallColor, groupKey: `${b.id}|${cKey}` });
      } else if (hasModWall) {
        const isNS = side === 'N' || side === 'S';
        const px = side === 'W' ? minX + wallT * 0.5 : (side === 'E' ? maxX - wallT * 0.5 : (wx + 0.5) * tileSizeM);
        const pz = side === 'N' ? minZ + wallT * 0.5 : (side === 'S' ? maxZ - wallT * 0.5 : (wz + 0.5) * tileSizeM);
        const tr = { x: px, y: 0, z: pz, rotY: isNS ? 0 : Math.PI * 0.5 };
        wallsBySide[side].push(tr);
        (style.isHouse ? gHouseWalls : gTownWalls).push({ ...tr, color: style.wallColor, groupKey: `${b.id}|${side}` });
      }
    }

    for (const v of wallVolsByBldg.get(b.id) || []) {
      renderedWalls.push({ id: v.id, objectId: b.id, minX: v.minX, maxX: v.maxX, minY: v.minY, maxY: v.maxY, minZ: v.minZ, maxZ: v.maxZ });
      if (!hasModWall) {
        const sKey = fbWallsBySide[v.side] ? v.side : 'N';
        const item = {
          x: (v.minX + v.maxX) * 0.5, y: (v.minY + v.maxY) * 0.5, z: (v.minZ + v.maxZ) * 0.5,
          sx: v.maxX - v.minX, sy: v.maxY - v.minY, sz: v.maxZ - v.minZ,
        };
        fbWallsBySide[sKey].push(item);
        (style.isHouse ? gHouseFbWalls : gTownFbWalls).push({ ...item, color: style.wallColor, groupKey: `${b.id}|${sKey}` });
      }
    }

    if (style.stripeColor) {
      const bandY = wallHeightM - 0.32, bH = 0.26, bT = 0.06;
      const sItems = {
        N: { x: b.pose.x, y: bandY, z: b.pose.z - depthM * 0.5 - bT * 0.3, sx: widthM + 0.08, sy: bH, sz: bT },
        S: { x: b.pose.x, y: bandY, z: b.pose.z + depthM * 0.5 + bT * 0.3, sx: widthM + 0.08, sy: bH, sz: bT },
        W: { x: b.pose.x - widthM * 0.5 - bT * 0.3, y: bandY, z: b.pose.z, sx: bT, sy: bH, sz: depthM + 0.08 },
        E: { x: b.pose.x + widthM * 0.5 + bT * 0.3, y: bandY, z: b.pose.z, sx: bT, sy: bH, sz: depthM + 0.08 },
      };
      for (const sKey of ['N', 'S', 'E', 'W']) {
        stripesBySide[sKey].push(sItems[sKey]);
        gStripes.push({ ...sItems[sKey], color: style.stripeColor, groupKey: `${b.id}|${sKey}` });
      }
    }

    // 3. Multi-storey upper floors (globally batched, keyed by b.id)
    if (style.storeys > 1) {
      const uWinWallTarget = style.isHouse ? uHouseFbWalls : uTownFbWalls;
      const uTmpWallBoxes = [], uTmpFrameBoxes = [], uTmpGlassBoxes = [];
      const uWinBuckets = { wallBoxes: uTmpWallBoxes, frameBoxes: uTmpFrameBoxes, glassBoxes: uTmpGlassBoxes };

      for (let floorIdx = 1; floorIdx < style.storeys; floorIdx += 1) {
        const yBase = floorIdx * wallHeightM;
        uTrimBoxes.push(...makePerimeterBandItems(b.id, b.pose.x, b.pose.z, widthM, depthM, yBase, floorTrimH, style.trimColor));

        for (const { wx, wz, side } of wallTileCoords) {
          const isNS = side === 'N' || side === 'S';
          const isCorner = (wx === tx || wx === tx + w - 1) && (wz === tz || wz === tz + d - 1);
          const px = side === 'W' ? minX + wallT * 0.5 : (side === 'E' ? maxX - wallT * 0.5 : (wx + 0.5) * tileSizeM);
          const pz = side === 'N' ? minZ + wallT * 0.5 : (side === 'S' ? maxZ - wallT * 0.5 : (wz + 0.5) * tileSizeM);
          const rotWall = isNS ? 0 : Math.PI * 0.5;
          if (openingKeys.has(`${wx},${wz}`)) {
            appendCodeWindow(uWinBuckets, {
              cx: px, cz: pz, yBase, facing: side, tileSizeM, wallHeightM, wallT, winSpec,
              state: 'intact', glass: 'intact', boarded: false,
            });
          } else if (isCorner && hasModCorner) {
            (style.isHouse ? uHouseCorners : uTownCorners).push({
              x: (wx + 0.5) * tileSizeM, y: yBase, z: (wz + 0.5) * tileSizeM,
              rotY: computeCornerRotY(cornerQuad, wx === tx ? -1 : 1, wz === tz ? -1 : 1),
              color: style.wallColor, groupKey: b.id,
            });
          } else if (hasModWall) {
            (style.isHouse ? uHouseWalls : uTownWalls).push({ x: px, y: yBase, z: pz, rotY: rotWall, color: style.wallColor, groupKey: b.id });
          } else {
            uTmpWallBoxes.push({ x: px, y: yBase + wallHeightM * 0.5, z: pz, sx: isNS ? tileSizeM : wallT, sy: wallHeightM, sz: isNS ? wallT : tileSizeM });
          }
        }
      }
      if (style.stripeColor) {
        uTrimBoxes.push(...makePerimeterBandItems(b.id, b.pose.x, b.pose.z, widthM, depthM, style.storeys * wallHeightM - 0.36, 0.28, style.stripeColor));
      }
      const glassHex = colors.objects.windowGlass || '#63b3ed';
      for (const it of uTmpWallBoxes) uWinWallTarget.push({ ...it, color: style.wallColor, groupKey: b.id });
      for (const it of uTmpFrameBoxes) uFrameBoxes.push({ ...it, color: WINDOW_FRAME_COLOR, groupKey: b.id });
      for (const it of uTmpGlassBoxes) uGlassBoxes.push({ ...it, color: glassHex, groupKey: b.id });
    }

    roofEntries.push({ bldg: b, style });

    renderedBuildings.push({
      id: b.id, storeys: style.storeys,
      minX, maxX, minY: 0, maxY: style.storeys * wallHeightM, minZ, maxZ,
    });

    const rec = {
      id: b.id, bldg: b, style, minX, maxX, minZ, maxZ, centerX: b.pose.x, centerZ: b.pose.z,
      hasUpper: style.storeys > 1,
      topHidden: false,
      furnVisible: true,
      wallsBySide, cornersByKey, fbWallsBySide, stripesBySide,
      dynData: null,
      fadedSides: new Set(), fadedCorners: new Set(),
      fadeWallOverlays: {}, fadeOpenOverlays: {}, fadeCornerOverlays: {},
    };
    records.push(rec);
    recordById.set(b.id, rec);
  }

  // Flush global ground floor
  if (hasModFloor) gltfCache.addInstancedAsset(group, 'mod_floorFull', modFloors, disposables, { polygonOffset: true });
  else addColoredBoxes(group, fbFloors, disposables, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });

  // Flush global ground walls & corners
  const houseTexOpts = { useInstanceColor: true, map: getSidingTexture(), bumpMap: getSidingBumpTexture(), bumpScale: 0.045 };
  const townTexOpts = { useInstanceColor: true, map: getTownWallTexture(), bumpMap: getTownWallBumpTexture(), bumpScale: 0.032 };
  const groundBatch = makeInstBatchController();
  const pushGlb = (parentGrp, ctrl, key, list, opts) => {
    if (!list.length) return;
    const outMeshes = [];
    gltfCache.addInstancedAsset(parentGrp, key, list, disposables, { ...opts, outMeshes });
    ctrl.addInstMeshes(outMeshes, list);
  };
  pushGlb(groundWallsGroup, groundBatch, 'mod_wall', gHouseWalls, houseTexOpts);
  pushGlb(groundWallsGroup, groundBatch, 'mod_wall', gTownWalls, townTexOpts);
  pushGlb(groundWallsGroup, groundBatch, 'mod_wallCorner', gHouseCorners, houseTexOpts);
  pushGlb(groundWallsGroup, groundBatch, 'mod_wallCorner', gTownCorners, townTexOpts);
  groundBatch.addWallRec(addColoredWallBoxes(groundWallsGroup, gHouseFbWalls, disposables, { map: getSidingTexture(), bumpMap: getSidingBumpTexture(), bumpScale: 0.045 }));
  groundBatch.addWallRec(addColoredWallBoxes(groundWallsGroup, gTownFbWalls, disposables, { map: getTownWallTexture(), bumpMap: getTownWallBumpTexture(), bumpScale: 0.032 }));
  groundBatch.addBoxRec(addColoredBoxes(groundWallsGroup, gStripes, disposables));

  // Flush global upper storeys
  const upperBatch = makeInstBatchController();
  pushGlb(upperGroupAll, upperBatch, 'mod_wall', uHouseWalls, houseTexOpts);
  pushGlb(upperGroupAll, upperBatch, 'mod_wall', uTownWalls, townTexOpts);
  pushGlb(upperGroupAll, upperBatch, 'mod_wallCorner', uHouseCorners, houseTexOpts);
  pushGlb(upperGroupAll, upperBatch, 'mod_wallCorner', uTownCorners, townTexOpts);
  upperBatch.addWallRec(addColoredWallBoxes(upperGroupAll, uHouseFbWalls, disposables, { map: getSidingTexture(), bumpMap: getSidingBumpTexture(), bumpScale: 0.045 }));
  upperBatch.addWallRec(addColoredWallBoxes(upperGroupAll, uTownFbWalls, disposables, { map: getTownWallTexture(), bumpMap: getTownWallBumpTexture(), bumpScale: 0.032 }));
  upperBatch.addBoxRec(addColoredBoxes(upperGroupAll, uTrimBoxes, disposables));
  upperBatch.addBoxRec(addColoredBoxes(upperGroupAll, uFrameBoxes, disposables));
  upperBatch.addBoxRec(addColoredBoxes(upperGroupAll, uGlassBoxes, disposables, { transparent: true, opacity: 0.45 }));

  // Flush global batched roofs
  const roofBatch = buildBatchedRoofs(group, roofEntries, config, tileSizeM, disposables);

  // Collect & flush global openings and furniture on initial build
  const dynCtx = {
    world, config, gltfCache, colors, tileSizeM, wallHeightM, wallT,
    renderedDoors, renderedWindows, renderedBlockers, renderedOpeningFrames,
  };
  for (const rec of records) {
    rec.dynData = collectBuildingDynamicData(rec, dynCtx, objsByBldg.get(rec.id) || [], true);
  }
  const dynBatch = createDynamicBuildingBatches(group, records, dynCtx);
  dynBatch.flushOpenings();
  dynBatch.flushFurniture();

  // Lazy per-side / per-corner dollhouse fade overlays (built only for the 1-2 buildings currently faded)
  function applyFadedMaterial(grp, getFadedMatFn, opacity) {
    grp.traverse((c) => {
      if (!c.isMesh && !c.isInstancedMesh) return;
      if (!c.userData.origMat) c.userData.origMat = c.material;
      c.material = getFadedMatFn(c.userData.origMat, opacity);
      c.castShadow = false;
    });
  }

  function setSideFaded(rec, sideKey, fade, opacity, getFadedMatFn) {
    const gKey = `${rec.id}|${sideKey}`;
    groundBatch.setVisible(gKey, !fade);
    dynBatch.setOpeningSideVisible(rec.id, sideKey, !fade);

    if (fade) {
      if (!rec.fadeWallOverlays[sideKey]) {
        const wGrp = new THREE.Group();
        const st = rec.style;
        const wOpts = { map: st.isHouse ? getSidingTexture() : getTownWallTexture(), bumpMap: st.isHouse ? getSidingBumpTexture() : getTownWallBumpTexture(), bumpScale: st.isHouse ? 0.045 : 0.032 };
        if (rec.wallsBySide[sideKey].length) gltfCache.addInstancedAsset(wGrp, 'mod_wall', rec.wallsBySide[sideKey], disposables, { tintHex: st.wallColor, castShadow: false, ...wOpts });
        addWallBoxes(wGrp, rec.fbWallsBySide[sideKey], st.wallColor, disposables, wOpts);
        if (rec.stripesBySide[sideKey].length) addBoxes(wGrp, rec.stripesBySide[sideKey], st.stripeColor, disposables);
        fadeOverlayGroup.add(wGrp);
        rec.fadeWallOverlays[sideKey] = wGrp;
      }
      applyFadedMaterial(rec.fadeWallOverlays[sideKey], getFadedMatFn, opacity);
      rec.fadeWallOverlays[sideKey].visible = true;
      freezeStaticSubtree(rec.fadeWallOverlays[sideKey]);

      if (!rec.fadeOpenOverlays[sideKey]) {
        const oGrp = new THREE.Group();
        buildSingleSideOpenings(oGrp, rec, sideKey, dynCtx, []);
        fadeOverlayGroup.add(oGrp);
        rec.fadeOpenOverlays[sideKey] = oGrp;
      }
      applyFadedMaterial(rec.fadeOpenOverlays[sideKey], getFadedMatFn, opacity);
      rec.fadeOpenOverlays[sideKey].visible = true;
      freezeStaticSubtree(rec.fadeOpenOverlays[sideKey]);
    } else {
      if (rec.fadeWallOverlays[sideKey]) rec.fadeWallOverlays[sideKey].visible = false;
      if (rec.fadeOpenOverlays[sideKey]) rec.fadeOpenOverlays[sideKey].visible = false;
    }
  }

  function setCornerFaded(rec, cKey, fade, opacity, getFadedMatFn) {
    const gKey = `${rec.id}|${cKey}`;
    groundBatch.setVisible(gKey, !fade);
    if (fade) {
      if (!rec.fadeCornerOverlays[cKey]) {
        const cGrp = new THREE.Group();
        const st = rec.style;
        const wOpts = { map: st.isHouse ? getSidingTexture() : getTownWallTexture(), bumpMap: st.isHouse ? getSidingBumpTexture() : getTownWallBumpTexture(), bumpScale: st.isHouse ? 0.045 : 0.032 };
        if (rec.cornersByKey[cKey].length) gltfCache.addInstancedAsset(cGrp, 'mod_wallCorner', rec.cornersByKey[cKey], disposables, { tintHex: st.wallColor, castShadow: false, ...wOpts });
        fadeOverlayGroup.add(cGrp);
        rec.fadeCornerOverlays[cKey] = cGrp;
      }
      applyFadedMaterial(rec.fadeCornerOverlays[cKey], getFadedMatFn, opacity);
      rec.fadeCornerOverlays[cKey].visible = true;
      freezeStaticSubtree(rec.fadeCornerOverlays[cKey]);
    } else if (rec.fadeCornerOverlays[cKey]) {
      rec.fadeCornerOverlays[cKey].visible = false;
    }
  }

  function setBuildingTopHidden(rec, hideTop) {
    if (rec.topHidden === hideTop) return;
    rec.topHidden = hideTop;
    roofBatch.setBuildingVisible(rec.id, !hideTop);
    if (rec.hasUpper) upperBatch.setVisible(rec.id, !hideTop);
  }

  function setGlobalCutaway(enabled) {
    roofBatch.group.visible = !enabled;
    upperGroupAll.visible = !enabled;
  }

  function setBuildingFurnitureVisible(rec, visible) {
    if (rec.furnVisible === visible) return;
    rec.furnVisible = visible;
    dynBatch.setFurnitureVisible(rec.id, visible);
  }

  function rebuildDynamicFor(bldgId, recordBounds = false, getFadedMatFn = null, fadeOpacity = 0.13) {
    if (bldgId === null) {
      const byB = new Map();
      for (const o of world.getObjects()) {
        const bid = o.props?.buildingId;
        if (!bid) continue;
        let arr = byB.get(bid);
        if (!arr) { arr = []; byB.set(bid, arr); }
        arr.push(o);
      }
      for (const rec of records) {
        rec.dynData = collectBuildingDynamicData(rec, dynCtx, byB.get(rec.id) || [], recordBounds);
        for (const sKey of Object.keys(rec.fadeOpenOverlays)) {
          clearGroup(rec.fadeOpenOverlays[sKey]);
          fadeOverlayGroup.remove(rec.fadeOpenOverlays[sKey]);
          delete rec.fadeOpenOverlays[sKey];
        }
      }
      dynBatch.flushOpenings();
      dynBatch.flushFurniture();
      if (getFadedMatFn) {
        for (const rec of records) {
          for (const sKey of rec.fadedSides) setSideFaded(rec, sKey, true, fadeOpacity, getFadedMatFn);
        }
      }
      return;
    }
    const rec = recordById.get(bldgId);
    if (!rec) return;
    rec.dynData = collectBuildingDynamicData(rec, dynCtx, null, recordBounds);
    dynBatch.flushOpenings();
    dynBatch.flushFurniture();
    for (const sKey of Object.keys(rec.fadeOpenOverlays)) {
      clearGroup(rec.fadeOpenOverlays[sKey]);
      fadeOverlayGroup.remove(rec.fadeOpenOverlays[sKey]);
      delete rec.fadeOpenOverlays[sKey];
    }
    if (getFadedMatFn && rec.fadedSides.size) {
      for (const sKey of rec.fadedSides) setSideFaded(rec, sKey, true, fadeOpacity, getFadedMatFn);
    }
  }

  function getSharedOpaqueMeshesForPrewarm() {
    return [
      ...groundBatch.getMeshes(),
      ...dynBatch.openingsGroup.children.filter((c) => c.isMesh || c.isInstancedMesh),
    ];
  }

  function getPerfProbe() {
    let buildingDrawObjects = 0;
    let buildingShadowMeshes = 0;
    let singleInstanceBuildingMeshes = 0;
    group.traverse((c) => {
      if (!c.isMesh && !c.isInstancedMesh) return;
      buildingDrawObjects += 1;
      if (c.castShadow) buildingShadowMeshes += 1;
      if (c.isInstancedMesh && c.count === 1) singleInstanceBuildingMeshes += 1;
    });
    return {
      buildingDrawObjects,
      buildingShadowMeshes,
      singleInstanceBuildingMeshes,
      staticFrozen: group.matrixAutoUpdate === false && group.matrixWorldAutoUpdate === false,
    };
  }

  function disposeBuildings() {
    dynBatch.dispose();
    clearGroup(fadeOverlayGroup);
  }

  return {
    group,
    records,
    recordById,
    rebuildBuildingDynamic: rebuildDynamicFor,
    setSideFaded,
    setCornerFaded,
    setBuildingTopHidden,
    setGlobalCutaway,
    setBuildingFurnitureVisible,
    getSharedOpaqueMeshesForPrewarm,
    getPerfProbe,
    disposeBuildings,
    renderedWalls,
    renderedWindows,
    renderedDoors,
    renderedBuildings,
    renderedBlockers,
    renderedOpeningFrames,
  };
}
