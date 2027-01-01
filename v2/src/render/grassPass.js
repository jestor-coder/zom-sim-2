// === GRASS_PASS ===
// Visual-only instanced 3D low-poly grass tufts & small lawn shrubs on open lawn/park tiles.
// Zero collision, zero nav impact, single draw call per foliage type, toggled cleanly by High/Low graphics.

import * as THREE from 'three';
import { freezeStaticSubtree } from './worldRenderer.js';

function createTuftGeometry() {
  // Two crossed low-poly grass blades forming an X cluster (4 triangles = 12 verts)
  const positions = [
    -0.16, 0, 0,   0.16, 0, 0,   0.02, 0.26, 0.02,
    -0.08, 0, -0.14,  0.10, 0, 0.14,  -0.02, 0.22, 0.01,
     0.12, 0, -0.11, -0.12, 0, 0.11,   0.04, 0.24, -0.02,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

export function createGrassPass(scene, world, config = null, rng = null) {
  const group = new THREE.Group();
  group.name = 'grass_foliage_pass';
  scene.add(group);

  const info = world.getMapInfo();
  const grid = world.getTerrainGrid();
  const { size, tileSizeM } = info;
  const maxTufts = Math.max(100, Math.min(1800, Math.floor(Number(config?.graphics?.grassTuftMax ?? 900))));
  const maxShrubs = Math.max(20, Math.min(260, Math.floor(Number(config?.graphics?.shrubMax ?? 110))));

  const occupied = new Set();
  for (const obj of world.getObjects()) {
    if (obj?.footprint) {
      const { tx, tz, w, d } = obj.footprint;
      for (let z = tz - 1; z <= tz + d; z += 1) for (let x = tx - 1; x <= tx + w; x += 1) occupied.add(`${x},${z}`);
    } else if (Number.isFinite(obj?.tx) && Number.isFinite(obj?.tz)) {
      occupied.add(`${obj.tx},${obj.tz}`);
    }
  }

  const grassRng = rng ? rng.fork('grass_pass') : null;
  const rnd = () => (grassRng ? grassRng.next() : Math.random());

  const tuftList = [];
  const shrubList = [];
  for (let tz = 1; tz < size - 1; tz += 1) {
    for (let tx = 1; tx < size - 1; tx += 1) {
      const k = grid[tz][tx];
      if (k !== 'lawn' && k !== 'yard' && k !== 'park' && k !== 'forest' && k !== 'forest_edge') continue;
      if (occupied.has(`${tx},${tz}`)) continue;
      const r = rnd();
      if (tuftList.length < maxTufts && r < (k === 'park' ? 0.36 : 0.22)) {
        const count = r < 0.09 ? 2 : 1;
        for (let c = 0; c < count && tuftList.length < maxTufts; c += 1) {
          tuftList.push({
            x: (tx + 0.18 + rnd() * 0.64) * tileSizeM,
            z: (tz + 0.18 + rnd() * 0.64) * tileSizeM,
            rotY: rnd() * Math.PI * 2,
            s: 0.75 + rnd() * 0.75,
            tone: rnd(),
          });
        }
      } else if (shrubList.length < maxShrubs && r > 0.965) {
        shrubList.push({
          x: (tx + 0.25 + rnd() * 0.5) * tileSizeM,
          z: (tz + 0.25 + rnd() * 0.5) * tileSizeM,
          rotY: rnd() * Math.PI * 2,
          s: 0.26 + rnd() * 0.24,
          tone: rnd(),
        });
      }
    }
  }

  const disposables = [];
  const dummy = new THREE.Object3D();
  const tmpCol = new THREE.Color();

  if (tuftList.length) {
    const geo = createTuftGeometry();
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    const inst = new THREE.InstancedMesh(geo, mat, tuftList.length);
    inst.receiveShadow = true;
    const cA = new THREE.Color('#5a8f49'), cB = new THREE.Color('#7eb35a');
    tuftList.forEach((it, idx) => {
      dummy.position.set(it.x, 0, it.z);
      dummy.rotation.set(0, it.rotY, 0);
      dummy.scale.set(it.s, it.s, it.s);
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);
      tmpCol.lerpColors(cA, cB, it.tone);
      inst.setColorAt(idx, tmpCol);
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    group.add(inst);
    disposables.push(geo, mat);
  }

  if (shrubList.length) {
    const sGeo = new THREE.DodecahedronGeometry(1, 0);
    const sMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, flatShading: true });
    const sInst = new THREE.InstancedMesh(sGeo, sMat, shrubList.length);
    sInst.castShadow = true;
    sInst.receiveShadow = true;
    const cA = new THREE.Color('#3f7238'), cB = new THREE.Color('#5d9647');
    shrubList.forEach((it, idx) => {
      dummy.position.set(it.x, it.s * 0.65, it.z);
      dummy.rotation.set(0, it.rotY, 0);
      dummy.scale.set(it.s * 1.15, it.s * 0.82, it.s * 1.1);
      dummy.updateMatrix();
      sInst.setMatrixAt(idx, dummy.matrix);
      tmpCol.lerpColors(cA, cB, it.tone);
      sInst.setColorAt(idx, tmpCol);
    });
    sInst.instanceMatrix.needsUpdate = true;
    if (sInst.instanceColor) sInst.instanceColor.needsUpdate = true;
    group.add(sInst);
    disposables.push(sGeo, sMat);
  }

  freezeStaticSubtree(group);
  let enabled = (config?.graphics?.defaultQuality || 'high') !== 'low';
  group.visible = enabled;

  return {
    root: group,
    setEnabled(next) { enabled = Boolean(next); group.visible = enabled; },
    isEnabled: () => enabled,
    getCounts: () => ({ tufts: tuftList.length, shrubs: shrubList.length }),
    dispose() {
      disposables.forEach((d) => { if (d && typeof d.dispose === 'function') d.dispose(); });
      scene.remove(group);
    },
  };
}

