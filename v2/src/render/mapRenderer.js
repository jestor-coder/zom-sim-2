// === MAP_RENDERER ===
// Renders terrain, coordinates buildingRenderer (hollow interiors + Kenney exteriors +
// 30 m furniture culling), and batches exterior instanced GLBs (vehicles, trees, bushes,
// street lamps, army walls/gates, water sources, spawn markers).

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';
import { pickVehicleAssetKey } from '../assets/manifest.js';
import { buildAllBuildings, alignRotationForBounds } from './buildingRenderer.js';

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

function addInstanced(parent, geo, items, colorHex, disposables) {
  if (!items.length) { geo.dispose(); return null; }
  const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colorHex) });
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

const addBoxes = (p, items, hex, d) => addInstanced(p, new THREE.BoxGeometry(1, 1, 1), items, hex, d);
const addCyls = (p, items, hex, seg, d) => addInstanced(p, new THREE.CylinderGeometry(0.45, 0.5, 1, seg), items, hex, d);

// === CREATE_MAP_RENDERER ===
export function createMapRenderer(scene, world, config, rng, gltfCache = null) {
  const info = world.getMapInfo();
  const { tileSizeM, worldSizeM } = info;
  const colors = config.mapColors;
  const targets = config.scale.targets;
  const cullDistM = Number(config.render?.furnitureCullDistanceM) || 30;
  const disposables = [];

  const root = new THREE.Group();
  root.name = `map_${info.id}`;
  scene.add(root);

  // 1. Ground terrain plane
  const terrainTex = buildTerrainCanvas(world, colors);
  const groundGeo = new THREE.PlaneGeometry(worldSizeM, worldSizeM);
  const groundMat = new THREE.MeshLambertMaterial({ map: terrainTex });
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.position.set(worldSizeM * 0.5, 0, worldSizeM * 0.5);
  root.add(groundMesh);
  disposables.push(terrainTex, groundGeo, groundMat);

  // 2. Hollow buildings + Kenney exteriors + Kenney Furniture Kit interiors
  const { records: buildingRecords, renderedWalls, renderedWindows } =
    buildAllBuildings(root, world, config, gltfCache, disposables);

  // 3. Exterior instanced world objects (GLBs when loaded, real-size fallbacks otherwise)
  const instByAsset = new Map();
  const pushAsset = (key, tr) => {
    if (!instByAsset.has(key)) instByAsset.set(key, []);
    instByAsset.get(key).push(tr);
  };

  const fbWalls = []; const fbGates = []; const fbTreeTrunks = [];
  const fbTrees = { tree_small: [], tree_medium: [], tree_large: [] };
  const fbBushes = []; const fbLampPoles = []; const fbLampHeads = [];
  const fbWells = []; const fbWellRoofs = []; const fbFilters = []; const fbVehicles = {};

  const treeRng = rng ? rng.fork('map_trees') : null;
  let vehIdx = 0;

  for (const obj of world.getObjects()) {
    const b = obj.bounds;
    if (obj.kind === 'army_wall') {
      const h = b?.sizeY ?? 2.4;
      if (gltfCache?.has('army_wall')) {
        const rotY = alignRotationForBounds(gltfCache.getEntry('army_wall'), obj.facing, b?.sizeX ?? 2, b?.sizeZ ?? 0.4);
        pushAsset('army_wall', { x: obj.pose.x, y: 0, z: obj.pose.z, rotY });
      } else {
        fbWalls.push({ x: obj.pose.x, y: h * 0.5, z: obj.pose.z, sx: b?.sizeX ?? tileSizeM, sy: h, sz: b?.sizeZ ?? tileSizeM });
      }
    } else if (obj.kind === 'army_gate') {
      if (gltfCache?.has('army_gate')) pushAsset('army_gate', { x: obj.pose.x, y: 0, z: obj.pose.z, rotY: 0 });
      else fbGates.push({ x: obj.pose.x, y: 0.08, z: obj.pose.z, sx: tileSizeM * 0.9, sy: 0.16, sz: 0.5 });
    } else if (obj.kind === 'water_source' && obj.sizeId === 'well') {
      if (gltfCache?.has('well')) pushAsset('well', { x: obj.pose.x, y: 0, z: obj.pose.z, rotY: 0 });
      else {
        fbWells.push({ x: obj.pose.x, y: 0.5, z: obj.pose.z, sx: b?.sizeX ?? 1.6, sy: 1.0, sz: b?.sizeZ ?? 1.6 });
        fbWellRoofs.push({ x: obj.pose.x, y: 1.85, z: obj.pose.z, sx: (b?.sizeX ?? 1.6) + 0.2, sy: 0.3, sz: (b?.sizeZ ?? 1.6) + 0.2 });
      }
    } else if (obj.kind === 'water_source' && obj.sizeId === 'water_filter') {
      if (gltfCache?.has('water_filter')) pushAsset('water_filter', { x: obj.pose.x, y: 0.08, z: obj.pose.z, rotY: 0 });
      else fbFilters.push({ x: obj.pose.x, y: 0.08 + (b?.sizeY ?? 1.4) * 0.5, z: obj.pose.z, sx: b?.sizeX ?? 1.2, sy: b?.sizeY ?? 1.4, sz: b?.sizeZ ?? 0.9 });
    } else if (obj.kind === 'tree') {
      const sid = fbTrees[obj.sizeId] ? obj.sizeId : 'tree_medium';
      const tSpec = targets[sid] || { height: 10, heightRange: [9, 12] };
      const h = (tSpec.heightRange && treeRng) ? treeRng.range(tSpec.heightRange[0], tSpec.heightRange[1]) : (tSpec.height ?? 10);
      const aKey = obj.tags.includes(TAGS.JUNGLE_TREE) && gltfCache?.has('tree_jungle') ? 'tree_jungle' : sid;
      if (gltfCache?.has(aKey)) {
        const baseH = gltfCache.getEntry(aKey)?.measured?.height || tSpec.height || 10;
        const s = h / baseH;
        pushAsset(aKey, { x: obj.pose.x, y: 0, z: obj.pose.z, rotY: treeRng ? treeRng.range(0, Math.PI * 2) : 0, sx: s, sy: s, sz: s });
      } else {
        const trunkH = h * 0.34; const canopyH = h * 0.66; const dia = Math.min(tileSizeM * 1.15, h * 0.32);
        fbTreeTrunks.push({ x: obj.pose.x, y: trunkH * 0.5, z: obj.pose.z, sx: 0.42, sy: trunkH, sz: 0.42 });
        fbTrees[sid].push({ x: obj.pose.x, y: trunkH + canopyH * 0.5, z: obj.pose.z, sx: dia, sy: canopyH, sz: dia });
      }
    } else if (obj.kind === 'bush') {
      const aKey = (obj.tx + obj.tz) % 2 === 0 ? 'bush' : 'bush_large';
      if (gltfCache?.has(aKey)) pushAsset(aKey, { x: obj.pose.x, y: 0, z: obj.pose.z, rotY: ((obj.tx * 13 + obj.tz) % 6) });
      else fbBushes.push({ x: obj.pose.x, y: (b?.sizeY ?? 1.0) * 0.5, z: obj.pose.z, sx: b?.sizeX ?? 1.15, sy: b?.sizeY ?? 1.0, sz: b?.sizeZ ?? 1.15 });
    } else if (obj.kind === 'streetlamp') {
      if (gltfCache?.has('streetlamp')) pushAsset('streetlamp', { x: obj.pose.x, y: 0, z: obj.pose.z, rotY: 0 });
      else {
        const h = b?.sizeY ?? 5.0;
        fbLampPoles.push({ x: obj.pose.x, y: h * 0.5, z: obj.pose.z, sx: 0.18, sy: h, sz: 0.18 });
        fbLampHeads.push({ x: obj.pose.x, y: h + 0.12, z: obj.pose.z, sx: 0.55, sy: 0.25, sz: 0.55 });
      }
    } else if (obj.kind === 'vehicle') {
      const aKey = pickVehicleAssetKey(obj, vehIdx);
      vehIdx += 1;
      if (gltfCache?.has(aKey)) {
        const rotY = alignRotationForBounds(gltfCache.getEntry(aKey), obj.facing, b?.sizeX ?? 1.85, b?.sizeZ ?? 4.5);
        pushAsset(aKey, { x: obj.pose.x, y: 0, z: obj.pose.z, rotY });
      } else {
        const vType = obj.sizeId || 'sedan';
        if (!fbVehicles[vType]) fbVehicles[vType] = [];
        fbVehicles[vType].push({ x: obj.pose.x, y: (b?.sizeY ?? 1.5) * 0.5, z: obj.pose.z, sx: b?.sizeX ?? 1.85, sy: b?.sizeY ?? 1.5, sz: b?.sizeZ ?? 4.5 });
      }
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

  for (const [aKey, list] of instByAsset.entries()) gltfCache.addInstancedAsset(root, aKey, list, disposables);
  addBoxes(root, fbWalls, colors.objects.army_wall, disposables);
  addBoxes(root, fbGates, colors.objects.army_gate, disposables);
  addCyls(root, fbWells, colors.objects.well || '#718096', 10, disposables);
  addBoxes(root, fbWellRoofs, colors.objects.wellRoof || '#8b5a2b', disposables);
  addBoxes(root, fbFilters, colors.objects.water_filter || '#38b2ac', disposables);
  addCyls(root, fbTreeTrunks, colors.objects.treeTrunk, 6, disposables);
  addCyls(root, fbTrees.tree_small, colors.objects.tree_small, 7, disposables);
  addCyls(root, fbTrees.tree_medium, colors.objects.tree_medium, 7, disposables);
  addCyls(root, fbTrees.tree_large, colors.objects.tree_large, 7, disposables);
  addCyls(root, fbBushes, colors.objects.bush, 6, disposables);
  addBoxes(root, fbLampPoles, colors.objects.lampPole, disposables);
  addBoxes(root, fbLampHeads, colors.objects.streetlamp, disposables);
  for (const [vType, items] of Object.entries(fbVehicles)) addBoxes(root, items, colors.objects[vType] || colors.objects.sedan, disposables);

  let forceCutaway = false;

  function setCutawayRoofs(enabled) {
    forceCutaway = Boolean(enabled);
    return forceCutaway;
  }

  function update(cameraTarget) {
    if (!cameraTarget) return;
    const cx = cameraTarget.x;
    const cz = cameraTarget.z;
    const cullDistSq = cullDistM * cullDistM;
    for (const rec of buildingRecords) {
      const inside = cx >= rec.minX && cx <= rec.maxX && cz >= rec.minZ && cz <= rec.maxZ;
      const hideExterior = forceCutaway || inside;
      rec.exteriorGroup.visible = !hideExterior;
      rec.interiorShell.visible = hideExterior || !rec.hasExteriorGlb;
      const dx = rec.centerX - cx;
      const dz = rec.centerZ - cz;
      rec.furnitureGroup.visible = hideExterior || (dx * dx + dz * dz <= cullDistSq);
    }
  }

  function dispose() {
    for (const d of disposables) if (d && typeof d.dispose === 'function') d.dispose();
    scene.remove(root);
  }

  return {
    root,
    update,
    setCutawayRoofs,
    isCutawayRoofs: () => forceCutaway,
    getRenderedWallWindowBounds: () => ({ walls: [...renderedWalls], windows: [...renderedWindows] }),
    dispose,
  };
}
