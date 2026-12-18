// === ZOMBIE_RENDERER ===
// Renders zombies using the 4 Quaternius zombie models (Zombie_Basic, Zombie_Chubby,
// Zombie_Ribcage, Zombie_Arm) scaled via autoScale "zombie" (1.75 m), each with its own
// SkeletonUtils-cloned skeleton and THREE.AnimationMixer. Falls back cleanly to Idle.

import * as THREE from 'three';
import { ZOMBIE_MODEL_KEYS } from '../assets/manifest.js';
import { createBotAnimator } from './botAnimator.js';
import { getContactShadowTexture } from './proceduralTextures.js';

function createFallbackZombieMesh() {
  const g = new THREE.Group();
  const skinMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#689f68') });
  const clothMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#4a5568') });
  const legGeo = new THREE.BoxGeometry(0.16, 0.80, 0.18);
  const lLeg = new THREE.Mesh(legGeo, clothMat); lLeg.position.set(-0.11, 0.40, 0);
  const rLeg = new THREE.Mesh(legGeo, clothMat); rLeg.position.set(0.11, 0.40, 0);
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.62, 0.24), clothMat);
  torso.position.set(0, 1.11, 0);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.30, 0.26), skinMat);
  head.position.set(0, 1.60, 0);
  g.add(lLeg, rLeg, torso, head);
  return g;
}

function findFirstSkinnedMesh(root) {
  let found = null;
  root.traverse((c) => {
    if (!found && c.isSkinnedMesh && c.skeleton?.bones?.length > 0) found = c;
  });
  return found;
}

export function buildL2Step4LiveProbe(gltfCache) {
  if (!gltfCache) return null;
  const models = [];
  const clones = [];

  for (const key of ZOMBIE_MODEL_KEYS) {
    const entry = gltfCache.getEntry(key);
    const cloned = gltfCache.cloneInstance(key);
    if (!entry || !cloned || !cloned.object) {
      models.push({ key, loaded: false, hasSkinnedMesh: false });
      continue;
    }
    const mesh = findFirstSkinnedMesh(cloned.object);
    models.push({ key, loaded: true, hasSkinnedMesh: Boolean(mesh), height: entry.measured?.height ?? null });
    clones.push({ key, object: cloned.object, mesh });
  }

  let skeletonsIndependent = false;
  let detail = 'zombie models not loaded';
  if (clones.length >= 2) {
    const a = clones[0];
    const b = clones[1];
    const dup = gltfCache.cloneInstance(ZOMBIE_MODEL_KEYS[0]);
    const dupMesh = dup?.object ? findFirstSkinnedMesh(dup.object) : null;
    if (a.mesh && b.mesh && dupMesh) {
      const boneA = a.mesh.skeleton.bones[0];
      const boneB = b.mesh.skeleton.bones[0];
      const boneDup = dupMesh.skeleton.bones[0];
      const bRot = boneB.rotation.y;
      const dRot = boneDup.rotation.y;
      boneA.rotation.y += 0.55;
      a.object.updateMatrixWorld(true);
      b.object.updateMatrixWorld(true);
      dup.object.updateMatrixWorld(true);
      const distinct = a.mesh.skeleton !== b.mesh.skeleton && a.mesh.skeleton !== dupMesh.skeleton &&
        boneA !== boneB && boneA !== boneDup;
      skeletonsIndependent = distinct && boneB.rotation.y === bRot && boneDup.rotation.y === dRot;
      detail = skeletonsIndependent ? '4 zombie models loaded with independent skeletons' : `distinct=${distinct}`;
    }
  }
  return { live: true, models, skeletonsIndependent, detail };
}

function pickAttackClip(animator) {
  if (animator.hasClip('Punch')) return 'Punch';
  if (animator.hasClip('Idle_Attack')) return 'Idle_Attack';
  return 'idle';
}

