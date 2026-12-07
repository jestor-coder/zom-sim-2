// === WORLD_RENDERER ===
// Manages the Three.js WebGLRenderer and root Scene (with localClippingEnabled for house roofs).

import * as THREE from 'three';

export function createWorldRenderer(container, config) {
  const renderCfg = config.render;
  const scene = new THREE.Scene();

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  const pixelRatio = Math.min(window.devicePixelRatio || 1, renderCfg.maxPixelRatio);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(
    container.clientWidth || window.innerWidth,
    container.clientHeight || window.innerHeight
  );
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.localClippingEnabled = true;

  container.appendChild(renderer.domElement);

  function resize() {
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, renderCfg.maxPixelRatio));
    renderer.setSize(width, height);
  }

  function render(camera) {
    renderer.render(scene, camera);
  }

  function dispose() {
    renderer.dispose();
  }

  return { scene, renderer, domElement: renderer.domElement, resize, render, dispose };
}
