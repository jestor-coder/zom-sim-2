// === OVERLAYS ===
// Toggleable debug overlays: 1 m ground grid, nav walkable grid + sample paths,
// rule collision volumes, and interaction points. Refreshes live on world:changed.
// Handles short-tap on an IP (when IPs overlay is on) and long-press on a bot.

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';

const FACING_VEC = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };

function disposeGroupChildren(group) {
  group.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) obj.material.dispose();
    if (obj.isInstancedMesh && typeof obj.dispose === 'function') obj.dispose();
  });
  while (group.children.length) group.remove(group.children[0]);
}

function buildGridLineSegments(sizeM, stepM, majorStepM, yOffset, minorMat, majorMat) {
  const minorVerts = [];
  const majorVerts = [];
  const count = Math.floor(sizeM / stepM);
  for (let i = 0; i <= count; i += 1) {
    const coord = i * stepM;
    const isMajor = majorStepM > 0 && (i % Math.round(majorStepM / stepM) === 0);
    const target = isMajor ? majorVerts : minorVerts;
    target.push(coord, yOffset, 0, coord, yOffset, sizeM);
    target.push(0, yOffset, coord, sizeM, yOffset, coord);
  }
  const group = new THREE.Group();
  group.name = 'overlay_grid_1m';
  if (minorVerts.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(minorVerts, 3));
    group.add(new THREE.LineSegments(geo, minorMat));
  }
  if (majorVerts.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(majorVerts, 3));
    group.add(new THREE.LineSegments(geo, majorMat));
  }
  return group;
}

function populateNavGroup(group, world, ovCfg) {
  disposeGroupChildren(group);
  if (!world) return;

  const { size, tileSizeM } = world.getMapInfo();
  const walkableTiles = [];
  const blockedTiles = [];
  for (let tz = 0; tz < size; tz += 1) {
    for (let tx = 0; tx < size; tx += 1) {
      if (world.isWalkable(tx, tz)) walkableTiles.push([tx, tz]);
      else blockedTiles.push([tx, tz]);
    }
  }

  const dummy = new THREE.Object3D();
  const makeLayer = (tiles, colorHex) => {
    if (!tiles.length) return;
    const tileGeo = new THREE.PlaneGeometry(tileSizeM * 0.92, tileSizeM * 0.92);
    tileGeo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex), transparent: true, opacity: ovCfg.navOpacity, depthWrite: false,
    });
    const inst = new THREE.InstancedMesh(tileGeo, mat, tiles.length);
    tiles.forEach(([tx, tz], i) => {
      const c = world.tileToWorldCenter(tx, tz);
      dummy.position.set(c.x, ovCfg.navYOffset, c.z);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
  };

  makeLayer(walkableTiles, ovCfg.navWalkableColor);
  makeLayer(blockedTiles, ovCfg.navBlockedColor);

  const home = world.objectsWith(TAGS.HOME_BASE)[0];
  if (home) {
    const start = world.getEntranceTile(home);
    const targets = [];
    const gate = world.objectsWith(TAGS.ARMY_GATE)[0];
    if (gate) targets.push({ tx: gate.tx, tz: gate.tz });
    for (const b of world.objectsWith(TAGS.BUILDING)) {
      if (b.id !== home.id && ['hospital', 'police', 'warehouse'].includes(b.sizeId)) {
        targets.push(world.getEntranceTile(b));
      }
    }
    const pathMat = new THREE.LineBasicMaterial({ color: new THREE.Color(ovCfg.pathColor) });
    for (const target of targets) {
      const path = world.findPath(start, target);
      if (!path || path.length < 2) continue;
      const pts = path.map((step) => {
        const c = world.tileToWorldCenter(step.tx, step.tz);
        return new THREE.Vector3(c.x, ovCfg.pathYOffset, c.z);
      });
      group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), pathMat));
    }
  }
}

