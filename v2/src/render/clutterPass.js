// === CLUTTER_PASS ===
// Renders deterministic apocalypse clutter (10 types) as static instanced meshes
// plus wrecked cars registered as real world blockers with synced mesh collision bounds.
// No shadows, no per-frame work, <= 20 draw groups. Zero hardcoded town coordinates.

import * as THREE from 'three';
import { alignRotationForBounds } from './buildingRenderer.js';
import { resolveClutterConfig, planApocalypseClutter, applyWrecksToWorld } from '../world/clutterPlacement.js';

const FALLBACK_BY_KEY = Object.freeze({
  clut_trashbag_1: { dims: [0.5, 0.56, 0.5], hex: '#2d3748' },
  clut_trashbag_2: { dims: [0.85, 0.53, 0.52], hex: '#28313f' },
  clut_trashcan: { dims: [0.45, 0.9, 0.45], hex: '#4a5568' },
  clut_barrel: { dims: [0.65, 1.0, 0.65], hex: '#7b341e' },
  clut_pallet_broken: { dims: [1.2, 0.16, 0.9], hex: '#8b6f47' },
  clut_box_open: { dims: [0.8, 0.6, 0.6], hex: '#9c7a4c' },
  clut_wheel: { dims: [0.57, 0.2, 0.57], hex: '#1a202c' },
  clut_wheels_stack: { dims: [0.66, 0.61, 0.57], hex: '#1a202c' },
  clut_rubble: { dims: [1.3, 0.4, 1.3], hex: '#718096' },
  clut_cinderblock: { dims: [0.47, 0.23, 0.21], hex: '#a0aec0' },
  clut_car_bumper: { dims: [1.5, 0.45, 0.5], hex: '#4a5568' },
  clut_car_door: { dims: [1.05, 1.0, 0.25], hex: '#5a6270' },
  clut_barrier_plastic: { dims: [1.04, 0.6, 0.33], hex: '#c05621' },
  clut_blood_1: { dims: [1.3, 0.01, 1.3], hex: '#6e1414', decal: true },
  clut_blood_2: { dims: [1.0, 0.01, 0.85], hex: '#6e1414', decal: true },
  clut_blood_3: { dims: [1.1, 0.01, 1.0], hex: '#6e1414', decal: true },
  veh_sedan: { dims: [4.5, 1.5, 1.85], hex: '#5a5a5a' },
  veh_pickup: { dims: [5.5, 1.8, 2.0], hex: '#665e54' },
});

function createPaperTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#e8e4d8';
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = '#a0a098';
  for (let y = 10; y < 56; y += 9) ctx.fillRect(8, y, 44 - (y % 12), 3);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function addFallbackBoxes(parent, items, spec, disposables) {
  if (!items.length) return 0;
  const [sx, sy, sz] = spec.dims;
  const geo = spec.decal ? new THREE.PlaneGeometry(sx, sz) : new THREE.BoxGeometry(sx, sy, sz);
  if (spec.decal) geo.rotateX(-Math.PI * 0.5);
  const mat = new THREE.MeshLambertMaterial({
    color: new THREE.Color(spec.hex),
    depthWrite: !spec.decal,
    polygonOffset: Boolean(spec.decal),
    polygonOffsetFactor: spec.decal ? -1 : 0,
    polygonOffsetUnits: spec.decal ? -1 : 0,
  });
  const inst = new THREE.InstancedMesh(geo, mat, items.length);
  const dummy = new THREE.Object3D();
  items.forEach((it, idx) => {
    const s = it.scale ?? 1;
    const yBase = spec.decal ? (it.y || 0.02) : (it.tipped ? (sx * 0.5 * s) : (it.y || 0) + sy * 0.5 * s);
    dummy.position.set(it.x, yBase, it.z);
    dummy.rotation.set(it.rotX || 0, it.rotY || 0, it.rotZ || 0);
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    inst.setMatrixAt(idx, dummy.matrix);
  });
  inst.instanceMatrix.needsUpdate = true;
  parent.add(inst);
  disposables.push(geo, mat);
  return 1;
}

