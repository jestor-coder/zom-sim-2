// === GLTF_CACHE ===
// Loads each manifest GLB/glTF ONCE via GLTFLoader, normalizes via autoScale,
// extracts baked sub-meshes for GPU InstancedMesh rendering, clones skinned models
// via SkeletonUtils.clone, and logs ASSET_FAIL on missing files without crashing.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { ASSET_MANIFEST } from './manifest.js';

function tuneMaterialForMobile(mat) {
  if (!mat) return mat;
  if (Array.isArray(mat)) return mat.map(tuneMaterialForMobile);
  const m = mat.clone();
  if (typeof m.metalness === 'number') m.metalness = Math.min(m.metalness, 0.15);
  if (typeof m.roughness === 'number') m.roughness = Math.max(m.roughness, 0.65);
  m.needsUpdate = true;
  return m;
}

function extractInstancedParts(normalizedRoot) {
  normalizedRoot.updateMatrixWorld(true);
  const parts = [];
  const rootInv = new THREE.Matrix4().copy(normalizedRoot.matrixWorld).invert();

  normalizedRoot.traverse((child) => {
    if (!child.isMesh || !child.geometry) return;
    const localMatrix = new THREE.Matrix4().multiplyMatrices(rootInv, child.matrixWorld);
    parts.push({
      geometry: child.geometry,
      material: tuneMaterialForMobile(child.material),
      localMatrix,
    });
  });
  return parts;
}

export function createGltfCache(autoScale, logger = null) {
  const loader = new GLTFLoader();
  const rawByPath = new Map();
  const loadedByKey = new Map();
  const failedKeys = [];
  const failedPaths = new Set();

  function loadPathOnce(path) {
    if (rawByPath.has(path)) return rawByPath.get(path);
    const promise = new Promise((resolve) => {
      loader.load(
        path,
        (gltf) => resolve({ ok: true, gltf }),
        undefined,
        (err) => resolve({ ok: false, error: err })
      );
    });
    rawByPath.set(path, promise);
    return promise;
  }

  // === LOAD_ALL ===
  async function loadAll(onProgress = null) {
    const entries = Object.entries(ASSET_MANIFEST);
    const uniquePaths = [...new Set(entries.map(([, def]) => def.path))];
    let done = 0;
    const total = uniquePaths.length;

    const pathResults = new Map();
    const concurrency = 6;
    let cursor = 0;

    async function worker() {
      while (cursor < uniquePaths.length) {
        const path = uniquePaths[cursor];
        cursor += 1;
        const res = await loadPathOnce(path);
        pathResults.set(path, res);
        done += 1;
        if (onProgress) onProgress(done, total, path);
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, total) }, worker));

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

      if (def.kind === 'building') {
        // Buildings scale per-footprint when instantiated, so keep raw scene reference
        loadedByKey.set(key, {
          key,
          def,
          rawScene: res.gltf.scene,
          isBuilding: true,
        });
      } else if (def.skinned) {
        const prototype = cloneSkinned(res.gltf.scene);
        prototype.traverse((c) => {
          if (c.isMesh) c.material = tuneMaterialForMobile(c.material);
        });
        const norm = autoScale.normalizeModel(prototype, {
          sizeId: def.sizeId,
          assetKey: key,
          name: `proto_${key}`,
        });
        loadedByKey.set(key, {
          key,
          def,
          normalized: norm.root,
          measured: norm.measured,
          spec: norm.spec,
          check: norm.check,
          skinned: true,
          parts: null,
        });
      } else {
        const prototype = res.gltf.scene.clone(true);
        const norm = autoScale.normalizeModel(prototype, {
          sizeId: def.sizeId,
          assetKey: key,
          name: `proto_${key}`,
        });
        const parts = extractInstancedParts(norm.root);
        loadedByKey.set(key, {
          key,
          def,
          normalized: norm.root,
          measured: norm.measured,
          spec: norm.spec,
          check: norm.check,
          skinned: false,
          parts,
        });
      }
    }

    if (logger) {
      logger.info(
        'ASSETS',
        `Loaded ${loadedByKey.size}/${entries.length} manifest assets (${failedKeys.length} ASSET_FAIL)`
      );
    }

    return {
      loaded: loadedByKey.size,
      total: entries.length,
      failed: [...failedKeys],
    };
  }

  function getEntry(key) {
    return loadedByKey.get(key) || null;
  }

  function has(key) {
    return loadedByKey.has(key);
  }

  function cloneInstance(key) {
    const entry = loadedByKey.get(key);
    if (!entry || !entry.normalized) return null;
    if (entry.skinned) return cloneSkinned(entry.normalized);
    return entry.normalized.clone(true);
  }

  // Fit a building exterior GLB cleanly inside (widthM, depthM, maxHeightM) using autoScale
  function createBuildingInstance(key, { sizeId, widthM, depthM, floors, facing, name }) {
    const entry = loadedByKey.get(key);
    if (!entry || !entry.rawScene) return null;

    const rawClone = entry.rawScene.clone(true);
    rawClone.traverse((c) => {
      if (c.isMesh) c.material = tuneMaterialForMobile(c.material);
    });

    // Align longest horizontal side with building footprint aspect when appropriate
    const rawBox = new THREE.Box3().setFromObject(rawClone);
    const rawSize = new THREE.Vector3();
    rawBox.getSize(rawSize);
    const rawLongX = rawSize.x >= rawSize.z;
    const fpLongX = widthM >= depthM;

    let rotY = 0;
    if (facing === 'N') rotY = Math.PI;
    else if (facing === 'E') rotY = Math.PI * 0.5;
    else if (facing === 'W') rotY = -Math.PI * 0.5;
    const rotIsQuarter = facing === 'E' || facing === 'W';
    const afterRotLongX = rotIsQuarter ? !rawLongX : rawLongX;
    if (Math.abs(widthM - depthM) > 1.5 && Math.abs(rawSize.x - rawSize.z) > 0.15 && afterRotLongX !== fpLongX) {
      rotY += Math.PI * 0.5;
    }

    rawClone.rotation.y = rotY;
    const norm = autoScale.normalizeModel(rawClone, {
      sizeId,
      assetKey: key,
      name: name || key,
      floors,
      footprintM: { w: widthM * 0.96, d: depthM * 0.96 },
    });
    return norm;
  }

  // Render an array of world transforms as GPU InstancedMeshes for a loaded GLB prototype
  function addInstancedAsset(parent, key, instances, disposables) {
    const entry = loadedByKey.get(key);
    if (!entry || !entry.parts || !entry.parts.length || !instances.length) return false;

    const dummy = new THREE.Object3D();
    const finalMatrix = new THREE.Matrix4();

    for (const part of entry.parts) {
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
    getEntry,
    has,
    cloneInstance,
    createBuildingInstance,
    addInstancedAsset,
    getFailures: () => [...failedKeys],
    getStats: () => ({
      loaded: loadedByKey.size,
      total: Object.keys(ASSET_MANIFEST).length,
      failedCount: failedKeys.length,
    }),
  };
}
