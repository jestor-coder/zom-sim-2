// === BUILDING_RENDERER ===
// Builds EVERY building tile-by-tile from Kenney Furniture Kit modular pieces with
// per-building palette tinting (settings.json -> buildingColors), visual-only multi-storey
// upper floors (settings.json -> storeys) with floor trim bands, and code-only roofs.

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';
import { addBoxes, alignRotationForBounds, pushWindowFrameTrim, rebuildBuildingDynamic } from './buildingOpenings.js';
import { resolveBuildingStyle, buildCodeRoof } from './roofBuilder.js';
import { DEFAULT_WINDOW_HOLE, transformHoleToWorld } from '../assets/wallHoleDetect.js';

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

function addPerimeterBand(parent, poseX, poseZ, widthM, depthM, yCenter, heightM, hex, disposables) {
  const thick = 0.09;
  const items = [
    { x: poseX, y: yCenter, z: poseZ - depthM * 0.5 - thick * 0.4, sx: widthM + thick * 2, sy: heightM, sz: thick },
    { x: poseX, y: yCenter, z: poseZ + depthM * 0.5 + thick * 0.4, sx: widthM + thick * 2, sy: heightM, sz: thick },
    { x: poseX - widthM * 0.5 - thick * 0.4, y: yCenter, z: poseZ, sx: thick, sy: heightM, sz: depthM },
    { x: poseX + widthM * 0.5 + thick * 0.4, y: yCenter, z: poseZ, sx: thick, sy: heightM, sz: depthM },
  ];
  addBoxes(parent, items, hex, disposables);
}

