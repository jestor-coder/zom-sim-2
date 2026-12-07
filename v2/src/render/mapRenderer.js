// === MAP_RENDERER ===
// Renders any loaded map purely from world queries (terrain texture, building shells,
// doors, windows, instanced walls/trees/bushes/lamps/vehicles/water sources/spawn markers).

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';

const TILE_PX = 16;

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
      const roadE = tx + 1 < size && grid[tz][tx + 1] === 'road';
      const roadW = tx > 0 && grid[tz][tx - 1] === 'road';
      const roadS = tz + 1 < size && grid[tz + 1][tx] === 'road';
      const roadN = tz > 0 && grid[tz - 1][tx] === 'road';
      const isHorizPairTop = roadS && !(roadN && roadS);
      const isVertPairLeft = roadE && !(roadW && roadE);

      if ((roadE || roadW) && isHorizPairTop && !(roadN && roadE && roadW) && tx % 2 === 0) {
        ctx.fillRect(tx * TILE_PX + 2, (tz + 1) * TILE_PX - 1, TILE_PX - 4, 2);
      }
      if ((roadN || roadS) && isVertPairLeft && !(roadW && roadN && roadS) && tz % 2 === 0) {
        ctx.fillRect((tx + 1) * TILE_PX - 1, tz * TILE_PX + 2, 2, TILE_PX - 4);
      }
    }
  }

  for (const pad of world.objectsWith(TAGS.LANDING_ZONE)) {
    const { tx, tz, w, d } = pad.footprint;
    const cx = (tx + w * 0.5) * TILE_PX;
    const cz = (tz + d * 0.5) * TILE_PX;
    const radius = Math.min(w, d) * TILE_PX * 0.42;

    ctx.fillStyle = colors.terrain.padRing || '#d2d2d7';
    ctx.beginPath();
    ctx.arc(cx, cz, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = colors.terrain.padMark || '#20242c';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = colors.terrain.padMark || '#20242c';
    ctx.font = `bold ${Math.round(radius * 1.15)}px sans-serif`;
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
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, canvas.width - 10, canvas.height - 10);

  const c = new THREE.Color(bgHex);
  const lum = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
  ctx.fillStyle = lum > 0.52 ? '#161b22' : '#f7fafc';
  ctx.font = 'bold 28px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2, canvas.width - 24);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function addInstancedBoxes(parent, items, colorHex, disposables) {
  if (!items.length) return;
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colorHex) });
  const mesh = new THREE.InstancedMesh(geo, mat, items.length);
  const dummy = new THREE.Object3D();
  items.forEach((item, idx) => {
    dummy.position.set(item.x, item.y, item.z);
    dummy.rotation.set(0, item.rotY || 0, 0);
    dummy.scale.set(item.sx, item.sy, item.sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(idx, dummy.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  parent.add(mesh);
  disposables.push(geo, mat);
}

function addInstancedCylinders(parent, items, colorHex, radialSegments, disposables) {
  if (!items.length) return;
  const geo = new THREE.CylinderGeometry(0.45, 0.5, 1, radialSegments);
  const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colorHex) });
  const mesh = new THREE.InstancedMesh(geo, mat, items.length);
  const dummy = new THREE.Object3D();
  items.forEach((item, idx) => {
    dummy.position.set(item.x, item.y, item.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(item.sx, item.sy, item.sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(idx, dummy.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  parent.add(mesh);
  disposables.push(geo, mat);
}

// === CREATE_MAP_RENDERER ===
export function createMapRenderer(scene, world, config, rng) {
  const info = world.getMapInfo();
  const { tileSizeM, worldSizeM } = info;
  const colors = config.mapColors;
  const targets = config.scale.targets;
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
  groundMesh.name = 'map_ground';
  root.add(groundMesh);
  disposables.push(terrainTex, groundGeo, groundMat);

  const buildingGroup = new THREE.Group();
  buildingGroup.name = 'map_buildings';
  root.add(buildingGroup);

  for (const b of world.objectsWith(TAGS.BUILDING)) {
    const heightM = b.bounds?.sizeY ?? 3.5;
    const widthM = b.footprint.w * tileSizeM;
    const depthM = b.footprint.d * tileSizeM;
    const colorHex = b.props?.color || colors.objects.buildingDefault;

    const sideMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colorHex) });
    const topTex = createRoofLabelTexture(b.props?.shortLabel || b.name || b.id, colorHex);
    const topMat = new THREE.MeshLambertMaterial({ map: topTex });
    disposables.push(sideMat, topTex, topMat);

    const geo = new THREE.BoxGeometry(widthM, heightM, depthM);
    const mesh = new THREE.Mesh(geo, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
    mesh.position.set(b.pose.x, heightM * 0.5, b.pose.z);
    mesh.name = b.id;
    buildingGroup.add(mesh);
    disposables.push(geo);
  }

  const wallItems = [];
  const gateItems = [];
  const doorOpenItems = [];
  const doorLockedItems = [];
  const windowItems = [];
  const treeCanopyBySize = { tree_small: [], tree_medium: [], tree_large: [] };
  const treeTrunks = [];
  const bushItems = [];
  const lampPoles = [];
  const lampHeads = [];
  const wellBases = [];
  const wellRoofs = [];
  const filterItems = [];
  const vehiclesByType = {};

  const treeRng = rng ? rng.fork('map_trees') : null;
  const edgeShift = tileSizeM * 0.5 + 0.04;

  for (const obj of world.getObjects()) {
    const b = obj.bounds;
    if (obj.kind === 'door') {
      const isNS = obj.facing === 'N' || obj.facing === 'S';
      let x = obj.pose.x;
      let z = obj.pose.z;
      if (obj.facing === 'N') z -= edgeShift;
      if (obj.facing === 'S') z += edgeShift;
      if (obj.facing === 'W') x -= edgeShift;
      if (obj.facing === 'E') x += edgeShift;
      const item = { x, y: (b?.sizeY ?? 2.1) * 0.5, z, sx: isNS ? (b?.sizeX ?? 1.4) : 0.2, sy: b?.sizeY ?? 2.1, sz: isNS ? 0.2 : (b?.sizeZ ?? 1.4) };
      (obj.props?.locked ? doorLockedItems : doorOpenItems).push(item);
    } else if (obj.kind === 'window') {
      const isNS = obj.facing === 'N' || obj.facing === 'S';
      let x = obj.pose.x;
      let z = obj.pose.z;
      if (obj.facing === 'N') z -= edgeShift;
      if (obj.facing === 'S') z += edgeShift;
      if (obj.facing === 'W') x -= edgeShift;
      if (obj.facing === 'E') x += edgeShift;
      windowItems.push({ x, y: 1.55, z, sx: isNS ? (b?.sizeX ?? 1.4) : 0.16, sy: b?.sizeY ?? 1.4, sz: isNS ? 0.16 : (b?.sizeZ ?? 1.4) });
    } else if (obj.kind === 'army_wall') {
      const h = b?.sizeY ?? 2.4;
      wallItems.push({ x: obj.pose.x, y: h * 0.5, z: obj.pose.z, sx: b?.sizeX ?? tileSizeM, sy: h, sz: b?.sizeZ ?? tileSizeM });
    } else if (obj.kind === 'army_gate') {
      gateItems.push({ x: obj.pose.x, y: 0.08, z: obj.pose.z, sx: tileSizeM * 0.9, sy: 0.16, sz: 0.5 });
    } else if (obj.kind === 'water_source' && obj.sizeId === 'well') {
      wellBases.push({ x: obj.pose.x, y: 0.5, z: obj.pose.z, sx: b?.sizeX ?? 1.6, sy: 1.0, sz: b?.sizeZ ?? 1.6 });
      wellRoofs.push({ x: obj.pose.x, y: 1.85, z: obj.pose.z, sx: (b?.sizeX ?? 1.6) + 0.2, sy: 0.3, sz: (b?.sizeZ ?? 1.6) + 0.2 });
    } else if (obj.kind === 'water_source' && obj.sizeId === 'water_filter') {
      filterItems.push({ x: obj.pose.x, y: (b?.sizeY ?? 1.4) * 0.5, z: obj.pose.z, sx: b?.sizeX ?? 1.2, sy: b?.sizeY ?? 1.4, sz: b?.sizeZ ?? 0.9 });
    } else if (obj.kind === 'tree') {
      const sid = treeCanopyBySize[obj.sizeId] ? obj.sizeId : 'tree_medium';
      const tSpec = targets[sid] || { height: 10, heightRange: [9, 12] };
      const h = (tSpec.heightRange && treeRng) ? treeRng.range(tSpec.heightRange[0], tSpec.heightRange[1]) : (tSpec.height ?? 10);
      const trunkH = h * 0.34;
      const canopyH = h * 0.66;
      const canopyDia = Math.min(tileSizeM * 1.15, h * 0.32);
      treeTrunks.push({ x: obj.pose.x, y: trunkH * 0.5, z: obj.pose.z, sx: 0.42, sy: trunkH, sz: 0.42 });
      treeCanopyBySize[sid].push({ x: obj.pose.x, y: trunkH + canopyH * 0.5, z: obj.pose.z, sx: canopyDia, sy: canopyH, sz: canopyDia });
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
      vehiclesByType[vType].push({
        x: obj.pose.x,
        y: (b?.sizeY ?? 1.5) * 0.5,
        z: obj.pose.z,
        sx: b?.sizeX ?? 1.85,
        sy: b?.sizeY ?? 1.5,
        sz: b?.sizeZ ?? 4.5,
      });
    } else if (obj.kind === 'spawn_marker') {
      const ringGeo = new THREE.RingGeometry(0.45, 0.72, 24);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(obj.props?.color || '#ffd966'), side: THREE.DoubleSide });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.set(obj.pose.x, 0.06, obj.pose.z);
      ring.name = obj.id;
      root.add(ring);
      disposables.push(ringGeo, ringMat);
    }
  }

  addInstancedBoxes(root, wallItems, colors.objects.army_wall, disposables);
  addInstancedBoxes(root, gateItems, colors.objects.army_gate, disposables);
  addInstancedBoxes(root, doorOpenItems, colors.objects.doorBar, disposables);
  addInstancedBoxes(root, doorLockedItems, colors.objects.doorLocked || '#c53030', disposables);
  addInstancedBoxes(root, windowItems, colors.objects.windowGlass || '#63b3ed', disposables);
  addInstancedCylinders(root, wellBases, colors.objects.well || '#718096', 10, disposables);
  addInstancedBoxes(root, wellRoofs, colors.objects.wellRoof || '#8b5a2b', disposables);
  addInstancedBoxes(root, filterItems, colors.objects.water_filter || '#38b2ac', disposables);
  addInstancedCylinders(root, treeTrunks, colors.objects.treeTrunk, 6, disposables);
  addInstancedCylinders(root, treeCanopyBySize.tree_small, colors.objects.tree_small, 7, disposables);
  addInstancedCylinders(root, treeCanopyBySize.tree_medium, colors.objects.tree_medium, 7, disposables);
  addInstancedCylinders(root, treeCanopyBySize.tree_large, colors.objects.tree_large, 7, disposables);
  addInstancedCylinders(root, bushItems, colors.objects.bush, 6, disposables);
  addInstancedBoxes(root, lampPoles, colors.objects.lampPole, disposables);
  addInstancedBoxes(root, lampHeads, colors.objects.streetlamp, disposables);

  for (const [vType, items] of Object.entries(vehiclesByType)) {
    addInstancedBoxes(root, items, colors.objects[vType] || colors.objects.sedan, disposables);
  }

  function dispose() {
    for (const d of disposables) if (d && typeof d.dispose === 'function') d.dispose();
    scene.remove(root);
  }

  return { root, dispose };
}
