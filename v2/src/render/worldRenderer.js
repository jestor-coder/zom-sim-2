// === WORLD_RENDERER ===
// Manages the Three.js WebGLRenderer and root Scene with ACESFilmic tone mapping,
// PCFSoftShadowMap, and a live High/Low graphics quality preset toggle for mobile safety.

import * as THREE from 'three';

function isCoarseTouchDevice() {
  if (typeof window === 'undefined') return false;
  try {
    if (typeof window.matchMedia === 'function') {
      const mq = window.matchMedia('(pointer: coarse)');
      if (mq && mq.media !== 'not all') return Boolean(mq.matches);
    }
  } catch { /* ignore */ }
  return Boolean('ontouchstart' in window || (typeof navigator !== 'undefined' && Number(navigator.maxTouchPoints || 0) > 0));
}

// L3.20.36: bake world matrices once on static subtrees so Three.js skips them in updateMatrixWorld().
export function freezeStaticSubtree(root) {
  if (!root || typeof root.updateMatrixWorld !== 'function') return;
  root.updateMatrixWorld(true);
  root.traverse((c) => {
    c.matrixAutoUpdate = false;
    c.matrixWorldAutoUpdate = false;
  });
}

export function createWorldRenderer(container, config) {
  const renderCfg = config.render || {};
  const gfxCfg = config.graphics || {};
  const scene = new THREE.Scene();
  // L3.20.36: scene itself never moves; keeping matrixAutoUpdate=false prevents forcing
  // updateMatrixWorld(force=true) down into frozen static world subtrees every frame.
  scene.matrixAutoUpdate = false;
  scene.updateMatrix();
  scene.updateMatrixWorld(true);

  const isPhone = isCoarseTouchDevice(); // L3.20.35: phone perf tweaks
  const renderer = new THREE.WebGLRenderer({
    antialias: true, // L3.20.37: smoothing back on for phones (owner: jagged edges)
    powerPreference: 'high-performance',
  });
  let quality = gfxCfg.defaultQuality === 'low' ? 'low' : 'high';

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = Number(gfxCfg.exposure ?? 1.06);
  renderer.shadowMap.enabled = quality === 'high';
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const baseMaxPixelRatio = isCoarseTouchDevice()
    ? Math.min(Number(renderCfg.maxPixelRatio ?? 2), 1.5)
    : Number(renderCfg.maxPixelRatio ?? 2);

  function applyPixelRatio() {
    const cap = quality === 'high' ? baseMaxPixelRatio : Math.min(1.25, baseMaxPixelRatio);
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

  // L3.20.35: on phones, redraw shadows every 3rd frame instead of every frame
  if (isPhone) renderer.shadowMap.autoUpdate = false;
  let shadowFrame = 0;
  function render(camera) {
    if (isPhone && renderer.shadowMap.enabled && (shadowFrame++ % 3 === 0)) renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
  }
  function dispose() { renderer.dispose(); }

  return {
    scene, renderer, domElement: renderer.domElement,
    setQuality, getQuality: () => quality,
    resize, render, dispose,
  };
}

