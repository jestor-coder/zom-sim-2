// === FENCE_RENDERER ===
// Renders built fence_segment world objects using the Kenney fence model (or box fallback),
// sized to settings.scale.targets.fence (1.8 m), tinted by material (wood/concrete/steel),
// visually showing damage, broken gaps, and distinct fence gates (two posts + darker gate panel).
// Live-rebuilds on world:changed.

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';
import { freezeStaticSubtree } from './worldRenderer.js';

const DEFAULT_COLORS = Object.freeze({
  wood: '#a67c52',
  concrete: '#a0aec0',
  steel: '#4a5568',
  damaged: '#6b4423',
  gate: '#5c3d24',
  gatePost: '#3d2817',
});

function clearGroup(group) {
  const disposables = [];
  group.traverse((c) => {
    if (c.isMesh || c.isInstancedMesh) {
      if (c.geometry && !c.userData.sharedGeo) disposables.push(c.geometry);
      if (c.material && !c.userData.sharedMat) {
        const mats = Array.isArray(c.material) ? c.material : [c.material];
        mats.forEach((m) => disposables.push(m));
      }
      if (c.isInstancedMesh && typeof c.dispose === 'function') disposables.push(c);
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
    const glbBuckets = new Map();
    const boxBuckets = new Map();
    const gatePosts = [];
    const gatePanels = [];
    // === L3.20.14 CONCRETE / STEEL LOOKS (plain boxes) ===
    const concreteSlabs = []; const concreteCaps = []; const concreteDmgSlabs = []; const concreteDmgCaps = [];
    const steelPanels = []; const steelRibs = []; const steelRails = [];
    const steelDmgPanels = []; const steelDmgRibs = []; const steelDmgRails = [];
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
      const syScale = damaged ? (0.78 + ratio * 0.22) : 1.0;

      // === GATE_VISUAL: two sturdy side posts + visibly darker low gate panel ===
      if (seg.props?.isGate) {
        const postH = fenceH * 1.05 * syScale;
        const offset = fenceW * 0.43;
        const dx = isEW ? 0 : offset;
        const dz = isEW ? offset : 0;
        gatePosts.push(
          { x: seg.pose.x - dx, y: postH * 0.5, z: seg.pose.z - dz, rotY, sx: 0.22, sy: postH, sz: 0.26 },
          { x: seg.pose.x + dx, y: postH * 0.5, z: seg.pose.z + dz, rotY, sx: 0.22, sy: postH, sz: 0.26 }
        );
        const panelH = fenceH * 0.74 * syScale;
        gatePanels.push({
          x: seg.pose.x, y: 0.14 + panelH * 0.5, z: seg.pose.z,
          rotY, rotZ: damaged ? 0.06 : 0,
          sx: fenceW * 0.72, sy: panelH, sz: Math.max(0.12, fenceD * 0.7),
        });
        continue;
      }

      if (mat === 'concrete' || mat === 'steel') {
        const hNow = fenceH * syScale;
        const along = (off) => ({ x: seg.pose.x + (isEW ? 0 : off), z: seg.pose.z + (isEW ? off : 0) });
        if (mat === 'concrete') {
          const slabH = hNow * 0.9;
          (damaged ? concreteDmgSlabs : concreteSlabs).push({ x: seg.pose.x, y: slabH * 0.5, z: seg.pose.z, rotY, rotZ: damaged ? 0.04 : 0, sx: fenceW, sy: slabH, sz: Math.max(0.16, fenceD * 1.1) });
          (damaged ? concreteDmgCaps : concreteCaps).push({ x: seg.pose.x, y: slabH + hNow * 0.05, z: seg.pose.z, rotY, sx: fenceW * 1.02, sy: hNow * 0.1, sz: Math.max(0.22, fenceD * 1.5) });
        } else {
          const panelH = hNow * 0.92;
          (damaged ? steelDmgPanels : steelPanels).push({ x: seg.pose.x, y: panelH * 0.5, z: seg.pose.z, rotY, rotZ: damaged ? 0.04 : 0, sx: fenceW, sy: panelH, sz: Math.max(0.06, fenceD * 0.45) });
          for (const off of [-fenceW * 0.46, -fenceW * 0.16, fenceW * 0.16, fenceW * 0.46]) {
            const a = along(off);
            (damaged ? steelDmgRibs : steelRibs).push({ x: a.x, y: hNow * 0.5, z: a.z, rotY, sx: 0.08, sy: hNow, sz: Math.max(0.1, fenceD * 0.8) });
          }
          (damaged ? steelDmgRails : steelRails).push({ x: seg.pose.x, y: hNow * 0.96, z: seg.pose.z, rotY, sx: fenceW * 1.02, sy: hNow * 0.08, sz: Math.max(0.12, fenceD * 0.9) });
        }
        continue;
      }
      const tintHex = damaged ? colors.damaged : (colors[mat] || colors.wood);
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
    for (const [hex, list] of boxBuckets.entries()) addBoxes(group, list, hex);
    addBoxes(group, concreteSlabs, colors.concrete);
    addBoxes(group, concreteCaps, '#b8c2cf');
    addBoxes(group, concreteDmgSlabs, '#6f7b8a');
    addBoxes(group, concreteDmgCaps, '#7d8996');
    addBoxes(group, steelPanels, colors.steel);
    addBoxes(group, steelRibs, '#2d3748');
    addBoxes(group, steelRails, '#718096');
    addBoxes(group, steelDmgPanels, '#2f3844');
    addBoxes(group, steelDmgRibs, '#232b36');
    addBoxes(group, steelDmgRails, '#4a5568');
    addBoxes(group, gatePosts, colors.gatePost);
    addBoxes(group, gatePanels, colors.gate);
    addBoxes(group, brokenDebris, colors.damaged);
    freezeStaticSubtree(group);
  }

  let unsub = null;
  if (events && typeof events.on === 'function') {
    unsub = events.on('world:changed', (evt) => {
      if (evt?.rebuildAll || evt?.kind === 'fence_segment' || evt?.type === 'addFenceSegment' ||
          evt?.type === 'upgradeFenceSegment' || (evt?.type === 'damageBreakable' && evt?.kind === 'fence_segment')) {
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

