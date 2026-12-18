// === BUILDING_OPENINGS ===
// Renders and live-rebuilds per-building dynamic breakables: modular doorways
// (wallDoorway.glb + doorway.glb / doorwayOpen.glb), modular windows (wallWindow.glb
// with glass hidden when broken), hole-aligned door/window trim frames, wooden barricades,
// furniture, and floor drops. Every frame, glass pane, and barricade is positioned
// directly from the detected wall-hole bounding box (zero fixed offsets).

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';
import { pickFurnitureAssetKey } from '../assets/manifest.js';
import { DEFAULT_DOOR_HOLE, transformHoleToWorld } from '../assets/wallHoleDetect.js';
import { appendCodeWindow, getWindowSpec, WINDOW_FRAME_COLOR, WINDOW_SHARD_COLOR } from './windowBuilder.js';
import { getSidingTexture, getSidingBumpTexture, getTownWallTexture, getTownWallBumpTexture } from './proceduralTextures.js';

// Builds a single merged mesh of wall boxes with world-space metric UVs so horizontal grooves align seamlessly with modular GLB walls
export function addWallBoxes(parent, items, colorHex, disposables, { map = null, bumpMap = null, bumpScale = 0.04, tileW = 2.0, tileH = 3.0 } = {}) {
  if (!items.length) return null;
  const pos = [], nrm = [], uvs = [], idx = [];
  let vOff = 0;
  const pushQuad = (a, b, c, d, nx, ny, nz, uvFn) => {
    for (const p of [a, b, c, d]) { pos.push(p[0], p[1], p[2]); nrm.push(nx, ny, nz); const [u, v] = uvFn(p); uvs.push(u, v); }
    idx.push(vOff, vOff + 1, vOff + 2, vOff, vOff + 2, vOff + 3); vOff += 4;
  };
  for (const it of items) {
    const x0 = it.x - it.sx * 0.5, x1 = it.x + it.sx * 0.5;
    const y0 = it.y - it.sy * 0.5, y1 = it.y + it.sy * 0.5;
    const z0 = it.z - it.sz * 0.5, z1 = it.z + it.sz * 0.5;
    const uvZ = (p) => [p[0] / tileW, p[1] / tileH];
    const uvX = (p) => [p[2] / tileW, p[1] / tileH];
    const uvY = (p) => [p[0] / tileW, p[2] / tileW];
    pushQuad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0, 0, 1, uvZ);
    pushQuad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], 0, 0, -1, uvZ);
    pushQuad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], 1, 0, 0, uvX);
    pushQuad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], -1, 0, 0, uvX);
    pushQuad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], 0, 1, 0, uvY);
    pushQuad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], 0, -1, 0, uvY);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(colorHex), map, bumpMap, bumpScale, roughness: 0.88, metalness: 0.02 });
  const mesh = new THREE.Mesh(geo, mat); mesh.castShadow = true; mesh.receiveShadow = true;
  parent.add(mesh); disposables.push(geo, mat); return mesh;
}

export function addBoxes(parent, items, colorHex, disposables, matOpts = {}) {
  if (!items.length) return null;
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colorHex), ...matOpts });
  const mesh = new THREE.InstancedMesh(geo, mat, items.length);
  mesh.castShadow = !matOpts.transparent;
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
      if (c.userData?.origMat) { c.material = c.userData.origMat; delete c.userData.origMat; }
      if (c.geometry && !c.userData.sharedGeo) toDispose.push(c.geometry);
      if (c.material && !c.userData.sharedMat) {
        const mats = Array.isArray(c.material) ? c.material : [c.material];
        mats.forEach((m) => { if (m && !m.userData?.cachedFaded) toDispose.push(m); });
      }
      if (c.isInstancedMesh && typeof c.dispose === 'function') toDispose.push(c);
    }
  });
  while (group.children.length) group.remove(group.children[0]);
  toDispose.forEach((d) => { if (d && typeof d.dispose === 'function') d.dispose(); });
}

function computeBoxesUnion(boxes) {
  let minX = Infinity; let maxX = -Infinity;
  let minY = Infinity; let maxY = -Infinity;
  let minZ = Infinity; let maxZ = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.x - b.sx * 0.5);
    maxX = Math.max(maxX, b.x + b.sx * 0.5);
    minY = Math.min(minY, b.y - b.sy * 0.5);
    maxY = Math.max(maxY, b.y + b.sy * 0.5);
    minZ = Math.min(minZ, b.z - b.sz * 0.5);
    maxZ = Math.max(maxZ, b.z + b.sz * 0.5);
  }
  return { minX, maxX, minY, maxY, minZ, maxZ };
}

