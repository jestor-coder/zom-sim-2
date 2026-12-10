// === BOT_RENDERER ===
// Renders the 4 test bots using the 4 animated Quaternius survivor models
// (Matt, Lis, Sam, Shaun) with independent skeletons, per-bot AnimationMixers,
// speed-matched walk/run playback, held-item visibility, visual window-vault arc,
// and coloured name badges (no body colour tint), plus outdoor floor_drop parcels.

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';
import { ASSET_MANIFEST, SURVIVOR_MODEL_KEYS } from '../assets/manifest.js';
import { createBotAnimator } from './botAnimator.js';
import { configureHeldItems, setHeldItem, actionToWeaponNode, itemIdToWeaponNode } from './heldItem.js';

const ONE_SHOT_LOOP_ACTIONS = new Set([
  'chop', 'chopTree', 'breakWindow', 'breakDoor',
  'barricade', 'barricadeDoor', 'barricadeWindow',
]);

export function computeVaultVisualY(vault, config) {
  if (!vault || !(vault.dur > 0)) return 0;
  const u = Math.max(0, Math.min(1, vault.t / vault.dur));
  const sillHeight = Number(config?.windows?.sillHeight ?? 1.0);
  const clearance = Number(config?.anim?.vaultClearance ?? 0.15);
  return Math.sin(Math.PI * u) * (sillHeight + clearance);
}

function extractModelName(modelKey) {
  const path = ASSET_MANIFEST[modelKey]?.path || modelKey;
  const file = String(path).split('/').pop() || modelKey;
  return file.replace(/\.gltf$|\.glb$/i, '');
}

function pickSurvivorModelKey(botId, fallbackIdx = 0) {
  const match = String(botId || '').match(/(\d+)$/);
  const idx = match ? Math.max(0, Number(match[1]) - 1) : fallbackIdx;
  return SURVIVOR_MODEL_KEYS[idx % SURVIVOR_MODEL_KEYS.length];
}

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
  return { sprite: sp, tex, mat };
}

