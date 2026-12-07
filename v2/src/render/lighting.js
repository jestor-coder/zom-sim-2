// === LIGHTING ===
// Single writer for all scene lights and sky background color.

import * as THREE from 'three';

export function createLighting(scene, config) {
  const lightCfg = config.lighting;
  const renderCfg = config.render;

  const skyColor = new THREE.Color(renderCfg.skyColor);
  scene.background = skyColor;

  const ambient = new THREE.AmbientLight(
    new THREE.Color(lightCfg.ambientColor),
    lightCfg.ambientIntensity
  );
  scene.add(ambient);

  const sun = new THREE.DirectionalLight(
    new THREE.Color(lightCfg.sunColor),
    lightCfg.sunIntensity
  );
  const [sx, sy, sz] = lightCfg.sunPosition;
  sun.position.set(sx, sy, sz);
  scene.add(sun);

  function update() {
    // Day/night interpolation hooks in Step 8; single writer stays here.
  }

  return {
    ambient,
    sun,
    update,
  };
}
