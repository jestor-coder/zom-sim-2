// === GLTF_CACHE ===
// Loads manifest GLBs/glTFs once, normalizes via autoScale (plus exact modular piece
// normalization, trunk-only tree bounds, and clipped house roofs), bakes instanced parts,
// clones skinned rigs via SkeletonUtils.clone, and logs ASSET_FAIL on missing files.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { ASSET_MANIFEST } from './manifest.js';

function tuneMaterialForMobile(mat, extraOpts = null) {
  if (!mat) return mat;
  if (Array.isArray(mat)) return mat.map((m) => tuneMaterialForMobile(m, extraOpts));
  const m = mat.clone();
  if (typeof m.metalness === 'number') m.metalness = Math.min(m.metalness, 0.15);
  if (typeof m.roughness === 'number') m.roughness = Math.max(m.roughness, 0.65);
  if (extraOpts) Object.assign(m, extraOpts);
  m.needsUpdate = true;
  return m;
}

function isGlassMesh(mesh) {
  const name = (mesh.name || '').toLowerCase();
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  if (name.includes('glass') || name.includes('pane')) return true;
  return mats.some((m) => {
    if (!m) return false;
    const mn = (m.name || '').toLowerCase();
    return mn.includes('glass') || mn.includes('window') || m.transparent === true || (typeof m.opacity === 'number' && m.opacity < 0.95);
  });
}

function extractInstancedParts(normalizedRoot, { excludeGlass = false } = {}) {
  normalizedRoot.updateMatrixWorld(true);
  const parts = [];
  const rootInv = new THREE.Matrix4().copy(normalizedRoot.matrixWorld).invert();
  let hasGlass = false;

  normalizedRoot.traverse((child) => {
    if (!child.isMesh || !child.geometry) return;
    const glass = isGlassMesh(child);
    if (glass) hasGlass = true;
    if (excludeGlass && glass) return;
    const localMatrix = new THREE.Matrix4().multiplyMatrices(rootInv, child.matrixWorld);
    parts.push({ geometry: child.geometry, material: tuneMaterialForMobile(child.material), localMatrix, isGlass: glass });
  });
  return { parts, hasGlass };
}

function computeTreeTrunkLocalBox(normalizedRoot, totalHeight) {
  normalizedRoot.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(normalizedRoot.matrixWorld).invert();
  const v = new THREE.Vector3();
  const trunkBox = new THREE.Box3();
  const cutY = Math.max(0.5, totalHeight * 0.24);
  let count = 0;

  normalizedRoot.traverse((child) => {
    if (!child.isMesh || !child.geometry?.attributes?.position) return;
    const pos = child.geometry.attributes.position;
    const toRoot = new THREE.Matrix4().multiplyMatrices(rootInv, child.matrixWorld);
    for (let i = 0; i < pos.count; i += 1) {
      v.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
      if (v.y <= cutY) {
        trunkBox.expandByPoint(v);
        count += 1;
      }
    }
  });

  if (count === 0 || trunkBox.isEmpty()) {
    return new THREE.Box3(new THREE.Vector3(-0.35, 0, -0.35), new THREE.Vector3(0.35, totalHeight * 0.35, 0.35));
  }
  // Keep trunk collision tight & realistic (not overly wide root flare)
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  trunkBox.getSize(size);
  trunkBox.getCenter(center);
  const halfX = Math.max(0.22, Math.min(0.65, size.x * 0.5));
  const halfZ = Math.max(0.22, Math.min(0.65, size.z * 0.5));
  const trunkH = Math.max(1.2, Math.min(totalHeight * 0.45, Math.max(size.y, totalHeight * 0.3)));
  return new THREE.Box3(
    new THREE.Vector3(center.x - halfX, 0, center.z - halfZ),
    new THREE.Vector3(center.x + halfX, trunkH, center.z + halfZ)
  );
}

