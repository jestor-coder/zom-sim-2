// === FOLLOW_CAM ===
// Third-person shoulder follow camera for any survivor or zombie.
// Uses followCamMath.js + cameraClamp.js for smooth critically damped tracking and
// indoor/wall/tree clamping. Supports 1-finger orbit, 2-finger pinch, 2s auto-recenter,
// cycling living survivors then zombies, and 3s hold on death before switching.

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';
import { resolveFollowCfg, createFollowCamState, stepFollowCamState } from './followCamMath.js';

export function createFollowCam(domElement, config, options = {}) {
  const renderCfg = config.render;
  const cfg = resolveFollowCfg(config);
  const world = options.world || null;
  const getRuleVolumes = typeof options.getRuleVolumes === 'function' ? options.getRuleVolumes : () => [];
  const getSurvivors = typeof options.getSurvivors === 'function' ? options.getSurvivors : () => [];
  const getZombies = typeof options.getZombies === 'function' ? options.getZombies : () => [];
  const onModeChange = typeof options.onModeChange === 'function' ? options.onModeChange : null;
  const isStoryOwned = typeof options.isStoryOwned === 'function' ? options.isStoryOwned : () => false;

  const tileSizeM = Number(world?.getMapInfo?.()?.tileSizeM) || Number(config.tileSizeM) || 2;
  const buildings = world ? world.objectsWith(TAGS.BUILDING) : [];

  const aspect = (domElement.clientWidth || window.innerWidth) /
    Math.max(1, domElement.clientHeight || window.innerHeight);
  const camera = new THREE.PerspectiveCamera(cfg.fov, aspect, renderCfg.near, renderCfg.far);

  let active = false;
  let targetKind = null; // 'bot' | 'zombie'
  let targetId = null;
  let deathTimer = 0;
  let lastIndoorState = { indoors: false, buildingId: null, camPos: null };
  const state = createFollowCamState(config);

  const activePointers = new Map();
  let lastPinchDist = null;
  let lastUserInputMs = -Infinity;
  let externalPoseProvider = null;

  function resolveBody() {
    if (!targetId) return null;
    if (targetKind === 'zombie') {
      return getZombies().find((z) => z && z.id === targetId) || null;
    }
    return getSurvivors().find((b) => b && b.id === targetId) || null;
  }

  function listCycleTargets() {
    const aliveSurv = getSurvivors().filter((b) => b && !b.dead && b.hp > 0).map((b) => ({ kind: 'bot', id: b.id, body: b }));
    const aliveZomb = getZombies().filter((z) => z && !z.dead && z.hp > 0).map((z) => ({ kind: 'zombie', id: z.id, body: z }));
    return [...aliveSurv, ...aliveZomb];
  }

  function follow(kind, id, { silent = false, hardCut = true } = {}) {
    if (!id) return false;
    targetKind = kind === 'zombie' ? 'zombie' : 'bot';
    targetId = String(id);
    const body = resolveBody();
    if (!body) { targetKind = null; targetId = null; return false; }
    active = true;
    deathTimer = 0;
    if (!silent) externalPoseProvider = null;
    if (hardCut) state.initialized = false;
    state.dragging = false;
    state.idleSec = 0;
    update(0);
    if (!silent && onModeChange) onModeChange({ active: true, kind: targetKind, id: targetId });
    return true;
  }

  function setShotPreset(preset, { hardCut = false } = {}) {
    state.shotPreset = preset ? { ...preset } : null;
    if (hardCut) state.initialized = false;
  }

  function setExternalPoseProvider(fn) {
    externalPoseProvider = typeof fn === 'function' ? fn : null;
  }

  function noteUserInput(nowMs) {
    lastUserInputMs = Number.isFinite(nowMs) ? nowMs : performance.now();
  }

  function setOverview({ silent = false } = {}) {
    const wasActive = active;
    active = false;
    targetKind = null;
    targetId = null;
    deathTimer = 0;
    state.shotPreset = null;
    externalPoseProvider = null;
    lastIndoorState = { indoors: false, buildingId: null, camPos: null };
    activePointers.clear();
    lastPinchDist = null;
    state.dragging = false;
    if (wasActive && !silent && onModeChange) onModeChange({ active: false, kind: null, id: null });
  }

  function findNextLivingSurvivor(afterId = null) {
    const all = getSurvivors();
    const alive = all.filter((b) => b && !b.dead && b.hp > 0);
    if (!alive.length) return null;
    if (!afterId) return alive[0];
    const allIdx = all.findIndex((b) => b && b.id === afterId);
    if (allIdx === -1) return alive[0];
    for (let step = 1; step <= all.length; step += 1) {
      const cand = all[(allIdx + step) % all.length];
      if (cand && !cand.dead && cand.hp > 0) return cand;
    }
    return null;
  }

  // === CYCLE_SURVIVOR_OR_FREE ===
  // HUD camera button cycle: Free -> living survivors in order -> Story -> Free.
  function cycleSurvivorOrFree(storyCam = null) {
    const all = getSurvivors();
    const alive = all.filter((b) => b && !b.dead && b.hp > 0);
    if (!alive.length) {
      if (storyCam) storyCam.setEnabled(false);
      setOverview();
      return false;
    }
    if (storyCam && storyCam.isEnabled()) {
      storyCam.setEnabled(false);
      setOverview();
      return true;
    }
    if (!active) {
      state.shotPreset = null;
      return follow('bot', alive[0].id);
    }
    if (targetKind !== 'bot') {
      setOverview();
      return true;
    }
    const aliveIdx = alive.findIndex((b) => b.id === targetId);
    if (aliveIdx === -1) {
      const next = findNextLivingSurvivor(targetId);
      if (next) { state.shotPreset = null; return follow('bot', next.id); }
      setOverview();
      return true;
    }
    if (aliveIdx + 1 < alive.length) {
      state.shotPreset = null;
      return follow('bot', alive[aliveIdx + 1].id);
    }
    if (storyCam) {
      storyCam.setEnabled(true);
      return true;
    }
    setOverview();
    return true;
  }

  function cycle(dir = 1) {
    const list = listCycleTargets();
    if (!list.length) { setOverview(); return false; }
    const idx = list.findIndex((t) => t.kind === targetKind && t.id === targetId);
    const nextIdx = idx === -1
      ? (dir >= 0 ? 0 : list.length - 1)
      : (idx + (dir >= 0 ? 1 : -1) + list.length) % list.length;
    const pick = list[nextIdx];
    return follow(pick.kind, pick.id);
  }

  function onPointerDown(e) {
    if (!active) return;
    try { domElement.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    state.dragging = true;
    state.idleSec = 0;
    lastUserInputMs = performance.now();
    if (activePointers.size === 2) {
      const [p1, p2] = [...activePointers.values()];
      lastPinchDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    }
  }

  function onPointerMove(e) {
    if (!active) return;
    const prev = activePointers.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    prev.x = e.clientX;
    prev.y = e.clientY;
    state.idleSec = 0;
    lastUserInputMs = performance.now();

    if (activePointers.size === 1) {
      const rotSpeed = Number(config.camera?.rotateSpeed ?? 0.005);
      state.orbitYaw -= dx * rotSpeed;
      state.orbitPitch = Math.max(cfg.minPitch, Math.min(cfg.maxPitch, state.orbitPitch + dy * rotSpeed));
    } else if (activePointers.size === 2) {
      const [p1, p2] = [...activePointers.values()];
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (lastPinchDist && dist > 1) {
        const nextBack = state.targetBackM * (lastPinchDist / dist);
        state.targetBackM = Math.max(cfg.minBackM, Math.min(cfg.maxBackM, nextBack));
      }
      lastPinchDist = dist;
    }
  }

  function onPointerUp(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) lastPinchDist = null;
    if (activePointers.size === 0) state.dragging = false;
  }

  function onWheel(e) {
    if (!active) return;
    e.preventDefault();
    lastUserInputMs = performance.now();
    const nextBack = state.targetBackM * (1 + e.deltaY * (config.camera?.zoomSpeed ?? 0.0015));
    state.targetBackM = Math.max(cfg.minBackM, Math.min(cfg.maxBackM, nextBack));
  }

  domElement.addEventListener('pointerdown', onPointerDown);
  domElement.addEventListener('pointermove', onPointerMove);
  domElement.addEventListener('pointerup', onPointerUp);
  domElement.addEventListener('pointercancel', onPointerUp);
  domElement.addEventListener('wheel', onWheel, { passive: false });

  function update(dt, volumesOverride = null) {
    if (!active) return null;
    const body = resolveBody();
    if (!body) {
      if (!cycle(1)) setOverview();
      return null;
    }

    const safeDt = Math.max(0, Math.min(Number(dt) || 0, 0.1));
    if (!externalPoseProvider && !isStoryOwned() && (body.dead || body.hp <= 0)) {
      deathTimer += safeDt;
      if (deathTimer >= cfg.deathHoldSec) {
        const nextSurv = findNextLivingSurvivor(targetKind === 'bot' ? targetId : null);
        if (nextSurv && nextSurv.id !== targetId) follow('bot', nextSurv.id);
        else setOverview();
        return null;
      }
    } else {
      deathTimer = 0;
    }

    if (externalPoseProvider) {
      const ext = externalPoseProvider(safeDt);
      if (ext && ext.pos && ext.lookAt) {
        lastIndoorState = { indoors: Boolean(ext.indoors), buildingId: ext.buildingId || null, camPos: { ...ext.pos } };
        camera.position.set(ext.pos.x, ext.pos.y, ext.pos.z);
        camera.lookAt(ext.lookAt.x, ext.lookAt.y, ext.lookAt.z);
        return ext;
      }
    }

    const res = stepFollowCamState(state, body, safeDt, {
      config,
      volumes: Array.isArray(volumesOverride) ? volumesOverride : getRuleVolumes(),
      buildings,
      tileSizeM,
      bots: getSurvivors(),
      zombies: getZombies(),
    });
    lastIndoorState = { indoors: res.indoors, buildingId: res.buildingId, camPos: { ...res.pos } };
    camera.position.set(res.pos.x, res.pos.y, res.pos.z);
    camera.lookAt(res.lookAt.x, res.lookAt.y, res.lookAt.z);
    return res;
  }

  function resize() {
    const width = domElement.clientWidth || window.innerWidth;
    const height = Math.max(1, domElement.clientHeight || window.innerHeight);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  function dispose() {
    domElement.removeEventListener('pointerdown', onPointerDown);
    domElement.removeEventListener('pointermove', onPointerMove);
    domElement.removeEventListener('pointerup', onPointerUp);
    domElement.removeEventListener('pointercancel', onPointerUp);
    domElement.removeEventListener('wheel', onWheel);
  }

  return {
    camera,
    follow,
    setShotPreset,
    setExternalPoseProvider,
    noteUserInput,
    setOverview,
    cycle,
    cycleSurvivorOrFree,
    update,
    resize,
    dispose,
    isActive: () => active,
    getLastUserInputMs: () => lastUserInputMs,
    getIndoorState: () => ({ ...lastIndoorState }),
    getFollowed: () => (active ? { kind: targetKind, id: targetId, body: resolveBody() } : null),
    getTarget: () => {
      const b = resolveBody();
      return b ? { x: b.x, z: b.z, distance: state.backM } : { x: state.lookX, z: state.lookZ, distance: state.backM };
    },
  };
}
