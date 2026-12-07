// === CAMERA_RIG ===
// Single writer for the perspective camera (orbit/pan/zoom across the full loaded map).

import * as THREE from 'three';

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function createCameraRig(domElement, config, options = {}) {
  const renderCfg = config.render;
  const camCfg = config.camera;

  const worldBoundsM = Number(options.worldBoundsM) || renderCfg.groundSizeM;
  const homeX = Number.isFinite(options.homeTarget?.x) ? options.homeTarget.x : camCfg.homeTarget[0];
  const homeZ = Number.isFinite(options.homeTarget?.z) ? options.homeTarget.z : camCfg.homeTarget[2];

  const aspect = (domElement.clientWidth || window.innerWidth) /
    Math.max(1, domElement.clientHeight || window.innerHeight);

  const camera = new THREE.PerspectiveCamera(
    renderCfg.fov,
    aspect,
    renderCfg.near,
    renderCfg.far
  );

  const goal = {
    x: clamp(homeX, 0, worldBoundsM),
    z: clamp(homeZ, 0, worldBoundsM),
    distance: camCfg.homeDistance,
    yaw: camCfg.homeYaw,
    pitch: camCfg.homePitch,
  };

  const current = { ...goal };

  // === INPUT_STATE ===
  const activePointers = new Map();
  const heldKeys = new Set();
  let lastPinchDist = null;
  let lastTwistAngle = null;
  let lastTwoFingerY = null;

  function applyCameraTransform() {
    const horiz = Math.cos(current.pitch) * current.distance;
    const vert = Math.sin(current.pitch) * current.distance;
    const camX = current.x + Math.sin(current.yaw) * horiz;
    const camY = vert;
    const camZ = current.z + Math.cos(current.yaw) * horiz;

    camera.position.set(camX, camY, camZ);
    camera.lookAt(current.x, 0.5, current.z);
  }

  function clampGoal() {
    goal.x = clamp(goal.x, 0, worldBoundsM);
    goal.z = clamp(goal.z, 0, worldBoundsM);
    goal.distance = clamp(goal.distance, camCfg.minDistance, camCfg.maxDistance);
    goal.pitch = clamp(goal.pitch, camCfg.minPitch, camCfg.maxPitch);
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
    try {
      domElement.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointer capture.
    }
    activePointers.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      button: e.button,
      shiftKey: e.shiftKey,
    });
    if (activePointers.size === 2) {
      const [p1, p2] = [...activePointers.values()];
      lastPinchDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      lastTwistAngle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      lastTwoFingerY = (p1.y + p2.y) * 0.5;
    }
  }

  function onPointerMove(e) {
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

      if (lastPinchDist && dist > 1) {
        goal.distance *= lastPinchDist / dist;
      }
      if (lastTwistAngle !== null) {
        let deltaAngle = angle - lastTwistAngle;
        if (deltaAngle > Math.PI) deltaAngle -= Math.PI * 2;
        if (deltaAngle < -Math.PI) deltaAngle += Math.PI * 2;
        goal.yaw -= deltaAngle;
      }
      if (lastTwoFingerY !== null) {
        goal.pitch += (midY - lastTwoFingerY) * camCfg.rotateSpeed;
      }

      lastPinchDist = dist;
      lastTwistAngle = angle;
      lastTwoFingerY = midY;
      clampGoal();
    }
  }

  function onPointerUp(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) {
      lastPinchDist = null;
      lastTwistAngle = null;
      lastTwoFingerY = null;
    }
  }

  function onWheel(e) {
    e.preventDefault();
    goal.distance *= 1 + e.deltaY * camCfg.zoomSpeed;
    clampGoal();
  }

  function onContextMenu(e) {
    e.preventDefault();
  }

  function onKeyDown(e) {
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

  function home() {
    goal.x = clamp(homeX, 0, worldBoundsM);
    goal.z = clamp(homeZ, 0, worldBoundsM);
    goal.distance = camCfg.homeDistance;
    goal.yaw = camCfg.homeYaw;
    goal.pitch = camCfg.homePitch;
    clampGoal();
  }

  function update(dt) {
    const safeDt = Math.min(Math.max(dt || 0, 0), 0.1);

    // Optional WASD / Arrow panning scaled smoothly with zoom distance
    if (heldKeys.size > 0) {
      let forward = 0;
      let right = 0;
      if (heldKeys.has('KeyW') || heldKeys.has('ArrowUp')) forward += 1;
      if (heldKeys.has('KeyS') || heldKeys.has('ArrowDown')) forward -= 1;
      if (heldKeys.has('KeyD') || heldKeys.has('ArrowRight')) right += 1;
      if (heldKeys.has('KeyA') || heldKeys.has('ArrowLeft')) right -= 1;
      if (forward !== 0 || right !== 0) {
        const baseSpeed = (camCfg.keyPanSpeed || 36) * Math.max(0.4, goal.distance / 45);
        const step = baseSpeed * safeDt;
        const sinY = Math.sin(goal.yaw);
        const cosY = Math.cos(goal.yaw);
        goal.x += (-sinY * forward + cosY * right) * step;
        goal.z += (-cosY * forward - sinY * right) * step;
        clampGoal();
      }
    }

    const alpha = 1 - Math.exp(-camCfg.damping * safeDt);
    current.x += (goal.x - current.x) * alpha;
    current.z += (goal.z - current.z) * alpha;
    current.distance += (goal.distance - current.distance) * alpha;
    current.yaw += (goal.yaw - current.yaw) * alpha;
    current.pitch += (goal.pitch - current.pitch) * alpha;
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
    home,
    getTarget: () => ({ x: current.x, z: current.z, distance: current.distance }),
    update,
    resize,
    dispose,
  };
}