function normalizeModularPiece(rawScene, def, { tileSizeM, wallHeightM, wallThicknessM }) {
  const clone = rawScene.clone(true);
  const pivot = new THREE.Group();
  pivot.add(clone);
  pivot.updateMatrixWorld(true);

  const rawBox = new THREE.Box3().setFromObject(pivot);
  const rawSize = new THREE.Vector3();
  rawBox.getSize(rawSize);

  const isWallLike = def.kind === 'modular_wall' || def.kind === 'modular_window' ||
    def.kind === 'modular_doorway' || def.kind === 'modular_door';

  if (isWallLike && rawSize.z > rawSize.x + 1e-4) {
    // Rotate 90deg so long horizontal wall span is ALWAYS along local X and thickness along Z
    clone.rotation.y = Math.PI * 0.5;
    pivot.updateMatrixWorld(true);
    rawBox.setFromObject(pivot);
    rawBox.getSize(rawSize);
  }

  let targetX = tileSizeM;
  let targetY = wallHeightM;
  let targetZ = wallThicknessM;
  if (def.kind === 'modular_floor') {
    targetX = tileSizeM;
    targetY = 0.08;
    targetZ = tileSizeM;
  } else if (def.kind === 'modular_corner') {
    targetX = tileSizeM;
    targetY = wallHeightM;
    targetZ = tileSizeM;
  } else if (def.kind === 'modular_door') {
    targetX = tileSizeM * 0.72;
    targetY = wallHeightM * 0.78;
    targetZ = wallThicknessM * 0.9;
  }

  const sx = targetX / Math.max(rawSize.x, 1e-5);
  const sy = targetY / Math.max(rawSize.y, 1e-5);
  const sz = targetZ / Math.max(rawSize.z, 1e-5);
  pivot.scale.set(sx, sy, sz);

  const root = new THREE.Group();
  root.add(pivot);
  root.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(pivot);
  const center = new THREE.Vector3();
  scaledBox.getCenter(center);
  pivot.position.x -= center.x;
  pivot.position.z -= center.z;
  pivot.position.y -= scaledBox.min.y;
  root.updateMatrixWorld(true);

  // Detect natural corner quadrant of wallCorner.glb via vertex centroid
  let cornerQuad = { x: -1, z: -1 };
  if (def.kind === 'modular_corner') {
    const v = new THREE.Vector3();
    let sumX = 0; let sumZ = 0; let n = 0;
    root.traverse((c) => {
      if (!c.isMesh || !c.geometry?.attributes?.position) return;
      const pos = c.geometry.attributes.position;
      for (let i = 0; i < pos.count; i += 1) {
        v.fromBufferAttribute(pos, i).applyMatrix4(c.matrixWorld);
        sumX += v.x; sumZ += v.z; n += 1;
      }
    });
    if (n > 0) cornerQuad = { x: sumX >= 0 ? 1 : -1, z: sumZ >= 0 ? 1 : -1 };
  }

  const localBox = new THREE.Box3().setFromObject(root);
  const measuredSize = new THREE.Vector3();
  localBox.getSize(measuredSize);
  return {
    root,
    localBox,
    cornerQuad,
    measured: { width: measuredSize.x, height: measuredSize.y, depth: measuredSize.z, length: Math.max(measuredSize.x, measuredSize.z) },
  };
}

