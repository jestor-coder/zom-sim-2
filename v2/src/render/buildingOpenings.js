// === BUILDING_OPENINGS ===
// Renders and live-rebuilds per-building dynamic breakables: modular doorways
// (wallDoorway.glb + doorway.glb / doorwayOpen.glb), modular windows (wallWindow.glb
// with glass hidden when broken), wooden barricades, furniture, and floor drops.

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';
import { pickFurnitureAssetKey } from '../assets/manifest.js';

export function addBoxes(parent, items, colorHex, disposables, matOpts = {}) {
  if (!items.length) return null;
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colorHex), ...matOpts });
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

export function alignRotationForBounds(entry, facing, targetSizeX, targetSizeZ) {
  let rotY = 0;
  if (facing === 'N') rotY = Math.PI;
  else if (facing === 'E') rotY = Math.PI * 0.5;
  else if (facing === 'W') rotY = -Math.PI * 0.5;
  if (!entry?.measured) return rotY;
  const protoLongX = entry.measured.width > entry.measured.depth + 0.01;
  const protoLongZ = entry.measured.depth > entry.measured.width + 0.01;
  if (!protoLongX && !protoLongZ) return rotY;
  const wantLongX = targetSizeX > targetSizeZ + 0.01;
  const wantLongZ = targetSizeZ > targetSizeX + 0.01;
  if (!wantLongX && !wantLongZ) return rotY;
  const quarter = facing === 'E' || facing === 'W';
  const curLongX = quarter ? protoLongZ : protoLongX;
  if (curLongX !== wantLongX) rotY += Math.PI * 0.5;
  return rotY;
}

function clearGroup(group) {
  const toDispose = [];
  group.traverse((c) => {
    if (c.isMesh || c.isInstancedMesh) {
      if (c.geometry && !c.userData.sharedGeo) toDispose.push(c.geometry);
      if (c.material) {
        const mats = Array.isArray(c.material) ? c.material : [c.material];
        mats.forEach((m) => toDispose.push(m));
      }
    }
  });
  while (group.children.length) group.remove(group.children[0]);
  toDispose.forEach((d) => { if (d && typeof d.dispose === 'function') d.dispose(); });
}

