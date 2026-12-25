// === HELI_SEATS (L3.20.16) ===
// Visual only: each bot that boarded the helicopter (bot.escaped) is shown sitting on its own
// bench seat inside the cabin (up to 4), facing out the open door, while the helicopter is landed.
// Uses a copy of the bot's own survivor model in a seated pose; falls back to a simple seated figure.

import { SURVIVOR_MODEL_KEYS } from '../assets/manifest.js';
import { setHeldItem, itemIdToWeaponNode } from '../render/heldItem.js';

function modelKeyForBot(botId, idx) {
  const match = String(botId || '').match(/(\d+)$/);
  const i = match ? Math.max(0, Number(match[1]) - 1) : idx;
  return SURVIVOR_MODEL_KEYS[i % SURVIVOR_MODEL_KEYS.length];
}

// Bend the legs into a sitting pose (thighs forward, shins down). Bone names as loaded by GLTFLoader.
export function poseSeated(modelObj) {
  const bones = {};
  modelObj.traverse((b) => { if (b.isBone) bones[b.name] = b; });
  const rx = (n, a) => { if (bones[n]) bones[n].rotation.x += a; };
  rx('UpperLegL', -Math.PI / 2); rx('UpperLegR', -Math.PI / 2);
  rx('LowerLegL', Math.PI / 2); rx('LowerLegR', Math.PI / 2);
  modelObj.updateMatrixWorld(true);
  return Boolean(bones.UpperLegL && bones.UpperLegR);
}

export function createHeliSeats(THREE, seatSlots, gltfCache = null, config = null) {
  const seated = new Map(); // botId -> { slot, obj }
  const owned = [];

  function simpleFigure(colorHex) {
    const g = new THREE.Group();
    const body = new THREE.MeshLambertMaterial({ color: new THREE.Color(colorHex || '#7aa7ff') });
    const dark = new THREE.MeshLambertMaterial({ color: new THREE.Color('#2d3748') });
    const skin = new THREE.MeshLambertMaterial({ color: new THREE.Color('#f6d5b0') });
    owned.push(body, dark, skin);
    const mk = (geo, m, x, y, z) => { owned.push(geo); const mesh = new THREE.Mesh(geo, m); mesh.position.set(x, y, z); g.add(mesh); };
    mk(new THREE.BoxGeometry(0.42, 0.6, 0.24), body, 0, 0.3, 0);
    mk(new THREE.BoxGeometry(0.26, 0.28, 0.26), skin, 0, 0.76, 0);
    for (const s of [-1, 1]) {
      mk(new THREE.BoxGeometry(0.15, 0.14, 0.46), dark, s * 0.11, 0.07, 0.24);
      mk(new THREE.BoxGeometry(0.15, 0.42, 0.14), dark, s * 0.11, -0.2, 0.44);
    }
    return g;
  }

  function buildSeated(bot, idx) {
    const cloned = gltfCache ? gltfCache.cloneInstance(modelKeyForBot(bot.id, idx)) : null;
    if (cloned && cloned.object) {
      const obj = cloned.object;
      setHeldItem(obj, bot.heldItem ? itemIdToWeaponNode(bot.heldItem, config) : null, config);
      if (cloned.clips && cloned.clips.length) {
        const mixer = new THREE.AnimationMixer(obj);
        const idle = cloned.clips.find((c) => c.name === 'Idle') || cloned.clips[0];
        mixer.clipAction(idle).play();
        mixer.update(0.05);
      }
      poseSeated(obj);
      // the survivor rig's hips sit ~0.5 m behind its origin; shift so the hips rest on the bench
      obj.position.z += 0.5;
      return obj;
    }
    return simpleFigure(bot.color);
  }

  // bots: current bot bodies; landed: helicopter is on the pad
  function update(bots, landed) {
    if (!landed) {
      for (const s of seated.values()) s.slot.visible = false;
      return;
    }
    const list = Array.isArray(bots) ? bots : [];
    let idx = 0;
    for (const bot of list) {
      if (!bot) continue;
      const myIdx = idx; idx += 1;
      if (!bot.escaped || seated.has(bot.id) || seated.size >= seatSlots.length) continue;
      const slot = seatSlots[seated.size];
      const obj = buildSeated(bot, myIdx);
      obj.userData.heliSeatBotId = bot.id;
      slot.add(obj);
      seated.set(bot.id, { slot, obj });
    }
    for (const s of seated.values()) s.slot.visible = true;
  }

  function getReport() {
    return [...seated.entries()].map(([botId, s]) => ({ botId, seat: s.slot.name, attached: s.obj.parent === s.slot, visible: s.slot.visible }));
  }

  function dispose() {
    for (const s of seated.values()) s.slot.remove(s.obj);
    seated.clear();
    for (const d of owned) d.dispose();
  }

  return { update, getReport, dispose };
}
