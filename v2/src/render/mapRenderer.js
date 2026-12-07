// === MAP_RENDERER ===
// Renders any loaded map purely from world queries (terrain texture, colored
// building footprints, instanced walls/trees/bushes/lamps/vehicles). Zero map hardcoding.

import * as THREE from 'three';

const TILE_PX = 16;

function buildTerrainCanvas(world, colors) {
  const info = world.getMapInfo();
  const { size } = info;
  const grid = world.getTerrainGrid();

  const canvas = document.createElement('canvas');
  canvas.width = size * TILE_PX;
  canvas.height = size * TILE_PX;
  const ctx = canvas.getContext('2d');

  // 1. Base tile colors
  for (let tz = 0; tz < size; tz += 1) {
    for (let tx = 0; tx < size; tx += 1) {
      const tileType = grid[tz][tx];
      ctx.fillStyle = colors.terrain[tileType] || colors.terrain.lawn || '#6a9955';
      ctx.fillRect(tx * TILE_PX, tz * TILE_PX, TILE_PX, TILE_PX);
    }
  }

  // 2. Road center dashed lines (auto-detected from road tile adjacency)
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

      // Horizontal 2-tile road seam at bottom edge of top lane
      if ((roadE || roadW) && isHorizPairTop && !(roadN && roadE && roadW)) {
        if ((tx % 2) === 0) {
          ctx.fillRect(tx * TILE_PX + 2, (tz + 1) * TILE_PX - 1, TILE_PX - 4, 2);
        }
      }
      // Vertical 2-tile road seam at right edge of west lane
      if ((roadN || roadS) && isVertPairLeft && !(roadW && roadN && roadS)) {
        if ((tz % 2) === 0) {
          ctx.fillRect((tx + 1) * TILE_PX - 1, tz * TILE_PX + 2, 2, TILE_PX - 4);
        }
      }
    }
  }

  // 3. Landing zone (helipad) circles & 'H' markings
  const pads = world.objectsWith('landing_zone');
  for (const pad of pads) {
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

  // Pick readable dark or light text based on luminance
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
  if (items.length === 0) return;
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
  if (items.length === 0) return;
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

  // 1. Ground terrain plane
  const terrainTex = buildTerrainCanvas(world, colors);
  const groundGeo = new THREE.PlaneGeometry(worldSizeM, worldSizeM);
  const groundMat = new THREE.MeshLambertMaterial({ map: terrainTex });
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.position.set(worldSizeM * 0.5, 0, worldSizeM * 0.5);
  groundMesh.name = 'map_ground';
  root.add(groundMesh);
  disposables.push(terrainTex, groundGeo, groundMat);

  // 2. Building footprints (colored boxes sized to real metres)
  const buildingGroup = new THREE.Group();
  buildingGroup.name = 'map_buildings';
  root.add(buildingGroup);

  const doorMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colors.objects.doorBar) });
  disposables.push(doorMat);

  const buildings = world.objectsWith('building');
  for (const b of buildings) {
    const spec = targets[b.sizeId] || { storeyHeight: 3.5, floors: 1 };
    const floors = b.props?.floors ?? spec.floors ?? 1;
    const heightM = (spec.storeyHeight ?? 3.5) * floors;
    const widthM = b.footprint.w * tileSizeM;
    const depthM = b.footprint.d * tileSizeM;
    const colorHex = b.props?.color || colors.objects.buildingDefault;

    const sideMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colorHex) });
    const labelText = b.props?.shortLabel || b.name || b.id;
    const topTex = createRoofLabelTexture(labelText, colorHex);
    const topMat = new THREE.MeshLambertMaterial({ map: topTex });
    disposables.push(sideMat, topTex, topMat);

    const geo = new THREE.BoxGeometry(widthM, heightM, depthM);
    const mesh = new THREE.Mesh(geo, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
    mesh.position.set(b.pose.x, heightM * 0.5, b.pose.z);
    mesh.name = b.id;
    buildingGroup.add(mesh);
    disposables.push(geo);

    // Door indicator bar on the entrance side (2.1 m tall from settings)
    const doorH = targets.door?.height ?? 2.1;
    const doorW = Math.min(1.8, Math.min(widthM, depthM) * 0.45);
    const isNS = b.facing === 'N' || b.facing === 'S';
    const dGeo = new THREE.BoxGeometry(isNS ? doorW : 0.25, doorH, isNS ? 0.25 : doorW);
    const dMesh = new THREE.Mesh(dGeo, doorMat);
    let dx = b.pose.x;
    let dz = b.pose.z;
    if (b.facing === 'N') dz -= depthM * 0.5 + 0.05;
    if (b.facing === 'S') dz += depthM * 0.5 + 0.05;
    if (b.facing === 'W') dx -= widthM * 0.5 + 0.05;
    if (b.facing === 'E') dx += widthM * 0.5 + 0.05;
    dMesh.position.set(dx, doorH * 0.5, dz);
    buildingGroup.add(dMesh);
    disposables.push(dGeo);
  }

  // 3. Instanced world props (walls, gates, trees, bushes, lamps, vehicles)
  const wallItems = [];
  const gateItems = [];
  const treeCanopyBySize = { tree_small: [], tree_medium: [], tree_large: [] };
  const treeTrunks = [];
  const bushItems = [];
  const lampPoles = [];
  const lampHeads = [];
  const vehiclesByType = {};

  const treeRng = rng ? rng.fork('map_trees') : null;
  const allObjects = world.getObjects();

  for (const obj of allObjects) {
    if (obj.kind === 'army_wall') {
      const h = targets.army_wall?.height ?? 2.4;
      wallItems.push({ x: obj.pose.x, y: h * 0.5, z: obj.pose.z, sx: tileSizeM, sy: h, sz: tileSizeM });
    } else if (obj.kind === 'army_gate') {
      gateItems.push({ x: obj.pose.x, y: 0.08, z: obj.pose.z, sx: tileSizeM * 0.9, sy: 0.16, sz: 0.5 });
    } else if (obj.kind === 'tree') {
      const sid = treeCanopyBySize[obj.sizeId] ? obj.sizeId : 'tree_medium';
      const tSpec = targets[sid] || { height: 10, heightRange: [9, 12] };
      const h = (tSpec.heightRange && treeRng)
        ? treeRng.range(tSpec.heightRange[0], tSpec.heightRange[1])
        : (tSpec.height ?? 10);
      const trunkH = h * 0.34;
      const canopyH = h * 0.66;
      const canopyDia = Math.min(tileSizeM * 1.15, h * 0.32);
      treeTrunks.push({ x: obj.pose.x, y: trunkH * 0.5, z: obj.pose.z, sx: 0.42, sy: trunkH, sz: 0.42 });
      treeCanopyBySize[sid].push({
        x: obj.pose.x,
        y: trunkH + canopyH * 0.5,
        z: obj.pose.z,
        sx: canopyDia,
        sy: canopyH,
        sz: canopyDia,
      });
    } else if (obj.kind === 'bush') {
      const h = targets.bush?.height ?? 1.0;
      bushItems.push({ x: obj.pose.x, y: h * 0.5, z: obj.pose.z, sx: 1.15, sy: h, sz: 1.15 });
    } else if (obj.kind === 'streetlamp') {
      const h = targets.streetlamp?.height ?? 5.0;
      lampPoles.push({ x: obj.pose.x, y: h * 0.5, z: obj.pose.z, sx: 0.18, sy: h, sz: 0.18 });
      lampHeads.push({ x: obj.pose.x, y: h + 0.12, z: obj.pose.z, sx: 0.55, sy: 0.25, sz: 0.55 });
    } else if (obj.kind === 'vehicle') {
      const vType = obj.sizeId || 'sedan';
      const vSpec = targets[vType] || targets.sedan || { length: 4.5, width: 1.85, height: 1.5 };
      if (!vehiclesByType[vType]) vehiclesByType[vType] = [];
      const rotY = obj.facing === 'N' || obj.facing === 'S' ? Math.PI * 0.5 : 0;
      vehiclesByType[vType].push({
        x: obj.pose.x,
        y: (vSpec.height ?? 1.5) * 0.5,
        z: obj.pose.z,
        sx: vSpec.length ?? 4.5,
        sy: vSpec.height ?? 1.5,
        sz: vSpec.width ?? 1.85,
        rotY,
      });
    }
  }

  addInstancedBoxes(root, wallItems, colors.objects.army_wall, disposables);
  addInstancedBoxes(root, gateItems, colors.objects.army_gate, disposables);
  addInstancedCylinders(root, treeTrunks, colors.objects.treeTrunk, 6, disposables);
  addInstancedCylinders(root, treeCanopyBySize.tree_small, colors.objects.tree_small, 7, disposables);
  addInstancedCylinders(root, treeCanopyBySize.tree_medium, colors.objects.tree_medium, 7, disposables);
  addInstancedCylinders(root, treeCanopyBySize.tree_large, colors.objects.tree_large, 7, disposables);
  addInstancedCylinders(root, bushItems, colors.objects.bush, 6, disposables);
  addInstancedBoxes(root, lampPoles, colors.objects.lampPole, disposables);
  addInstancedBoxes(root, lampHeads, colors.objects.streetlamp, disposables);

  for (const [vType, items] of Object.entries(vehiclesByType)) {
    const color = colors.objects[vType] || colors.objects.sedan;
    addInstancedBoxes(root, items, color, disposables);
  }

  function dispose() {
    for (const d of disposables) {
      if (d && typeof d.dispose === 'function') d.dispose();
    }
    scene.remove(root);
  }

  return { root, dispose };
}
