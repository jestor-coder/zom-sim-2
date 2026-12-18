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
import { computeCriticalBadgeIcons } from '../ui/castStrip.js';
import { getContactShadowTexture } from './proceduralTextures.js';
import { createAnimTrackState, decideBotAnim } from '../bots/animState.js';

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

function badgeLabelFor(bot, cfg = null) {
  const n = String(bot?.name || '').trim();
  const base = (n && !/^bot\s*\d+$/i.test(n)) ? n.slice(0, 11) : String(bot?.id || 'B1').toUpperCase().replace('BOT', 'B');
  const crit = computeCriticalBadgeIcons(bot, cfg);
  return crit ? `${base} ${crit}` : base;
}
function drawBadgeCanvas(canvas, text, colorHex) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(12, 18, 28, 0.9)';
  ctx.strokeStyle = colorHex || '#7aa7ff'; ctx.lineWidth = 6;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(6, 6, canvas.width - 12, canvas.height - 12, 16);
  else ctx.rect(6, 6, canvas.width - 12, canvas.height - 12);
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 ${text.length > 7 ? 28 : 34}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width * 0.5, canvas.height * 0.52, canvas.width - 24);
}
function createBotBadge(text, colorHex) {
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 68;
  drawBadgeCanvas(canvas, text, colorHex);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(text.length > 3 ? 1.55 : 1.05, 0.44, 1);
  sp.position.set(0, 2.25, 0); sp.renderOrder = 18;
  return { sprite: sp, tex, mat, canvas };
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
  const movingOneShotMaxSec = Math.max(0.1, Number(config?.values?.movingOneShotMaxSec ?? 0.5));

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
    if (modelObj) modelObj.traverse((c) => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; } });
    const shGeo = new THREE.PlaneGeometry(1.15, 1.15); shGeo.rotateX(-Math.PI / 2);
    const shMat = new THREE.MeshBasicMaterial({ map: getContactShadowTexture(), transparent: true, depthWrite: false });
    const shMesh = new THREE.Mesh(shGeo, shMat); shMesh.position.y = 0.03; group.add(shMesh); ownedDisposables.push(shGeo, shMat);

    if (botLog) botLog.setAnimInfo(bot.id, modelName, clipCount);

    const ringGeo = new THREE.RingGeometry(0.36, 0.52, 20);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(bot.color), side: THREE.DoubleSide });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.05;
    group.add(ring);
    ownedDisposables.push(ringGeo, ringMat);

    const bLabel = badgeLabelFor(bot, config), badge = createBotBadge(bLabel, bot.color); group.add(badge.sprite); ownedDisposables.push(badge.tex, badge.mat);
    const beamGeo = new THREE.ConeGeometry(1.35, 5.2, 10, 1, true); beamGeo.rotateX(-Math.PI * 0.5); beamGeo.translate(0, 1.15, 2.85);
    const beamMat = new THREE.MeshBasicMaterial({ color: 0xfff6c4, transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false });
    const flashBeam = new THREE.Mesh(beamGeo, beamMat); flashBeam.visible = false; group.add(flashBeam); ownedDisposables.push(beamGeo, beamMat);

    group.position.set(bot.x, 0, bot.z);
    group.rotation.y = bot.facing;
    root.add(group);

    const latest = botLog ? (botLog.getLatestActionForBot ? botLog.getLatestActionForBot(bot.id) : botLog.getLatestForBot(bot.id)) : null;
    return {
      group, modelObj, badgeSprite: badge.sprite, badge, ringMat, flashBeam, badgeKey: `${bLabel}|${bot.color}`, bot, modelKey, modelName, animator, ownedDisposables,
      heldItemName: null,
      animTrack: createAnimTrackState(bot, latest ? latest.seq : 0),
    };
  }

  function disposeBotNode(rec) {
    if (rec.animator) rec.animator.dispose();
    rec.group.traverse((c) => { if (c.isSkinnedMesh && c.skeleton && typeof c.skeleton.dispose === 'function') c.skeleton.dispose(); });
    for (const d of rec.ownedDisposables) if (d && typeof d.dispose === 'function') d.dispose();
    root.remove(rec.group);
  }

  function clearBotNodes() { for (const rec of botNodes.values()) disposeBotNode(rec); botNodes.clear(); }

  function rebuildOutdoorDrops() {
    while (outdoorDropGroup.children.length) {
      const child = outdoorDropGroup.children[0];
      if (child.geometry) child.geometry.dispose();
      if (child.material) child.material.dispose();
      if (child.isInstancedMesh && typeof child.dispose === 'function') child.dispose();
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
  if (events) unsub = events.on('world:changed', (ev) => { if (ev?.rebuildAll || ev?.kind === 'floor_drop' || ev?.type === 'addFloorDrop' || ev?.type === 'takeFromContainer' || ev?.type === 'breakObject') rebuildOutdoorDrops(); });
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
    if (rec.badge) {
      const lbl = badgeLabelFor(bot, config), bk = `${lbl}|${bot.color}`;
      if (bk !== rec.badgeKey) { rec.badgeKey = bk; drawBadgeCanvas(rec.badge.canvas, lbl, bot.color); rec.badge.tex.needsUpdate = true; rec.badge.sprite.scale.set(lbl.length > 3 ? 1.55 : 1.05, 0.44, 1); if (rec.ringMat) rec.ringMat.color.set(bot.color); }
    }
    if (rec.badgeSprite) rec.badgeSprite.position.y = 2.25 + visualY;

    if (simDt <= 0) {
      rec.animator.update(0);
      syncHeldItem(rec, bot);
      if (botLog && botLog.setAnimState) botLog.setAnimState(bot.id, rec.animator.current, rec.animator.isPlayingOneShot());
      return;
    }

    const latest = botLog ? (botLog.getLatestActionForBot ? botLog.getLatestActionForBot(bot.id) : botLog.getLatestForBot(bot.id)) : null;
    const decision = decideBotAnim(bot, rec.animTrack, simDt, {
      current: rec.animator.current,
      isPlayingOneShot: rec.animator.isPlayingOneShot(),
    }, {
      fadeSec, walkRefSpeed, runRefSpeed, vaultDuration, runSpeedThreshold, movingOneShotMaxSec,
      latestLog: latest,
      jumpClipDuration: rec.animator.getClipDuration('Jump'),
    });

    if (decision.cmd === 'play') rec.animator.play(decision.name, decision.opts);
    rec.animator.update(simDt);
    syncHeldItem(rec, bot);
    if (botLog && botLog.setAnimState) {
      botLog.setAnimState(bot.id, rec.animator.current, rec.animator.isPlayingOneShot());
    }
  }

  function sync(bots, simDt = 0, timeInfo = null) {
    const hr = Number(timeInfo?.hourFloat ?? timeInfo?.hour ?? 12), isNightBeam = hr >= 19.5 || hr < 6.0;
    const visibleBots = Array.isArray(bots) ? bots.filter((b) => b && !b.escaped && !b.turned) : [];
    if (visibleBots.length === 0) { if (botNodes.size > 0) clearBotNodes(); return; }
    const activeIds = new Set(visibleBots.map((b) => b.id));
    for (const [id, rec] of botNodes.entries()) {
      if (!activeIds.has(id)) { disposeBotNode(rec); botNodes.delete(id); }
    }
    const sepMinM = 0.85, maxOffM = 0.42, blend = simDt > 0 ? Math.min(1, simDt * 10) : 1;
    for (let i = 0; i < visibleBots.length; i += 1) {
      const bot = visibleBots[i];
      let rec = botNodes.get(bot.id);
      if (!rec) { rec = buildBotNode(bot, i); botNodes.set(bot.id, rec); }
      rec.bot = bot;
      let txOff = 0; let tzOff = 0;
      if (!bot.dead && !bot.vault) {
        for (let j = 0; j < visibleBots.length; j += 1) {
          if (i === j) continue;
          const other = visibleBots[j];
          if (!other || other.dead || other.vault) continue;
          const dx = bot.x - other.x, dz = bot.z - other.z, d = Math.hypot(dx, dz);
          if (d >= sepMinM) continue;
          const push = (sepMinM - d) * 0.5;
          if (d > 0.02) { txOff += (dx / d) * push; tzOff += (dz / d) * push; }
          else { const s = i < j ? -1 : 1; txOff += Math.cos(bot.facing || 0) * push * s; tzOff -= Math.sin(bot.facing || 0) * push * s; }
        }
        const oLen = Math.hypot(txOff, tzOff);
        if (oLen > maxOffM) { txOff = (txOff / oLen) * maxOffM; tzOff = (tzOff / oLen) * maxOffM; }
        if (oLen > 0.005 && typeof world?.sweepMove === 'function') {
          const safe = world.sweepMove({ x: bot.x, z: bot.z }, { x: bot.x + txOff, z: bot.z + tzOff }, 0.3);
          txOff = safe.x - bot.x; tzOff = safe.z - bot.z;
        }
      }
      rec.visOffX = (Number(rec.visOffX) || 0) + (txOff - (Number(rec.visOffX) || 0)) * blend;
      rec.visOffZ = (Number(rec.visOffZ) || 0) + (tzOff - (Number(rec.visOffZ) || 0)) * blend;
      rec.group.position.set(bot.x + rec.visOffX, 0, bot.z + rec.visOffZ);
      rec.group.rotation.y = bot.facing;
      if (rec.flashBeam) rec.flashBeam.visible = Boolean(isNightBeam && !bot.dead && !bot.escaped && bot.currentAction?.type !== 'rest');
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
      const b = rec.bot; const px = rec.group.position.x, pz = rec.group.position.z;
      const box = new THREE.Box3(new THREE.Vector3(px - 0.55, 0, pz - 0.55), new THREE.Vector3(px + 0.55, 2.0, pz + 0.55));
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
        oneShot: rec.animator ? rec.animator.isPlayingOneShot() : false,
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
      if (child.isInstancedMesh && typeof child.dispose === 'function') child.dispose();
      outdoorDropGroup.remove(child);
    }
    scene.remove(root);
    scene.remove(outdoorDropGroup);
  }

  return { root, sync, pickBotAt, rebuildOutdoorDrops, getAnimReport, dispose };
}

