// === BEAUTY_PASS ===
// Adds readable entrance signboards for named buildings and dense, instanced decorative
// town clutter (graveyard headstones, junkyard barrels/crates/dumpsters, park benches &
// planters, road signs, cones, army camp tents/barrels) strictly without blocking doors,
// roads, helipads, or interaction points. Zero hardcoded town coordinates.

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';

function createSignTexture(title, isHospital = false) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 112;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = isHospital ? '#f8fafc' : '#14202e';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = isHospital ? '#d63031' : '#f6e05e';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);

  ctx.fillStyle = isHospital ? '#b91c1c' : '#f8fafc';
  ctx.font = 'bold 44px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, canvas.width / 2, canvas.height / 2, canvas.width - 32);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function addFallbackBoxes(parent, items, sx, sy, sz, hex, disposables) {
  if (!items.length) return;
  const geo = new THREE.BoxGeometry(sx, sy, sz);
  const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(hex) });
  const inst = new THREE.InstancedMesh(geo, mat, items.length);
  const dummy = new THREE.Object3D();
  items.forEach((it, i) => {
    dummy.position.set(it.x, (it.y || 0) + sy * 0.5, it.z);
    dummy.rotation.set(0, it.rotY || 0, 0);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  });
  inst.instanceMatrix.needsUpdate = true;
  parent.add(inst);
  disposables.push(geo, mat);
}

function addClutterGroup(parent, gltfCache, key, items, fallbackDims, fallbackHex, disposables) {
  if (!items.length) return;
  if (gltfCache && gltfCache.addInstancedAsset(parent, key, items, disposables)) return;
  addFallbackBoxes(parent, items, fallbackDims[0], fallbackDims[1], fallbackDims[2], fallbackHex, disposables);
}

function buildReservedSet(world) {
  const reserved = new Set();
  for (const obj of world.getObjects()) {
    if (obj.kind === 'building' || obj.kind === 'landing_zone' || obj.kind === 'door' ||
        obj.kind === 'window' || obj.kind === 'army_gate' || obj.kind === 'spawn_marker' ||
        obj.kind === 'vehicle' || obj.kind === 'streetlamp' || obj.kind === 'water_source') {
      for (let z = obj.tz; z < obj.tz + obj.d; z += 1) {
        for (let x = obj.tx; x < obj.tx + obj.w; x += 1) reserved.add(`${x},${z}`);
      }
    }
    for (const ip of Object.values(obj.interactionPoints || {})) {
      if (ip && Number.isFinite(ip.tx) && Number.isFinite(ip.tz)) reserved.add(`${ip.tx},${ip.tz}`);
    }
  }
  return reserved;
}

