// === BOT_ANIMATOR ===
// Per-bot THREE.AnimationMixer controller mapping logical game actions to Quaternius
// survivor clip names (substring after the last "|"), with smooth cross-fades,
// one-shot return-to-idle, missing-clip Idle fallback (logged once), and live L2 checks.

import * as THREE from 'three';
import { SURVIVOR_MODEL_KEYS } from '../assets/manifest.js';
import { probeSurvivorHeldItems } from './heldItem.js';

export const REQUIRED_SURVIVOR_CLIPS = Object.freeze([
  'Idle', 'Walk', 'Run', 'Slash', 'Duck', 'Death',
]);

export const SURVIVOR_CLIP_MAP = Object.freeze({
  idle: { clip: 'Idle', loop: true },
  walk: { clip: 'Walk', loop: true },
  run: { clip: 'Run', loop: true },
  chop: { clip: 'Slash', loop: true },
  chopTree: { clip: 'Slash', loop: true },
  breakWindow: { clip: 'Slash', loop: true },
  breakDoor: { clip: 'Slash', loop: true },
  barricade: { clip: 'Punch', loop: true },
  barricadeDoor: { clip: 'Punch', loop: true },
  barricadeWindow: { clip: 'Punch', loop: true },
  build: { clip: 'Punch', loop: true },
  buildFence: { clip: 'Punch', loop: true },
  upgradeFence: { clip: 'Punch', loop: true },
  searchContainer: { clip: 'Duck', loop: false, returnToIdle: true },
  pickUp: { clip: 'Duck', loop: false, returnToIdle: true },
  drop: { clip: 'Duck', loop: false, returnToIdle: true },
  fillWater: { clip: 'Duck', loop: false, returnToIdle: true },
  harvestGarden: { clip: 'Duck', loop: false, returnToIdle: true },
  tendGarden: { clip: 'Duck', loop: false, returnToIdle: true },
  openDoor: { clip: 'Duck', loop: false, returnToIdle: true },
  closeDoor: { clip: 'Duck', loop: false, returnToIdle: true },
  jump: { clip: 'Jump', loop: false, returnToIdle: true },
  climbWindow: { clip: 'Jump', loop: false, returnToIdle: true },
  eat: { clip: 'Yes', loop: false, returnToIdle: true },
  drink: { clip: 'Yes', loop: false, returnToIdle: true },
  useBandage: { clip: 'Yes', loop: false, returnToIdle: true },
  cure: { clip: 'Yes', loop: false, returnToIdle: true },
  useAntibiotics: { clip: 'Yes', loop: false, returnToIdle: true },
  drinkFromSource: { clip: 'Duck', loop: false, returnToIdle: true },
  fail: { clip: 'No', loop: false, returnToIdle: true },
  attack: { clip: 'Slash', loop: false, returnToIdle: true },
  attack_melee: { clip: 'Slash', loop: false, returnToIdle: true },
  attack_fists: { clip: 'Punch', loop: false, returnToIdle: true },
  attack_gun: { clip: 'Idle_Gun', loop: false, returnToIdle: true },
  shoot: { clip: 'Idle_Gun', loop: false, returnToIdle: true },
  hit: { clip: 'HitReact', loop: false, returnToIdle: true },
  death: { clip: 'Death', loop: false, clampWhenFinished: true, returnToIdle: false },
});

export function shortClipName(rawName) {
  const s = String(rawName || '');
  const idx = s.lastIndexOf('|');
  return idx >= 0 ? s.slice(idx + 1) : s;
}

export function computeSimDt(rawDt, speed, maxDt = 0.05) {
  const spd = Number(speed) || 0;
  if (spd <= 0) return 0;
  const clamped = Math.min(Math.max(Number(rawDt) || 0, 0), Math.max(0.001, Number(maxDt) || 0.05));
  return clamped * spd;
}

