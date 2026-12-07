// === OVERLAYS ===
// Debug visual overlays: 1 m ground grid (with 5 m major lines), toggleable.

import * as THREE from 'three';

function buildGridLineSegments(sizeM, stepM, majorStepM, yOffset, minorMat, majorMat) {
  const minorVerts = [];
  const majorVerts = [];

  const count = Math.floor(sizeM / stepM);
  for (let i = 0; i <= count; i += 1) {
    const coord = i * stepM;
    const isMajor = majorStepM > 0 && (i % Math.round(majorStepM / stepM) === 0);
    const target = isMajor ? majorVerts : minorVerts;

    // Line parallel to Z (constant X)
    target.push(coord, yOffset, 0, coord, yOffset, sizeM);
    // Line parallel to X (constant Z)
    target.push(0, yOffset, coord, sizeM, yOffset, coord);
  }

  const group = new THREE.Group();
  group.name = 'overlay_grid_1m';

  if (minorVerts.length > 0) {
    const minorGeo = new THREE.BufferGeometry();
    minorGeo.setAttribute('position', new THREE.Float32BufferAttribute(minorVerts, 3));
    const minorLines = new THREE.LineSegments(minorGeo, minorMat);
    minorLines.name = 'grid_minor_1m';
    group.add(minorLines);
  }

  if (majorVerts.length > 0) {
    const majorGeo = new THREE.BufferGeometry();
    majorGeo.setAttribute('position', new THREE.Float32BufferAttribute(majorVerts, 3));
    const majorLines = new THREE.LineSegments(majorGeo, majorMat);
    majorLines.name = 'grid_major';
    group.add(majorLines);
  }

  return group;
}

export function createOverlays(scene, config, initial = {}) {
  const ovCfg = config.overlays;
  const sizeM = config.render.groundSizeM;

  const root = new THREE.Group();
  root.name = 'debug_overlays';
  scene.add(root);

  const minorMat = new THREE.LineBasicMaterial({
    color: new THREE.Color(ovCfg.gridMinorColor),
    transparent: true,
    opacity: ovCfg.gridMinorOpacity,
    depthWrite: false,
  });

  const majorMat = new THREE.LineBasicMaterial({
    color: new THREE.Color(ovCfg.gridMajorColor),
    transparent: true,
    opacity: ovCfg.gridMajorOpacity,
    depthWrite: false,
  });

  const gridGroup = buildGridLineSegments(
    sizeM,
    ovCfg.gridStepM,
    ovCfg.gridMajorStepM,
    ovCfg.gridYOffset,
    minorMat,
    majorMat
  );
  gridGroup.visible = Boolean(initial.gridVisible);
  root.add(gridGroup);

  function setGridVisible(visible) {
    gridGroup.visible = Boolean(visible);
    return gridGroup.visible;
  }

  function isGridVisible() {
    return gridGroup.visible;
  }

  function toggleGrid() {
    return setGridVisible(!gridGroup.visible);
  }

  function dispose() {
    gridGroup.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
    });
    minorMat.dispose();
    majorMat.dispose();
    scene.remove(root);
  }

  return {
    root,
    setGridVisible,
    isGridVisible,
    toggleGrid,
    dispose,
  };
}
