// === BUILDING_RENDERER ===
// Builds EVERY building tile-by-tile from Kenney Furniture Kit modular pieces
// (wall.glb, wallCorner.glb, floorFull.glb) plus clipped suburban house roofs
// above wallHeightM (fallback: procedural pitched roof) and flat roof slabs for others.

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';
import { isHouseBuilding, pickHouseRoofAssetKey } from '../assets/manifest.js';
import { addBoxes, alignRotationForBounds, rebuildBuildingDynamic } from './buildingOpenings.js';

export { alignRotationForBounds };

function createRoofLabelTexture(text, bgHex) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 246, 118);

  const c = new THREE.Color(bgHex);
  ctx.fillStyle = (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) > 0.52 ? '#161b22' : '#f7fafc';
  ctx.font = 'bold 28px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 64, 232);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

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

function addProceduralPitchedRoof(parent, widthM, depthM, wallHeightM, roofHex, disposables) {
  const ridgeAlongX = widthM >= depthM;
  const span = ridgeAlongX ? depthM : widthM;
  const run = ridgeAlongX ? widthM : depthM;
  const pitch = 0.42;
  const rise = Math.tan(pitch) * (span * 0.5);
  const slopeLen = (span * 0.5) / Math.cos(pitch) + 0.25;
  const thickness = 0.24;

  const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(roofHex) });
  const geo = new THREE.BoxGeometry(ridgeAlongX ? run + 0.2 : slopeLen, thickness, ridgeAlongX ? slopeLen : run + 0.2);

  for (const dir of [-1, 1]) {
    const slope = new THREE.Mesh(geo, mat);
    if (ridgeAlongX) {
      slope.position.set(0, wallHeightM + rise * 0.5, dir * span * 0.25);
      slope.rotation.x = dir * pitch;
    } else {
      slope.position.set(dir * span * 0.25, wallHeightM + rise * 0.5, 0);
      slope.rotation.z = -dir * pitch;
    }
    parent.add(slope);
  }
  disposables.push(geo, mat);
}