// === BUILD_UPPER_STOREYS ===
// Visual-only stacked wall & window pieces aligned with ground floor (no nav, no collision).
function buildUpperStoreys(parent, b, style, wallTileCoords, openingKeys, ctx) {
  const { tileSizeM, wallHeightM, wallT, floorTrimH, gltfCache, colors, cornerQuad, disposables } = ctx;
  const { tx, tz, w, d } = b.footprint;
  const widthM = w * tileSizeM;
  const depthM = d * tileSizeM;
  const minX = tx * tileSizeM;
  const maxX = minX + widthM;
  const minZ = tz * tileSizeM;
  const maxZ = minZ + depthM;

  const upperGroup = new THREE.Group();
  upperGroup.name = `${b.id}_upper_storeys`;
  parent.add(upperGroup);

  const hasModWall = Boolean(gltfCache?.has('mod_wall'));
  const hasModCorner = Boolean(gltfCache?.has('mod_wallCorner'));
  const winEntry = gltfCache?.getEntry('mod_wallWindow') || null;
  const hasModWin = Boolean(winEntry);
  const winHasGlass = Boolean(winEntry?.hasGlassSubmesh);
  const winHole = winEntry?.holeBounds || DEFAULT_WINDOW_HOLE;

  const upperWalls = [];
  const upperCorners = [];
  const upperWins = [];
  const upperTrim = [];
  const upperGlass = [];
  const fbWalls = [];

  for (let floorIdx = 1; floorIdx < style.storeys; floorIdx += 1) {
    const yBase = floorIdx * wallHeightM;

    // Thin trim line between floors
    addPerimeterBand(upperGroup, b.pose.x, b.pose.z, widthM, depthM, yBase, floorTrimH, style.trimColor, disposables);

    for (const { wx, wz, side } of wallTileCoords) {
      const isNS = side === 'N' || side === 'S';
      const isCorner = (wx === tx || wx === tx + w - 1) && (wz === tz || wz === tz + d - 1);
      const px = side === 'W' ? minX + wallT * 0.5 : (side === 'E' ? maxX - wallT * 0.5 : (wx + 0.5) * tileSizeM);
      const pz = side === 'N' ? minZ + wallT * 0.5 : (side === 'S' ? maxZ - wallT * 0.5 : (wz + 0.5) * tileSizeM);
      const rotWall = isNS ? 0 : Math.PI * 0.5;
      const isOpeningCol = openingKeys.has(`${wx},${wz}`);

      if (isOpeningCol) {
        const wh = transformHoleToWorld(winHole, { x: px, z: pz }, yBase, rotWall, wallT);
        pushWindowFrameTrim(upperTrim, wh, wallT);
        if (hasModWin) {
          upperWins.push({ x: px, y: yBase, z: pz, rotY: rotWall });
          if (!winHasGlass) {
            upperGlass.push({ x: wh.cx, y: wh.cy, z: wh.cz, sx: isNS ? wh.width * 0.94 : 0.08, sy: wh.height * 0.94, sz: isNS ? 0.08 : wh.width * 0.94 });
          }
        } else {
          const sillH = Math.max(0.2, winHole.minY);
          const topH = Math.max(0.2, wallHeightM - winHole.maxY);
          fbWalls.push(
            { x: px, y: yBase + sillH * 0.5, z: pz, sx: isNS ? tileSizeM : wallT, sy: sillH, sz: isNS ? wallT : tileSizeM },
            { x: px, y: yBase + winHole.maxY + topH * 0.5, z: pz, sx: isNS ? tileSizeM : wallT, sy: topH, sz: isNS ? wallT : tileSizeM }
          );
          upperGlass.push({ x: wh.cx, y: wh.cy, z: wh.cz, sx: isNS ? wh.width * 0.94 : wallT * 0.55, sy: wh.height * 0.94, sz: isNS ? wallT * 0.55 : wh.width * 0.94 });
        }
      } else if (isCorner && hasModCorner) {
        upperCorners.push({
          x: (wx + 0.5) * tileSizeM, y: yBase, z: (wz + 0.5) * tileSizeM,
          rotY: computeCornerRotY(cornerQuad, wx === tx ? -1 : 1, wz === tz ? -1 : 1),
        });
      } else if (hasModWall) {
        upperWalls.push({ x: px, y: yBase, z: pz, rotY: rotWall });
      } else {
        fbWalls.push({ x: px, y: yBase + wallHeightM * 0.5, z: pz, sx: isNS ? tileSizeM : wallT, sy: wallHeightM, sz: isNS ? wallT : tileSizeM });
      }
    }
  }

  // Hospital red accent stripe near the top of the upper facade
  if (style.stripeColor) {
    addPerimeterBand(upperGroup, b.pose.x, b.pose.z, widthM, depthM, style.storeys * wallHeightM - 0.36, 0.28, style.stripeColor, disposables);
  }

  if (upperWalls.length) gltfCache.addInstancedAsset(upperGroup, 'mod_wall', upperWalls, disposables, { tintHex: style.wallColor });
  if (upperCorners.length) gltfCache.addInstancedAsset(upperGroup, 'mod_wallCorner', upperCorners, disposables, { tintHex: style.wallColor });
  if (upperWins.length) gltfCache.addInstancedAsset(upperGroup, 'mod_wallWindow', upperWins, disposables, { tintHex: style.wallColor });
  addBoxes(upperGroup, fbWalls, style.wallColor, disposables);
  addBoxes(upperGroup, upperTrim, style.trimColor, disposables);
  addBoxes(upperGroup, upperGlass, colors.objects.windowGlass || '#63b3ed', disposables, { transparent: true, opacity: 0.45 });

  return upperGroup;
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
  for (const v of world.getRuleVolumes()) {
    if (v.kind !== 'building_wall') continue;
    if (!wallVolsByBldg.has(v.objectId)) wallVolsByBldg.set(v.objectId, []);
    wallVolsByBldg.get(v.objectId).push(v);
  }

  const openingKeysByBldg = new Map();
  for (const o of world.getObjects()) {
    if ((o.kind === 'door' || o.kind === 'window') && o.props?.buildingId) {
      const bid = o.props.buildingId;
      if (!openingKeysByBldg.has(bid)) openingKeysByBldg.set(bid, new Set());
      openingKeysByBldg.get(bid).add(`${o.tx},${o.tz}`);
    }
  }

  const group = new THREE.Group();
  group.name = 'map_buildings';
  root.add(group);

  const modFloors = [];
  const fbFloors = [];
  const cornerQuad = gltfCache?.getEntry('mod_wallCorner')?.cornerQuad || { x: -1, z: -1 };
  const hasModFloor = Boolean(gltfCache?.has('mod_floorFull'));
  const hasModWall = Boolean(gltfCache?.has('mod_wall'));
  const hasModCorner = Boolean(gltfCache?.has('mod_wallCorner'));

  const records = [];
  const recordById = new Map();
  const upperCtx = { tileSizeM, wallHeightM, wallT, floorTrimH, gltfCache, colors, cornerQuad, disposables };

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
      for (let z = tz; z < tz + d; z += 1) {
        for (let x = tx; x < tx + w; x += 1) modFloors.push({ x: (x + 0.5) * tileSizeM, y: 0, z: (z + 0.5) * tileSizeM, rotY: 0 });
      }
    } else {
      const floorHex = colors.floors?.[b.props?.category] || colors.floors?.default || '#b5afa4';
      fbFloors.push({ x: b.pose.x, y: 0.04, z: b.pose.z, sx: widthM - 0.1, sy: 0.08, sz: depthM - 0.1, hex: floorHex });
    }

    // 2. Ground-floor modular straight walls + corners with per-building wall tint
    const wallTileCoords = [
      ...Array.from({ length: w }, (_, i) => ({ wx: tx + i, wz: tz, side: 'N' })),
      ...Array.from({ length: w }, (_, i) => ({ wx: tx + i, wz: tz + d - 1, side: 'S' })),
      ...Array.from({ length: Math.max(0, d - 2) }, (_, i) => ({ wx: tx, wz: tz + 1 + i, side: 'W' })),
      ...Array.from({ length: Math.max(0, d - 2) }, (_, i) => ({ wx: tx + w - 1, wz: tz + 1 + i, side: 'E' })),
    ];

    const bldgWalls = [];
    const bldgCorners = [];
    const bldgFbWalls = [];

    for (const { wx, wz, side } of wallTileCoords) {
      if (openingKeys.has(`${wx},${wz}`)) continue;
      const isCorner = (wx === tx || wx === tx + w - 1) && (wz === tz || wz === tz + d - 1);
      if (isCorner && hasModCorner) {
        bldgCorners.push({
          x: (wx + 0.5) * tileSizeM, y: 0, z: (wz + 0.5) * tileSizeM,
          rotY: computeCornerRotY(cornerQuad, wx === tx ? -1 : 1, wz === tz ? -1 : 1),
        });
      } else if (hasModWall) {
        const isNS = side === 'N' || side === 'S';
        const px = side === 'W' ? minX + wallT * 0.5 : (side === 'E' ? maxX - wallT * 0.5 : (wx + 0.5) * tileSizeM);
        const pz = side === 'N' ? minZ + wallT * 0.5 : (side === 'S' ? maxZ - wallT * 0.5 : (wz + 0.5) * tileSizeM);
        bldgWalls.push({ x: px, y: 0, z: pz, rotY: isNS ? 0 : Math.PI * 0.5 });
      }
    }

    for (const v of wallVolsByBldg.get(b.id) || []) {
      renderedWalls.push({ id: v.id, objectId: b.id, minX: v.minX, maxX: v.maxX, minY: v.minY, maxY: v.maxY, minZ: v.minZ, maxZ: v.maxZ });
      if (!hasModWall) {
        bldgFbWalls.push({
          x: (v.minX + v.maxX) * 0.5, y: (v.minY + v.maxY) * 0.5, z: (v.minZ + v.maxZ) * 0.5,
          sx: v.maxX - v.minX, sy: v.maxY - v.minY, sz: v.maxZ - v.minZ,
        });
      }
    }

    if (bldgWalls.length) gltfCache.addInstancedAsset(group, 'mod_wall', bldgWalls, disposables, { tintHex: style.wallColor });
    if (bldgCorners.length) gltfCache.addInstancedAsset(group, 'mod_wallCorner', bldgCorners, disposables, { tintHex: style.wallColor });
    addBoxes(group, bldgFbWalls, style.wallColor, disposables);

    // Hospital ground-floor red stripe band
    if (style.stripeColor) {
      addPerimeterBand(group, b.pose.x, b.pose.z, widthM, depthM, wallHeightM - 0.32, 0.26, style.stripeColor, disposables);
    }

    // 3. Multi-storey upper floors (visual only — hidden when inside or Roofs toggle active)
    const upperGroup = style.storeys > 1
      ? buildUpperStoreys(group, b, style, wallTileCoords, openingKeys, upperCtx)
      : null;

    // 4. Code-only roof on top of the highest storey (no collision, no nav)
    const roofGroup = buildCodeRoof(b, style, config, tileSizeM, disposables);
    group.add(roofGroup);

    renderedBuildings.push({
      id: b.id,
      storeys: style.storeys,
      minX, maxX, minY: 0, maxY: style.storeys * wallHeightM, minZ, maxZ,
    });

    const openingsGroup = new THREE.Group();
    const furnitureGroup = new THREE.Group();
    group.add(openingsGroup, furnitureGroup);

    const rec = {
      id: b.id, bldg: b, style, minX, maxX, minZ, maxZ, centerX: b.pose.x, centerZ: b.pose.z,
      upperGroup, roofGroup, openingsGroup, furnitureGroup,
    };
    records.push(rec);
    recordById.set(b.id, rec);
  }

  if (hasModFloor) gltfCache.addInstancedAsset(group, 'mod_floorFull', modFloors, disposables);
  else {
    const byHex = new Map();
    for (const f of fbFloors) { if (!byHex.has(f.hex)) byHex.set(f.hex, []); byHex.get(f.hex).push(f); }
    for (const [hex, list] of byHex.entries()) addBoxes(group, list, hex, disposables);
  }

  const dynCtx = {
    world, gltfCache, colors, tileSizeM, wallHeightM, wallT,
    renderedDoors, renderedWindows, renderedBlockers, renderedOpeningFrames,
  };
  for (const rec of records) rebuildBuildingDynamic(rec, dynCtx, true);

  return {
    records,
    rebuildBuildingDynamic: (bldgId, recordBounds = false) => {
      const rec = recordById.get(bldgId);
      if (rec) rebuildBuildingDynamic(rec, dynCtx, recordBounds);
    },
    renderedWalls,
    renderedWindows,
    renderedDoors,
    renderedBuildings,
    renderedBlockers,
    renderedOpeningFrames,
  };
}
