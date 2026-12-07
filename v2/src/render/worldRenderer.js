// === WORLD_RENDERER ===
import * as THREE from 'three';

export function createWorldRenderer(container, renderConfig) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(renderConfig.skyColor);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, renderConfig.maxPixelRatio));
  renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
  container.appendChild(renderer.domElement);

  const groundGeo = new THREE.PlaneGeometry(renderConfig.groundSizeM, renderConfig.groundSizeM);
  const groundMat = new THREE.MeshLambertMaterial({ color: renderConfig.groundColor });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = 0;
  ground.name = 'empty_ground';
  scene.add(ground);

  function resize(width, height) {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, renderConfig.maxPixelRatio));
    renderer.setSize(w, h);
  }

  function render(camera) {
    renderer.render(scene, camera);
  }

  return {
    scene,
    renderer,
    domElement: renderer.domElement,
    resize,
    render,
  };
}