export function createZombieRenderer(scene, gltfCache, options = {}) {
  const config = options.config || null;
  const logger = options.log || null;
  const animCfg = config?.anim || {};
  const walkRefSpeed = Math.max(0.1, Number(animCfg.walkRefSpeed ?? 1.4));
  const runRefSpeed = Math.max(0.1, Number(animCfg.runRefSpeed ?? 3.5));
  const fadeSec = Math.max(0, Number(animCfg.fade ?? 0.2));

  const root = new THREE.Group();
  root.name = 'zombies_group';
  scene.add(root);

  const nodes = new Map();
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hitPt = new THREE.Vector3();

  function buildNode(z, idx) {
    const group = new THREE.Group();
    group.name = `mesh_${z.id}`;
    const ownedDisposables = [];

    const modelKey = z.modelKey || ZOMBIE_MODEL_KEYS[idx % ZOMBIE_MODEL_KEYS.length];
    const cloned = gltfCache ? gltfCache.cloneInstance(modelKey) : null;
    let animator = null;

    let zModel = null;
    if (cloned && cloned.object) {
      zModel = cloned.object;
      group.add(zModel);
      animator = createBotAnimator(zModel, cloned.clips || [], { fade: fadeSec, logger });
    } else {
      zModel = createFallbackZombieMesh();
      zModel.traverse((c) => {
        if (c.geometry) ownedDisposables.push(c.geometry);
        if (c.material) ownedDisposables.push(c.material);
      });
      group.add(zModel);
      animator = createBotAnimator(zModel, [], { fade: fadeSec, logger });
    }
    if (zModel) zModel.traverse((c) => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; } });
    const shGeo = new THREE.PlaneGeometry(1.15, 1.15); shGeo.rotateX(-Math.PI / 2);
    const shMat = new THREE.MeshBasicMaterial({ map: getContactShadowTexture(), transparent: true, depthWrite: false });
    const shMesh = new THREE.Mesh(shGeo, shMat); shMesh.position.y = 0.03; group.add(shMesh); ownedDisposables.push(shGeo, shMat);

    const ringGeo = new THREE.RingGeometry(0.36, 0.50, 16);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#fc8181'), side: THREE.DoubleSide });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.04;
    group.add(ring);
    ownedDisposables.push(ringGeo, ringMat);

    group.position.set(z.x, 0, z.z);
    group.rotation.y = z.facing;
    root.add(group);

    return { group, zombie: z, animator, ownedDisposables, prevX: z.x, prevZ: z.z, playedDeath: false, lastHitSeq: z.lastHitSeq || 0 };
  }

  function disposeNode(rec) {
    if (rec.animator) rec.animator.dispose();
    rec.group.traverse((c) => { if (c.isSkinnedMesh && c.skeleton && typeof c.skeleton.dispose === 'function') c.skeleton.dispose(); });
    for (const d of rec.ownedDisposables) if (d && typeof d.dispose === 'function') d.dispose();
    root.remove(rec.group);
  }

  function clearNodes() {
    for (const rec of nodes.values()) disposeNode(rec);
    nodes.clear();
  }

  function updateAnim(rec, z, simDt) {
    if (!rec.animator) return;
    if (simDt <= 0) { rec.animator.update(0); return; }

    if (z.dead || z.hp <= 0) {
      if (!rec.playedDeath) {
        rec.playedDeath = true;
        rec.animator.play('death', { loop: false, fade: fadeSec, clampWhenFinished: true, returnToIdle: false });
      }
      rec.animator.update(simDt);
      return;
    }

    const dx = z.x - rec.prevX;
    const dz = z.z - rec.prevZ;
    rec.prevX = z.x;
    rec.prevZ = z.z;
    const speed = Math.hypot(dx, dz) / simDt;

    if ((z.lastHitSeq || 0) !== rec.lastHitSeq) {
      rec.lastHitSeq = z.lastHitSeq || 0;
      if (rec.animator.hasClip('HitReact')) {
        rec.animator.play('hit', { loop: false, fade: Math.min(fadeSec, 0.1), timeScale: 1 });
      }
    } else if (!rec.animator.isPlayingOneShot()) {
    if (z.state === 'ATTACK' || (z.state === 'BREAK_BARRICADE' && speed <= 0.05)) {
      rec.animator.play(pickAttackClip(rec.animator), { loop: true, fade: fadeSec, timeScale: 1 });
    } else if (speed > 0.05) {
      if (z.state === 'CHASE' || z.state === 'ENTER_OPENING' || z.state === 'BREAK_BARRICADE') {
        rec.animator.play('run', { loop: true, fade: fadeSec, timeScale: Math.min(3.0, Math.max(0.3, speed / runRefSpeed)) });
      } else {
        rec.animator.play('walk', { loop: true, fade: fadeSec, timeScale: Math.min(2.5, Math.max(0.3, speed / walkRefSpeed)) });
      }
    } else {
      rec.animator.play('idle', { loop: true, fade: fadeSec, timeScale: 1 });
    }
    }
    rec.animator.update(simDt);
  }

  function sync(zombies, simDt = 0) {
    if (!Array.isArray(zombies) || zombies.length === 0) { if (nodes.size > 0) clearNodes(); return; }
    const deadList = zombies.filter((z) => z && (z.dead || z.hp <= 0)).sort((a, b) => Number(b.killedAtSec ?? 0) - Number(a.killedAtSec ?? 0));
    const keepDead = new Set(deadList.slice(0, 12).map((z) => z.id));
    const visibleZ = zombies.filter((z) => z && ((!z.dead && z.hp > 0) || keepDead.has(z.id)));
    const activeIds = new Set(visibleZ.map((z) => z.id));
    for (const [id, rec] of nodes.entries()) { if (!activeIds.has(id)) { disposeNode(rec); nodes.delete(id); } }
    for (let i = 0; i < visibleZ.length; i += 1) {
      const z = visibleZ[i];
      let rec = nodes.get(z.id);
      if (!rec) { rec = buildNode(z, i); nodes.set(z.id, rec); }
      rec.zombie = z; rec.group.position.set(z.x, 0, z.z); rec.group.rotation.y = z.facing;
      updateAnim(rec, z, simDt);
    }
  }

  function pickZombieAt(clientX, clientY, domElement, camera) {
    if (nodes.size === 0) return null;
    const rect = domElement.getBoundingClientRect();
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);

    let best = null;
    let bestDist = Infinity;
    for (const rec of nodes.values()) {
      const z = rec.zombie;
      const box = new THREE.Box3(
        new THREE.Vector3(z.x - 0.55, 0, z.z - 0.55),
        new THREE.Vector3(z.x + 0.55, 2.0, z.z + 0.55)
      );
      const hit = raycaster.ray.intersectBox(box, hitPt);
      if (!hit) continue;
      const d = raycaster.ray.origin.distanceTo(hit);
      if (d < bestDist) { bestDist = d; best = z; }
    }
    return best;
  }

  function dispose() { clearNodes(); scene.remove(root); }

  return { root, sync, pickZombieAt, dispose };
}
