// === MAP_RENDERER ===
// Renders any loaded map purely from world queries: terrain texture, hollow buildings
// (floors, thin walls, open doorway gaps, window frames, hideable roofs), real-size
// furnished interiors with distance culling, and instanced world props.

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';

const TILE_PX = 16;
const WALL_THICK = 0.34;
const DOOR_CLEAR_H = 2.15;
const WIN_SILL_H = 0.9;
const WIN_HEAD_H = 2.15;

function buildTerrainCanvas(world, colors) {
  const { size } = world.getMapInfo();
  const grid = world.getTerrainGrid();
  const canvas = document.createElement('canvas');
  canvas.width = size * TILE_PX;
  canvas.height = size * TILE_PX;
  const ctx = canvas.getContext('2d');

  for (let tz = 0; tz < size; tz += 1) {
    for (let tx = 0; tx < size; tx += 1) {
      ctx.fillStyle = colors.terrain[grid[tz][tx]] || colors.terrain.lawn || '#6a9955';
      ctx.fillRect(tx * TILE_PX, tz * TILE_PX, TILE_PX, TILE_PX);
    }
  }

  ctx.fillStyle = colors.terrain.roadDash || '#e2c856';
  for (let tz = 0; tz < size; tz += 1) {
    for (let tx = 0; tx < size; tx += 1) {
      if (grid[tz][tx] !== 'road') continue;
      const e = tx + 1 < size && grid[tz][tx + 1] === 'road';
      const w = tx > 0 && grid[tz][tx - 1] === 'road';
      const s = tz + 1 < size && grid[tz + 1][tx] === 'road';
      const n = tz > 0 && grid[tz - 1][tx] === 'road';
      if ((e || w) && s && !n && tx % 2 === 0) ctx.fillRect(tx * TILE_PX + 2, (tz + 1) * TILE_PX - 1, TILE_PX - 4, 2);
      if ((n || s) && e && !w && tz % 2 === 0) ctx.fillRect((tx + 1) * TILE_PX - 1, tz * TILE_PX + 2, 2, TILE_PX - 4);
    }
  }

  for (const pad of world.objectsWith(TAGS.LANDING_ZONE)) {
    const { tx, tz, w, d } = pad.footprint;
    const cx = (tx + w * 0.5) * TILE_PX;
    const cz = (tz + d * 0.5) * TILE_PX;
    const r = Math.min(w, d) * TILE_PX * 0.42;
    ctx.fillStyle = colors.terrain.padRing || '#d2d2d7';
    ctx.beginPath();
    ctx.arc(cx, cz, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = colors.terrain.padMark || '#20242c';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = colors.terrain.padMark || '#20242c';
    ctx.font = `bold ${Math.round(r * 1.15)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(pad.props?.label || 'H', cx, cz + 1);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return texture;
}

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

function addInstanced(parent, geo, items, colorHex, disposables, matOpts = {}) {
  if (!items.length) { geo.dispose(); return null; }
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

const addBoxes = (p, items, hex, d, opts) => addInstanced(p, new THREE.BoxGeometry(1, 1, 1), items, hex, d, opts);
const addCyls = (p, items, hex, seg, d) => addInstanced(p, new THREE.CylinderGeometry(0.45, 0.5, 1, seg), items, hex, d);

// === BUILD_HOLLOW_BUILDING ===
function buildHollowBuilding(parent, b, doorsMap, winsMap, tileSizeM, colors, disposables, glassItems, lockBarItems) {
  const { tx, tz, w, d } = b.footprint;
  const widthM = w * tileSizeM;
  const depthM = d * tileSizeM;
  const heightM = b.bounds?.sizeY ?? 3.5;
  const minX = tx * tileSizeM;
  const minZ = tz * tileSizeM;
  const maxX = minX + widthM;
  const maxZ = minZ + depthM;
  const colorHex = b.props?.color || colors.objects.buildingDefault;

  // 1. Interior floor slab
  const floorHex = colors.floors?.[b.props?.category] || colors.floors?.default || '#b5afa4';
  const floorGeo = new THREE.BoxGeometry(widthM - 0.08, 0.08, depthM - 0.08);
  const floorMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(floorHex) });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.position.set(b.pose.x, 0.04, b.pose.z);
  parent.add(floorMesh);
  disposables.push(floorGeo, floorMat);

  // 2. Thin perimeter walls with open doorway gaps and window openings
  const wallBoxes = [];
  const pushWallTile = (wx, wz, side) => {
    const key = `${wx},${wz}`;
    const isNS = side === 'N' || side === 'S';
    const x = side === 'W' ? minX + WALL_THICK * 0.5 : (side === 'E' ? maxX - WALL_THICK * 0.5 : (wx + 0.5) * tileSizeM);
    const z = side === 'N' ? minZ + WALL_THICK * 0.5 : (side === 'S' ? maxZ - WALL_THICK * 0.5 : (wz + 0.5) * tileSizeM);
    const sx = isNS ? tileSizeM : WALL_THICK;
    const sz = isNS ? WALL_THICK : tileSizeM;

    const door = doorsMap.get(key);
    if (door) {
      const headerH = Math.max(0.3, heightM - DOOR_CLEAR_H);
      wallBoxes.push({ x, y: DOOR_CLEAR_H + headerH * 0.5, z, sx, sy: headerH, sz });
      if (door.props?.locked) {
        lockBarItems.push({ x, y: 1.05, z, sx: isNS ? 1.35 : 0.18, sy: 0.22, sz: isNS ? 0.18 : 1.35 });
      }
      return;
    }

    const win = winsMap.get(key);
    if (win) {
      wallBoxes.push({ x, y: WIN_SILL_H * 0.5, z, sx, sy: WIN_SILL_H, sz });
      const headH = Math.max(0.25, heightM - WIN_HEAD_H);
      wallBoxes.push({ x, y: WIN_HEAD_H + headH * 0.5, z, sx, sy: headH, sz });
      glassItems.push({
        x, y: (WIN_SILL_H + WIN_HEAD_H) * 0.5, z,
        sx: isNS ? tileSizeM * 0.78 : 0.1, sy: WIN_HEAD_H - WIN_SILL_H, sz: isNS ? 0.1 : tileSizeM * 0.78,
      });
      return;
    }

    wallBoxes.push({ x, y: heightM * 0.5, z, sx, sy: heightM, sz });
  };

  for (let x = tx; x < tx + w; x += 1) { pushWallTile(x, tz, 'N'); pushWallTile(x, tz + d - 1, 'S'); }
  for (let z = tz + 1; z < tz + d - 1; z += 1) { pushWallTile(tx, z, 'W'); pushWallTile(tx + w - 1, z, 'E'); }
  addBoxes(parent, wallBoxes, colorHex, disposables);

  // 3. Separate hideable roof mesh with readable building label
  const roofH = 0.24;
  const sideMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colorHex).multiplyScalar(0.85) });
  const topTex = createRoofLabelTexture(b.props?.shortLabel || b.name || b.id, colorHex);
  const topMat = new THREE.MeshLambertMaterial({ map: topTex });
  const roofGeo = new THREE.BoxGeometry(widthM + 0.14, roofH, depthM + 0.14);
  const roofMesh = new THREE.Mesh(roofGeo, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
  roofMesh.position.set(b.pose.x, heightM + roofH * 0.5, b.pose.z);
  parent.add(roofMesh);
  disposables.push(sideMat, topTex, topMat, roofGeo);

  const furnitureGroup = new THREE.Group();
  furnitureGroup.name = `${b.id}_furniture`;
  parent.add(furnitureGroup);

  return { id: b.id, minX, maxX, minZ, maxZ, centerX: b.pose.x, centerZ: b.pose.z, roofMesh, furnitureGroup };
}

// === CREATE_MAP_RENDERER ===
export function createMapRenderer(scene, world, config, rng) {
  const info = world.getMapInfo();
  const { tileSizeM, worldSizeM } = info;
  const colors = config.mapColors;
  const targets = config.scale.targets;
  const cullDistM = Number(config.render?.furnitureCullDistanceM) || 30;
  const disposables = [];

  const root = new THREE.Group();
  root.name = `map_${info.id}`;
  scene.add(root);

  const terrainTex = buildTerrainCanvas(world, colors);
  const groundGeo = new THREE.PlaneGeometry(worldSizeM, worldSizeM);
  const groundMat = new THREE.MeshLambertMaterial({ map: terrainTex });
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.position.set(worldSizeM * 0.5, 0, worldSizeM * 0.5);
  root.add(groundMesh);
  disposables.push(terrainTex, groundGeo, groundMat);

  const allObjects = world.getObjects();
  const doorsMap = new Map();
  const winsMap = new Map();
  const furnByBldg = new Map();

  for (const obj of allObjects) {
    if (obj.kind === 'door') doorsMap.set(`${obj.tx},${obj.tz}`, obj);
    else if (obj.kind === 'window') winsMap.set(`${obj.tx},${obj.tz}`, obj);
    else if (obj.kind === 'furniture' && obj.props?.buildingId) {
      const bid = obj.props.buildingId;
      if (!furnByBldg.has(bid)) furnByBldg.set(bid, []);
      furnByBldg.get(bid).push(obj);
    }
  }

  const buildingRecords = [];
  const glassItems = [];
  const lockBarItems = [];
  const bldgGroup = new THREE.Group();
  root.add(bldgGroup);

  for (const b of world.objectsWith(TAGS.BUILDING)) {
    const rec = buildHollowBuilding(bldgGroup, b, doorsMap, winsMap, tileSizeM, colors, disposables, glassItems, lockBarItems);
    const byColor = new Map();
    for (const f of furnByBldg.get(b.id) || []) {
      const fType = f.props?.furnitureType || f.sizeId || 'crate';
      const hex = colors.furniture?.[fType] || colors.furniture?.[f.sizeId] || '#8b6f47';
      if (!byColor.has(hex)) byColor.set(hex, []);
      const bd = f.bounds || { sizeX: 1, sizeY: 1, sizeZ: 1 };
      byColor.get(hex).push({ x: f.pose.x, y: 0.08 + bd.sizeY * 0.5, z: f.pose.z, sx: bd.sizeX, sy: bd.sizeY, sz: bd.sizeZ });
    }
    for (const [hex, list] of byColor.entries()) addBoxes(rec.furnitureGroup, list, hex, disposables);
    buildingRecords.push(rec);
  }

  addBoxes(root, glassItems, colors.objects.windowGlass || '#63b3ed', disposables, { transparent: true, opacity: 0.45 });
  addBoxes(root, lockBarItems, colors.objects.doorLocked || '#c53030', disposables);

  const wallItems = []; const gateItems = []; const treeTrunks = []; const bushItems = [];
  const lampPoles = []; const lampHeads = []; const wellBases = []; const wellRoofs = [];
  const filterItems = []; const vehiclesByType = {};
  const treeCanopy = { tree_small: [], tree_medium: [], tree_large: [] };
  const treeRng = rng ? rng.fork('map_trees') : null;

  for (const obj of allObjects) {
    const b = obj.bounds;
    if (obj.kind === 'army_wall') {
      const h = b?.sizeY ?? 2.4;
      wallItems.push({ x: obj.pose.x, y: h * 0.5, z: obj.pose.z, sx: b?.sizeX ?? tileSizeM, sy: h, sz: b?.sizeZ ?? tileSizeM });
    } else if (obj.kind === 'army_gate') {
      gateItems.push({ x: obj.pose.x, y: 0.08, z: obj.pose.z, sx: tileSizeM * 0.9, sy: 0.16, sz: 0.5 });
    } else if (obj.kind === 'water_source' && obj.sizeId === 'well') {
      wellBases.push({ x: obj.pose.x, y: 0.5, z: obj.pose.z, sx: b?.sizeX ?? 1.6, sy: 1.0, sz: b?.sizeZ ?? 1.6 });
      wellRoofs.push({ x: obj.pose.x, y: 1.85, z: obj.pose.z, sx: (b?.sizeX ?? 1.6) + 0.2, sy: 0.3, sz: (b?.sizeZ ?? 1.6) + 0.2 });
    } else if (obj.kind === 'water_source' && obj.sizeId === 'water_filter') {
      filterItems.push({ x: obj.pose.x, y: 0.08 + (b?.sizeY ?? 1.4) * 0.5, z: obj.pose.z, sx: b?.sizeX ?? 1.2, sy: b?.sizeY ?? 1.4, sz: b?.sizeZ ?? 0.9 });
    } else if (obj.kind === 'tree') {
      const sid = treeCanopy[obj.sizeId] ? obj.sizeId : 'tree_medium';
      const tSpec = targets[sid] || { height: 10, heightRange: [9, 12] };
      const h = (tSpec.heightRange && treeRng) ? treeRng.range(tSpec.heightRange[0], tSpec.heightRange[1]) : (tSpec.height ?? 10);
      const trunkH = h * 0.34; const canopyH = h * 0.66; const dia = Math.min(tileSizeM * 1.15, h * 0.32);
      treeTrunks.push({ x: obj.pose.x, y: trunkH * 0.5, z: obj.pose.z, sx: 0.42, sy: trunkH, sz: 0.42 });
      treeCanopy[sid].push({ x: obj.pose.x, y: trunkH + canopyH * 0.5, z: obj.pose.z, sx: dia, sy: canopyH, sz: dia });
    } else if (obj.kind === 'bush') {
      const h = b?.sizeY ?? 1.0;
      bushItems.push({ x: obj.pose.x, y: h * 0.5, z: obj.pose.z, sx: b?.sizeX ?? 1.15, sy: h, sz: b?.sizeZ ?? 1.15 });
    } else if (obj.kind === 'streetlamp') {
      const h = b?.sizeY ?? 5.0;
      lampPoles.push({ x: obj.pose.x, y: h * 0.5, z: obj.pose.z, sx: 0.18, sy: h, sz: 0.18 });
      lampHeads.push({ x: obj.pose.x, y: h + 0.12, z: obj.pose.z, sx: 0.55, sy: 0.25, sz: 0.55 });
    } else if (obj.kind === 'vehicle') {
      const vType = obj.sizeId || 'sedan';
      if (!vehiclesByType[vType]) vehiclesByType[vType] = [];
      vehiclesByType[vType].push({ x: obj.pose.x, y: (b?.sizeY ?? 1.5) * 0.5, z: obj.pose.z, sx: b?.sizeX ?? 1.85, sy: b?.sizeY ?? 1.5, sz: b?.sizeZ ?? 4.5 });
    } else if (obj.kind === 'spawn_marker') {
      const ringGeo = new THREE.RingGeometry(0.45, 0.72, 24);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(obj.props?.color || '#ffd966'), side: THREE.DoubleSide });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.set(obj.pose.x, 0.1, obj.pose.z);
      root.add(ring);
      disposables.push(ringGeo, ringMat);
    }
  }

  addBoxes(root, wallItems, colors.objects.army_wall, disposables);
  addBoxes(root, gateItems, colors.objects.army_gate, disposables);
  addCyls(root, wellBases, colors.objects.well || '#718096', 10, disposables);
  addBoxes(root, wellRoofs, colors.objects.wellRoof || '#8b5a2b', disposables);
  addBoxes(root, filterItems, colors.objects.water_filter || '#38b2ac', disposables);
  addCyls(root, treeTrunks, colors.objects.treeTrunk, 6, disposables);
  addCyls(root, treeCanopy.tree_small, colors.objects.tree_small, 7, disposables);
  addCyls(root, treeCanopy.tree_medium, colors.objects.tree_medium, 7, disposables);
  addCyls(root, treeCanopy.tree_large, colors.objects.tree_large, 7, disposables);
  addCyls(root, bushItems, colors.objects.bush, 6, disposables);
  addBoxes(root, lampPoles, colors.objects.lampPole, disposables);
  addBoxes(root, lampHeads, colors.objects.streetlamp, disposables);
  for (const [vType, items] of Object.entries(vehiclesByType)) {
    addBoxes(root, items, colors.objects[vType] || colors.objects.sedan, disposables);
  }

  // === UPDATE_ROOFS_AND_CULLING ===
  function update(cameraTarget) {
    if (!cameraTarget) return;
    const cx = cameraTarget.x;
    const cz = cameraTarget.z;
    const cullDistSq = cullDistM * cullDistM;
    for (const rec of buildingRecords) {
      const inside = cx >= rec.minX && cx <= rec.maxX && cz >= rec.minZ && cz <= rec.maxZ;
      rec.roofMesh.visible = !inside;
      const dx = rec.centerX - cx;
      const dz = rec.centerZ - cz;
      rec.furnitureGroup.visible = inside || (dx * dx + dz * dz <= cullDistSq);
    }
  }

  function dispose() {
    for (const d of disposables) if (d && typeof d.dispose === 'function') d.dispose();
    scene.remove(root);
  }

  return { root, update, dispose };
}
