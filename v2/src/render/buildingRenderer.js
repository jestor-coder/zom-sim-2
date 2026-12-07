// === BUILDING_RENDERER ===
// Renders hollow enterable buildings directly from exact building_wall & window rule
// volumes (0.000 m offset), Kenney GLB exterior shells fitted to each building's
// town.json footprint (hideable when camera is inside or Cutaway Roofs is active),
// and auto-scaled Kenney Furniture Kit interiors with 30 m culling.

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';
import { pickBuildingAssetKey, pickFurnitureAssetKey } from '../assets/manifest.js';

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

function addBoxes(parent, items, colorHex, disposables, matOpts = {}) {
  if (!items.length) return null;
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colorHex), ...matOpts });
  const mesh = new THREE.InstancedMesh(geo, mat, items.length);
  const dummy = new THREE.Object3D();
  items.forEach((it, idx) => {
    dummy.position.set(it.x, it.y, it.z);
    dummy.rotation.set(0, it.rotY || 0, 0);
    dummy.scale.set(it.sx, it.sy, it.sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(idx, dummy.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  parent.add(mesh);
  disposables.push(geo, mat);
  return mesh;
}

export function alignRotationForBounds(entry, facing, targetSizeX, targetSizeZ) {
  let rotY = 0;
  if (facing === 'N') rotY = Math.PI;
  else if (facing === 'E') rotY = Math.PI * 0.5;
  else if (facing === 'W') rotY = -Math.PI * 0.5;
  if (!entry?.measured) return rotY;
  const protoLongX = entry.measured.width > entry.measured.depth + 0.01;
  const protoLongZ = entry.measured.depth > entry.measured.width + 0.01;
  if (!protoLongX && !protoLongZ) return rotY;
  const wantLongX = targetSizeX > targetSizeZ + 0.01;
  const wantLongZ = targetSizeZ > targetSizeX + 0.01;
  if (!wantLongX && !wantLongZ) return rotY;
  const quarter = facing === 'E' || facing === 'W';
  const curLongX = quarter ? protoLongZ : protoLongX;
  if (curLongX !== wantLongX) rotY += Math.PI * 0.5;
  return rotY;
}

function buildOneBuilding(parent, b, houseIdx, ctx) {
  const {
    tileSizeM, colors, collCfg, gltfCache, wallVolsByBldg, doorsByBldg, winsByBldg,
    furnByBldg, disposables, renderedWalls, renderedWindows, renderedBuildings, renderedBlockers,
  } = ctx;
  const { tx, tz, w, d } = b.footprint;
  const widthM = w * tileSizeM;
  const depthM = d * tileSizeM;
  const heightM = b.bounds?.sizeY ?? 3.5;
  const minX = tx * tileSizeM;
  const minZ = tz * tileSizeM;
  const maxX = minX + widthM;
  const maxZ = minZ + depthM;
  const colorHex = b.props?.color || colors.objects.buildingDefault;
  const wallT = Number(collCfg.wallThicknessM) || 0.34;
  const doorClearH = Number(collCfg.doorClearHeightM) || 2.15;
  const winSillH = Number(collCfg.windowSillHeightM) || 0.9;
  const winHeadH = Number(collCfg.windowHeadHeightM) || 2.15;

  // 1. Interior floor slab (slightly inset so it never z-fights exterior walls)
  const floorHex = colors.floors?.[b.props?.category] || colors.floors?.default || '#b5afa4';
  const floorGeo = new THREE.BoxGeometry(widthM - 0.12, 0.08, depthM - 0.12);
  const floorMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(floorHex) });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.position.set(b.pose.x, 0.04, b.pose.z);
  parent.add(floorMesh);
  disposables.push(floorGeo, floorMat);

  // 2. Hollow interior walls drawn DIRECTLY from exact building_wall rule volumes
  const interiorShell = new THREE.Group();
  interiorShell.name = `${b.id}_interior_shell`;
  parent.add(interiorShell);

  const wallBoxes = [];
  for (const v of wallVolsByBldg.get(b.id) || []) {
    const sx = v.maxX - v.minX;
    const sy = v.maxY - v.minY;
    const sz = v.maxZ - v.minZ;
    wallBoxes.push({ x: (v.minX + v.maxX) * 0.5, y: (v.minY + v.maxY) * 0.5, z: (v.minZ + v.maxZ) * 0.5, sx, sy, sz });
    renderedWalls.push({ id: v.id, objectId: b.id, minX: v.minX, maxX: v.maxX, minY: v.minY, maxY: v.maxY, minZ: v.minZ, maxZ: v.maxZ });
  }

  const lockBars = [];
  for (const dr of doorsByBldg.get(b.id) || []) {
    const isNS = dr.facing === 'N' || dr.facing === 'S';
    const headerH = Math.max(0.3, heightM - doorClearH);
    wallBoxes.push({
      x: dr.pose.x, y: doorClearH + headerH * 0.5, z: dr.pose.z,
      sx: isNS ? tileSizeM : wallT, sy: headerH, sz: isNS ? wallT : tileSizeM,
    });
    if (dr.props?.locked) {
      lockBars.push({ x: dr.pose.x, y: 1.05, z: dr.pose.z, sx: isNS ? 1.35 : 0.18, sy: 0.22, sz: isNS ? 0.18 : 1.35 });
    }
  }

  const glassBoxes = [];
  for (const wi of winsByBldg.get(b.id) || []) {
    const isNS = wi.facing === 'N' || wi.facing === 'S';
    const sxSlot = isNS ? tileSizeM : wallT;
    const szSlot = isNS ? wallT : tileSizeM;
    wallBoxes.push({ x: wi.pose.x, y: winSillH * 0.5, z: wi.pose.z, sx: sxSlot, sy: winSillH, sz: szSlot });
    const headH = Math.max(0.25, heightM - winHeadH);
    wallBoxes.push({ x: wi.pose.x, y: winHeadH + headH * 0.5, z: wi.pose.z, sx: sxSlot, sy: headH, sz: szSlot });

    const gX = wi.bounds?.sizeX ?? (isNS ? 1.4 : wallT);
    const gZ = wi.bounds?.sizeZ ?? (isNS ? wallT : 1.4);
    glassBoxes.push({ x: wi.pose.x, y: (winSillH + winHeadH) * 0.5, z: wi.pose.z, sx: gX, sy: winHeadH - winSillH, sz: gZ });
    renderedWindows.push({
      id: wi.id, objectId: wi.id,
      minX: wi.pose.x - gX * 0.5, maxX: wi.pose.x + gX * 0.5,
      minY: winSillH, maxY: winHeadH,
      minZ: wi.pose.z - gZ * 0.5, maxZ: wi.pose.z + gZ * 0.5,
    });
  }

  addBoxes(interiorShell, wallBoxes, colorHex, disposables);
  addBoxes(interiorShell, glassBoxes, colors.objects.windowGlass || '#63b3ed', disposables, { transparent: true, opacity: 0.45 });
  addBoxes(interiorShell, lockBars, colors.objects.doorLocked || '#c53030', disposables);

  // 3. Hideable exterior Kenney GLB shell fitted to exact (widthM, depthM) footprint
  const exteriorGroup = new THREE.Group();
  exteriorGroup.name = `${b.id}_exterior`;
  parent.add(exteriorGroup);

  const assetKey = pickBuildingAssetKey(b, houseIdx);
  const builtGltf = gltfCache
    ? gltfCache.createBuildingInstance(assetKey, {
        sizeId: b.sizeId, widthM, depthM, floors: b.props?.floors, facing: b.facing, name: `${b.id}_glb`,
      })
    : null;

  const hasExteriorGlb = Boolean(builtGltf?.root);
  if (hasExteriorGlb) {
    builtGltf.root.position.set(b.pose.x, 0, b.pose.z);
    exteriorGroup.add(builtGltf.root);
    builtGltf.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(builtGltf.root);
    renderedBuildings.push({
      id: b.id, hasGlb: true,
      minX: box.min.x, maxX: box.max.x, minY: box.min.y, maxY: box.max.y, minZ: box.min.z, maxZ: box.max.z,
    });
  } else {
    const roofH = 0.24;
    const sideMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colorHex).multiplyScalar(0.85) });
    const topTex = createRoofLabelTexture(b.props?.shortLabel || b.name || b.id, colorHex);
    const topMat = new THREE.MeshLambertMaterial({ map: topTex });
    const roofGeo = new THREE.BoxGeometry(widthM, roofH, depthM);
    const roofMesh = new THREE.Mesh(roofGeo, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
    roofMesh.position.set(b.pose.x, heightM + roofH * 0.5, b.pose.z);
    exteriorGroup.add(roofMesh);
    disposables.push(sideMat, topTex, topMat, roofGeo);
    renderedBuildings.push({
      id: b.id, hasGlb: false,
      minX, maxX, minY: 0, maxY: heightM + roofH, minZ, maxZ,
    });
  }

  // 4. Instanced auto-scaled Kenney Furniture Kit per building (real-size fallback on ASSET_FAIL or rug)
  const furnitureGroup = new THREE.Group();
  furnitureGroup.name = `${b.id}_furniture`;
  parent.add(furnitureGroup);

  const glbGroups = new Map();
  const fallbackGroups = new Map();
  for (const f of furnByBldg.get(b.id) || []) {
    const fType = f.props?.furnitureType || f.sizeId || 'crate';
    const bd = f.bounds || { sizeX: 1, sizeY: 1, sizeZ: 1 };
    const aKey = pickFurnitureAssetKey(fType);
    const isBlocker = f.tags.includes(TAGS.BLOCKS_MOVE) && !f.tags.includes(TAGS.RUG);

    if (aKey && gltfCache && gltfCache.has(aKey)) {
      if (!glbGroups.has(aKey)) glbGroups.set(aKey, []);
      const rotY = alignRotationForBounds(gltfCache.getEntry(aKey), f.facing, bd.sizeX, bd.sizeZ);
      const tr = { x: f.pose.x, y: 0.08, z: f.pose.z, rotY };
      glbGroups.get(aKey).push(tr);
      if (isBlocker) {
        const box = gltfCache.computeInstanceBox(aKey, tr);
        if (box) renderedBlockers.push({ id: f.id, kind: f.kind, fitBox: true, ...box });
      }
    } else {
      const hex = colors.furniture?.[fType] || colors.furniture?.[f.sizeId] || '#8b6f47';
      if (!fallbackGroups.has(hex)) fallbackGroups.set(hex, []);
      fallbackGroups.get(hex).push({ x: f.pose.x, y: 0.08 + bd.sizeY * 0.5, z: f.pose.z, sx: bd.sizeX, sy: bd.sizeY, sz: bd.sizeZ });
      if (isBlocker) {
        renderedBlockers.push({
          id: f.id, kind: f.kind, fitBox: true,
          minX: f.pose.x - bd.sizeX * 0.5, maxX: f.pose.x + bd.sizeX * 0.5,
          minY: 0.08, maxY: 0.08 + bd.sizeY,
          minZ: f.pose.z - bd.sizeZ * 0.5, maxZ: f.pose.z + bd.sizeZ * 0.5,
        });
      }
    }
  }
  for (const [aKey, list] of glbGroups.entries()) gltfCache.addInstancedAsset(furnitureGroup, aKey, list, disposables);
  for (const [hex, list] of fallbackGroups.entries()) addBoxes(furnitureGroup, list, hex, disposables);

  return {
    id: b.id, minX, maxX, minZ, maxZ, centerX: b.pose.x, centerZ: b.pose.z,
    exteriorGroup, interiorShell, hasExteriorGlb, furnitureGroup,
  };
}

