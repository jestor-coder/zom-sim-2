// === BOT_RENDERER ===
// Renders the 4 test bots using Quaternius Characters_Matt (already in manifest.js as
// 'refFigure'), cloned via gltfCache and tinted 4 distinct colours, plus outdoor floor_drop
// parcels so dropped items appear and disappear visually in sync with world state.

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';

function createFallbackBotMesh(colorHex) {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colorHex) });
  const darkMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#2d3748') });
  const skinMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#f6d5b0') });

  const legGeo = new THREE.BoxGeometry(0.16, 0.80, 0.18);
  const lLeg = new THREE.Mesh(legGeo, darkMat); lLeg.position.set(-0.11, 0.40, 0);
  const rLeg = new THREE.Mesh(legGeo, darkMat); rLeg.position.set(0.11, 0.40, 0);
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.62, 0.24), bodyMat);
  torso.position.set(0, 1.11, 0);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.30, 0.26), skinMat);
  head.position.set(0, 1.60, 0);
  g.add(lLeg, rLeg, torso, head);
  return g;
}

function createBotBadge(text, colorHex) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(15, 22, 30, 0.88)';
  ctx.strokeStyle = colorHex;
  ctx.lineWidth = 6;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(6, 6, 116, 52, 12);
  else ctx.rect(6, 6, 116, 52);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 30px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 33);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(0.95, 0.48, 1);
  sp.position.set(0, 2.25, 0);
  sp.renderOrder = 18;
  return sp;
}

function applyTintToModel(root, colorHex) {
  const tint = new THREE.Color(colorHex);
  const white = new THREE.Color('#ffffff');
  // Blend 55% toward bot colour so texture details stay visible while clearly tinted
  const blended = white.clone().lerp(tint, 0.58);
  root.traverse((child) => {
    if (!child.isMesh || !child.material) return;
    const cloneMat = (m) => {
      const c = m.clone();
      if (c.color) c.color.multiply(blended);
      c.needsUpdate = true;
      return c;
    };
    child.material = Array.isArray(child.material) ? child.material.map(cloneMat) : cloneMat(child.material);
  });
}

export function createBotRenderer(scene, world, gltfCache, events = null) {
  const root = new THREE.Group();
  root.name = 'bots_group';
  scene.add(root);

  const outdoorDropGroup = new THREE.Group();
  outdoorDropGroup.name = 'outdoor_floor_drops';
  scene.add(outdoorDropGroup);

  const botNodes = new Map(); // botId -> { group, botRef }
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hitPt = new THREE.Vector3();

  function buildBotNode(bot) {
    const group = new THREE.Group();
    group.name = `mesh_${bot.id}`;

    const cloned = gltfCache ? gltfCache.cloneInstance('refFigure') : null;
    if (cloned) {
      applyTintToModel(cloned, bot.color);
      group.add(cloned);
    } else {
      group.add(createFallbackBotMesh(bot.color));
    }

    const ringGeo = new THREE.RingGeometry(0.36, 0.52, 20);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(bot.color), side: THREE.DoubleSide });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.05;
    group.add(ring);

    const shortLabel = bot.id.toUpperCase().replace('BOT', 'B');
    group.add(createBotBadge(shortLabel, bot.color));

    root.add(group);
    return { group, bot };
  }

  function clearBotNodes() {
    for (const rec of botNodes.values()) {
      rec.group.traverse((c) => {
        if (c.geometry && !c.userData.sharedGeo) c.geometry.dispose();
        if (c.material) {
          const mats = Array.isArray(c.material) ? c.material : [c.material];
          mats.forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); });
        }
      });
      root.remove(rec.group);
    }
    botNodes.clear();
  }

  function rebuildOutdoorDrops() {
    while (outdoorDropGroup.children.length) {
      const child = outdoorDropGroup.children[0];
      if (child.geometry) child.geometry.dispose();
      if (child.material) child.material.dispose();
      outdoorDropGroup.remove(child);
    }
    const drops = world.objectsWith(TAGS.FLOOR_DROP).filter((o) => !o.props?.buildingId);
    if (!drops.length) return;

    const geo = new THREE.BoxGeometry(0.68, 0.24, 0.52);
    const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#ecc94b') });
    const inst = new THREE.InstancedMesh(geo, mat, drops.length);
    const dummy = new THREE.Object3D();
    drops.forEach((d, i) => {
      dummy.position.set(d.pose.x, 0.14, d.pose.z);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    outdoorDropGroup.add(inst);
  }

  let unsub = null;
  if (events) {
    unsub = events.on('world:changed', () => rebuildOutdoorDrops());
  }
  rebuildOutdoorDrops();

  function sync(bots) {
    if (!Array.isArray(bots) || bots.length === 0) {
      if (botNodes.size > 0) clearBotNodes();
      return;
    }

    const activeIds = new Set(bots.map((b) => b.id));
    for (const [id, rec] of botNodes.entries()) {
      if (!activeIds.has(id)) {
        root.remove(rec.group);
        botNodes.delete(id);
      }
    }

    for (const bot of bots) {
      let rec = botNodes.get(bot.id);
      if (!rec) {
        rec = buildBotNode(bot);
        botNodes.set(bot.id, rec);
      }
      rec.bot = bot;
      rec.group.position.set(bot.x, 0, bot.z);
      rec.group.rotation.y = bot.facing;
    }
  }

  function pickBotAt(clientX, clientY, domElement, camera) {
    if (botNodes.size === 0) return null;
    const rect = domElement.getBoundingClientRect();
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);

    let bestBot = null;
    let bestDist = Infinity;

    for (const rec of botNodes.values()) {
      const b = rec.bot;
      const box = new THREE.Box3(
        new THREE.Vector3(b.x - 0.55, 0, b.z - 0.55),
        new THREE.Vector3(b.x + 0.55, 2.0, b.z + 0.55)
      );
      const hit = raycaster.ray.intersectBox(box, hitPt);
      if (!hit) continue;
      const dist = raycaster.ray.origin.distanceTo(hit);
      if (dist < bestDist) {
        bestDist = dist;
        bestBot = b;
      }
    }
    return bestBot;
  }

  function dispose() {
    if (unsub) unsub();
    clearBotNodes();
    while (outdoorDropGroup.children.length) {
      const child = outdoorDropGroup.children[0];
      if (child.geometry) child.geometry.dispose();
      if (child.material) child.material.dispose();
      outdoorDropGroup.remove(child);
    }
    scene.remove(root);
    scene.remove(outdoorDropGroup);
  }

  return { root, sync, pickBotAt, rebuildOutdoorDrops, dispose };
}
