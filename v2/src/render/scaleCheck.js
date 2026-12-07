// === SCALE_CHECK ===
// Toggleable 1.75 m reference figure + 4.5 m sedan sample placed dynamically
// relative to the loaded map's home_base (zero hardcoded map coordinates).

import * as THREE from 'three';

function createRawMannequin(bodyColor, accentColor) {
  const group = new THREE.Group();
  group.name = 'raw_mannequin';

  const bodyMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(bodyColor) });
  const accentMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(accentColor) });
  const darkMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#2d3748') });

  const legGeo = new THREE.BoxGeometry(0.18, 0.90, 0.20);
  const leftLeg = new THREE.Mesh(legGeo, darkMat);
  leftLeg.position.set(-0.12, 0.45, 0);
  const rightLeg = new THREE.Mesh(legGeo, darkMat);
  rightLeg.position.set(0.12, 0.45, 0);
  group.add(leftLeg, rightLeg);

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.68, 0.26), accentMat);
  torso.position.set(0, 1.24, 0);
  group.add(torso);

  const armGeo = new THREE.BoxGeometry(0.14, 0.64, 0.16);
  const leftArm = new THREE.Mesh(armGeo, bodyMat);
  leftArm.position.set(-0.32, 1.24, 0);
  const rightArm = new THREE.Mesh(armGeo, bodyMat);
  rightArm.position.set(0.32, 1.24, 0);
  group.add(leftArm, rightArm);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.08, 10), bodyMat);
  neck.position.set(0, 1.62, 0);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.34, 0.30), bodyMat);
  head.position.set(0, 1.83, 0);
  group.add(neck, head);

  return group;
}

function createRawSampleSedanBox(colorHex) {
  const group = new THREE.Group();
  group.name = 'raw_sample_sedan_box';

  const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colorHex) });
  const box = new THREE.Mesh(new THREE.BoxGeometry(3.0, 1.0, 1.2333333), mat);
  box.position.set(0, 0.5, 0);
  group.add(box);
  return group;
}

function createLabelSprite(line1, line2, pass) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = 'rgba(15, 22, 30, 0.88)';
  ctx.strokeStyle = pass ? '#68d391' : '#fc8181';
  ctx.lineWidth = 5;
  ctx.beginPath();
  if (ctx.roundRect) {
    ctx.roundRect(6, 6, canvas.width - 12, canvas.height - 12, 16);
  } else {
    ctx.rect(6, 6, canvas.width - 12, canvas.height - 12);
  }
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#f7fafc';
  ctx.font = 'bold 28px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(line1, canvas.width / 2, 46);

  ctx.fillStyle = pass ? '#9ae6b4' : '#feb2b2';
  ctx.font = '600 24px monospace';
  ctx.fillText(line2, canvas.width / 2, 88);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, depthTest: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(3.2, 0.8, 1);
  sprite.renderOrder = 20;
  return sprite;
}

function createBoundsOutline(measured, colorHex) {
  const geo = new THREE.BoxGeometry(measured.width, measured.height, measured.depth);
  const edges = new THREE.EdgesGeometry(geo);
  geo.dispose();
  const mat = new THREE.LineBasicMaterial({ color: new THREE.Color(colorHex) });
  const lines = new THREE.LineSegments(edges, mat);
  lines.position.y = measured.height / 2;
  return lines;
}

function resolveAnchor(world, fallbackOrigin) {
  if (!world) return { x: fallbackOrigin[0], z: fallbackOrigin[1] };
  const info = world.getMapInfo();
  const home = world.objectsWith('home_base')[0];
  if (!home) {
    return { x: info.worldSizeM * 0.5, z: info.worldSizeM * 0.5 };
  }
  const padM = info.tileSizeM * 1.5;
  const halfD = home.footprint.d * info.tileSizeM * 0.5;
  const halfW = home.footprint.w * info.tileSizeM * 0.5;
  let x = home.pose.x;
  let z = home.pose.z;
  if (home.facing === 'N') z -= halfD + padM;
  else if (home.facing === 'S') z += halfD + padM;
  else if (home.facing === 'W') x -= halfW + padM;
  else if (home.facing === 'E') x += halfW + padM;
  return { x, z };
}

