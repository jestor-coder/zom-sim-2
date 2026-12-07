// === LIGHTING ===
// Single writer for all scene lights.
import * as THREE from 'three';

export function createLighting(scene) {
  const ambient = new THREE.AmbientLight(0xdce8f5, 0.75);
  scene.add(ambient);

  const sun = new THREE.DirectionalLight(0xfff6e5, 1.1);
  sun.position.set(60, 90, 40);
  scene.add(sun);

  return {
    getLights: () => ({ ambient, sun }),
  };
}
