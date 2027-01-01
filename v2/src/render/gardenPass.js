// === GARDEN_PASS ===
// Renders vegetable garden plots with lightweight shared THREE primitive meshes:
// flat brown soil box (~1.6 m), 5-6 small green plant cones (smaller sprouts when
// growing, taller foliage + small red/orange fruit spheres when ripe).
// Rebuilds only on world:changed (garden_plot / rebuildAll) or clock:hour. Zero per-frame cost.

import * as THREE from 'three';
import { TAGS, isPlotRipe } from '../world/worldIndex.js';
import { freezeStaticSubtree } from './worldRenderer.js';

const PLANT_OFFSETS = Object.freeze([
  [-0.45, -0.35], [0.0, -0.38], [0.45, -0.32],
  [-0.42, 0.32], [0.04, 0.36], [0.46, 0.30],
]);

export function createGardenPass(scene, world, config = null, events = null) {
  const root = new THREE.Group();
  root.name = 'vegetable_gardens_pass';
  scene.add(root);

  const soilGeo = new THREE.BoxGeometry(1.6, 0.08, 1.6);
  const soilMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#5a3d24') });
  const borderGeo = new THREE.BoxGeometry(1.72, 0.11, 0.08);
  const borderMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#7c5636') });
  const plantGeo = new THREE.ConeGeometry(0.14, 0.36, 5);
  const sproutMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#68b85c') });
  const ripeLeafMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#2f8545') });
  const fruitGeo = new THREE.SphereGeometry(0.075, 6, 5);
  const fruitRedMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#e53e3e') });
  const fruitOrangeMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#ed8936') });

  const disposables = [soilGeo, soilMat, borderGeo, borderMat, plantGeo, sproutMat, ripeLeafMat, fruitGeo, fruitRedMat, fruitOrangeMat];
  let instMeshes = [];

  function clearMeshes() { for (const m of instMeshes) { root.remove(m); if (typeof m.dispose === 'function') m.dispose(); } instMeshes = []; }

  function pushInstanced(geo, mat, mats) {
    if (!mats.length) return;
    const mesh = new THREE.InstancedMesh(geo, mat, mats.length);
    mesh.castShadow = false; mesh.receiveShadow = false;
    for (let i = 0; i < mats.length; i += 1) mesh.setMatrixAt(i, mats[i]);
    mesh.instanceMatrix.needsUpdate = true;
    root.add(mesh); instMeshes.push(mesh);
  }

  function rebuild() {
    clearMeshes();
    const plots = world ? world.objectsWith(TAGS.GARDEN) : [];
    if (!plots.length) return;
    const nowSec = typeof world.getGameTimeSec === 'function' ? world.getGameTimeSec() : 0;
    const dummy = new THREE.Object3D();
    const soilMats = []; const borderMats = []; const sproutMats = [];
    const ripeLeafMats = []; const redMats = []; const orangeMats = [];

    const addMatrix = (list, x, y, z, rx = 0, ry = 0, sx = 1, sy = 1, sz = 1) => {
      dummy.position.set(x, y, z); dummy.rotation.set(rx, ry, 0); dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix(); list.push(dummy.matrix.clone());
    };

    for (const p of plots) {
      const cx = p.pose.x; const cz = p.pose.z;
      const ripe = isPlotRipe(p, nowSec);
      addMatrix(soilMats, cx, 0.045, cz);
      addMatrix(borderMats, cx, 0.055, cz - 0.82); addMatrix(borderMats, cx, 0.055, cz + 0.82);
      addMatrix(borderMats, cx - 0.82, 0.055, cz, 0, Math.PI * 0.5); addMatrix(borderMats, cx + 0.82, 0.055, cz, 0, Math.PI * 0.5);

      PLANT_OFFSETS.forEach(([ox, oz], idx) => {
        if (ripe) {
          addMatrix(ripeLeafMats, cx + ox, 0.24, cz + oz, 0, idx * 0.7, 1.0, 1.0, 1.0);
          addMatrix(idx % 2 === 0 ? redMats : orangeMats, cx + ox + 0.06, 0.22, cz + oz + 0.05);
        } else {
          addMatrix(sproutMats, cx + ox, 0.14, cz + oz, 0, idx * 0.7, 0.6, 0.45, 0.6);
        }
      });
    }

    pushInstanced(soilGeo, soilMat, soilMats);
    pushInstanced(borderGeo, borderMat, borderMats);
    pushInstanced(plantGeo, sproutMat, sproutMats);
    pushInstanced(plantGeo, ripeLeafMat, ripeLeafMats);
    pushInstanced(fruitGeo, fruitRedMat, redMats);
    pushInstanced(fruitGeo, fruitOrangeMat, orangeMats);
    freezeStaticSubtree(root);
  }

  let unsubWorld = null; let unsubHour = null;
  if (events && typeof events.on === 'function') {
    unsubWorld = events.on('world:changed', (evt) => { if (evt?.rebuildAll || evt?.kind === 'garden_plot') rebuild(); });
    unsubHour = events.on('clock:hour', () => rebuild());
  }

  rebuild();
  return {
    root, rebuild,
    dispose() { if (unsubWorld) unsubWorld(); if (unsubHour) unsubHour(); clearMeshes(); for (const d of disposables) d.dispose(); scene.remove(root); },
  };
}