export function createGltfCache(autoScale, config, logger = null) {
  const loader = new GLTFLoader();
  const rawByPath = new Map();
  const loadedByKey = new Map();
  const failedKeys = [];
  const failedPaths = new Set();

  const tileSizeM = Number(config?.tileSizeM) || 2;
  const wallHeightM = Number(config?.buildings?.wallHeightM) || 3.0;
  const wallThicknessM = Number(config?.collision?.wallThicknessM) || 0.34;

  function loadPathOnce(path) {
    if (rawByPath.has(path)) return rawByPath.get(path);
    const promise = new Promise((resolve) => {
      loader.load(path, (gltf) => resolve({ ok: true, gltf }), undefined, (err) => resolve({ ok: false, error: err }));
    });
    rawByPath.set(path, promise);
    return promise;
  }

  async function loadAll(onProgress = null) {
    const entries = Object.entries(ASSET_MANIFEST);
    const uniquePaths = [...new Set(entries.map(([, def]) => def.path))];
    let done = 0;
    const total = uniquePaths.length;
    const pathResults = new Map();
    let cursor = 0;

    async function worker() {
      while (cursor < uniquePaths.length) {
        const path = uniquePaths[cursor];
        cursor += 1;
        pathResults.set(path, await loadPathOnce(path));
        done += 1;
        if (onProgress) onProgress(done, total, path);
      }
    }
    await Promise.all(Array.from({ length: Math.min(6, total) }, worker));

    for (const [key, def] of entries) {
      const res = pathResults.get(def.path);
      if (!res || !res.ok || !res.gltf?.scene) {
        failedKeys.push({ key, path: def.path });
        if (!failedPaths.has(def.path)) {
          failedPaths.add(def.path);
          if (logger) logger.warn('ASSET_FAIL', `Failed to load ${key} (${def.path})`, { key, path: def.path });
        }
        continue;
      }

      if (def.kind === 'house_roof') {
        loadedByKey.set(key, { key, def, rawScene: res.gltf.scene, isHouseRoof: true });
      } else if (def.kind && def.kind.startsWith('modular_')) {
        const mod = normalizeModularPiece(res.gltf.scene, def, { tileSizeM, wallHeightM, wallThicknessM });
        const full = extractInstancedParts(mod.root, { excludeGlass: false });
        const noGlass = def.kind === 'modular_window' ? extractInstancedParts(mod.root, { excludeGlass: true }) : null;
        loadedByKey.set(key, {
          key, def, normalized: mod.root, localBox: mod.localBox, cornerQuad: mod.cornerQuad,
          measured: mod.measured, parts: full.parts, partsNoGlass: noGlass?.parts || null, hasGlassSubmesh: full.hasGlass,
        });
      } else if (def.skinned) {
        const prototype = cloneSkinned(res.gltf.scene);
        prototype.traverse((c) => { if (c.isMesh) c.material = tuneMaterialForMobile(c.material); });
        const norm = autoScale.normalizeModel(prototype, { sizeId: def.sizeId, assetKey: key, name: `proto_${key}` });
        norm.root.updateMatrixWorld(true);
        loadedByKey.set(key, {
          key, def, normalized: norm.root, localBox: new THREE.Box3().setFromObject(norm.root),
          measured: norm.measured, spec: norm.spec, check: norm.check, skinned: true, parts: null,
        });
      } else {
        const prototype = res.gltf.scene.clone(true);
        const fitBox = def.kind === 'furniture' || Boolean(def.fitBox);
        const norm = autoScale.normalizeModel(prototype, { sizeId: def.sizeId, assetKey: key, name: `proto_${key}`, fitBox });
        norm.root.updateMatrixWorld(true);
        const localBox = new THREE.Box3().setFromObject(norm.root);
        const trunkLocalBox = def.kind === 'tree' ? computeTreeTrunkLocalBox(norm.root, norm.measured.height) : null;
        const { parts } = extractInstancedParts(norm.root);
        loadedByKey.set(key, {
          key, def, normalized: norm.root, localBox, trunkLocalBox,
          measured: norm.measured, spec: norm.spec, check: norm.check, skinned: false, parts,
        });
      }
    }

    if (logger) {
      logger.info('ASSETS', `Loaded ${loadedByKey.size}/${entries.length} manifest assets (${failedKeys.length} ASSET_FAIL)`);
    }
    return { loaded: loadedByKey.size, total: entries.length, failed: [...failedKeys] };
  }

  // Fit Kenney suburban house model to footprint (WC-12D) and clip everything BELOW wallHeightM
  function createClippedHouseRoof(key, { widthM, depthM, facing, clipY, name }) {
    const entry = loadedByKey.get(key);
    if (!entry || !entry.rawScene) return null;

    const rawClone = entry.rawScene.clone(true);
    let rotY = 0;
    if (facing === 'N') rotY = Math.PI;
    else if (facing === 'E') rotY = Math.PI * 0.5;
    else if (facing === 'W') rotY = -Math.PI * 0.5;
    rawClone.rotation.y = rotY;

    const norm = autoScale.normalizeModel(rawClone, {
      sizeId: 'house',
      assetKey: key,
      name: name || key,
      footprintM: { w: widthM, d: depthM },
    });

    // Ensure roof portion extends visibly above clipY (wallHeightM)
    const measuredH = norm.measured.height;
    const minTotalH = clipY + 1.8;
    if (measuredH < minTotalH && measuredH > 0.1) {
      norm.root.scale.y = minTotalH / measuredH;
    }

    const clipPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -clipY);
    norm.root.traverse((c) => {
      if (c.isMesh) {
        c.material = tuneMaterialForMobile(c.material, {
          clippingPlanes: [clipPlane],
          clipShadows: true,
          side: THREE.DoubleSide,
        });
      }
    });

    return { root: norm.root, clipPlane };
  }

  function computeInstanceBox(key, tr, { trunkOnly = false } = {}) {
    const entry = loadedByKey.get(key);
    if (!entry) return null;
    const srcBox = trunkOnly && entry.trunkLocalBox ? entry.trunkLocalBox : entry.localBox;
    if (!srcBox) return null;
    const dummy = new THREE.Object3D();
    dummy.position.set(tr.x, tr.y || 0, tr.z);
    dummy.rotation.set(0, tr.rotY || 0, 0);
    dummy.scale.set(tr.sx ?? 1, tr.sy ?? 1, tr.sz ?? 1);
    dummy.updateMatrix();
    const box = srcBox.clone().applyMatrix4(dummy.matrix);
    return { minX: box.min.x, maxX: box.max.x, minY: box.min.y, maxY: box.max.y, minZ: box.min.z, maxZ: box.max.z };
  }

  function addInstancedAsset(parent, key, instances, disposables, { noGlass = false } = {}) {
    const entry = loadedByKey.get(key);
    const parts = noGlass && entry?.partsNoGlass ? entry.partsNoGlass : entry?.parts;
    if (!parts || !parts.length || !instances.length) return false;

    const dummy = new THREE.Object3D();
    const finalMatrix = new THREE.Matrix4();

    for (const part of parts) {
      const inst = new THREE.InstancedMesh(part.geometry, part.material, instances.length);
      for (let i = 0; i < instances.length; i += 1) {
        const it = instances[i];
        dummy.position.set(it.x, it.y || 0, it.z);
        dummy.rotation.set(0, it.rotY || 0, 0);
        dummy.scale.set(it.sx ?? 1, it.sy ?? 1, it.sz ?? 1);
        dummy.updateMatrix();
        finalMatrix.multiplyMatrices(dummy.matrix, part.localMatrix);
        inst.setMatrixAt(i, finalMatrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      parent.add(inst);
      disposables.push(part.material);
    }
    return true;
  }

  return {
    loadAll,
    getEntry: (key) => loadedByKey.get(key) || null,
    has: (key) => loadedByKey.has(key),
    cloneInstance: (key) => {
      const e = loadedByKey.get(key);
      if (!e || !e.normalized) return null;
      return e.skinned ? cloneSkinned(e.normalized) : e.normalized.clone(true);
    },
    createClippedHouseRoof,
    computeInstanceBox,
    addInstancedAsset,
    getFailures: () => [...failedKeys],
    getStats: () => ({
      loaded: loadedByKey.size,
      total: Object.keys(ASSET_MANIFEST).length,
      failedCount: failedKeys.length,
    }),
  };
}