// === BUILD_ALL_BUILDINGS ===
export function buildAllBuildings(root, world, config, gltfCache, disposables) {
  const { tileSizeM } = world.getMapInfo();
  const colors = config.mapColors;
  const collCfg = config.collision || {};
  const bldgCfg = config.buildings || {};
  const wallHeightM = Number(bldgCfg.wallHeightM) || 3.0;
  const wallT = Number(collCfg.wallThicknessM) || 0.34;
  const roofSlabT = Number(bldgCfg.roofSlabThicknessM) || 0.28;
  const roofColors = bldgCfg.roofColors || {};

  const renderedWalls = [];
  const renderedWindows = [];
  const renderedDoors = [];
  const renderedBuildings = [];
  const renderedBlockers = [];

  const wallVolsByBldg = new Map();
  for (const v of world.getRuleVolumes()) {
    if (v.kind !== 'building_wall') continue;
    if (!wallVolsByBldg.has(v.objectId)) wallVolsByBldg.set(v.objectId, []);
    wallVolsByBldg.get(v.objectId).push(v);
  }

  const slotKeySet = new Set();
  for (const o of world.getObjects()) {
    if (o.kind === 'door' || o.kind === 'window') slotKeySet.add(`${o.tx},${o.tz}`);
  }

  const group = new THREE.Group();
  group.name = 'map_buildings';
  root.add(group);

  const modFloors = [];
  const modWalls = [];
  const modCorners = [];
  const fbFloors = [];
  const fbWallBoxes = [];
  const cornerQuad = gltfCache?.getEntry('mod_wallCorner')?.cornerQuad || { x: -1, z: -1 };
  const hasModFloor = Boolean(gltfCache?.has('mod_floorFull'));
  const hasModWall = Boolean(gltfCache?.has('mod_wall'));
  const hasModCorner = Boolean(gltfCache?.has('mod_wallCorner'));

  const records = [];
  const recordById = new Map();
  let houseIdx = 0;

  for (const b of world.objectsWith(TAGS.BUILDING)) {
    const { tx, tz, w, d } = b.footprint;
    const widthM = w * tileSizeM;
    const depthM = d * tileSizeM;
    const minX = tx * tileSizeM;
    const maxX = minX + widthM;
    const minZ = tz * tileSizeM;
    const maxZ = minZ + depthM;
    const colorHex = b.props?.color || colors.objects.buildingDefault;
    const cat = b.props?.category || 'default';
    const roofHex = roofColors[cat] || roofColors.default || colorHex;

    if (hasModFloor) {
      for (let z = tz; z < tz + d; z += 1) {
        for (let x = tx; x < tx + w; x += 1) modFloors.push({ x: (x + 0.5) * tileSizeM, y: 0, z: (z + 0.5) * tileSizeM, rotY: 0 });
      }
    } else {
      const floorHex = colors.floors?.[cat] || colors.floors?.default || '#b5afa4';
      fbFloors.push({ x: b.pose.x, y: 0.04, z: b.pose.z, sx: widthM - 0.1, sy: 0.08, sz: depthM - 0.1, hex: floorHex });
    }

    const wallTileCoords = [
      ...Array.from({ length: w }, (_, i) => ({ wx: tx + i, wz: tz, side: 'N' })),
      ...Array.from({ length: w }, (_, i) => ({ wx: tx + i, wz: tz + d - 1, side: 'S' })),
      ...Array.from({ length: Math.max(0, d - 2) }, (_, i) => ({ wx: tx, wz: tz + 1 + i, side: 'W' })),
      ...Array.from({ length: Math.max(0, d - 2) }, (_, i) => ({ wx: tx + w - 1, wz: tz + 1 + i, side: 'E' })),
    ];

    for (const { wx, wz, side } of wallTileCoords) {
      if (slotKeySet.has(`${wx},${wz}`)) continue;
      const isCorner = (wx === tx || wx === tx + w - 1) && (wz === tz || wz === tz + d - 1);
      if (isCorner && hasModCorner) {
        modCorners.push({
          x: (wx + 0.5) * tileSizeM, y: 0, z: (wz + 0.5) * tileSizeM,
          rotY: computeCornerRotY(cornerQuad, wx === tx ? -1 : 1, wz === tz ? -1 : 1),
        });
      } else if (hasModWall) {
        const isNS = side === 'N' || side === 'S';
        const px = side === 'W' ? minX + wallT * 0.5 : (side === 'E' ? maxX - wallT * 0.5 : (wx + 0.5) * tileSizeM);
        const pz = side === 'N' ? minZ + wallT * 0.5 : (side === 'S' ? maxZ - wallT * 0.5 : (wz + 0.5) * tileSizeM);
        modWalls.push({ x: px, y: 0, z: pz, rotY: isNS ? 0 : Math.PI * 0.5 });
      }
    }

    for (const v of wallVolsByBldg.get(b.id) || []) {
      renderedWalls.push({ id: v.id, objectId: b.id, minX: v.minX, maxX: v.maxX, minY: v.minY, maxY: v.maxY, minZ: v.minZ, maxZ: v.maxZ });
      if (!hasModWall) {
        fbWallBoxes.push({
          x: (v.minX + v.maxX) * 0.5, y: (v.minY + v.maxY) * 0.5, z: (v.minZ + v.maxZ) * 0.5,
          sx: v.maxX - v.minX, sy: v.maxY - v.minY, sz: v.maxZ - v.minZ, hex: colorHex,
        });
      }
    }

    // Roof: Houses get clipped Kenney suburban GLB above wallHeightM (fallback: pitched roof); others get flat slab
    const roofGroup = new THREE.Group();
    roofGroup.name = `${b.id}_roof`;
    group.add(roofGroup);

    let roofRecorded = false;
    if (isHouseBuilding(b)) {
      const roofKey = pickHouseRoofAssetKey(b, houseIdx);
      if (!b.tags.includes(TAGS.HOME_BASE)) houseIdx += 1;
      const clipped = gltfCache && roofKey
        ? gltfCache.createClippedHouseRoof(roofKey, { widthM, depthM, facing: b.facing, clipY: wallHeightM, name: `${b.id}_house_roof` })
        : null;
      if (clipped?.root) {
        clipped.root.position.set(b.pose.x, 0, b.pose.z);
        roofGroup.add(clipped.root);
        clipped.root.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(clipped.root);
        renderedBuildings.push({
          id: b.id, hasClippedHouseRoof: true,
          minX: box.min.x, maxX: box.max.x, minY: box.min.y, maxY: box.max.y, minZ: box.min.z, maxZ: box.max.z,
        });
        roofRecorded = true;
      } else {
        const pitchPivot = new THREE.Group();
        pitchPivot.position.set(b.pose.x, 0, b.pose.z);
        addProceduralPitchedRoof(pitchPivot, widthM, depthM, wallHeightM, roofHex, disposables);
        roofGroup.add(pitchPivot);
      }
    } else {
      const sideMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(roofHex).multiplyScalar(0.85) });
      const topTex = createRoofLabelTexture(b.props?.shortLabel || b.name || b.id, roofHex);
      const topMat = new THREE.MeshLambertMaterial({ map: topTex });
      const roofGeo = new THREE.BoxGeometry(widthM, roofSlabT, depthM);
      const roofMesh = new THREE.Mesh(roofGeo, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
      roofMesh.position.set(b.pose.x, wallHeightM + roofSlabT * 0.5, b.pose.z);
      roofGroup.add(roofMesh);
      disposables.push(sideMat, topTex, topMat, roofGeo);
    }

    if (!roofRecorded) {
      renderedBuildings.push({ id: b.id, hasClippedHouseRoof: false, minX, maxX, minY: 0, maxY: wallHeightM + roofSlabT, minZ, maxZ });
    }

    const openingsGroup = new THREE.Group();
    const furnitureGroup = new THREE.Group();
    group.add(openingsGroup, furnitureGroup);

    const rec = {
      id: b.id, bldg: b, colorHex, minX, maxX, minZ, maxZ, centerX: b.pose.x, centerZ: b.pose.z,
      roofGroup, openingsGroup, furnitureGroup,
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
  if (hasModWall) gltfCache.addInstancedAsset(group, 'mod_wall', modWalls, disposables);
  else {
    const byHex = new Map();
    for (const wb of fbWallBoxes) { if (!byHex.has(wb.hex)) byHex.set(wb.hex, []); byHex.get(wb.hex).push(wb); }
    for (const [hex, list] of byHex.entries()) addBoxes(group, list, hex, disposables);
  }
  if (hasModCorner) gltfCache.addInstancedAsset(group, 'mod_wallCorner', modCorners, disposables);

  const dynCtx = {
    world, gltfCache, colors, tileSizeM, wallHeightM, wallT,
    renderedDoors, renderedWindows, renderedBlockers,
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
  };
}
