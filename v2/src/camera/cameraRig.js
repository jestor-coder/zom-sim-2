// === CAMERA_RIG ===
// Single writer for the scene camera.
import * as THREE from 'three';

export function createCameraRig(cameraConfig, aspect) {
  const camera = new THREE.PerspectiveCamera(
    cameraConfig.fov,
    aspect,
    cameraConfig.near,
    cameraConfig.far
  );

  camera.position.set(
    cameraConfig.startPos.x,
    cameraConfig.startPos.y,
    cameraConfig.startPos.z
  );
  camera.lookAt(
    cameraConfig.startTarget.x,
    cameraConfig.startTarget.y,
    cameraConfig.startTarget.z
  );

  function resize(width, height) {
    camera.aspect = Math.max(1, width) / Math.max(1, height);
    camera.updateProjectionMatrix();
  }

  return {
    getCamera: () => camera,
    resize,
  };
}