function addPaperLitterInstanced(parent, items, disposables) {
  if (!items.length) return 0;
  const tex = createPaperTexture();
  const geo = new THREE.PlaneGeometry(1, 0.72);
  geo.rotateX(-Math.PI * 0.5);
  const mat = new THREE.MeshLambertMaterial({
    map: tex, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
  const inst = new THREE.InstancedMesh(geo, mat, items.length);
  const dummy = new THREE.Object3D();
  items.forEach((it, idx) => {
    const s = it.scale ?? 0.22;
    dummy.position.set(it.x, it.y || 0.02, it.z);
    dummy.rotation.set(0, it.rotY || 0, 0);
    dummy.scale.set(s, 1, s);
    dummy.updateMatrix();
    inst.setMatrixAt(idx, dummy.matrix);
  });
  inst.instanceMatrix.needsUpdate = true;
  parent.add(inst);
  disposables.push(tex, geo, mat);
  return 1;
}

function adjustRestingY(entry, tr) {
  if (!entry?.localBox) return tr;
  const dummy = new THREE.Object3D();
  dummy.position.set(0, 0, 0);
  dummy.rotation.set(tr.rotX || 0, tr.rotY || 0, tr.rotZ || 0);
  dummy.scale.set(tr.sx ?? 1, tr.sy ?? 1, tr.sz ?? 1);
  dummy.updateMatrix();
  const box = entry.localBox.clone().applyMatrix4(dummy.matrix);
  return Number.isFinite(box.min.y) ? { ...tr, y: (tr.y || 0) - box.min.y } : tr;
}

// === CREATE_CLUTTER_PASS ===
export function createClutterPass(scene, world, config, gltfCache, { seed = null, density = undefined, mapRenderer = null } = {}) {
  const cfg = resolveClutterConfig(config, density);
  const root = new THREE.Group();
  root.name = 'apocalypse_clutter_pass';
  scene.add(root);

  const disposables = [];
  if (cfg.density <= 0) {
    const stats = { density: 0, instances: 0, wrecks: 0, drawGroups: 0, drawCalls: 0 };
    return { root, stats, getProbe: () => stats, dispose: () => scene.remove(root) };
  }

  const plan = planApocalypseClutter(world, config, seed, { density: cfg.density });
  const placedWrecks = applyWrecksToWorld(world, plan, config);

  let drawGroups = 0;
  let drawCalls = 0;

  const byKey = new Map();
  for (const it of plan.items) {
    if (!byKey.has(it.assetKey)) byKey.set(it.assetKey, []);
    byKey.get(it.assetKey).push(it);
  }

  // === RENDER_LITTER ===
  const litterItems = byKey.get('litter_paper') || [];
  if (litterItems.length) {
    drawCalls += addPaperLitterInstanced(root, litterItems, disposables);
    drawGroups += 1;
    byKey.delete('litter_paper');
  }

  // === RENDER_SMALL_CLUTTER & BLOOD_DECALS ===
  for (const [aKey, list] of byKey.entries()) {
    const isDecal = list[0]?.decal === true;
    const entry = gltfCache?.getEntry(aKey) || null;
    if (entry && gltfCache.has(aKey)) {
      const trs = list.map((it) => {
        const s = it.scale ?? 1;
        const baseTr = {
          x: it.x, y: isDecal ? it.y : 0, z: it.z,
          rotX: it.rotX || 0, rotY: it.rotY || 0, rotZ: it.rotZ || 0,
          sx: s, sy: isDecal ? 1 : s, sz: s,
        };
        return isDecal ? baseTr : adjustRestingY(entry, baseTr);
      });
      const added = gltfCache.addInstancedAsset(root, aKey, trs, disposables, isDecal
        ? { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, depthWrite: false, doubleSide: true, castShadow: false }
        : { castShadow: false });
      if (added) { drawCalls += Number(added); drawGroups += 1; continue; }
    }
    const spec = FALLBACK_BY_KEY[aKey] || { dims: [0.6, 0.6, 0.6], hex: '#666666', decal: isDecal };
    drawCalls += addFallbackBoxes(root, list, spec, disposables);
    drawGroups += 1;
  }

  // === RENDER_WRECKED_CARS ===
  const wrecksByKey = new Map();
  const wreckBounds = [];
  for (const w of placedWrecks) {
    const worldObj = world.getObject(w.id);
    if (!worldObj) continue;
    const entry = gltfCache?.getEntry(w.assetKey) || null;
    const bd = worldObj.bounds || w.bounds;
    const rotY = alignRotationForBounds(entry, w.facing, bd.sizeX, bd.sizeZ);
    const rawTr = { x: worldObj.pose.x, y: 0, z: worldObj.pose.z, rotX: 0, rotY, rotZ: w.tiltZ || 0, sx: 1, sy: 1, sz: 1 };
    const tr = entry ? adjustRestingY(entry, rawTr) : rawTr;

    if (!wrecksByKey.has(w.assetKey)) wrecksByKey.set(w.assetKey, []);
    wrecksByKey.get(w.assetKey).push({ tr, obj: worldObj });

    const box = entry && gltfCache.has(w.assetKey)
      ? gltfCache.computeInstanceBox(w.assetKey, tr)
      : {
          minX: worldObj.pose.x - bd.sizeX * 0.5, maxX: worldObj.pose.x + bd.sizeX * 0.5,
          minY: 0, maxY: bd.sizeY,
          minZ: worldObj.pose.z - bd.sizeZ * 0.5, maxZ: worldObj.pose.z + bd.sizeZ * 0.5,
        };
    if (box) {
      const rec = { id: worldObj.id, kind: 'vehicle', ...box };
      wreckBounds.push(rec);
      if (mapRenderer && typeof mapRenderer.appendRenderedBlocker === 'function') mapRenderer.appendRenderedBlocker(rec);
    }
  }

  for (const [aKey, list] of wrecksByKey.entries()) {
    if (gltfCache?.has(aKey)) {
      const added = gltfCache.addInstancedAsset(root, aKey, list.map((e) => e.tr), disposables, { tintHex: cfg.wreckTintHex });
      if (added) { drawCalls += Number(added); drawGroups += 1; continue; }
    }
    const spec = FALLBACK_BY_KEY[aKey] || { dims: [4.5, 1.5, 1.85], hex: cfg.wreckTintHex };
    drawCalls += addFallbackBoxes(root, list.map((e) => ({ ...e.tr, scale: 1 })), spec, disposables);
    drawGroups += 1;
  }

  if (wreckBounds.length > 0) world.syncMeshBounds(wreckBounds, { silent: true });

  const stats = { density: cfg.density, instances: plan.items.length + placedWrecks.length, smallInstances: plan.items.length, wrecks: placedWrecks.length, drawGroups, drawCalls };
  return {
    root,
    stats,
    getProbe: () => ({ ...stats }),
    dispose: () => { for (const d of disposables) if (d && typeof d.dispose === 'function') d.dispose(); scene.remove(root); },
  };
}