export function createBotRenderer(scene, world, gltfCache, events = null, options = {}) {
  const config = options.config || null;
  const botLog = options.botLog || null;
  const logger = options.log || null;
  configureHeldItems(config);

  const animCfg = config?.anim || {};
  const walkRefSpeed = Math.max(0.1, Number(animCfg.walkRefSpeed ?? 1.4));
  const runRefSpeed = Math.max(0.1, Number(animCfg.runRefSpeed ?? 3.5));
  const fadeSec = Math.max(0, Number(animCfg.fade ?? 0.2));
  const vaultDuration = Math.max(0.1, Number(animCfg.vaultDuration ?? 0.9));
  const runSpeedThreshold = Math.max(0.1, Number(config?.bots?.runSpeedThreshold ?? 2.5));

  const root = new THREE.Group();
  root.name = 'bots_group';
  scene.add(root);

  const outdoorDropGroup = new THREE.Group();
  outdoorDropGroup.name = 'outdoor_floor_drops';
  scene.add(outdoorDropGroup);

  const botNodes = new Map();
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hitPt = new THREE.Vector3();

  if (botLog && gltfCache) {
    SURVIVOR_MODEL_KEYS.forEach((modelKey, i) => {
      const entry = gltfCache.getEntry(modelKey);
      const count = Array.isArray(entry?.clips) ? entry.clips.length : 0;
      botLog.setAnimInfo(`bot${i + 1}`, extractModelName(modelKey), count);
    });
  }

  function buildBotNode(bot, idx) {
    const group = new THREE.Group();
    group.name = `mesh_${bot.id}`;
    const ownedDisposables = [];

    const modelKey = pickSurvivorModelKey(bot.id, idx);
    const modelName = extractModelName(modelKey);
    const cloned = gltfCache ? gltfCache.cloneInstance(modelKey) : null;
    let modelObj = null;
    let animator = null;
    let clipCount = 0;

    if (cloned && cloned.object) {
      modelObj = cloned.object;
      setHeldItem(modelObj, null, config);
      group.add(modelObj);
      clipCount = Array.isArray(cloned.clips) ? cloned.clips.length : 0;
      animator = createBotAnimator(modelObj, cloned.clips || [], { fade: fadeSec, logger });
    } else {
      modelObj = createFallbackBotMesh(bot.color);
      modelObj.traverse((c) => {
        if (c.geometry) ownedDisposables.push(c.geometry);
        if (c.material) ownedDisposables.push(c.material);
      });
      group.add(modelObj);
      animator = createBotAnimator(modelObj, [], { fade: fadeSec, logger });
    }

    if (botLog) botLog.setAnimInfo(bot.id, modelName, clipCount);

    const ringGeo = new THREE.RingGeometry(0.36, 0.52, 20);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(bot.color), side: THREE.DoubleSide });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.05;
    group.add(ring);
    ownedDisposables.push(ringGeo, ringMat);

    const shortLabel = bot.id.toUpperCase().replace('BOT', 'B');
    const badge = createBotBadge(shortLabel, bot.color);
    group.add(badge.sprite);
    ownedDisposables.push(badge.tex, badge.mat);

    group.position.set(bot.x, 0, bot.z);
    group.rotation.y = bot.facing;
    root.add(group);

    const latest = botLog ? (botLog.getLatestActionForBot ? botLog.getLatestActionForBot(bot.id) : botLog.getLatestForBot(bot.id)) : null;
    return {
      group, modelObj, badgeSprite: badge.sprite, bot, modelKey, modelName, animator, ownedDisposables,
      heldItemName: null, activeVaultRef: null, playedDeath: false,
      lastAttackSeq: bot.lastAttackSeq || 0, lastHp: bot.hp, prevX: bot.x, prevZ: bot.z,
      lastLogSeq: latest ? latest.seq : 0,
    };
  }

  function disposeBotNode(rec) {
    if (rec.animator) rec.animator.dispose();
    for (const d of rec.ownedDisposables) if (d && typeof d.dispose === 'function') d.dispose();
    root.remove(rec.group);
  }

  function clearBotNodes() { for (const rec of botNodes.values()) disposeBotNode(rec); botNodes.clear(); }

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
  if (events) unsub = events.on('world:changed', () => rebuildOutdoorDrops());
  rebuildOutdoorDrops();

  function syncHeldItem(rec, bot) {
    if (!rec.modelObj || !rec.animator) return;
    const actNode = actionToWeaponNode(rec.animator.current, config);
    const eqNode = bot?.heldItem ? itemIdToWeaponNode(bot.heldItem, config) : null;
    const desired = actNode || eqNode || null;
    if (desired !== rec.heldItemName) {
      setHeldItem(rec.modelObj, desired, config);
      rec.heldItemName = desired;
    }
  }

  function updateBotAnimation(rec, bot, simDt) {
    if (!rec.animator) return;

    const visualY = bot.vault ? computeVaultVisualY(bot.vault, config) : 0;
    if (rec.modelObj) rec.modelObj.position.y = visualY;
    if (rec.badgeSprite) rec.badgeSprite.position.y = 2.25 + visualY;

    if (simDt <= 0) { rec.animator.update(0); syncHeldItem(rec, bot); return; }
    if (bot.dead) {
      if (!rec.playedDeath) {
        rec.playedDeath = true;
        rec.animator.play('death', { loop: false, fade: fadeSec, clampWhenFinished: true, returnToIdle: false });
      }
      rec.animator.update(simDt);
      syncHeldItem(rec, bot);
      return;
    }

    const dx = bot.x - rec.prevX;
    const dz = bot.z - rec.prevZ;
    rec.prevX = bot.x;
    rec.prevZ = bot.z;
    const dist = Math.hypot(dx, dz);
    const moveSpeed = dist / simDt;

    const latest = botLog ? (botLog.getLatestActionForBot ? botLog.getLatestActionForBot(bot.id) : botLog.getLatestForBot(bot.id)) : null;

    if (bot.vault) {
      if (latest && latest.seq !== rec.lastLogSeq) rec.lastLogSeq = latest.seq;
      if (rec.activeVaultRef !== bot.vault) {
        rec.activeVaultRef = bot.vault;
        const jumpDur = rec.animator.getClipDuration('Jump');
        const dur = Math.max(0.05, Number(bot.vault.dur) || vaultDuration);
        const timeScale = jumpDur > 0 ? (jumpDur / dur) : 1;
        rec.animator.play('Jump', {
          loop: false,
          fade: Math.min(fadeSec, 0.08),
          timeScale,
          returnToIdle: false,
        });
      }
      rec.animator.update(simDt);
      syncHeldItem(rec, bot);
      return;
    }

    rec.activeVaultRef = null;

    if ((bot.lastAttackSeq || 0) !== rec.lastAttackSeq) {
      rec.lastAttackSeq = bot.lastAttackSeq || 0;
      const w = bot.lastAttackWeapon || bot.heldItem || 'fists';
      const clipKey = (w === 'pistol' || w === 'shotgun' || w === 'rifle') ? 'attack_gun' : (w === 'fists' ? 'attack_fists' : 'attack_melee');
      rec.animator.play(clipKey, { loop: false, fade: Math.min(fadeSec, 0.1), timeScale: 1 });
    } else if (bot.hp < rec.lastHp) {
      rec.animator.play('hit', { loop: false, fade: Math.min(fadeSec, 0.1), timeScale: 1 });
    }
    rec.lastHp = bot.hp;

    if (latest && latest.seq !== rec.lastLogSeq) {
      rec.lastLogSeq = latest.seq;
      if (latest.action && latest.action !== 'moveTo' && latest.action !== 'vault') {
        if (!(latest.action === 'climbWindow' && latest.ok)) {
          const animName = latest.ok ? latest.action : 'fail';
          const isOneShotScriptAction = !bot.currentAction && ONE_SHOT_LOOP_ACTIONS.has(animName);
          rec.animator.play(animName, {
            loop: isOneShotScriptAction ? false : undefined,
            fade: fadeSec,
            timeScale: 1,
          });
        }
      }
    }

    if (moveSpeed > 0.05) {
      const isRun = moveSpeed > runSpeedThreshold;
      const refSpeed = isRun ? runRefSpeed : walkRefSpeed;
      const timeScale = Math.min(3.5, Math.max(0.2, moveSpeed / refSpeed));
      rec.animator.play(isRun ? 'run' : 'walk', { loop: true, fade: fadeSec, timeScale });
    } else if (bot.currentAction && bot.currentAction.type && bot.currentAction.type !== 'moveTo') {
      rec.animator.play(bot.currentAction.type, { fade: fadeSec, timeScale: 1 });
    } else if (!rec.animator.isPlayingOneShot()) {
      rec.animator.play('idle', { loop: true, fade: fadeSec, timeScale: 1 });
    }

    rec.animator.update(simDt);
    syncHeldItem(rec, bot);
  }

  function sync(bots, simDt = 0) {
    if (!Array.isArray(bots) || bots.length === 0) { if (botNodes.size > 0) clearBotNodes(); return; }

    const activeIds = new Set(bots.map((b) => b.id));
    for (const [id, rec] of botNodes.entries()) {
      if (!activeIds.has(id)) { disposeBotNode(rec); botNodes.delete(id); }
    }

    for (let i = 0; i < bots.length; i += 1) {
      const bot = bots[i];
      let rec = botNodes.get(bot.id);
      if (!rec) { rec = buildBotNode(bot, i); botNodes.set(bot.id, rec); }
      rec.bot = bot;
      rec.group.position.set(bot.x, 0, bot.z);
      rec.group.rotation.y = bot.facing;
      updateBotAnimation(rec, bot, simDt);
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
      if (dist < bestDist) { bestDist = dist; bestBot = b; }
    }
    return bestBot;
  }

  function getAnimReport() {
    const out = [];
    for (const rec of botNodes.values()) {
      out.push({
        botId: rec.bot.id,
        model: rec.modelName,
        modelKey: rec.modelKey,
        clips: rec.animator ? rec.animator.getClipCount() : 0,
        current: rec.animator ? rec.animator.current : 'idle',
      });
    }
    return out;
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

  return { root, sync, pickBotAt, rebuildOutdoorDrops, getAnimReport, dispose };
}