function populateVolumesGroup(group, world, ovCfg) {
  disposeGroupChildren(group);
  if (!world) return;

  const vertsByKind = { wall: [], roof: [], prop: [] };
  const pushBox = (arr, v) => {
    const { minX, minY, minZ, maxX, maxY, maxZ } = v;
    const edges = [
      [minX, minY, minZ, maxX, minY, minZ], [maxX, minY, minZ, maxX, minY, maxZ],
      [maxX, minY, maxZ, minX, minY, maxZ], [minX, minY, maxZ, minX, minY, minZ],
      [minX, maxY, minZ, maxX, maxY, minZ], [maxX, maxY, minZ, maxX, maxY, maxZ],
      [maxX, maxY, maxZ, minX, maxY, maxZ], [minX, maxY, maxZ, minX, maxY, minZ],
      [minX, minY, minZ, minX, maxY, minZ], [maxX, minY, minZ, maxX, maxY, minZ],
      [maxX, minY, maxZ, maxX, maxY, maxZ], [minX, minY, maxZ, minX, maxY, maxZ],
    ];
    for (const e of edges) arr.push(...e);
  };

  for (const v of world.getRuleVolumes()) {
    if (v.kind === 'roof') pushBox(vertsByKind.roof, v);
    else if (v.kind === 'building_wall' || v.kind === 'building_upper_wall' || v.kind === 'building_footprint' || v.kind === 'army_wall') pushBox(vertsByKind.wall, v);
    else pushBox(vertsByKind.prop, v);
  }

  const addLines = (verts, colorHex) => {
    if (!verts.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    group.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: new THREE.Color(colorHex) })));
  };

  addLines(vertsByKind.wall, ovCfg.volumeWallColor);
  addLines(vertsByKind.roof, ovCfg.volumeRoofColor);
  addLines(vertsByKind.prop, ovCfg.volumePropColor);
}

function populateIpGroup(group, world, ovCfg, ipRecords) {
  disposeGroupChildren(group);
  ipRecords.length = 0;
  if (!world) return;

  const lineVerts = [];
  const y = ovCfg.ipYOffset || 0.14;

  for (const obj of world.getObjects()) {
    if (!obj.interactionPoints) continue;
    for (const [useKey, ip] of Object.entries(obj.interactionPoints)) {
      if (!ip || !Number.isFinite(ip.tx) || !Number.isFinite(ip.tz)) continue;
      const c = world.tileToWorldCenter(ip.tx, ip.tz);
      ipRecords.push({
        x: c.x, y, z: c.z,
        tx: ip.tx, tz: ip.tz, facing: ip.facing || 'N',
        objectId: obj.id, objectKind: obj.kind, use: useKey,
      });
      const [dx, dz] = FACING_VEC[String(ip.facing || 'N').toUpperCase()] || [0, -1];
      lineVerts.push(c.x, y, c.z, c.x + dx * 0.75, y, c.z + dz * 0.75);
    }
  }

  if (ipRecords.length) {
    const dotGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.08, 8);
    const dotMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(ovCfg.ipColor || '#f6e05e') });
    const inst = new THREE.InstancedMesh(dotGeo, dotMat, ipRecords.length);
    const dummy = new THREE.Object3D();
    ipRecords.forEach((p, i) => {
      dummy.position.set(p.x, y, p.z);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);

    const arrowGeo = new THREE.BufferGeometry();
    arrowGeo.setAttribute('position', new THREE.Float32BufferAttribute(lineVerts, 3));
    group.add(new THREE.LineSegments(arrowGeo, new THREE.LineBasicMaterial({ color: new THREE.Color('#ffffff') })));
  }
}

const ZOMBIE_PATH_LINES_OFF = true; // L3.20.41

