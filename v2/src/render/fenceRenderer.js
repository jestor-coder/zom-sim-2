// === FENCE_RENDERER ===
// Renders built fence_segment world objects using the Kenney fence model (or box fallback),
// sized to settings.scale.targets.fence (1.8 m), tinted by material (wood/concrete/steel),
// visually showing damage and broken gaps. Live-rebuilds on world:changed.

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';

const DEFAULT_COLORS = Object.freeze({
  wood: '#a67c52',
  concrete: '#a0aec0',
  steel: '#4a5568',
  damaged: '#6b4423',
});

function clearGroup(group) {
  const disposables = [];
  group.traverse((c) => {
    if (c.isMesh || c.isInstancedMesh) {
      if (c.geometry && !c.userData.sharedGeo) disposables.push(c.geometry);
      if (c.material) {
        const mats = Array.isArray(c.material) ? c.material : [c.material];
        mats.forEach((m) => disposables.push(m));
      }
    }
  });
  while (group.children.length) group.remove(group.children[0]);
  disposables.forEach((d) => { if (d && typeof d.dispose === 'function') d.dispose(); });
}

function addBoxes(parent, items, colorHex) {
  if (!items.length) return;
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colorHex) });
  const mesh = new THREE.InstancedMesh(geo, mat, items.length);
  const dummy = new THREE.Object3D();
  items.forEach((it, idx) => {
    dummy.position.set(it.x, it.y, it.z);
    dummy.rotation.set(it.rotX || 0, it.rotY || 0, it.rotZ || 0);
    dummy.scale.set(it.sx, it.sy, it.sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(idx, dummy.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  parent.add(mesh);
}

export function createFenceRenderer(parent, world, config, gltfCache = null, events = null) {
  const colors = { ...DEFAULT_COLORS, ...(config?.fence?.colors || {}) };
  const target = config?.scale?.targets?.fence || { height: 1.8, width: 2.0, depth: 0.2 };
  const fenceH = Number(target.height ?? 1.8);
  const fenceW = Number(target.width ?? 2.0);
  const fenceD = Number(target.depth ?? 0.2);

  const group = new THREE.Group();
  group.name = 'built_fence_segments';
  parent.add(group);

  function rebuild() {
    clearGroup(group);
    const segments = world.objectsWith(TAGS.FENCE).filter((o) => o.kind === 'fence_segment');
    if (!segments.length) return;

    const hasGlb = Boolean(gltfCache?.has('fence_segment'));
    const glbBuckets = new Map(); // tintHex -> [tr]
    const boxBuckets = new Map(); // tintHex -> [box]
    const brokenDebris = [];
    const dummyDisposables = [];

    for (const seg of segments) {
      const f = String(seg.facing || 'N').toUpperCase();
      const isEW = f === 'E' || f === 'W';
      const rotY = isEW ? Math.PI * 0.5 : 0;
      const mat = String(seg.props?.material || 'wood');
      const hp = Number(seg.props?.hp ?? 60);
      const maxHp = Math.max(1, Number(seg.props?.maxHp ?? 60));
      const isBroken = Boolean(seg.props?.broken || seg.props?.state === 'broken' || hp <= 0);

      if (isBroken) {
        brokenDebris.push({
          x: seg.pose.x, y: 0.06, z: seg.pose.z, rotY,
          sx: fenceW * 0.72, sy: 0.12, sz: Math.max(0.32, fenceD * 1.4),
        });
        continue;
      }

      const ratio = Math.max(0.25, Math.min(1, hp / maxHp));
      const damaged = ratio < 0.99;
      const tintHex = damaged ? colors.damaged : (colors[mat] || colors.wood);
      const syScale = damaged ? (0.78 + ratio * 0.22) : 1.0;

      if (hasGlb) {
        if (!glbBuckets.has(tintHex)) glbBuckets.set(tintHex, []);
        glbBuckets.get(tintHex).push({ x: seg.pose.x, y: 0, z: seg.pose.z, rotY, sx: 1, sy: syScale, sz: 1 });
      } else {
        if (!boxBuckets.has(tintHex)) boxBuckets.set(tintHex, []);
        const hNow = fenceH * syScale;
        boxBuckets.get(tintHex).push({
          x: seg.pose.x, y: hNow * 0.5, z: seg.pose.z,
          rotY, rotZ: damaged ? 0.06 : 0,
          sx: fenceW, sy: hNow, sz: fenceD,
        });
      }
    }

    for (const [hex, list] of glbBuckets.entries()) {
      gltfCache.addInstancedAsset(group, 'fence_segment', list, dummyDisposables, { tintHex: hex });
    }
    for (const [hex, list] of boxBuckets.entries()) {
      addBoxes(group, list, hex);
    }
    addBoxes(group, brokenDebris, colors.damaged);
  }

  let unsub = null;
  if (events && typeof events.on === 'function') {
    unsub = events.on('world:changed', (evt) => {
      if (evt?.rebuildAll || evt?.kind === 'fence_segment' || evt?.type === 'addFenceSegment' ||
          evt?.type === 'upgradeFenceSegment' || evt?.type === 'breakObject' || evt?.type === 'damageBreakable') {
        rebuild();
      }
    });
  }

  rebuild();

  return {
    group,
    rebuild,
    dispose: () => {
      if (unsub) unsub();
      clearGroup(group);
      parent.remove(group);
    },
  };
}