// === PUSH_DOOR_FRAME_TRIM (from actual hole bounds) ===
function pushDoorFrameTrim(trimList, worldHole, wallT) {
  const { cx, cy, cz, maxY, width, height, isNS, cos, sin } = worldHole;
  const depth = wallT + 0.07;
  const barT = Math.min(0.1, Math.min(width, height) * 0.14);
  const halfJamb = Math.max(0.05, width * 0.5 - barT * 0.5);

  const pieces = [
    { x: cx, y: maxY - barT * 0.5, z: cz, sx: isNS ? width : depth, sy: barT, sz: isNS ? depth : width },
    {
      x: cx - halfJamb * cos, y: cy, z: cz + halfJamb * sin,
      sx: isNS ? barT : depth, sy: height, sz: isNS ? depth : barT,
    },
    {
      x: cx + halfJamb * cos, y: cy, z: cz - halfJamb * sin,
      sx: isNS ? barT : depth, sy: height, sz: isNS ? depth : barT,
    },
  ];
  for (const p of pieces) trimList.push(p);
  return computeBoxesUnion(pieces);
}

// === REBUILD_BUILDING_DYNAMIC ===
export function rebuildBuildingDynamic(rec, ctx, recordInitialBounds = false) {
  const {
    world, config, gltfCache, colors, tileSizeM, wallHeightM, wallT,
    renderedDoors, renderedWindows, renderedBlockers, renderedOpeningFrames,
  } = ctx;
  const winSpec = getWindowSpec(config);

  if (rec.sideOpeningsGroups) {
    for (const s of ['N', 'S', 'E', 'W']) clearGroup(rec.sideOpeningsGroups[s]);
  } else {
    clearGroup(rec.openingsGroup);
  }
  clearGroup(rec.furnitureGroup);

  const style = rec.style;
  const localDisposables = [];
  const objs = world.getObjects().filter((o) => o.props?.buildingId === rec.id);

  const mkSideBuckets = () => ({
    wallDoorwayTrs: [], doorClosedTrs: [], doorOpenTrs: [], glassPaneBoxes: [], shardBoxes: [],
    trimBoxes: [], winFrameBoxes: [], barricadeBoxes: [], openDoorPanels: [], fbDoorWallBoxes: [], codeWinWallBoxes: [],
  });
  const bySide = { N: mkSideBuckets(), S: mkSideBuckets(), E: mkSideBuckets(), W: mkSideBuckets() };
  const dropBoxes = [];

  const doorwayEntry = gltfCache?.getEntry('mod_wallDoorway') || null;
  const doorClosedEntry = gltfCache?.getEntry('mod_doorway') || null;
  const doorOpenEntry = gltfCache?.getEntry('mod_doorwayOpen') || null;

  const hasModDoorwayWall = Boolean(doorwayEntry);
  const hasModDoor = Boolean(doorClosedEntry);
  const hasModDoorOpen = Boolean(doorOpenEntry);

  const doorHole = doorwayEntry?.holeBounds || DEFAULT_DOOR_HOLE;

  const furnGlb = new Map();
  const furnFb = new Map();

  for (const obj of objs) {
    const faceKey = ['N', 'S', 'E', 'W'].includes(String(obj.facing || '').toUpperCase()) ? String(obj.facing).toUpperCase() : 'N';
    const sb = bySide[faceKey];
    const isNS = faceKey === 'N' || faceKey === 'S';
    const rotWall = isNS ? 0 : Math.PI * 0.5;
    const state = obj.props?.state || 'intact';

    if (obj.kind === 'door') {
      const tr = { x: obj.pose.x, y: 0, z: obj.pose.z, rotY: rotWall };
      const wh = transformHoleToWorld(doorHole, obj.pose, 0, rotWall, wallT);
      if (hasModDoorwayWall) sb.wallDoorwayTrs.push(tr);
      else {
        const topH = Math.max(0.25, wallHeightM - wh.maxY);
        sb.fbDoorWallBoxes.push({ x: obj.pose.x, y: wh.maxY + topH * 0.5, z: obj.pose.z, sx: isNS ? tileSizeM : wallT, sy: topH, sz: isNS ? wallT : tileSizeM });
      }

      const frameBox = pushDoorFrameTrim(sb.trimBoxes, wh, wallT);

      // Open (walk-through) doors draw the open doorway; locked or blocksMove doors draw closed
      const doorIsOpen = !obj.props?.locked && !(Array.isArray(obj.tags) && obj.tags.includes('blocksMove'));
      if (state === 'broken' || (doorIsOpen && hasModDoorOpen)) {
        if (hasModDoorOpen) {
          const sx = wh.width / Math.max(doorOpenEntry.measured.width, 0.1);
          const sy = wh.height / Math.max(doorOpenEntry.measured.height, 0.1);
          sb.doorOpenTrs.push({ x: wh.cx, y: wh.minY, z: wh.cz, rotY: rotWall, sx, sy, sz: 1 });
        }
        // === OPEN DOOR PANEL: door swung 90 deg inward on its hinge (not for broken doors) ===
        if (state !== 'broken') {
          const tile = obj.props?.tile || { tx: obj.tx, tz: obj.tz };
          const inT = obj.props?.insideTile || tile;
          const inSign = (isNS ? Math.sign(inT.tz - tile.tz) : Math.sign(inT.tx - tile.tx)) || 1;
          const pw = wh.width * 0.88;
          const ph = wh.height * 0.97;
          const hinge = -wh.width * 0.5 + 0.04;
          sb.openDoorPanels.push(isNS
            ? { x: wh.cx + hinge, y: wh.minY + ph * 0.5, z: wh.cz + inSign * pw * 0.5, sx: 0.06, sy: ph, sz: pw }
            : { x: wh.cx + inSign * pw * 0.5, y: wh.minY + ph * 0.5, z: wh.cz + hinge, sx: pw, sy: ph, sz: 0.06 });
        }
      } else if (hasModDoor) {
        const sx = wh.width / Math.max(doorClosedEntry.measured.width, 0.1);
        const sy = wh.height / Math.max(doorClosedEntry.measured.height, 0.1);
        sb.doorClosedTrs.push({ x: wh.cx, y: wh.minY, z: wh.cz, rotY: rotWall, sx, sy, sz: 1 });
      } else if (obj.props?.locked) {
        sb.barricadeBoxes.push({ x: wh.cx, y: wh.cy, z: wh.cz, sx: isNS ? wh.width : 0.24, sy: 0.2, sz: isNS ? 0.24 : wh.width });
      }

      if (state === 'barricaded' || obj.props?.boarded) {
        const plankW = wh.width + 0.12;
        const plankT = wallT + 0.12;
        sb.barricadeBoxes.push(
          { x: wh.cx, y: wh.minY + wh.height * 0.34, z: wh.cz, sx: isNS ? plankW : plankT, sy: 0.2, sz: isNS ? plankT : plankW },
          { x: wh.cx, y: wh.minY + wh.height * 0.68, z: wh.cz, sx: isNS ? plankW : plankT, sy: 0.2, sz: isNS ? plankT : plankW }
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
        if (renderedOpeningFrames) {
          renderedOpeningFrames.push({
            id: obj.id, kind: 'door',
            holeBox: { minX: wh.minX, maxX: wh.maxX, minY: wh.minY, maxY: wh.maxY, minZ: wh.minZ, maxZ: wh.maxZ },
            frameBox,
          });
        }
      }
    } else if (obj.kind === 'window') {
      const { openingBox, frameBox } = appendCodeWindow({ wallBoxes: sb.codeWinWallBoxes, frameBoxes: sb.winFrameBoxes, glassBoxes: sb.glassPaneBoxes, shardBoxes: sb.shardBoxes, barricadeBoxes: sb.barricadeBoxes }, {
        cx: obj.pose.x,
        cz: obj.pose.z,
        yBase: 0,
        facing: obj.facing,
        tileSizeM,
        wallHeightM,
        wallT,
        winSpec,
        state,
        glass: obj.props?.glass || 'intact',
        boarded: Boolean(obj.props?.boarded),
      });

      if (recordInitialBounds) {
        renderedWindows.push({ id: obj.id, objectId: obj.id, ...openingBox });
        renderedBlockers.push({ id: obj.id, kind: 'window', ...openingBox });
        if (renderedOpeningFrames) {
          renderedOpeningFrames.push({
            id: obj.id,
            kind: 'window',
            holeBox: openingBox,
            frameBox,
          });
        }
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
        const tr = { x: obj.pose.x, y: 0.082, z: obj.pose.z, rotY };
        furnGlb.get(aKey).push(tr);
        if (recordInitialBounds && isBlocker) {
          const box = gltfCache.computeInstanceBox(aKey, tr);
          if (box) renderedBlockers.push({ id: obj.id, kind: 'furniture', ...box });
        }
      } else {
        const hex = colors.furniture?.[fType] || colors.furniture?.[obj.sizeId] || '#8b6f47';
        if (!furnFb.has(hex)) furnFb.set(hex, []);
        const yFloor = obj.tags.includes(TAGS.RUG) ? 0.084 : 0.082;
        furnFb.get(hex).push({ x: obj.pose.x, y: yFloor + bd.sizeY * 0.5, z: obj.pose.z, sx: bd.sizeX, sy: bd.sizeY, sz: bd.sizeZ });
        if (recordInitialBounds && isBlocker) {
          renderedBlockers.push({
            id: obj.id, kind: 'furniture',
            minX: obj.pose.x - bd.sizeX * 0.5, maxX: obj.pose.x + bd.sizeX * 0.5,
            minY: 0.082, maxY: 0.082 + bd.sizeY,
            minZ: obj.pose.z - bd.sizeZ * 0.5, maxZ: obj.pose.z + bd.sizeZ * 0.5,
          });
        }
      }
    } else if (obj.kind === 'floor_drop') {
      dropBoxes.push({ x: obj.pose.x, y: 0.19, z: obj.pose.z, sx: 0.72, sy: 0.22, sz: 0.55 });
    }
  }

  const wTex = style.isHouse ? getSidingTexture() : getTownWallTexture();
  const wBump = style.isHouse ? getSidingBumpTexture() : getTownWallBumpTexture();
  const wOpts = { map: wTex, bumpMap: wBump, bumpScale: style.isHouse ? 0.045 : 0.032 };
  for (const sKey of ['N', 'S', 'E', 'W']) {
    const sb = bySide[sKey];
    const targetGrp = rec.sideOpeningsGroups ? rec.sideOpeningsGroups[sKey] : rec.openingsGroup;
    if (sb.wallDoorwayTrs.length) gltfCache.addInstancedAsset(targetGrp, 'mod_wallDoorway', sb.wallDoorwayTrs, localDisposables, { tintHex: style.wallColor, ...wOpts });
    if (sb.doorClosedTrs.length) gltfCache.addInstancedAsset(targetGrp, 'mod_doorway', sb.doorClosedTrs, localDisposables, { tintHex: style.trimColor });
    if (sb.doorOpenTrs.length) gltfCache.addInstancedAsset(targetGrp, 'mod_doorwayOpen', sb.doorOpenTrs, localDisposables, { tintHex: style.trimColor });
    addWallBoxes(targetGrp, sb.fbDoorWallBoxes, style.wallColor, localDisposables, wOpts);
    addWallBoxes(targetGrp, sb.codeWinWallBoxes, style.wallColor, localDisposables, wOpts);
    addBoxes(targetGrp, sb.trimBoxes, style.trimColor, localDisposables);
    addBoxes(targetGrp, sb.winFrameBoxes, WINDOW_FRAME_COLOR, localDisposables);
    addBoxes(targetGrp, sb.glassPaneBoxes, colors.objects.windowGlass || '#63b3ed', localDisposables, { transparent: true, opacity: 0.45 });
    addBoxes(targetGrp, sb.shardBoxes, WINDOW_SHARD_COLOR, localDisposables, { transparent: true, opacity: 0.72 });
    addBoxes(targetGrp, sb.barricadeBoxes, '#8b5a2b', localDisposables);
    addBoxes(targetGrp, sb.openDoorPanels, '#6b4226', localDisposables);
  }

  for (const [aKey, list] of furnGlb.entries()) gltfCache.addInstancedAsset(rec.furnitureGroup, aKey, list, localDisposables);
  for (const [hex, list] of furnFb.entries()) addBoxes(rec.furnitureGroup, list, hex, localDisposables);
  addBoxes(rec.furnitureGroup, dropBoxes, '#d69e2e', localDisposables);
}