export function createScaleCheck(scene, config, autoScale, initial = {}) {
  const scCfg = config.scaleCheck;
  const gltfCache = initial.gltfCache || null;
  const anchor = resolveAnchor(initial.world, scCfg.sampleOrigin);

  const debugGroup = new THREE.Group();
  debugGroup.name = 'scale_check_group';
  debugGroup.visible = Boolean(initial.debugVisible);
  scene.add(debugGroup);

  const samples = [];

  // 1. Sample 4.5 m sedan (real GLB if loaded via gltfCache, else fallback box)
  const sedanClone = gltfCache ? gltfCache.cloneInstance('veh_sedan') : null;
  const sedanRes = sedanClone
    ? (() => {
        const entry = gltfCache.getEntry('veh_sedan');
        return { root: sedanClone, scale: 1, spec: entry.spec, measured: entry.measured, check: entry.check };
      })()
    : autoScale.normalizeModel(createRawSampleSedanBox(scCfg.sedanColor), {
        sizeId: 'sedan',
        assetKey: 'sample_sedan_box',
        name: 'sample_sedan_4_5m',
      });
  sedanRes.root.position.set(anchor.x, 0, anchor.z - 2.4);
  debugGroup.add(sedanRes.root);

  const sedanWire = createBoundsOutline(sedanRes.measured, scCfg.wireColor);
  sedanWire.position.set(anchor.x, sedanRes.measured.height / 2, anchor.z - 2.4);
  debugGroup.add(sedanWire);

  const sedanLabel = createLabelSprite(
    `sedan  ${sedanRes.measured.length.toFixed(2)} m × ${sedanRes.measured.height.toFixed(2)} m`,
    `target ${sedanRes.spec.target.length} × ${sedanRes.spec.target.height} m  [${sedanRes.check.pass ? 'PASS' : 'FAIL'}]`,
    sedanRes.check.pass
  );
  sedanLabel.position.set(anchor.x, sedanRes.measured.height + 0.9, anchor.z - 2.4);
  debugGroup.add(sedanLabel);

  samples.push({
    label: 'sedan',
    sizeId: 'sedan',
    root: sedanRes.root,
    scale: sedanRes.scale,
    target: sedanRes.spec.target,
    check: sedanRes.check,
    summary:
      `sedan ${sedanRes.measured.length.toFixed(2)} m long × ${sedanRes.measured.height.toFixed(2)} m high ` +
      `(target ${sedanRes.spec.target.length} × ${sedanRes.spec.target.height})`,
  });

  // 2. 1.75 m reference figure (SkeletonUtils-cloned glTF if loaded, else mannequin)
  const figClone = gltfCache ? gltfCache.cloneInstance('refFigure') : null;
  const figureRes = figClone
    ? (() => {
        const entry = gltfCache.getEntry('refFigure');
        return { root: figClone, scale: 1, spec: entry.spec, measured: entry.measured, check: entry.check };
      })()
    : autoScale.normalizeModel(createRawMannequin(scCfg.figureColor, scCfg.figureAccent), {
        sizeId: 'refFigure',
        assetKey: 'ref_figure_mannequin',
        name: 'ref_figure_1_75m',
      });
  figureRes.root.position.set(anchor.x, 0, anchor.z);
  debugGroup.add(figureRes.root);

  const figWire = createBoundsOutline(figureRes.measured, scCfg.wireColor);
  figWire.position.set(anchor.x, figureRes.measured.height / 2, anchor.z);
  debugGroup.add(figWire);

  const figLabel = createLabelSprite(
    `refFigure  ${figureRes.measured.height.toFixed(2)} m high`,
    `target ${figureRes.spec.target.height} m  [${figureRes.check.pass ? 'PASS' : 'FAIL'}]`,
    figureRes.check.pass
  );
  figLabel.position.set(anchor.x, figureRes.measured.height + 0.9, anchor.z);
  debugGroup.add(figLabel);

  samples.push({
    label: 'refFigure',
    sizeId: 'refFigure',
    root: figureRes.root,
    scale: figureRes.scale,
    target: figureRes.spec.target,
    check: figureRes.check,
    summary:
      `refFigure ${figureRes.measured.height.toFixed(2)} m high ` +
      `(target ${figureRes.spec.target.height} m)`,
  });

  function setVisible(visible) {
    debugGroup.visible = Boolean(visible);
    return debugGroup.visible;
  }

  function isVisible() {
    return debugGroup.visible;
  }

  function toggle() {
    return setVisible(!debugGroup.visible);
  }

  function getReport() {
    const rows = samples.map((s) => ({
      label: s.label,
      sizeId: s.sizeId,
      scaleApplied: s.scale,
      measured: autoScale.measureObject(s.root),
      target: s.target,
      pass: s.check.pass,
      errorPct: s.check.errorPct,
      summary: s.summary,
    }));
    return {
      allPass: rows.every((r) => r.pass),
      tolerancePct: config.scale.tolerancePct,
      rows,
    };
  }

  function dispose() {
    debugGroup.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        if (obj.material.map) obj.material.map.dispose();
        obj.material.dispose();
      }
    });
    scene.remove(debugGroup);
  }

  return {
    debugGroup,
    setVisible,
    isVisible,
    toggle,
    getReport,
    dispose,
  };
}
