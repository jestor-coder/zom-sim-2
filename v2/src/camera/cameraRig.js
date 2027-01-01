// === CAMERA_RIG ===
// Single writer for the perspective camera (orbit/pan/zoom around a ground target).
// Critically damped smoothing (zero wobble), goal clamping first, and output safety clamp
// against all wall & roof rule volumes (including visually hidden roofs).

import * as THREE from 'three';
import {
  computeCameraPosition,
  clampCameraPosition,
  clampRigGoal,
  stepCriticallyDamped,
} from './cameraClamp.js';

export function createCameraRig(domElement, config, options = {}) {
  const renderCfg = config.render;
  const camCfg = config.camera;

  const worldBoundsM = Number(options.worldBoundsM) || renderCfg.groundSizeM;
  const getRuleVolumes = typeof options.getRuleVolumes === 'function'
    ? options.getRuleVolumes
    : () => [];

  const homeX = Number.isFinite(options.homeTarget?.x) ? options.homeTarget.x : camCfg.homeTarget[0];
  const homeZ = Number.isFinite(options.homeTarget?.z) ? options.homeTarget.z : camCfg.homeTarget[2];
  const targetY = Number(camCfg.targetY ?? 0.5);
  const smoothTime = Number(camCfg.smoothTime ?? 0.14);
  const clampOpts = {
    margin: Number(camCfg.clampMarginM ?? 0.3),
    minY: Number(camCfg.minCameraYM ?? 0.8),
  };

  const aspect = (domElement.clientWidth || window.innerWidth) /
    Math.max(1, domElement.clientHeight || window.innerHeight);

  const camera = new THREE.PerspectiveCamera(renderCfg.fov, aspect, renderCfg.near, renderCfg.far);

  let goal = clampRigGoal(
    { x: homeX, z: homeZ, distance: camCfg.homeDistance, yaw: camCfg.homeYaw, pitch: camCfg.homePitch },
    camCfg,
    worldBoundsM,
    getRuleVolumes()
  );

  const current = { ...goal };
  const vel = { x: 0, z: 0, distance: 0, yaw: 0, pitch: 0 };

  // === INPUT_STATE ===
  let enabled = true;
  const activePointers = new Map();
  const heldKeys = new Set();
  let lastPinchDist = null;
  let lastTwistAngle = null;
  let lastTwoFingerY = null;
  let lastTwoFingerX = null;
  // L3.20.30c: two-finger gesture lock (zoom OR turn OR tilt, picked by first clear movement)
  let gestureMode = null;
  let gestureStart = null;

  function applyCameraTransform() {
    const rawPos = computeCameraPosition({ ...current, targetY });
    const safePos = clampCameraPosition(rawPos, current, getRuleVolumes(), clampOpts);
    camera.position.set(safePos.x, safePos.y, safePos.z);
    camera.lookAt(current.x, targetY, current.z);
  }

  function clampGoal() {
    goal = clampRigGoal(goal, camCfg, worldBoundsM, getRuleVolumes());
  }

  function panByScreenDelta(dx, dy) {
    const scale = goal.distance * camCfg.panSpeed;
    const sinY = Math.sin(goal.yaw);
    const cosY = Math.cos(goal.yaw);
    goal.x -= (dx * cosY + dy * sinY) * scale;
    goal.z -= (-dx * sinY + dy * cosY) * scale;
    clampGoal();
  }

  function onPointerDown(e) {
    if (!enabled) return;
    try { domElement.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button, shiftKey: e.shiftKey });
    if (activePointers.size === 2) {
      const [p1, p2] = [...activePointers.values()];
      lastPinchDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      lastTwistAngle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      lastTwoFingerY = (p1.y + p2.y) * 0.5;
      lastTwoFingerX = (p1.x + p2.x) * 0.5;
      gestureMode = null;
      gestureStart = { dist: lastPinchDist, angle: lastTwistAngle, x: lastTwoFingerX, y: lastTwoFingerY };
    }
  }

  function wrapAngle(a) {
    if (a > Math.PI) return a - Math.PI * 2;
    if (a < -Math.PI) return a + Math.PI * 2;
    return a;
  }

  function pickGestureMode(dist, angle, midX, midY) {
    if (!gestureStart) return null;
    const zoomScore = gestureStart.dist > 1 ? Math.abs(dist / gestureStart.dist - 1) / 0.12 : 0;
    const turnScore = Math.max(Math.abs(wrapAngle(angle - gestureStart.angle)) / 0.25, Math.abs(midX - gestureStart.x) / 30);
    const tiltScore = Math.abs(midY - gestureStart.y) / 30;
    const best = Math.max(zoomScore, turnScore, tiltScore);
    if (best < 1) return null;
    return best === zoomScore ? 'zoom' : (best === turnScore ? 'turn' : 'tilt');
  }

  function onPointerMove(e) {
    if (!enabled) return;
    const prev = activePointers.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    prev.x = e.clientX;
    prev.y = e.clientY;

    if (activePointers.size === 1) {
      const rotating = prev.button === 2 || (prev.button === 0 && (e.shiftKey || prev.shiftKey));
      if (rotating) {
        goal.yaw -= dx * camCfg.rotateSpeed;
        goal.pitch += dy * camCfg.rotateSpeed;
        clampGoal();
      } else {
        panByScreenDelta(dx, dy);
      }
    } else if (activePointers.size === 2) {
      const [p1, p2] = [...activePointers.values()];
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      const midY = (p1.y + p2.y) * 0.5;
      const midX = (p1.x + p2.x) * 0.5;

      if (!gestureMode) gestureMode = pickGestureMode(dist, angle, midX, midY);
      if (gestureMode === 'zoom' && lastPinchDist && dist > 1) goal.distance *= lastPinchDist / dist;
      if (gestureMode === 'turn') {
        if (lastTwistAngle !== null) goal.yaw -= wrapAngle(angle - lastTwistAngle) * 1.3;
        if (lastTwoFingerX !== null) goal.yaw -= (midX - lastTwoFingerX) * camCfg.rotateSpeed * 2.1;
      }
      if (gestureMode === 'tilt' && lastTwoFingerY !== null) goal.pitch += (midY - lastTwoFingerY) * camCfg.rotateSpeed * 1.4;

      lastPinchDist = dist;
      lastTwistAngle = angle;
      lastTwoFingerY = midY;
      lastTwoFingerX = midX;
      clampGoal();
    }
  }

  function onPointerUp(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) {
      lastPinchDist = null;
      lastTwistAngle = null;
      lastTwoFingerY = null;
      lastTwoFingerX = null;
      gestureMode = null;
      gestureStart = null;
    }
  }

  function onWheel(e) {
    if (!enabled) return;
    e.preventDefault();
    goal.distance *= 1 + e.deltaY * camCfg.zoomSpeed;
    clampGoal();
  }

  function onContextMenu(e) {
    e.preventDefault();
  }

  function onKeyDown(e) {
    if (!enabled) return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    heldKeys.add(e.code);
  }

  function onKeyUp(e) {
    heldKeys.delete(e.code);
  }

  domElement.addEventListener('pointerdown', onPointerDown);
  domElement.addEventListener('pointermove', onPointerMove);
  domElement.addEventListener('pointerup', onPointerUp);
  domElement.addEventListener('pointercancel', onPointerUp);
  domElement.addEventListener('wheel', onWheel, { passive: false });
  domElement.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);

  function setEnabled(v) {
    enabled = Boolean(v);
    if (!enabled) { activePointers.clear(); heldKeys.clear(); lastPinchDist = lastTwistAngle = lastTwoFingerY = null; }
  }

  function home() {
    goal = clampRigGoal(
      { x: homeX, z: homeZ, distance: camCfg.homeDistance, yaw: camCfg.homeYaw, pitch: camCfg.homePitch },
      camCfg,
      worldBoundsM,
      getRuleVolumes()
    );
  }

  function focusOn(x, z, distance = 22) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    goal = clampRigGoal(
      { x: Number(x), z: Number(z), distance: Number(distance) || 22, yaw: goal.yaw, pitch: Math.max(0.45, Math.min(goal.pitch, 0.9)) },
      camCfg, worldBoundsM, getRuleVolumes()
    );
  }

  function update(dt) {
    const safeDt = Math.min(Math.max(dt || 0, 0), 0.1);

    if (heldKeys.size > 0) {
      let forward = 0;
      let right = 0;
      if (heldKeys.has('KeyW') || heldKeys.has('ArrowUp')) forward += 1;
      if (heldKeys.has('KeyS') || heldKeys.has('ArrowDown')) forward -= 1;
      if (heldKeys.has('KeyD') || heldKeys.has('ArrowRight')) right += 1;
      if (heldKeys.has('KeyA') || heldKeys.has('ArrowLeft')) right -= 1;
      if (forward !== 0 || right !== 0) {
        const step = (camCfg.keyPanSpeed || 36) * Math.max(0.4, goal.distance / 45) * safeDt;
        const sinY = Math.sin(goal.yaw);
        const cosY = Math.cos(goal.yaw);
        goal.x += (-sinY * forward + cosY * right) * step;
        goal.z += (-cosY * forward - sinY * right) * step;
        clampGoal();
      }
    }

    for (const key of ['x', 'z', 'distance', 'yaw', 'pitch']) {
      const next = stepCriticallyDamped(current[key], vel[key], goal[key], smoothTime, safeDt);
      current[key] = next.value;
      vel[key] = next.velocity;
    }

    applyCameraTransform();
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
    domElement.removeEventListener('contextmenu', onContextMenu);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
  }

  applyCameraTransform();

  return {
    camera,
    setEnabled,
    isEnabled: () => enabled,
    home,
    focusOn,
    getTarget: () => ({ x: current.x, z: current.z, distance: current.distance }),
    getPose: () => ({ ...current }),
    update,
    resize,
    dispose,
  };
}