// === BUILD_ALL_BUILDINGS ===
export function buildAllBuildings(root, world, config, gltfCache, disposables) {
  const { tileSizeM } = world.getMapInfo();
  const renderedWalls = [];
  const renderedWindows = [];
  const renderedBuildings = [];
  const renderedBlockers = [];

  const wallVolsByBldg = new Map();
  for (const v of world.getRuleVolumes()) {
    if (v.kind !== 'building_wall') continue;
    if (!wallVolsByBldg.has(v.objectId)) wallVolsByBldg.set(v.objectId, []);
    wallVolsByBldg.get(v.objectId).push(v);
  }

  const doorsByBldg = new Map();
  const winsByBldg = new Map();
  const furnByBldg = new Map();
  for (const obj of world.getObjects()) {
    const bid = obj.props?.buildingId;
    if (!bid) continue;
    if (obj.kind === 'door') {
      if (!doorsByBldg.has(bid)) doorsByBldg.set(bid, []);
      doorsByBldg.get(bid).push(obj);
    } else if (obj.kind === 'window') {
      if (!winsByBldg.has(bid)) winsByBldg.set(bid, []);
      winsByBldg.get(bid).push(obj);
    } else if (obj.kind === 'furniture') {
      if (!furnByBldg.has(bid)) furnByBldg.set(bid, []);
      furnByBldg.get(bid).push(obj);
    }
  }

  const group = new THREE.Group();
  group.name = 'map_buildings';
  root.add(group);

  const ctx = {
    tileSizeM, colors: config.mapColors, collCfg: config.collision || {}, gltfCache,
    wallVolsByBldg, doorsByBldg, winsByBldg, furnByBldg, disposables,
    renderedWalls, renderedWindows, renderedBuildings, renderedBlockers,
  };

  const records = [];
  let houseIdx = 0;
  for (const b of world.objectsWith(TAGS.BUILDING)) {
    records.push(buildOneBuilding(group, b, houseIdx, ctx));
    if (b.sizeId === 'house' && !b.tags.includes(TAGS.HOME_BASE)) houseIdx += 1;
  }

  return { records, renderedWalls, renderedWindows, renderedBuildings, renderedBlockers };
}