// === CREATE_BOT_ANIMATOR ===
export function createBotAnimator(object, clips = [], options = {}) {
  const defaultFade = Number(options.fade ?? 0.2);
  const logger = options.logger || null;
  const onMissing = typeof options.onMissing === 'function' ? options.onMissing : null;

  const mixer = new THREE.AnimationMixer(object);
  const clipsByShort = new Map();
  const actionsByShort = new Map();
  const loggedMissing = new Set();

  if (Array.isArray(clips)) {
    for (const clip of clips) {
      if (!clip || !clip.name) continue;
      const short = shortClipName(clip.name);
      if (!clipsByShort.has(short)) {
        clipsByShort.set(short, clip);
      }
    }
  }

  let currentName = 'idle';
  let currentShort = 'Idle';
  let activeAction = null;
  let activeLoop = true;
  let activeReturnToIdle = false;
  let playingOneShot = false;
  let oneShotRemaining = 0;

  function logMissingOnce(name) {
    const key = String(name || '');
    if (loggedMissing.has(key)) return;
    loggedMissing.add(key);
    const msg = `anim missing ${key}`;
    if (onMissing) onMissing(msg);
    else if (logger) logger.warn('ANIM', msg);
    else console.warn(`[v2] ${msg}`);
  }

  function getAction(shortName) {
    if (actionsByShort.has(shortName)) return actionsByShort.get(shortName);
    const clip = clipsByShort.get(shortName);
    if (!clip) return null;
    const action = mixer.clipAction(clip);
    actionsByShort.set(shortName, action);
    return action;
  }

  function getClipDuration(name) {
    const req = String(name || '');
    const spec = SURVIVOR_CLIP_MAP[req] || null;
    const short = spec ? spec.clip : req;
    const clip = clipsByShort.get(short);
    return clip && Number.isFinite(clip.duration) && clip.duration > 0 ? clip.duration : 0;
  }

  function onFinished(ev) {
    if (!ev || ev.action !== activeAction) return;
    if (!activeLoop) {
      playingOneShot = false;
      oneShotRemaining = 0;
      if (activeReturnToIdle) play('idle', { loop: true, fade: defaultFade, timeScale: 1 });
    }
  }
  mixer.addEventListener('finished', onFinished);

  function play(name, opts = {}) {
    const reqName = String(name || 'idle');
    const spec = SURVIVOR_CLIP_MAP[reqName] || null;
    let targetShort = spec ? spec.clip : (clipsByShort.has(reqName) ? reqName : null);
    let resolvedName = reqName;
    let resolvedSpec = spec;

    if (!targetShort || !clipsByShort.has(targetShort)) {
      logMissingOnce(reqName);
      targetShort = 'Idle';
      resolvedName = 'idle';
      resolvedSpec = SURVIVOR_CLIP_MAP.idle;
    }

    const wantLoop = opts.loop !== undefined
      ? Boolean(opts.loop)
      : (resolvedSpec ? Boolean(resolvedSpec.loop) : true);
    const fade = Number.isFinite(opts.fade) ? Math.max(0, opts.fade) : defaultFade;
    const timeScale = Number.isFinite(opts.timeScale) ? Math.max(0.05, opts.timeScale) : 1;
    const returnToIdle = !wantLoop && (
      opts.returnToIdle !== undefined
        ? Boolean(opts.returnToIdle)
        : (resolvedSpec ? resolvedSpec.returnToIdle !== false : true)
    );
    const clampWhenFinished = !wantLoop && (
      opts.clampWhenFinished !== undefined
        ? Boolean(opts.clampWhenFinished)
        : Boolean(resolvedSpec?.clampWhenFinished ?? false)
    );

    const nextAction = getAction(targetShort);
    currentName = resolvedName;
    currentShort = targetShort;

    if (!nextAction) { playingOneShot = false; oneShotRemaining = 0; return false; }

    const effWeight = typeof nextAction.getEffectiveWeight === 'function' ? nextAction.getEffectiveWeight() : 1;
    if (activeAction === nextAction && wantLoop && activeLoop && nextAction.isRunning() && !nextAction.paused && effWeight >= 0.99) {
      nextAction.timeScale = timeScale;
      return true;
    }

    for (const act of actionsByShort.values()) {
      if (act !== nextAction && act !== activeAction) act.stop();
    }
    if (typeof nextAction.stopFading === 'function') nextAction.stopFading();
    if (typeof nextAction.stopWarping === 'function') nextAction.stopWarping();
    nextAction.enabled = true;
    nextAction.paused = false;
    nextAction.timeScale = timeScale;
    nextAction.clampWhenFinished = clampWhenFinished;
    nextAction.setLoop(wantLoop ? THREE.LoopRepeat : THREE.LoopOnce, wantLoop ? Infinity : 1);
    nextAction.reset();
    nextAction.setEffectiveWeight(1);

    const canCrossFade = Boolean(activeAction && activeAction !== nextAction && fade > 0 && activeAction.isRunning() && !activeAction.paused);
    if (canCrossFade) {
      if (typeof activeAction.stopFading === 'function') activeAction.stopFading();
      nextAction.crossFadeFrom(activeAction, fade, false);
    } else if (activeAction && activeAction !== nextAction) {
      activeAction.stop();
    }

    nextAction.play();
    activeAction = nextAction;
    activeLoop = wantLoop;
    activeReturnToIdle = returnToIdle;
    playingOneShot = !wantLoop;
    const clipDur = nextAction.getClip ? (Number(nextAction.getClip()?.duration) || 0) : 0;
    oneShotRemaining = !wantLoop ? ((clipDur > 0 ? clipDur / timeScale : 0.6) + 0.05) : 0;
    return true;
  }

  function update(dt) {
    const safeDt = Number(dt) || 0;
    if (safeDt <= 0) return;
    mixer.update(safeDt);
    if (playingOneShot && !activeLoop) {
      oneShotRemaining -= safeDt;
      if (oneShotRemaining <= 0 || !activeAction || !activeAction.isRunning() || activeAction.paused) {
        playingOneShot = false;
        oneShotRemaining = 0;
        if (activeReturnToIdle) play('idle', { loop: true, fade: defaultFade, timeScale: 1 });
      }
    }
  }

  function dispose() {
    mixer.removeEventListener('finished', onFinished);
    mixer.stopAllAction();
    mixer.uncacheRoot(object);
    actionsByShort.clear();
  }

  if (clipsByShort.has('Idle')) {
    play('idle', { loop: true, fade: 0, timeScale: 1 });
  }

  return {
    play,
    update,
    dispose,
    mixer,
    get current() { return currentName; },
    get currentClip() { return currentShort; },
    getClipDuration,
    isPlayingOneShot: () => playingOneShot,
    hasClip: (shortName) => clipsByShort.has(shortName),
    getClipCount: () => clipsByShort.size,
    getClipNames: () => [...clipsByShort.keys()],
  };
}