// === REBUILD_BUILDING_DYNAMIC ===
export function rebuildBuildingDynamic(rec, ctx, recordInitialBounds = false) {
  const {
    world, gltfCache, colors, tileSizeM, wallHeightM, wallT,
    renderedDoors, renderedWindows, renderedBlockers,
  } = ctx;

  clearGroup(rec.openingsGroup);
  clearGroup(rec.furnitureGroup);

  const localDisposables = [];
  const objs = world.getObjects().filter((o) => o.props?.buildingId === rec.id);

  const wallDoorwayTrs = [];
  const doorClosedTrs = [];
  const doorOpenTrs = [];
  const winIntactTrs = [];
  const winBrokenTrs = [];
  const glassPaneBoxes = [];
  const barricadeBoxes = [];
  const fbDoorWallBoxes = [];
  const fbWinWallBoxes = [];
  const dropBoxes = [];

  const hasModDoorwayWall = Boolean(gltfCache?.has('mod_wallDoorway'));
  const hasModDoor = Boolean(gltfCache?.has('mod_doorway'));
  const hasModDoorOpen = Boolean(gltfCache?.has('mod_doorwayOpen'));
  const hasModWin = Boolean(gltfCache?.has('mod_wallWindow'));
  const winHasGlassSubmesh = Boolean(gltfCache?.getEntry('mod_wallWindow')?.hasGlassSubmesh);

  const furnGlb = new Map();
  const furnFb = new Map();

  for (const obj of objs) {
    const isNS = obj.facing === 'N' || obj.facing === 'S';
    const rotWall = isNS ? 0 : Math.PI * 0.5;
    const state = obj.props?.state || 'intact';

    if (obj.kind === 'door') {
      const tr = { x: obj.pose.x, y: 0, z: obj.pose.z, rotY: rotWall };
      if (hasModDoorwayWall) wallDoorwayTrs.push(tr);
      else fbDoorWallBoxes.push({ x: obj.pose.x, y: wallHeightM - 0.42, z: obj.pose.z, sx: isNS ? tileSizeM : wallT, sy: 0.85, sz: isNS ? wallT : tileSizeM });

      if (state === 'broken') {
        if (hasModDoorOpen) doorOpenTrs.push(tr);
      } else if (hasModDoor) {
        doorClosedTrs.push(tr);
      } else if (obj.props?.locked) {
        barricadeBoxes.push({ x: obj.pose.x, y: 1.05, z: obj.pose.z, sx: isNS ? 1.4 : 0.24, sy: 0.22, sz: isNS ? 0.24 : 1.4 });
      }

      if (state === 'barricaded' || obj.props?.boarded) {
        barricadeBoxes.push(
          { x: obj.pose.x, y: 0.75, z: obj.pose.z, sx: isNS ? 1.55 : wallT + 0.14, sy: 0.22, sz: isNS ? wallT + 0.14 : 1.55 },
          { x: obj.pose.x, y: 1.45, z: obj.pose.z, sx: isNS ? 1.55 : wallT + 0.14, sy: 0.22, sz: isNS ? wallT + 0.14 : 1.55 }
        );
      }

      if (recordInitialBounds) {
        const box = hasModDoorwayWall ? gltfCache.computeInstanceBox('mod_wallDoorway', tr) : null;
        const bnd = box || {
          minX: obj.pose.x - (isNS ? tileSizeM : wallT) * 0.5, maxX: obj.pose.x + (isNS ? tileSizeM : wallT) * 0.5,
          minY: 0, maxY: wallHeightM,
          minZ: obj.pose.z - (isNS ? wallT : tileSizeM) * 0.5, maxZ: obj.pose.z + (isNS ? wallT : tileSizeM) * 0.5,
        };
        renderedDoors.push({ id: obj.id, objectId: obj.id, ...bnd });
        renderedBlockers.push({ id: obj.id, kind: 'door', ...bnd });
      }
    } else if (obj.kind === 'window') {
      const tr = { x: obj.pose.x, y: 0, z: obj.pose.z, rotY: rotWall };
      const isBroken = state === 'broken' || obj.props?.glass === 'broken';
      if (hasModWin) {
        (isBroken ? winBrokenTrs : winIntactTrs).push(tr);
        if (!isBroken && !winHasGlassSubmesh) {
          glassPaneBoxes.push({ x: obj.pose.x, y: 1.52, z: obj.pose.z, sx: isNS ? 1.35 : 0.08, sy: 1.2, sz: isNS ? 0.08 : 1.35 });
        }
      } else {
        fbWinWallBoxes.push(
          { x: obj.pose.x, y: 0.45, z: obj.pose.z, sx: isNS ? tileSizeM : wallT, sy: 0.9, sz: isNS ? wallT : tileSizeM },
          { x: obj.pose.x, y: 2.58, z: obj.pose.z, sx: isNS ? tileSizeM : wallT, sy: 0.85, sz: isNS ? wallT : tileSizeM }
        );
        if (!isBroken) {
          glassPaneBoxes.push({ x: obj.pose.x, y: 1.52, z: obj.pose.z, sx: isNS ? 1.4 : wallT * 0.6, sy: 1.25, sz: isNS ? wallT * 0.6 : 1.4 });
        }
      }

      if (state === 'barricaded' || obj.props?.boarded) {
        barricadeBoxes.push(
          { x: obj.pose.x, y: 1.2, z: obj.pose.z, sx: isNS ? 1.55 : wallT + 0.14, sy: 0.22, sz: isNS ? wallT + 0.14 : 1.55 },
          { x: obj.pose.x, y: 1.75, z: obj.pose.z, sx: isNS ? 1.55 : wallT + 0.14, sy: 0.22, sz: isNS ? wallT + 0.14 : 1.55 }
        );
      }

      if (recordInitialBounds) {
        const box = hasModWin ? gltfCache.computeInstanceBox('mod_wallWindow', tr) : null;
        const bnd = box || {
          minX: obj.pose.x - (isNS ? tileSizeM : wallT) * 0.5, maxX: obj.pose.x + (isNS ? tileSizeM : wallT) * 0.5,
          minY: 0, maxY: wallHeightM,
          minZ: obj.pose.z - (isNS ? wallT : tileSizeM) * 0.5, maxZ: obj.pose.z + (isNS ? wallT : tileSizeM) * 0.5,
        };
        renderedWindows.push({ id: obj.id, objectId: obj.id, ...bnd });
        renderedBlockers.push({ id: obj.id, kind: 'window', ...bnd });
      }
    } else if (obj.kind === 'furniture') {
      if (state === 'broken' || obj.props?.broken) continue;
      const fType = obj.props?.furnitureType || obj.sizeId || 'crate';
      const bd = obj.bounds || { sizeX: 1, sizeY: 1, sizeZ: 1 };
      const aKey = pickFurnitureAssetKey(fType);
      const isBlocker = obj.tags.includes(TAGS.BLOCKS_MOVE) && !obj.tags.includes(TAGS.RUG);

      if (aKey && gltfCache?.has(aKey)) {
        if (!furnGlb.has(aKey)) furnGlb.set(aKey, []);
        const rotY = alignRotationForBounds(gltfCache.getEntry(aKey), obj.facing, bd.sizeX, bd.sizeZ);
        const tr = { x: obj.pose.x, y: 0.08, z: obj.pose.z, rotY };
        furnGlb.get(aKey).push(tr);
        if (recordInitialBounds && isBlocker) {
          const box = gltfCache.computeInstanceBox(aKey, tr);
          if (box) renderedBlockers.push({ id: obj.id, kind: 'furniture', ...box });
        }
      } else {
        const hex = colors.furniture?.[fType] || colors.furniture?.[obj.sizeId] || '#8b6f47';
        if (!furnFb.has(hex)) furnFb.set(hex, []);
        furnFb.get(hex).push({ x: obj.pose.x, y: 0.08 + bd.sizeY * 0.5, z: obj.pose.z, sx: bd.sizeX, sy: bd.sizeY, sz: bd.sizeZ });
        if (recordInitialBounds && isBlocker) {
          renderedBlockers.push({
            id: obj.id, kind: 'furniture',
            minX: obj.pose.x - bd.sizeX * 0.5, maxX: obj.pose.x + bd.sizeX * 0.5,
            minY: 0.08, maxY: 0.08 + bd.sizeY,
            minZ: obj.pose.z - bd.sizeZ * 0.5, maxZ: obj.pose.z + bd.sizeZ * 0.5,
          });
        }
      }
    } else if (obj.kind === 'floor_drop') {
      dropBoxes.push({ x: obj.pose.x, y: 0.19, z: obj.pose.z, sx: 0.72, sy: 0.22, sz: 0.55 });
    }
  }

  if (wallDoorwayTrs.length) gltfCache.addInstancedAsset(rec.openingsGroup, 'mod_wallDoorway', wallDoorwayTrs, localDisposables);
  if (doorClosedTrs.length) gltfCache.addInstancedAsset(rec.openingsGroup, 'mod_doorway', doorClosedTrs, localDisposables);
  if (doorOpenTrs.length) gltfCache.addInstancedAsset(rec.openingsGroup, 'mod_doorwayOpen', doorOpenTrs, localDisposables);
  if (winIntactTrs.length) gltfCache.addInstancedAsset(rec.openingsGroup, 'mod_wallWindow', winIntactTrs, localDisposables, { noGlass: false });
  if (winBrokenTrs.length) gltfCache.addInstancedAsset(rec.openingsGroup, 'mod_wallWindow', winBrokenTrs, localDisposables, { noGlass: true });
  addBoxes(rec.openingsGroup, fbDoorWallBoxes, rec.colorHex, localDisposables);
  addBoxes(rec.openingsGroup, fbWinWallBoxes, rec.colorHex, localDisposables);
  addBoxes(rec.openingsGroup, glassPaneBoxes, colors.objects.windowGlass || '#63b3ed', localDisposables, { transparent: true, opacity: 0.45 });
  addBoxes(rec.openingsGroup, barricadeBoxes, '#8b5a2b', localDisposables);

  for (const [aKey, list] of furnGlb.entries()) gltfCache.addInstancedAsset(rec.furnitureGroup, aKey, list, localDisposables);
  for (const [hex, list] of furnFb.entries()) addBoxes(rec.furnitureGroup, list, hex, localDisposables);
  addBoxes(rec.furnitureGroup, dropBoxes, '#d69e2e', localDisposables);
}