// === CREATE_BEAUTY_PASS ===
export function createBeautyPass(scene, world, gltfCache, rng) {
  const { size, tileSizeM } = world.getMapInfo();
  const grid = world.getTerrainGrid();
  const reserved = buildReservedSet(world);
  const disposables = [];
  const root = new THREE.Group();
  root.name = 'beauty_pass';
  scene.add(root);

  const bRng = rng ? rng.fork('beauty_pass') : null;
  const pickRand = () => (bRng ? bRng.next() : 0.5);

  // 1. Readable building entrance signboards (Hospital, Pharmacy, Police, Grocery, Maple House, etc.)
  const signGroup = new THREE.Group();
  signGroup.name = 'building_signs';
  root.add(signGroup);

  for (const b of world.objectsWith(TAGS.BUILDING)) {
    const label = b.name;
    if (!label || b.props?.shortLabel) continue;
    const widthM = b.footprint.w * tileSizeM;
    const depthM = b.footprint.d * tileSizeM;
    const heightM = b.bounds?.sizeY ?? 3.5;
    const signW = Math.min(4.8, Math.max(2.6, Math.min(widthM, depthM) * 0.65));
    const signH = signW * 0.22;

    const isHospital = b.tags.includes('hospital') || b.sizeId === 'hospital';
    const tex = createSignTexture(isHospital ? `+ ${label}` : label, isHospital);
    const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
    const geo = new THREE.PlaneGeometry(signW, signH);
    const mesh = new THREE.Mesh(geo, mat);

    let sx = b.pose.x;
    let sz = b.pose.z;
    let rotY = 0;
    const offset = 0.25;
    if (b.facing === 'N') { sz = b.footprint.tz * tileSizeM - offset; rotY = Math.PI; }
    else if (b.facing === 'S') { sz = (b.footprint.tz + b.footprint.d) * tileSizeM + offset; rotY = 0; }
    else if (b.facing === 'E') { sx = (b.footprint.tx + b.footprint.w) * tileSizeM + offset; rotY = Math.PI * 0.5; }
    else if (b.facing === 'W') { sx = b.footprint.tx * tileSizeM - offset; rotY = -Math.PI * 0.5; }

    mesh.position.set(sx, Math.min(heightM + 0.75, 4.4), sz);
    mesh.rotation.y = rotY;
    signGroup.add(mesh);
    disposables.push(tex, mat, geo);
  }

  // 2. Decorative instanced town clutter (strictly clear of roads, doors, helipads, IPs)
  const gravesCross = [];
  const gravesRound = [];
  const barrels = [];
  const boxes = [];
  const cones = [];
  const dumpsters = [];
  const benches = [];
  const planters = [];
  const stopSigns = [];
  const tents = [];
  const usedTiles = new Set();

  const canDecorate = (tx, tz) => {
    if (tx < 0 || tz < 0 || tx >= size || tz >= size) return false;
    const k = `${tx},${tz}`;
    if (reserved.has(k) || usedTiles.has(k)) return false;
    if (!world.isWalkable(tx, tz)) return false;
    const t = grid[tz][tx];
    return t !== 'road' && t !== 'pad' && t !== 'water' && t !== 'jungle';
  };

  const claim = (tx, tz) => {
    usedTiles.add(`${tx},${tz}`);
    return world.tileToWorldCenter(tx, tz);
  };

  for (const place of world.getPlaces()) {
    const b = place.bounds;
    if (!b) continue;
    const tags = place.tags || [];

    // Graveyard headstones in tidy rows (skipping aisle columns)
    if (tags.includes('graveyard')) {
      for (let z = b.tz + 1; z < b.tz + b.d - 1; z += 2) {
        for (let x = b.tx; x < b.tx + b.w; x += 1) {
          if (x % 2 === 1 || !canDecorate(x, z)) continue;
          const c = claim(x, z);
          const item = { x: c.x, y: 0, z: c.z, rotY: 0 };
          (pickRand() < 0.55 ? gravesCross : gravesRound).push(item);
        }
      }
    }

    // Park, garden & playground benches + planters around edges
    if (tags.includes('park')) {
      for (let z = b.tz; z < b.tz + b.d; z += 3) {
        for (let x = b.tx; x < b.tx + b.w; x += 4) {
          const onEdge = x === b.tx || x >= b.tx + b.w - 1 || z === b.tz || z >= b.tz + b.d - 1;
          if (!onEdge || !canDecorate(x, z)) continue;
          const c = claim(x, z);
          if (pickRand() < 0.55) benches.push({ x: c.x, y: 0, z: c.z, rotY: x === b.tx ? Math.PI * 0.5 : 0 });
          else planters.push({ x: c.x, y: 0, z: c.z, rotY: 0 });
        }
      }
    }

    // Junkyard & alley barrels, boxes, dumpsters, cones
    if (tags.includes('junkyard') || tags.includes('alley')) {
      for (let z = b.tz; z < b.tz + b.d; z += 1) {
        for (let x = b.tx; x < b.tx + b.w; x += 2) {
          if (!canDecorate(x, z) || pickRand() > 0.35) continue;
          const c = claim(x, z);
          const r = pickRand();
          if (r < 0.4) barrels.push({ x: c.x, y: 0, z: c.z, rotY: pickRand() * Math.PI });
          else if (r < 0.72) boxes.push({ x: c.x, y: 0, z: c.z, rotY: pickRand() * Math.PI });
          else if (r < 0.88) dumpsters.push({ x: c.x, y: 0, z: c.z, rotY: 0 });
          else cones.push({ x: c.x, y: 0, z: c.z, rotY: 0 });
        }
      }
    }

    // Parking lot cones at outer corners
    if (tags.includes('parking')) {
      const corners = [[b.tx, b.tz], [b.tx + b.w - 1, b.tz], [b.tx, b.tz + b.d - 1], [b.tx + b.w - 1, b.tz + b.d - 1]];
      for (const [cx, cz] of corners) {
        if (!canDecorate(cx, cz)) continue;
        const c = claim(cx, cz);
        cones.push({ x: c.x, y: 0, z: c.z, rotY: 0 });
      }
    }

    // Army base camp barrels, supply boxes & a field tent in open corner
    if (tags.includes('military') && tags.includes('area')) {
      let placedTent = false;
      for (let z = b.tz + 1; z < b.tz + b.d - 1; z += 2) {
        for (let x = b.tx + 1; x < b.tx + b.w - 1; x += 3) {
          if (!canDecorate(x, z) || pickRand() > 0.22) continue;
          const c = claim(x, z);
          if (!placedTent && z < b.tz + 7 && x > b.tx + 10) {
            tents.push({ x: c.x, y: 0, z: c.z, rotY: 0 });
            placedTent = true;
          } else if (pickRand() < 0.55) {
            barrels.push({ x: c.x, y: 0, z: c.z, rotY: 0 });
          } else {
            boxes.push({ x: c.x, y: 0, z: c.z, rotY: 0 });
          }
        }
      }
    }
  }

  // Road intersection stop signs on corner sidewalks
  for (let z = 1; z < size - 1; z += 1) {
    for (let x = 1; x < size - 1; x += 1) {
      if (grid[z][x] !== 'sidewalk' || !canDecorate(x, z)) continue;
      // One sign per intersection: only the corner with road to its +X and +Z (and the diagonal)
      if (grid[z][x + 1] === 'road' && grid[z + 1][x] === 'road' && grid[z + 1][x + 1] === 'road') {
        const c = claim(x, z);
        stopSigns.push({ x: c.x, y: 0, z: c.z, rotY: 0 });
      }
    }
  }

  addClutterGroup(root, gltfCache, 'gravestone_cross', gravesCross, [0.65, 1.1, 0.2], '#a0aec0', disposables);
  addClutterGroup(root, gltfCache, 'gravestone_round', gravesRound, [0.65, 1.0, 0.2], '#94a3b8', disposables);
  addClutterGroup(root, gltfCache, 'barrel', barrels, [0.65, 1.0, 0.65], '#c53030', disposables);
  addClutterGroup(root, gltfCache, 'box', boxes, [0.75, 0.65, 0.75], '#b7791f', disposables);
  addClutterGroup(root, gltfCache, 'cone', cones, [0.4, 0.7, 0.4], '#ed8936', disposables);
  addClutterGroup(root, gltfCache, 'dumpster', dumpsters, [1.8, 1.2, 1.1], '#2f855a', disposables);
  addClutterGroup(root, gltfCache, 'furn_bench', benches, [1.8, 0.85, 0.55], '#7f5539', disposables);
  addClutterGroup(root, gltfCache, 'planter', planters, [1.2, 0.65, 0.6], '#48bb78', disposables);
  addClutterGroup(root, gltfCache, 'sign_stop', stopSigns, [0.45, 2.3, 0.15], '#e53e3e', disposables);
  addClutterGroup(root, gltfCache, 'tent', tents, [2.6, 1.8, 2.0], '#6b7d54', disposables);

  function dispose() {
    for (const d of disposables) if (d && typeof d.dispose === 'function') d.dispose();
    scene.remove(root);
  }

  return { root, dispose };
}