export function createOverlays(scene, config, initial = {}) {
  const ovCfg = config.overlays;
  const sizeM = Number(initial.worldSizeM) || config.render.groundSizeM;
  const world = initial.world || null;
  const events = initial.events || null;

  const root = new THREE.Group();
  root.name = 'debug_overlays';
  scene.add(root);

  const minorMat = new THREE.LineBasicMaterial({
    color: new THREE.Color(ovCfg.gridMinorColor), transparent: true, opacity: ovCfg.gridMinorOpacity, depthWrite: false,
  });
  const majorMat = new THREE.LineBasicMaterial({
    color: new THREE.Color(ovCfg.gridMajorColor), transparent: true, opacity: ovCfg.gridMajorOpacity, depthWrite: false,
  });

  const gridGroup = buildGridLineSegments(sizeM, ovCfg.gridStepM, ovCfg.gridMajorStepM, ovCfg.gridYOffset, minorMat, majorMat);
  gridGroup.visible = Boolean(initial.gridVisible);
  root.add(gridGroup);

  const navGroup = new THREE.Group();
  navGroup.name = 'overlay_nav_grid';
  navGroup.visible = Boolean(initial.navVisible);
  if (navGroup.visible) populateNavGroup(navGroup, world, ovCfg);
  root.add(navGroup);

  const volumesGroup = new THREE.Group();
  volumesGroup.name = 'overlay_rule_volumes';
  volumesGroup.visible = Boolean(initial.volumesVisible);
  if (volumesGroup.visible) populateVolumesGroup(volumesGroup, world, ovCfg);
  root.add(volumesGroup);

  const ipRecords = [];
  const ipGroup = new THREE.Group();
  ipGroup.name = 'overlay_interaction_points';
  ipGroup.visible = Boolean(initial.ipVisible);
  if (ipGroup.visible) populateIpGroup(ipGroup, world, ovCfg, ipRecords);
  root.add(ipGroup);

  // Brief highlight ring when tap-to-send targets an IP
  const pingGeo = new THREE.RingGeometry(0.45, 0.7, 24);
  pingGeo.rotateX(-Math.PI / 2);
  const pingMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#68d391'), side: THREE.DoubleSide });
  const pingMesh = new THREE.Mesh(pingGeo, pingMat);
  pingMesh.visible = false;
  root.add(pingMesh);
  let pingTimer = null;

  const debugMode = Boolean(initial.debugMode);
  const zombiePathMat = new THREE.LineBasicMaterial({ color: new THREE.Color('#fc8181') });
  let zombiePathLines = null;
  let lastZombieSig = '';

  function syncZombiePaths(zombies) {
    if (ZOMBIE_PATH_LINES_OFF || !debugMode || !world) return; // L3.20.41: owner asked to remove zombie path lines
    const verts = [];
    const y = (ovCfg.pathYOffset || 0.18) + 0.04;
    let sig = '';
    if (Array.isArray(zombies)) {
      for (const z of zombies) {
        if (!z || z.dead || !Array.isArray(z.path) || z.pathIndex >= z.path.length) continue;
        sig += `${z.id}:${z.pathIndex}/${z.path.length}:${z.x.toFixed(1)},${z.z.toFixed(1)};`;
        let px = z.x; let pz = z.z;
        for (let i = z.pathIndex; i < z.path.length; i += 1) {
          const c = world.tileToWorldCenter(z.path[i].tx, z.path[i].tz);
          verts.push(px, y, pz, c.x, y, c.z);
          px = c.x; pz = c.z;
        }
      }
    }
    if (sig === lastZombieSig) return;
    lastZombieSig = sig;
    if (zombiePathLines) { zombiePathLines.geometry.dispose(); root.remove(zombiePathLines); zombiePathLines = null; }
    if (verts.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      zombiePathLines = new THREE.LineSegments(geo, zombiePathMat);
      root.add(zombiePathLines);
    }
  }

  function highlightIp(ip) {
    if (!ip) return;
    pingMesh.position.set(ip.x, (ovCfg.ipYOffset || 0.14) + 0.04, ip.z);
    pingMesh.visible = true;
    if (pingTimer) clearTimeout(pingTimer);
    pingTimer = setTimeout(() => { pingMesh.visible = false; }, 1200);
  }

  let navDirty = !navGroup.visible;
  let volDirty = !volumesGroup.visible;
  let ipDirty = !ipGroup.visible;

  function refreshVisible() {
    if (navDirty && navGroup.visible) { populateNavGroup(navGroup, world, ovCfg); navDirty = false; }
    if (volDirty && volumesGroup.visible) { populateVolumesGroup(volumesGroup, world, ovCfg); volDirty = false; }
    if (ipDirty && ipGroup.visible) { populateIpGroup(ipGroup, world, ovCfg, ipRecords); ipDirty = false; }
  }

  let unsub = null;
  if (events) unsub = events.on('world:changed', () => { navDirty = volDirty = ipDirty = true; refreshVisible(); });

  // === TAP-TO-SEND & LONG-PRESS BOT HANDLER ===
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hitPt = new THREE.Vector3();

  function pickIpAt(clientX, clientY, domElement, camera) {
    if (!ipGroup.visible || !ipRecords.length) return null;
    const rect = domElement.getBoundingClientRect();
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);

    let best = null;
    let bestDist = Infinity;
    for (const rec of ipRecords) {
      const box = new THREE.Box3(
        new THREE.Vector3(rec.x - 0.55, 0, rec.z - 0.55),
        new THREE.Vector3(rec.x + 0.55, 0.55, rec.z + 0.55)
      );
      const hit = raycaster.ray.intersectBox(box, hitPt);
      if (!hit) continue;
      const d = raycaster.ray.origin.distanceTo(hit);
      if (d < bestDist) { bestDist = d; best = rec; }
    }
    return best;
  }

  let detachTap = null;
  function attachTapHandler(domElement, cameraOrFn, handlers = {}) {
    const getCam = () => (typeof cameraOrFn === 'function' ? cameraOrFn() : cameraOrFn);
    if (detachTap) detachTap();
    const longPressMs = Number(handlers.longPressMs ?? config.bots?.longPressMs ?? 450);
    let down = null;
    let lpTimer = null;
    let lpTriggered = false;

    const clearTimer = () => { if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } };

    const onDown = (e) => {
      if (e.button !== 0) return;
      clearTimer();
      lpTriggered = false;
      down = { x: e.clientX, y: e.clientY, id: e.pointerId };
      if (typeof handlers.pickBotAt === 'function' && typeof handlers.onLongPressBot === 'function') {
        lpTimer = setTimeout(() => {
          lpTimer = null;
          if (!down) return;
          const bot = handlers.pickBotAt(down.x, down.y, domElement, getCam());
          if (bot) {
            lpTriggered = true;
            handlers.onLongPressBot(bot, down.x, down.y);
          }
        }, longPressMs);
      }
    };

    const onMove = (e) => { if (down && down.id === e.pointerId && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10) clearTimer(); };

    const onUp = (e) => {
      clearTimer();
      if (!down || down.id !== e.pointerId) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      down = null;
      if (lpTriggered || moved > 10) return;
      if (ipGroup.visible && typeof handlers.onTapIp === 'function') {
        const ip = pickIpAt(e.clientX, e.clientY, domElement, getCam());
        if (ip) { highlightIp(ip); handlers.onTapIp(ip); return; }
      }
      if (typeof handlers.pickZombieAt === 'function' && typeof handlers.onTapZombie === 'function') {
        const z = handlers.pickZombieAt(e.clientX, e.clientY, domElement, getCam());
        if (z) handlers.onTapZombie(z, e.clientX, e.clientY);
      }
    };

    domElement.addEventListener('pointerdown', onDown);
    domElement.addEventListener('pointermove', onMove);
    domElement.addEventListener('pointerup', onUp);
    domElement.addEventListener('pointercancel', onUp);
    detachTap = () => {
      clearTimer();
      domElement.removeEventListener('pointerdown', onDown);
      domElement.removeEventListener('pointermove', onMove);
      domElement.removeEventListener('pointerup', onUp);
      domElement.removeEventListener('pointercancel', onUp);
    };
  }

  function dispose() { if (detachTap) detachTap(); if (unsub) unsub(); if (pingTimer) clearTimeout(pingTimer); zombiePathMat.dispose(); disposeGroupChildren(root); scene.remove(root); }

  return {
    root,
    isGridVisible: () => gridGroup.visible,
    toggleGrid: () => { gridGroup.visible = !gridGroup.visible; return gridGroup.visible; },
    isNavVisible: () => navGroup.visible,
    toggleNav: () => { navGroup.visible = !navGroup.visible; refreshVisible(); return navGroup.visible; },
    isVolumesVisible: () => volumesGroup.visible,
    toggleVolumes: () => { volumesGroup.visible = !volumesGroup.visible; refreshVisible(); return volumesGroup.visible; },
    isIpVisible: () => ipGroup.visible,
    toggleIp: () => { ipGroup.visible = !ipGroup.visible; refreshVisible(); return ipGroup.visible; },
    pickIpAt,
    syncZombiePaths,
    attachTapHandler,
    dispose,
  };
}
