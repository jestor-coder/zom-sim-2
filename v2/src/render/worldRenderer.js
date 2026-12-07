// === WORLD_RENDERER ===
// Manages the Three.js WebGLRenderer, scene, and base ground plane.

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

  container.appendChild(renderer.domElement);

  // === EMPTY_GROUND ===
  const groundSize = renderCfg.groundSizeM;
  const groundGeometry = new THREE.PlaneGeometry(groundSize, groundSize);
  const groundMaterial = new THREE.MeshLambertMaterial({
    color: new THREE.Color(renderCfg.groundColor),
  });
  const groundMesh = new THREE.Mesh(groundGeometry, groundMaterial);
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.position.set(groundSize / 2, 0, groundSize / 2);
  groundMesh.name = 'empty_ground';
  scene.add(groundMesh);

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
    groundGeometry.dispose();
    groundMaterial.dispose();
    renderer.dispose();
  }

  return {
    scene,
    renderer,
    domElement: renderer.domElement,
    groundMesh,
    resize,
    render,
    dispose,
  };
}
