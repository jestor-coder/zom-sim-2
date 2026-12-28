// === MAP_RENDERER ===
// Renders terrain, modular buildings + clipped house roofs + 30 m furniture culling,
// batches exterior instanced GLBs, syncs exact rendered mesh bounds into collision
// (trunk-only for trees), and live-rebuilds buildings when breakables mutate.

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';
import { pickVehicleAssetKey } from '../assets/manifest.js';
import { buildAllBuildings, alignRotationForBounds } from './buildingRenderer.js';
import { createFenceRenderer } from './fenceRenderer.js';
import { lampRotYTowardRoad } from '../world/lampMoodLogic.js';
import { buildRichTerrainTexture } from './proceduralTextures.js';

function addInstanced(parent, geo, items, colorHex, disposables) {
  if (!items.length) { geo.dispose(); return null; }
  const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colorHex) });
  const mesh = new THREE.InstancedMesh(geo, mat, items.length);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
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
export function createMapRenderer(scene, world, config, rng, gltfCache = null, events = null) {
  const info = world.getMapInfo();
  const { tileSizeM, worldSizeM } = info;
  const colors = config.mapColors;
  const targets = config.scale.targets;
  const baseCullDistM = Number(config.render?.furnitureCullDistanceM) || 30;
  const lowCullDistM = Math.min(baseCullDistM, 18);
  let cullDistM = config.graphics?.defaultQuality === 'low' ? lowCullDistM : baseCullDistM;
  const disposables = [];

  const root = new THREE.Group();
  root.name = `map_${info.id}`;
  scene.add(root);

  const terrainTex = buildRichTerrainTexture(world, colors);
  const groundGeo = new THREE.PlaneGeometry(worldSizeM, worldSizeM);
  // === GROUND_FLICKER_FIX: lower ground plane below y=0 & enable polygonOffset ===
  const groundMat = new THREE.MeshLambertMaterial({
    map: terrainTex,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.receiveShadow = true;
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.position.set(worldSizeM * 0.5, -0.02, worldSizeM * 0.5);
  root.add(groundMesh);
  disposables.push(terrainTex, groundGeo, groundMat);

  const {
    records: buildingRecords,
    rebuildBuildingDynamic,
    renderedWalls,
    renderedWindows,
    renderedDoors,
    renderedBuildings,
    renderedBlockers,
    renderedOpeningFrames,
  } = buildAllBuildings(root, world, config, gltfCache, disposables);

  const instByAsset = new Map();
  const pushAsset = (key, tr) => { if (!instByAsset.has(key)) instByAsset.set(key, []); instByAsset.get(key).push(tr); };
  const recordFallbackBlocker = (obj, sx, sy, sz, y0 = 0) => {
    renderedBlockers.push({
      id: obj.id, kind: obj.kind,
      minX: obj.pose.x - sx * 0.5, maxX: obj.pose.x + sx * 0.5,
      minY: y0, maxY: y0 + sy,
      minZ: obj.pose.z - sz * 0.5, maxZ: obj.pose.z + sz * 0.5,
    });
  };
  const recordGlbBlocker = (obj, aKey, tr, opts = {}) => { const box = gltfCache.computeInstanceBox(aKey, tr, opts); if (box) renderedBlockers.push({ id: obj.id, kind: obj.kind, ...box }); };

  const fbWalls = []; const fbGates = [];
  const treeEntries = [];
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
        const tr = { x: obj.pose.x, y: 0, z: obj.pose.z, rotY };
        pushAsset('army_wall', tr);
        recordGlbBlocker(obj, 'army_wall', tr);
      } else {
        const sx = b?.sizeX ?? tileSizeM; const sz = b?.sizeZ ?? tileSizeM;
        fbWalls.push({ x: obj.pose.x, y: h * 0.5, z: obj.pose.z, sx, sy: h, sz });
        recordFallbackBlocker(obj, sx, h, sz, 0);
      }
    } else if (obj.kind === 'army_gate') {
      if (gltfCache?.has('army_gate')) pushAsset('army_gate', { x: obj.pose.x, y: 0, z: obj.pose.z, rotY: 0 });
      else fbGates.push({ x: obj.pose.x, y: 0.08, z: obj.pose.z, sx: tileSizeM * 0.9, sy: 0.16, sz: 0.5 });
    } else if (obj.kind === 'water_source' && obj.sizeId === 'well') {
      if (gltfCache?.has('well')) {
        const tr = { x: obj.pose.x, y: 0, z: obj.pose.z, rotY: 0 };
        pushAsset('well', tr);
        recordGlbBlocker(obj, 'well', tr);
      } else {
        const sx = b?.sizeX ?? 1.6; const sz = b?.sizeZ ?? 1.6;
        fbWells.push({ x: obj.pose.x, y: 0.5, z: obj.pose.z, sx, sy: 1.0, sz });
        fbWellRoofs.push({ x: obj.pose.x, y: 1.85, z: obj.pose.z, sx: sx + 0.2, sy: 0.3, sz: sz + 0.2 });
        recordFallbackBlocker(obj, sx, 2.0, sz, 0);
      }
    } else if (obj.kind === 'water_source' && obj.sizeId === 'water_filter') {
      if (gltfCache?.has('water_filter')) {
        const rotY = alignRotationForBounds(gltfCache.getEntry('water_filter'), obj.facing, b?.sizeX ?? 1.2, b?.sizeZ ?? 0.9);
        const tr = { x: obj.pose.x, y: 0.082, z: obj.pose.z, rotY };
        pushAsset('water_filter', tr);
        recordGlbBlocker(obj, 'water_filter', tr);
      } else {
        const sx = b?.sizeX ?? 1.2; const sy = b?.sizeY ?? 1.4; const sz = b?.sizeZ ?? 0.9;
        fbFilters.push({ x: obj.pose.x, y: 0.082 + sy * 0.5, z: obj.pose.z, sx, sy, sz });
        recordFallbackBlocker(obj, sx, sy, sz, 0.08);
      }
    } else if (obj.kind === 'tree') {
      const sid = (obj.sizeId === 'tree_small' || obj.sizeId === 'tree_medium' || obj.sizeId === 'tree_large') ? obj.sizeId : 'tree_medium';
      const tSpec = targets[sid] || { height: 10, heightRange: [9, 12] };
      const h = (tSpec.heightRange && treeRng) ? treeRng.range(tSpec.heightRange[0], tSpec.heightRange[1]) : (tSpec.height ?? 10);
      const isJungle = obj.tags.includes(TAGS.JUNGLE_TREE);
      const aKey = isJungle && gltfCache?.has('tree_jungle') ? 'tree_jungle' : sid;
      if (gltfCache?.has(aKey)) {
        const baseH = gltfCache.getEntry(aKey)?.measured?.height || tSpec.height || 10;
        const s = h / baseH;
        const tr = { x: obj.pose.x, y: 0, z: obj.pose.z, rotY: treeRng ? treeRng.range(0, Math.PI * 2) : 0, sx: s, sy: s, sz: s };
        if (isJungle) pushAsset(aKey, tr); else treeEntries.push({ id: obj.id, x: obj.pose.x, z: obj.pose.z, aKey, sid, tr });
        recordGlbBlocker(obj, aKey, tr, { trunkOnly: true });
      } else {
        const trunkH = h * 0.34; const canopyH = h * 0.66; const dia = Math.min(tileSizeM * 1.15, h * 0.32);
        treeEntries.push({ id: obj.id, x: obj.pose.x, z: obj.pose.z, aKey: null, sid, trunkH, canopyH, dia });
        recordFallbackBlocker(obj, 0.42, trunkH, 0.42, 0);
      }
    } else if (obj.kind === 'bush') {
      const aKey = (obj.tx + obj.tz) % 2 === 0 ? 'bush' : 'bush_large';
      if (gltfCache?.has(aKey)) pushAsset(aKey, { x: obj.pose.x, y: 0, z: obj.pose.z, rotY: ((obj.tx * 13 + obj.tz) % 6) });
      else fbBushes.push({ x: obj.pose.x, y: (b?.sizeY ?? 1.0) * 0.5, z: obj.pose.z, sx: b?.sizeX ?? 1.15, sy: b?.sizeY ?? 1.0, sz: b?.sizeZ ?? 1.15 });
    } else if (obj.kind === 'streetlamp') {
      if (gltfCache?.has('streetlamp')) pushAsset('streetlamp', { x: obj.pose.x, y: 0, z: obj.pose.z, rotY: lampRotYTowardRoad(world, obj) });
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
        const tr = { x: obj.pose.x, y: 0, z: obj.pose.z, rotY };
        pushAsset(aKey, tr);
        recordGlbBlocker(obj, aKey, tr);
      } else {
        const vType = obj.sizeId || 'sedan';
        const sx = b?.sizeX ?? 1.85; const sy = b?.sizeY ?? 1.5; const sz = b?.sizeZ ?? 4.5;
        if (!fbVehicles[vType]) fbVehicles[vType] = [];
        fbVehicles[vType].push({ x: obj.pose.x, y: sy * 0.5, z: obj.pose.z, sx, sy, sz });
        recordFallbackBlocker(obj, sx, sy, sz, 0);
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

  // Sync ALL rendered blocker mesh bounds into the pure collision world (COLLISION = MESH)
  world.syncMeshBounds(renderedBlockers);

  for (const [aKey, list] of instByAsset.entries()) gltfCache.addInstancedAsset(root, aKey, list, disposables);
  addBoxes(root, fbWalls, colors.objects.army_wall, disposables);
  addBoxes(root, fbGates, colors.objects.army_gate, disposables);
  addCyls(root, fbWells, colors.objects.well || '#718096', 10, disposables);
  addBoxes(root, fbWellRoofs, colors.objects.wellRoof || '#8b5a2b', disposables);
  addBoxes(root, fbFilters, colors.objects.water_filter || '#38b2ac', disposables);
  const treesGroup = new THREE.Group();
  treesGroup.name = 'map_trees';
  root.add(treesGroup);
  let treeDisposables = [];
  function rebuildTrees() {
    for (const d of treeDisposables) if (d && typeof d.dispose === 'function') d.dispose();
    treeDisposables = [];
    while (treesGroup.children.length) { const c = treesGroup.children[0]; treesGroup.remove(c); if (c?.isInstancedMesh && typeof c.dispose === 'function') c.dispose(); }
    const glbBuckets = new Map();
    const fbTrunks = [], fbStumps = [];
    const fbCan = { tree_small: [], tree_medium: [], tree_large: [] };
    for (const te of treeEntries) {
      const live = world.getObject(te.id);
      if (live && live.props?.alive === false) {
        fbStumps.push({ x: te.x, y: 0.22, z: te.z, sx: 0.56, sy: 0.44, sz: 0.56 });
        continue;
      }
      if (te.aKey) {
        if (!glbBuckets.has(te.aKey)) glbBuckets.set(te.aKey, []);
        glbBuckets.get(te.aKey).push(te.tr);
      } else {
        fbTrunks.push({ x: te.x, y: te.trunkH * 0.5, z: te.z, sx: 0.42, sy: te.trunkH, sz: 0.42 });
        fbCan[te.sid].push({ x: te.x, y: te.trunkH + te.canopyH * 0.5, z: te.z, sx: te.dia, sy: te.canopyH, sz: te.dia });
      }
    }
    for (const [k, list] of glbBuckets.entries()) gltfCache.addInstancedAsset(treesGroup, k, list, treeDisposables);
    addCyls(treesGroup, fbTrunks, colors.objects.treeTrunk, 6, treeDisposables);
    addCyls(treesGroup, fbStumps, colors.objects.treeTrunk || '#5c4028', 7, treeDisposables);
    addCyls(treesGroup, fbCan.tree_small, colors.objects.tree_small, 7, treeDisposables);
    addCyls(treesGroup, fbCan.tree_medium, colors.objects.tree_medium, 7, treeDisposables);
    addCyls(treesGroup, fbCan.tree_large, colors.objects.tree_large, 7, treeDisposables);
  }
  rebuildTrees();
  addCyls(root, fbBushes, colors.objects.bush, 6, disposables);
  addBoxes(root, fbLampPoles, colors.objects.lampPole, disposables);
  addBoxes(root, fbLampHeads, colors.objects.streetlamp, disposables);
  for (const [vType, items] of Object.entries(fbVehicles)) addBoxes(root, items, colors.objects[vType] || colors.objects.sedan, disposables);

  const fenceRenderer = createFenceRenderer(root, world, config, gltfCache, events);

  // Live visual rebuild whenever breakObject / barricade / resetBreakable mutates a building object
  let unsubChanged = null;
  if (events) {
    unsubChanged = events.on('world:changed', (evt) => {
      const redrawBldg = (bid) => {
        rebuildBuildingDynamic(bid, false);
        const rec = buildingRecords.find((r) => r.id === bid);
        if (rec && rec.fadedSides?.size) for (const sKey of rec.fadedSides) applySideFade(rec, sKey, true, dollhouse.fadeOpacity ?? 0.13);
      };
      if (evt?.rebuildAll) {
        for (const rec of buildingRecords) redrawBldg(rec.id);
        rebuildTrees();
      } else if (evt?.type === 'setTreeAlive') {
        rebuildTrees();
      } else if (evt?.buildingId) {
        redrawBldg(evt.buildingId);
      } else if (evt?.type === 'setTag' && evt?.id) {
        const changed = world.getObject(evt.id);
        if (changed?.kind === 'door' && changed.props?.buildingId) redrawBldg(changed.props.buildingId);
      }
    });
  }

  let forceCutaway = false;
  let dollhouse = { buildingId: null, fadedSides: [] };
  const fadedMatCache = new Map();
  function getFadedMat(origMat, opacity = 0.18) {
    if (!origMat) return origMat;
    if (Array.isArray(origMat)) return origMat.map((m) => getFadedMat(m, opacity));
    const key = `${origMat.uuid}|${opacity}`;
    if (fadedMatCache.has(key)) return fadedMatCache.get(key);
    const cloned = origMat.clone(); cloned.transparent = true; cloned.opacity = opacity; cloned.depthWrite = false; cloned.userData = { ...(cloned.userData || {}), cachedFaded: true }; cloned.needsUpdate = true;
    fadedMatCache.set(key, cloned);
    disposables.push(cloned);
    return cloned;
  }
  const CORNER_ADJ = Object.freeze({ NW: ['N', 'W'], NE: ['N', 'E'], SW: ['S', 'W'], SE: ['S', 'E'] });
  function applyGroupFade(grp, fade, opacity) {
    if (!grp) return;
    grp.traverse((c) => {
      if (!c.isMesh && !c.isInstancedMesh) return;
      if (!c.userData.origMat) c.userData.origMat = c.material;
      c.material = fade ? getFadedMat(c.userData.origMat, opacity) : c.userData.origMat;
    });
  }
  function applySideFade(rec, sideKey, fade, opacity) {
    applyGroupFade(rec.sideGroups?.[sideKey], fade, opacity);
    applyGroupFade(rec.sideOpeningsGroups?.[sideKey], fade, opacity);
  }
  function setDollhouseState(next) {
    const bId = next?.buildingId || null;
    const sides = Array.isArray(next?.fadedSides) ? [...next.fadedSides].sort() : [];
    const extra = next?.extraFaded && typeof next.extraFaded === 'object' ? next.extraFaded : {};
    const op = Number(next?.fadeOpacity ?? 0.13);
    const sig = `${bId || ''}|${sides.join(',')}|${Object.keys(extra).sort().map((k) => `${k}:${(extra[k] || []).join('')}`).join(';')}`;
    if (dollhouse.sig === sig) return;
    dollhouse = { buildingId: bId, fadedSides: sides, extraFaded: extra, fadeOpacity: op, sig };
    const primarySet = new Set(sides);
    for (const rec of buildingRecords) {
      const extraSides = Array.isArray(extra[rec.id]) ? extra[rec.id] : null;
      for (const sKey of ['N', 'S', 'E', 'W']) {
        const wantFade = (rec.id === bId && primarySet.has(sKey)) || Boolean(extraSides && extraSides.includes(sKey));
        const hasFade = rec.fadedSides.has(sKey);
        if (wantFade !== hasFade) { applySideFade(rec, sKey, wantFade, op); if (wantFade) rec.fadedSides.add(sKey); else rec.fadedSides.delete(sKey); }
      }
      if (rec.cornerGroups && rec.fadedCorners) {
        for (const [cKey, [a, b]] of Object.entries(CORNER_ADJ)) {
          const wantC = rec.fadedSides.has(a) || rec.fadedSides.has(b);
          if (wantC !== rec.fadedCorners.has(cKey)) { applyGroupFade(rec.cornerGroups[cKey], wantC, op); if (wantC) rec.fadedCorners.add(cKey); else rec.fadedCorners.delete(cKey); }
        }
      }
    }
  }
  const defaultFadeOpacity = Math.max(0.05, Math.min(0.6, Number(config.camera?.follow?.indoorDollhouse?.fadeOpacity ?? 0.13)));
  let fadedPrewarmed = false;
  function prewarmFadedMaterials(renderer, camera, opacity = defaultFadeOpacity) {
    if (fadedPrewarmed) return;
    fadedPrewarmed = true;
    const swapped = [];
    const swapGroup = (grp) => {
      if (!grp) return;
      grp.traverse((c) => {
        if (!c.isMesh && !c.isInstancedMesh) return;
        if (!c.userData.origMat) c.userData.origMat = c.material;
        const faded = getFadedMat(c.userData.origMat, opacity);
        if (c.material !== faded) {
          swapped.push({ mesh: c, prev: c.material });
          c.material = faded;
        }
      });
    };
    for (const rec of buildingRecords) {
      for (const sKey of ['N', 'S', 'E', 'W']) {
        swapGroup(rec.sideGroups?.[sKey]);
        swapGroup(rec.sideOpeningsGroups?.[sKey]);
      }
      if (rec.cornerGroups) {
        for (const cKey of Object.keys(CORNER_ADJ)) swapGroup(rec.cornerGroups[cKey]);
      }
    }
    try {
      if (renderer && camera && typeof renderer.compile === 'function') {
        renderer.compile(scene, camera);
      }
    } finally {
      for (let i = 0; i < swapped.length; i += 1) {
        swapped[i].mesh.material = swapped[i].prev;
      }
    }
  }
  function setQuality(next) {
    cullDistM = next === 'low' ? lowCullDistM : baseCullDistM;
    return next === 'low' ? 'low' : 'high';
  }
  function setCutawayRoofs(enabled) { forceCutaway = Boolean(enabled); return forceCutaway; }
  function update(cameraTarget) {
    if (!cameraTarget) return;
    const cx = cameraTarget.x;
    const cz = cameraTarget.z;
    const cullDistSq = cullDistM * cullDistM;
    for (const rec of buildingRecords) {
      const inside = (cx >= rec.minX && cx <= rec.maxX && cz >= rec.minZ && cz <= rec.maxZ) || rec.id === dollhouse.buildingId || Boolean(dollhouse.extraFaded?.[rec.id]?.length);
      const hideTop = forceCutaway || inside;
      rec.roofGroup.visible = !hideTop;
      if (rec.upperGroup) rec.upperGroup.visible = !hideTop;
      const dx = rec.centerX - cx;
      const dz = rec.centerZ - cz;
      rec.furnitureGroup.visible = inside || forceCutaway || (dx * dx + dz * dz <= cullDistSq);
    }
  }
  function dispose() { if (unsubChanged) unsubChanged(); fenceRenderer.dispose(); while (treesGroup.children.length) { const c = treesGroup.children[0]; treesGroup.remove(c); if (c?.isInstancedMesh && typeof c.dispose === 'function') c.dispose(); }
    for (const d of treeDisposables) if (d && typeof d.dispose === 'function') d.dispose();
    for (const d of disposables) if (d && typeof d.dispose === 'function') d.dispose();
    scene.remove(root);
  }

  return {
    root,
    update,
    setDollhouseState,
    prewarmFadedMaterials,
    setQuality,
    setCutawayRoofs,
    isCutawayRoofs: () => forceCutaway,
    getGroundInfo: () => ({ y: groundMesh.position.y, polygonOffset: Boolean(groundMat.polygonOffset) }),
    appendRenderedBlocker: (entry) => { if (entry) renderedBlockers.push(entry); },
    getRenderedBounds: () => ({
      walls: [...renderedWalls],
      windows: [...renderedWindows],
      doors: [...renderedDoors],
      buildings: [...renderedBuildings],
      blockers: [...renderedBlockers],
      openingFrames: [...renderedOpeningFrames],
    }),
    dispose,
  };
}
