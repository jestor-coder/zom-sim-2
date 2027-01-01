// === GLTF_CACHE ===
// Loads manifest GLBs/glTFs once, normalizes via autoScale (plus exact modular piece
// normalization and trunk-only tree bounds), bakes instanced parts, supports per-building
// material color tinting (multiply tint on Kenney colormap), clones skinned rigs via
// SkeletonUtils.clone returning { object, clips } with shared clips, and logs ASSET_FAIL.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { ASSET_MANIFEST } from './manifest.js';
import { detectWallHole } from './wallHoleDetect.js';
import { applyPlanarWallUVs } from '../render/proceduralTextures.js';

function tuneMaterialForMobile(mat, tintHex = null) {
  if (!mat) return mat;
  if (Array.isArray(mat)) return mat.map((m) => tuneMaterialForMobile(m, tintHex));
  const m = mat.clone();
  if (typeof m.metalness === 'number') m.metalness = Math.min(m.metalness, 0.15);
  if (typeof m.roughness === 'number') m.roughness = Math.max(m.roughness, 0.65);
  if (tintHex && m.color) {
    m.color.set(tintHex);
  }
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

function layCarDoorFlat(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const sz = new THREE.Vector3();
  box.getSize(sz);
  if (sz.y <= Math.min(sz.x, sz.z) * 1.35) return root; // already flat
  const thinIsX = sz.x <= sz.z;
  // Detect which side along the thin axis carries the painted orange/red exterior normals
  const nrm = new THREE.Vector3(), nMat = new THREE.Matrix3();
  let paintBias = 0;
  root.traverse((c) => {
    if (!c.isMesh || !c.geometry?.attributes?.normal) return;
    const m = Array.isArray(c.material) ? c.material[0] : c.material;
    const col = m?.color;
    const weight = (col && col.r > col.b * 1.25 && col.r > 0.35) ? 4.0 : 0.25;
    nMat.getNormalMatrix(c.matrixWorld);
    const na = c.geometry.attributes.normal;
    for (let i = 0; i < na.count; i += 1) {
      nrm.fromBufferAttribute(na, i).applyMatrix3(nMat).normalize();
      paintBias += (thinIsX ? nrm.x : nrm.z) * weight;
    }
  });
  const wrap = new THREE.Group();
  wrap.add(root);
  // Rotate thin axis to +Y so the painted orange exterior side faces UP
  if (thinIsX) wrap.rotation.z = paintBias >= 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
  else wrap.rotation.x = paintBias >= 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
  const out = new THREE.Group();
  out.add(wrap);
  out.updateMatrixWorld(true);
  const flatBox = new THREE.Box3().setFromObject(out);
  const ctr = new THREE.Vector3(); flatBox.getCenter(ctr);
  wrap.position.x -= ctr.x; wrap.position.z -= ctr.z; wrap.position.y += (0.025 - flatBox.min.y);
  out.updateMatrixWorld(true);
  return out;
}

function mergeBakedGeometries(entries, withVertexColors = false) {
  let totalVerts = 0;
  let hasUv = true;
  const prepared = [];

  for (const e of entries) {
    const src = e.geometry.index ? e.geometry.toNonIndexed() : e.geometry.clone();
    src.applyMatrix4(e.localMatrix);
    if (!src.attributes.normal) src.computeVertexNormals();
    const pos = src.attributes.position;
    if (!pos || pos.count === 0) { src.dispose(); continue; }
    if (!src.attributes.uv) hasUv = false;
    prepared.push({ geo: src, color: e.color, count: pos.count });
    totalVerts += pos.count;
  }
  if (!prepared.length) return null;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = hasUv ? new Float32Array(totalVerts * 2) : null;
  const colors = withVertexColors ? new Float32Array(totalVerts * 3) : null;

  let vOff = 0;
  for (const p of prepared) {
    const posAttr = p.geo.attributes.position;
    const nrmAttr = p.geo.attributes.normal;
    const uvAttr = uvs ? p.geo.attributes.uv : null;
    for (let i = 0; i < p.count; i += 1) {
      const i3 = (vOff + i) * 3;
      positions[i3] = posAttr.getX(i);
      positions[i3 + 1] = posAttr.getY(i);
      positions[i3 + 2] = posAttr.getZ(i);
      normals[i3] = nrmAttr.getX(i);
      normals[i3 + 1] = nrmAttr.getY(i);
      normals[i3 + 2] = nrmAttr.getZ(i);
      if (uvs && uvAttr) {
        const i2 = (vOff + i) * 2;
        uvs[i2] = uvAttr.getX(i);
        uvs[i2 + 1] = uvAttr.getY(i);
      }
      if (colors) {
        colors[i3] = p.color.r;
        colors[i3 + 1] = p.color.g;
        colors[i3 + 2] = p.color.b;
      }
    }
    vOff += p.count;
    p.geo.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  if (uvs) out.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (colors) out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}

const IDENTITY_MAT4 = new THREE.Matrix4();

function extractInstancedParts(normalizedRoot, { excludeGlass = false, planarWallUVs = false, mergeFlatColors = false } = {}) {
  normalizedRoot.updateMatrixWorld(true);
  const rawParts = [];
  const rootInv = new THREE.Matrix4().copy(normalizedRoot.matrixWorld).invert();
  let hasGlass = false;

  normalizedRoot.traverse((child) => {
    if (!child.isMesh || !child.geometry) return;
    const glass = isGlassMesh(child);
    if (glass) hasGlass = true;
    if (excludeGlass && glass) return;
    const localMatrix = new THREE.Matrix4().multiplyMatrices(rootInv, child.matrixWorld);
    const geo = (planarWallUVs && !glass) ? applyPlanarWallUVs(child.geometry, localMatrix, 2.0, 3.0) : child.geometry;
    rawParts.push({ geometry: geo, material: tuneMaterialForMobile(child.material), localMatrix, isGlass: glass });
  });

  if (rawParts.length <= 1) return { parts: rawParts, hasGlass };

  // L3.20.36: merge compatible submeshes into single geometries with baked localMatrix
  const flatOpaque = [];
  const exactBuckets = new Map();
  const passthrough = [];

  for (const p of rawParts) {
    const m = Array.isArray(p.material) ? null : p.material;
    if (!m || !p.geometry?.attributes?.position || p.localMatrix.determinant() < 0) { passthrough.push(p); continue; }
    const isFlatOpaque = mergeFlatColors && !p.isGlass && !m.transparent && !m.map &&
      !m.normalMap && !m.roughnessMap && !m.metalnessMap && !m.emissiveMap &&
      m.side === THREE.FrontSide && !p.geometry.attributes.color;
    if (isFlatOpaque) {
      flatOpaque.push({ geometry: p.geometry, localMatrix: p.localMatrix, color: m.color ? m.color.clone() : new THREE.Color(1, 1, 1), mat: m });
      continue;
    }
    const sig = [
      p.isGlass ? 1 : 0, m.type, m.color ? m.color.getHex() : -1,
      m.map?.uuid || '', m.normalMap?.uuid || '', m.roughnessMap?.uuid || '',
      m.transparent ? 1 : 0, Math.round((m.opacity ?? 1) * 100), m.side ?? 0,
      p.geometry.attributes.color ? 1 : 0,
    ].join('|');
    let bucket = exactBuckets.get(sig);
    if (!bucket) { bucket = { mat: m, isGlass: p.isGlass, items: [] }; exactBuckets.set(sig, bucket); }
    bucket.items.push(p);
  }

  const parts = [...passthrough];
  if (flatOpaque.length > 1) {
    const mergedGeo = mergeBakedGeometries(flatOpaque, true);
    if (mergedGeo) {
      const baseMat = flatOpaque[0].mat.clone();
      baseMat.color.set('#ffffff');
      baseMat.vertexColors = true;
      baseMat.needsUpdate = true;
      parts.push({ geometry: mergedGeo, material: baseMat, localMatrix: IDENTITY_MAT4, isGlass: false });
    }
  } else if (flatOpaque.length === 1) {
    parts.push({ geometry: flatOpaque[0].geometry, material: flatOpaque[0].mat, localMatrix: flatOpaque[0].localMatrix, isGlass: false });
  }

  for (const bucket of exactBuckets.values()) {
    if (bucket.items.length === 1) {
      parts.push(bucket.items[0]);
    } else {
      const mergedGeo = mergeBakedGeometries(bucket.items.map((it) => ({
        geometry: it.geometry,
        localMatrix: it.localMatrix,
        color: bucket.mat.color || new THREE.Color(1, 1, 1),
      })), false);
      if (mergedGeo) {
        parts.push({ geometry: mergedGeo, material: bucket.mat, localMatrix: IDENTITY_MAT4, isGlass: bucket.isGlass });
      }
    }
  }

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
    clone.rotation.y = Math.PI * 0.5;
    pivot.updateMatrixWorld(true);
    rawBox.setFromObject(pivot);
    rawBox.getSize(rawSize);
  }

  let targetX = tileSizeM;
  let targetY = wallHeightM;
  let targetZ = wallThicknessM;
  if (def.kind === 'modular_floor') {
    targetX = tileSizeM; targetY = 0.08; targetZ = tileSizeM;
  } else if (def.kind === 'modular_corner') {
    targetX = tileSizeM; targetY = wallHeightM; targetZ = tileSizeM;
  } else if (def.kind === 'modular_door') {
    targetX = tileSizeM * 0.72; targetY = wallHeightM * 0.78; targetZ = wallThicknessM * 0.9;
  }

  pivot.scale.set(
    targetX / Math.max(rawSize.x, 1e-5),
    targetY / Math.max(rawSize.y, 1e-5),
    targetZ / Math.max(rawSize.z, 1e-5)
  );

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

  const holeBounds = (def.kind === 'modular_window' || def.kind === 'modular_doorway')
    ? detectWallHole(root, def.kind, { tileSizeM, wallHeightM, isGlassFn: isGlassMesh })
    : null;
  const localBox = new THREE.Box3().setFromObject(root);
  const measuredSize = new THREE.Vector3();
  localBox.getSize(measuredSize);
  return {
    root, localBox, cornerQuad, holeBounds,
    measured: { width: measuredSize.x, height: measuredSize.y, depth: measuredSize.z, length: Math.max(measuredSize.x, measuredSize.z) },
  };
}

export function createGltfCache(autoScale, config, logger = null) {
  const loader = new GLTFLoader();
  const rawByPath = new Map();
  const loadedByKey = new Map();
  const failedKeys = [];
  const failedPaths = new Set();
  let activeManifestTotal = Object.keys(ASSET_MANIFEST).length;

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

  async function loadAll(onProgress = null, { skipClutter = false } = {}) {
    const entries = Object.entries(ASSET_MANIFEST).filter(([, def]) => !(skipClutter && def.clutterOnly));
    activeManifestTotal = entries.length;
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

      if (def.kind && def.kind.startsWith('modular_')) {
        const mod = normalizeModularPiece(res.gltf.scene, def, { tileSizeM, wallHeightM, wallThicknessM });
        const isWallMod = def.kind === 'modular_wall' || def.kind === 'modular_corner' || def.kind === 'modular_doorway' || def.kind === 'modular_window';
        const full = extractInstancedParts(mod.root, { excludeGlass: false, planarWallUVs: isWallMod });
        const noGlass = def.kind === 'modular_window' ? extractInstancedParts(mod.root, { excludeGlass: true, planarWallUVs: true }) : null;
        loadedByKey.set(key, {
          key, def, normalized: mod.root, localBox: mod.localBox, cornerQuad: mod.cornerQuad, holeBounds: mod.holeBounds,
          measured: mod.measured, parts: full.parts, partsNoGlass: noGlass?.parts || null, hasGlassSubmesh: full.hasGlass,
        });
      } else if (def.skinned) {
        const prototype = cloneSkinned(res.gltf.scene);
        prototype.traverse((c) => { if (c.isMesh) c.material = tuneMaterialForMobile(c.material); });
        const norm = autoScale.normalizeModel(prototype, { sizeId: def.sizeId, assetKey: key, name: `proto_${key}` });
        norm.root.updateMatrixWorld(true);
        const clips = Array.isArray(res.gltf.animations) ? res.gltf.animations : [];
        loadedByKey.set(key, {
          key, def, normalized: norm.root, clips,
          localBox: new THREE.Box3().setFromObject(norm.root),
          measured: norm.measured, spec: norm.spec, check: norm.check, skinned: true, parts: null,
        });
      } else {
        const prototype = res.gltf.scene.clone(true);
        const fitBox = def.kind === 'furniture' || Boolean(def.fitBox);
        const norm = autoScale.normalizeModel(prototype, { sizeId: def.sizeId, assetKey: key, name: `proto_${key}`, fitBox });
        const finalRoot = key === 'clut_car_door' ? layCarDoorFlat(norm.root) : norm.root;
        finalRoot.updateMatrixWorld(true);
        const localBox = new THREE.Box3().setFromObject(finalRoot);
        const trunkLocalBox = def.kind === 'tree' ? computeTreeTrunkLocalBox(finalRoot, norm.measured.height) : null;
        const { parts } = extractInstancedParts(finalRoot, { mergeFlatColors: !key.startsWith('veh_') && key !== 'fence_segment' });
        loadedByKey.set(key, {
          key, def, normalized: finalRoot, localBox, trunkLocalBox,
          measured: norm.measured, spec: norm.spec, check: norm.check, skinned: false, parts,
        });
      }
    }

    rawByPath.clear();
    if (logger) {
      logger.info('ASSETS', `Loaded ${loadedByKey.size}/${entries.length} manifest assets (${failedKeys.length} ASSET_FAIL)`);
    }
    return { loaded: loadedByKey.size, total: entries.length, failed: [...failedKeys] };
  }

  function computeInstanceBox(key, tr, { trunkOnly = false } = {}) {
    const entry = loadedByKey.get(key);
    if (!entry) return null;
    const srcBox = trunkOnly && entry.trunkLocalBox ? entry.trunkLocalBox : entry.localBox;
    if (!srcBox) return null;
    const dummy = new THREE.Object3D();
    dummy.position.set(tr.x, tr.y || 0, tr.z);
    dummy.rotation.set(tr.rotX || 0, tr.rotY || 0, tr.rotZ || 0);
    dummy.scale.set(tr.sx ?? 1, tr.sy ?? 1, tr.sz ?? 1);
    dummy.updateMatrix();
    const box = srcBox.clone().applyMatrix4(dummy.matrix);
    return { minX: box.min.x, maxX: box.max.x, minY: box.min.y, maxY: box.max.y, minZ: box.min.z, maxZ: box.max.z };
  }

  function addInstancedAsset(parent, key, instances, disposables, {
    noGlass = false, tintHex = null, useInstanceColor = false, map = null, bumpMap = null, bumpScale = 0.04,
    polygonOffset = false, polygonOffsetFactor = 1, polygonOffsetUnits = 1,
    depthWrite = true, doubleSide = false, castShadow = true, outMeshes = null,
  } = {}) {
    const entry = loadedByKey.get(key);
    const parts = noGlass && entry?.partsNoGlass ? entry.partsNoGlass : entry?.parts;
    if (!parts || !parts.length || !instances.length) return false;

    const dummy = new THREE.Object3D();
    const finalMatrix = new THREE.Matrix4();
    const tmpColor = new THREE.Color();

    let meshCount = 0;
    for (const part of parts) {
      const applyTex = Boolean((map || bumpMap) && !part.isGlass);
      const wantInstCol = Boolean(useInstanceColor && !part.isGlass);
      const effectiveTint = wantInstCol ? '#ffffff' : (tintHex && !part.isGlass ? tintHex : null);
      const needCloneMat = Boolean(effectiveTint) || applyTex || polygonOffset || depthWrite === false || doubleSide;
      const mat = needCloneMat ? tuneMaterialForMobile(part.material, effectiveTint) : part.material;
      const mats = mat ? (Array.isArray(mat) ? mat : [mat]) : [];
      for (const m of mats) {
        if (applyTex) { if (map) m.map = map; if (bumpMap) { m.bumpMap = bumpMap; m.bumpScale = bumpScale; } if (typeof m.roughness === 'number') m.roughness = 0.88; if (typeof m.metalness === 'number') m.metalness = 0.02; m.needsUpdate = true; }
        if (polygonOffset) { m.polygonOffset = true; m.polygonOffsetFactor = polygonOffsetFactor; m.polygonOffsetUnits = polygonOffsetUnits; }
        if (depthWrite === false) m.depthWrite = false;
        if (doubleSide) m.side = THREE.DoubleSide;
      }
      const inst = new THREE.InstancedMesh(part.geometry, mat, instances.length);
      inst.userData.sharedGeo = true;
      inst.userData.sharedMat = !needCloneMat;
      inst.castShadow = castShadow && !part.isGlass;
      inst.receiveShadow = true;
      const hasLocal = part.localMatrix && part.localMatrix !== IDENTITY_MAT4;
      for (let i = 0; i < instances.length; i += 1) {
        const it = instances[i];
        dummy.position.set(it.x, it.y || 0, it.z);
        dummy.rotation.set(it.rotX || 0, it.rotY || 0, it.rotZ || 0);
        dummy.scale.set(it.sx ?? 1, it.sy ?? 1, it.sz ?? 1);
        dummy.updateMatrix();
        if (hasLocal) {
          finalMatrix.multiplyMatrices(dummy.matrix, part.localMatrix);
          inst.setMatrixAt(i, finalMatrix);
        } else {
          inst.setMatrixAt(i, dummy.matrix);
        }
        if (wantInstCol) {
          inst.setColorAt(i, tmpColor.set(it.color || '#ffffff'));
        }
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      if (typeof inst.computeBoundingSphere === 'function') inst.computeBoundingSphere();
      parent.add(inst);
      if (Array.isArray(outMeshes)) outMeshes.push(inst);
      if (needCloneMat) disposables.push(mat);
      meshCount += 1;
    }
    return meshCount;
  }

  return {
    loadAll,
    getEntry: (key) => loadedByKey.get(key) || null,
    has: (key) => loadedByKey.has(key),
    cloneInstance: (key) => {
      const e = loadedByKey.get(key);
      if (!e || !e.normalized) return null;
      if (e.skinned) {
        return { object: cloneSkinned(e.normalized), clips: e.clips || [] };
      }
      return e.normalized.clone(true);
    },
    computeInstanceBox,
    addInstancedAsset,
    getFailures: () => [...failedKeys],
    getStats: () => ({
      loaded: loadedByKey.size,
      total: activeManifestTotal,
      failedCount: failedKeys.length,
    }),
  };
}