// === LIVE PROBE FOR WC-L3-32 (moving bot returns to walk/run after vault & attack one-shots) ===
export function buildL3AnimLiveProbe(gltfCache, config = null) {
  if (!gltfCache) return null;
  const cloned = gltfCache.cloneInstance(SURVIVOR_MODEL_KEYS[0]);
  if (!cloned || !cloned.object) return null;
  const animCfg = config?.anim || {};
  const fadeSec = Math.max(0, Number(animCfg.fade ?? 0.2));
  const movingOneShotMaxSec = Math.max(0.1, Number(config?.values?.movingOneShotMaxSec ?? 0.5));
  const animator = createBotAnimator(cloned.object, cloned.clips || [], { fade: fadeSec });
  const fakeBot = { id: 'bot_probe', x: 0, z: 0, hp: 100, dead: false, running: false, heldItem: 'bat', lastAttackSeq: 0, lastAttackWeapon: null, vault: null, currentAction: null, path: [{ tx: 0, tz: 0 }, { tx: 5, tz: 0 }], pathIndex: 1 };
  const track = createAnimTrackState(fakeBot, 0);
  const step = (dt) => {
    const d = decideBotAnim(fakeBot, track, dt, { current: animator.current, isPlayingOneShot: animator.isPlayingOneShot() }, {
      fadeSec, walkRefSpeed: Number(animCfg.walkRefSpeed ?? 1.4), runRefSpeed: Number(animCfg.runRefSpeed ?? 3.5),
      vaultDuration: Number(animCfg.vaultDuration ?? 0.9), runSpeedThreshold: Number(config?.bots?.runSpeedThreshold ?? 2.5),
      movingOneShotMaxSec, jumpClipDuration: animator.getClipDuration('Jump'),
    });
    if (d.cmd === 'play') animator.play(d.name, d.opts);
    animator.update(dt);
  };

  fakeBot.vault = { t: 0, dur: 0.4, startX: 0, startZ: 0, endX: 1, endZ: 0, windowId: 'w_test' };
  for (let i = 0; i < 8; i += 1) { fakeBot.vault.t += 0.05; fakeBot.x += 0.12; step(0.05); }
  fakeBot.vault = null;
  let afterVaultWalk = false;
  for (let i = 0; i < 20; i += 1) {
    fakeBot.x += 0.12; step(0.05);
    if ((animator.current === 'walk' || animator.current === 'run') && !animator.isPlayingOneShot()) { afterVaultWalk = true; break; }
  }

  fakeBot.lastAttackSeq = 1; fakeBot.lastAttackWeapon = 'bat';
  step(0.05);
  let afterAttackWalk = false;
  for (let i = 0; i < 20; i += 1) {
    fakeBot.x += 0.12; step(0.05);
    if ((animator.current === 'walk' || animator.current === 'run') && !animator.isPlayingOneShot()) { afterAttackWalk = true; break; }
  }
  const endAnim = animator.current;
  const endOneShot = animator.isPlayingOneShot();
  animator.dispose();
  return { live: true, pass: afterVaultWalk && afterAttackWalk, details: `live mixer: afterVault=${afterVaultWalk} afterAttack=${afterAttackWalk} end=${endAnim} oneShot=${endOneShot}` };
}
