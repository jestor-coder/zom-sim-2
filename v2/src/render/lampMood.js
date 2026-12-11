// === NIGHT_LAMP_MOOD ===
// Lights only 4-5 real streetlamp world objects with warm PointLights (max 5, castShadow=false)
// and a single instanced glowing-head mesh. Fades with the game clock across dusk/dawn and
// turns visible=false during the day so phones pay zero light cost in daylight.

import * as THREE from 'three';
import {
  resolveLampMoodConfig,
  lampRotYTowardRoad,
  pickLitLampIds,
  computeLampGlowFactor,
} from '../world/lampMoodLogic.js';

function computeLampHeadWorldPos(world, obj, gltfCache) {
  const rotY = lampRotYTowardRoad(world, obj);
  const entry = gltfCache?.getEntry('streetlamp');
  if (entry?.localBox) {
    const lb = entry.localBox;
    const localY = lb.max.y * 0.96;
    const localZ = lb.min.z * 0.85;
    return {
      x: obj.pose.x + Math.sin(rotY) * localZ,
      y: localY,
      z: obj.pose.z + Math.cos(rotY) * localZ,
    };
  }
  const fallbackH = obj.bounds?.sizeY ?? 5.0;
  return { x: obj.pose.x, y: fallbackH + 0.12, z: obj.pose.z };
}

export function createLampMood(scene, world, config, rng, gltfCache = null) {
  const cfg = resolveLampMoodConfig(config);
  const litIds = pickLitLampIds(world, config, rng).slice(0, 5);
  const root = new THREE.Group();
  root.name = 'night_lamp_mood';
  scene.add(root);

  const disposables = [];
  const lights = [];
  const headPositions = [];

  for (const id of litIds) {
    const obj = world.getObject(id);
    if (!obj) continue;
    const head = computeLampHeadWorldPos(world, obj, gltfCache);
    headPositions.push(head);

    const light = new THREE.PointLight(new THREE.Color(cfg.color), 0, cfg.distance, cfg.decay);
    light.position.set(head.x, Math.max(0.5, head.y - cfg.headRadiusM), head.z);
    light.castShadow = false;
    light.visible = false;
    root.add(light);
    lights.push(light);
  }

  let headMesh = null;
  let headMat = null;
  if (headPositions.length > 0) {
    const headGeo = new THREE.SphereGeometry(cfg.headRadiusM, 10, 8);
    headMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(cfg.headColor), transparent: true, opacity: 0 });
    headMesh = new THREE.InstancedMesh(headGeo, headMat, headPositions.length);
    const dummy = new THREE.Object3D();
    headPositions.forEach((pos, i) => {
      dummy.position.set(pos.x, pos.y, pos.z);
      dummy.updateMatrix();
      headMesh.setMatrixAt(i, dummy.matrix);
    });
    headMesh.instanceMatrix.needsUpdate = true;
    headMesh.visible = false;
    root.add(headMesh);
    disposables.push(headGeo, headMat);
  }

  let lastTimeInfo = { hourFloat: 12 };

  function applyHour(hourFloat) {
    const factor = computeLampGlowFactor(hourFloat, config);
    const intensity = cfg.intensity * factor;
    const isOn = intensity > 0.001;
    for (let i = 0; i < lights.length; i += 1) {
      lights[i].intensity = isOn ? intensity : 0;
      lights[i].visible = isOn;
    }
    if (headMesh && headMat) {
      headMesh.visible = isOn;
      headMat.opacity = factor;
    }
    return { factor, intensity, isOn };
  }

  function update(timeInfo) {
    if (!timeInfo) return;
    lastTimeInfo = timeInfo;
    const hourFloat = Number.isFinite(timeInfo.hourFloat)
      ? timeInfo.hourFloat
      : (Number(timeInfo.hour || 0) + Number(timeInfo.minute || 0) / 60);
    applyHour(hourFloat);
  }

  function getProbe() {
    const sampleAtHour = (h) => {
      const saved = lastTimeInfo;
      applyHour(h);
      const snap = {
        visibleCount: lights.filter((l) => l.visible).length,
        intensities: lights.map((l) => l.intensity),
        anyCastShadow: lights.some((l) => l.castShadow),
      };
      update(saved);
      return snap;
    };
    return {
      litIds: [...litIds],
      lightCount: lights.length,
      anyCastShadow: lights.some((l) => l.castShadow),
      nightIntensity: cfg.intensity,
      sampleAtHour,
    };
  }

  function dispose() {
    for (const d of disposables) if (d && typeof d.dispose === 'function') d.dispose();
    scene.remove(root);
  }

  return { root, litIds: [...litIds], getLitCount: () => lights.length, update, getProbe, dispose };
}