function findFirstSkinnedMesh(root) {
  let found = null;
  root.traverse((c) => {
    if (!found && c.isSkinnedMesh && c.skeleton?.bones?.length > 0) found = c;
  });
  return found;
}

// === LIVE PROBE FOR WC-L2-01..07 (called by main.js before runWorldCheck) ===
export function buildL2Step1LiveProbe(gltfCache, config) {
  if (!gltfCache) return null;
  const animCfg = config?.anim || {};
  const fade = Number(animCfg.fade ?? 0.2);
  const maxDt = Number(config?.time?.maxDt ?? 0.05);

  const models = [];
  const sampleClones = [];

  for (const key of SURVIVOR_MODEL_KEYS) {
    const entry = gltfCache.getEntry(key);
    const cloned = gltfCache.cloneInstance(key);
    if (!entry || !cloned || !cloned.object) {
      models.push({ key, loaded: false, hasSkinnedMesh: false, clipNames: [], clipCount: 0, height: null });
      continue;
    }
    const { object, clips } = cloned;
    let hasSkinnedMesh = false;
    object.updateMatrixWorld(true);
    object.traverse((c) => {
      if (c.isSkinnedMesh) {
        hasSkinnedMesh = true;
        if (c.skeleton) c.skeleton.update();
      }
    });
    const clipNames = [...new Set((clips || []).map((c) => shortClipName(c.name)))];
    const box = new THREE.Box3().setFromObject(object);
    const liveHeight = box.isEmpty() ? null : (box.max.y - box.min.y);
    const measuredHeight = Number.isFinite(entry.measured?.height) ? entry.measured.height : liveHeight;
    models.push({
      key,
      loaded: true,
      hasSkinnedMesh,
      clipNames,
      clipCount: (clips || []).length,
      height: measuredHeight,
      liveHeight,
    });
    sampleClones.push({ key, object, clips });
  }

  // WC-L2-02: skeleton independence across bot1 & bot2 (and two clones of same model)
  let skeletonIndependent = false;
  let skeletonDetail = 'models not loaded';
  if (sampleClones.length >= 2) {
    const pairA = sampleClones[0];
    const pairB = sampleClones[1];
    const sameClone = gltfCache.cloneInstance(SURVIVOR_MODEL_KEYS[0]);
    const meshA = findFirstSkinnedMesh(pairA.object);
    const meshB = findFirstSkinnedMesh(pairB.object);
    const meshSame = sameClone?.object ? findFirstSkinnedMesh(sameClone.object) : null;
    if (meshA && meshB && meshSame) {
      const boneA = meshA.skeleton.bones[0];
      const boneB = meshB.skeleton.bones[0];
      const boneSame = meshSame.skeleton.bones[0];
      const bRotBefore = boneB.rotation.y;
      const bPosBefore = boneB.position.x;
      const sRotBefore = boneSame.rotation.y;
      const sPosBefore = boneSame.position.x;

      boneA.rotation.y += 0.65;
      boneA.position.x += 0.3;
      pairA.object.updateMatrixWorld(true);
      pairB.object.updateMatrixWorld(true);
      sameClone.object.updateMatrixWorld(true);

      const distinct = meshA.skeleton !== meshB.skeleton && meshA.skeleton !== meshSame.skeleton &&
        boneA !== boneB && boneA !== boneSame;
      const unchangedB = boneB.rotation.y === bRotBefore && boneB.position.x === bPosBefore;
      const unchangedSame = boneSame.rotation.y === sRotBefore && boneSame.position.x === sPosBefore;
      skeletonIndependent = distinct && unchangedB && unchangedSame;
      skeletonDetail = skeletonIndependent
        ? 'distinct skeletons & bones verified (bot1 vs bot2 + duplicate clone)'
        : `distinct=${distinct} unchangedB=${unchangedB} unchangedSame=${unchangedSame}`;
    }
  }

  // WC-L2-04: unknown clip fallback to Idle without throwing, logged once
  let fallbackPass = false;
  let fallbackDetail = 'no sample model';
  if (sampleClones.length > 0) {
    const missingLogs = [];
    const probeClone = gltfCache.cloneInstance(SURVIVOR_MODEL_KEYS[0]);
    const anim = createBotAnimator(probeClone.object, probeClone.clips, {
      fade,
      onMissing: (msg) => missingLogs.push(msg),
    });
    let threw = false;
    try {
      anim.play('unknown_anim_test_xyz');
      anim.play('unknown_anim_test_xyz');
    } catch (err) {
      threw = true;
      fallbackDetail = `threw: ${err.message}`;
    }
    const okCurrent = anim.current === 'idle' && anim.currentClip === 'Idle';
    const okLogOnce = missingLogs.length === 1 && missingLogs[0] === 'anim missing unknown_anim_test_xyz';
    fallbackPass = !threw && okCurrent && okLogOnce;
    if (!threw) {
      fallbackDetail = `current=${anim.current}/${anim.currentClip} missingLogs=${missingLogs.length}`;
    }
    anim.dispose();
  }

  // WC-L2-05: mixer freezes while paused (speed 0 -> simDt 0) and advances when running
  let pausePass = false;
  let pauseDetail = 'no sample model';
  if (sampleClones.length > 0) {
    const probeClone = gltfCache.cloneInstance(SURVIVOR_MODEL_KEYS[0]);
    const anim = createBotAnimator(probeClone.object, probeClone.clips, { fade });
    anim.play('walk', { loop: true, fade: 0, timeScale: 1 });
    const dt1x = computeSimDt(0.03, 1, maxDt);
    const dt0x = computeSimDt(0.03, 0, maxDt);
    const dt4x = computeSimDt(0.03, 4, maxDt);
    anim.update(dt1x);
    const tRunning = anim.mixer.time;
    anim.update(dt0x);
    anim.update(dt0x);
    const tPaused = anim.mixer.time;
    anim.update(dt4x);
    const tFast = anim.mixer.time;
    const deltaFast = tFast - tPaused;
    pausePass = tRunning > 0 && tPaused === tRunning && Math.abs(deltaFast - dt4x) < 1e-6;
    pauseDetail = `t1x=${tRunning.toFixed(3)} tPaused=${tPaused.toFixed(3)} t4x=${tFast.toFixed(3)}`;
    anim.dispose();
  }

  // WC-L2-06 & WC-L2-07: weapon node visibility on all 4 survivors
  const heldProbe = probeSurvivorHeldItems(sampleClones, config);

  return {
    live: true,
    models,
    skeleton: { pass: skeletonIndependent, details: skeletonDetail },
    fallback: { pass: fallbackPass, details: fallbackDetail },
    pause: { pass: pausePass, details: pauseDetail },
    weaponsHidden: heldProbe.weaponsHidden,
    axeOnly: heldProbe.axeOnly,
  };
}
