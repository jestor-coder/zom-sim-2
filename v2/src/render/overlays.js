// === OVERLAYS ===
// Toggleable debug overlays: 1 m ground grid, nav walkable grid + sample paths,
// rule collision volumes, and interaction points. Refreshes live on world:changed.

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';

const FACING_VEC = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };

function disposeGroupChildren(group) {
  group.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) obj.material.dispose();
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
    else if (v.kind === 'building_wall' || v.kind === 'building_footprint' || v.kind === 'army_wall') pushBox(vertsByKind.wall, v);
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

function populateIpGroup(group, world, ovCfg) {
  disposeGroupChildren(group);
  if (!world) return;

  const points = [];
  const lineVerts = [];
  const y = ovCfg.ipYOffset || 0.14;

  for (const obj of world.getObjects()) {
    if (!obj.interactionPoints) continue;
    for (const ip of Object.values(obj.interactionPoints)) {
      if (!ip || !Number.isFinite(ip.tx) || !Number.isFinite(ip.tz)) continue;
      const c = world.tileToWorldCenter(ip.tx, ip.tz);
      points.push(c);
      const [dx, dz] = FACING_VEC[String(ip.facing || 'N').toUpperCase()] || [0, -1];
      lineVerts.push(c.x, y, c.z, c.x + dx * 0.75, y, c.z + dz * 0.75);
    }
  }

  if (points.length) {
    const dotGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.08, 8);
    const dotMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(ovCfg.ipColor || '#f6e05e') });
    const inst = new THREE.InstancedMesh(dotGeo, dotMat, points.length);
    const dummy = new THREE.Object3D();
    points.forEach((p, i) => {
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
  populateNavGroup(navGroup, world, ovCfg);
  root.add(navGroup);

  const volumesGroup = new THREE.Group();
  volumesGroup.name = 'overlay_rule_volumes';
  volumesGroup.visible = Boolean(initial.volumesVisible);
  populateVolumesGroup(volumesGroup, world, ovCfg);
  root.add(volumesGroup);

  const ipGroup = new THREE.Group();
  ipGroup.name = 'overlay_interaction_points';
  ipGroup.visible = Boolean(initial.ipVisible);
  populateIpGroup(ipGroup, world, ovCfg);
  root.add(ipGroup);

  let navDirty = false;
  let volDirty = false;
  let ipDirty = false;

  function refreshVisible() {
    if (navDirty && navGroup.visible) { populateNavGroup(navGroup, world, ovCfg); navDirty = false; }
    if (volDirty && volumesGroup.visible) { populateVolumesGroup(volumesGroup, world, ovCfg); volDirty = false; }
    if (ipDirty && ipGroup.visible) { populateIpGroup(ipGroup, world, ovCfg); ipDirty = false; }
  }

  let unsub = null;
  if (events) {
    unsub = events.on('world:changed', () => {
      navDirty = true;
      volDirty = true;
      ipDirty = true;
      refreshVisible();
    });
  }

  function dispose() {
    if (unsub) unsub();
    disposeGroupChildren(root);
    scene.remove(root);
  }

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
    dispose,
  };
}
