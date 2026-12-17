// === WORLD_RENDERER ===
// Manages the Three.js WebGLRenderer and root Scene with ACESFilmic tone mapping,
// PCFSoftShadowMap, and a live High/Low graphics quality preset toggle for mobile safety.

import * as THREE from 'three';

export function createWorldRenderer(container, config) {
  const renderCfg = config.render || {};
  const gfxCfg = config.graphics || {};
  const scene = new THREE.Scene();

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  let quality = gfxCfg.defaultQuality === 'low' ? 'low' : 'high';

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = Number(gfxCfg.exposure ?? 1.06);
  renderer.shadowMap.enabled = quality === 'high';
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  function applyPixelRatio() {
    const cap = quality === 'high' ? Number(renderCfg.maxPixelRatio ?? 2) : Math.min(1.25, Number(renderCfg.maxPixelRatio ?? 2));
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
  }

  applyPixelRatio();
  renderer.setSize(
    container.clientWidth || window.innerWidth,
    container.clientHeight || window.innerHeight
  );
  container.appendChild(renderer.domElement);

  function setQuality(next) {
    quality = next === 'low' ? 'low' : 'high';
    renderer.shadowMap.enabled = quality === 'high';
    renderer.shadowMap.needsUpdate = true;
    applyPixelRatio();
    return quality;
  }

  function resize() {
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    applyPixelRatio();
    renderer.setSize(width, height);
  }

  function render(camera) { renderer.render(scene, camera); }
  function dispose() { renderer.dispose(); }

  return {
    scene, renderer, domElement: renderer.domElement,
    setQuality, getQuality: () => quality,
    resize, render, dispose,
  };
}
