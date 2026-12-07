// === SCALE_CHECK ===
// Builds a 1.75 m reference figure and a sample 4.5 m sedan box, auto-scaled via
// autoScale.js, with floating 3D labels, wireframe bounds, and live measurements.

import * as THREE from 'three';

function createRawMannequin(bodyColor, accentColor) {
  // Built in arbitrary raw units (total height = 2.00 raw units) to prove autoScale
  // computes and applies the exact uniform scale to reach target 1.75 m.
  const group = new THREE.Group();
  group.name = 'raw_mannequin';

  const bodyMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(bodyColor) });
  const accentMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(accentColor) });
  const darkMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#2d3748') });

  // Legs: height 0.90 (y 0.00 -> 0.90)
  const legGeo = new THREE.BoxGeometry(0.18, 0.90, 0.20);
  const leftLeg = new THREE.Mesh(legGeo, darkMat);
  leftLeg.position.set(-0.12, 0.45, 0);
  const rightLeg = new THREE.Mesh(legGeo, darkMat);
  rightLeg.position.set(0.12, 0.45, 0);
  group.add(leftLeg, rightLeg);

  // Torso: height 0.68 (y 0.90 -> 1.58)
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.68, 0.26), accentMat);
  torso.position.set(0, 1.24, 0);
  group.add(torso);

  // Arms: height 0.64 (y 0.92 -> 1.56)
  const armGeo = new THREE.BoxGeometry(0.14, 0.64, 0.16);
  const leftArm = new THREE.Mesh(armGeo, bodyMat);
  leftArm.position.set(-0.32, 1.24, 0);
  const rightArm = new THREE.Mesh(armGeo, bodyMat);
  rightArm.position.set(0.32, 1.24, 0);
  group.add(leftArm, rightArm);

  // Head: height 0.34 (y 1.66 -> 2.00), neck 0.08 (y 1.58 -> 1.66)
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.08, 10), bodyMat);
  neck.position.set(0, 1.62, 0);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.34, 0.30), bodyMat);
  head.position.set(0, 1.83, 0);
  group.add(neck, head);

  return group;
}

function createRawSampleSedanBox(colorHex) {
  // Built in arbitrary raw units (3.00 long x 1.00 high x 1.233 wide -> exact 4.5 : 1.5 : 1.85 ratio)
  // to prove autoScale normalizes longest horizontal side to 4.50 m and height to 1.50 m.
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

export function createScaleCheck(scene, config, autoScale, initial = {}) {
  const scCfg = config.scaleCheck;
  const [originX, originZ] = scCfg.sampleOrigin;

  // Always-visible Step 2 proof objects group
  const sampleGroup = new THREE.Group();
  sampleGroup.name = 'scale_check_samples';
  scene.add(sampleGroup);

  // Debug annotations (3D labels + bounds outlines), toggled with Scale Check mode
  const debugGroup = new THREE.Group();
  debugGroup.name = 'scale_check_annotations';
  debugGroup.visible = Boolean(initial.debugVisible);
  scene.add(debugGroup);

  const samples = [];

  // 1. Sample 4.5 m sedan box aligned so left edge starts at exact integer metre originX
  const rawSedan = createRawSampleSedanBox(scCfg.sedanColor);
  const sedanRes = autoScale.normalizeModel(rawSedan, {
    sizeId: 'sedan',
    assetKey: 'step2_sample_sedan_box',
    name: 'sample_sedan_4_5m',
  });
  const sedanCenterX = originX + sedanRes.measured.length * 0.5;
  const sedanCenterZ = originZ;
  sedanRes.root.position.set(sedanCenterX, 0, sedanCenterZ);
  sampleGroup.add(sedanRes.root);

  const sedanWire = createBoundsOutline(sedanRes.measured, scCfg.wireColor);
  sedanWire.position.x = sedanCenterX;
  sedanWire.position.z = sedanCenterZ;
  debugGroup.add(sedanWire);

  const sedanLabel = createLabelSprite(
    `sedan  ${sedanRes.measured.length.toFixed(2)} m × ${sedanRes.measured.height.toFixed(2)} m`,
    `target ${sedanRes.spec.target.length} × ${sedanRes.spec.target.height} m  [${sedanRes.check.pass ? 'PASS' : 'FAIL'}]`,
    sedanRes.check.pass
  );
  sedanLabel.position.set(sedanCenterX, sedanRes.measured.height + 0.85, sedanCenterZ);
  debugGroup.add(sedanLabel);

  samples.push({
    label: 'sedan',
    sizeId: 'sedan',
    root: sedanRes.root,
    scale: sedanRes.scale,
    measured: autoScale.measureObject(sedanRes.root),
    target: sedanRes.spec.target,
    check: sedanRes.check,
    summary:
      `sedan ${sedanRes.measured.length.toFixed(2)} m long × ${sedanRes.measured.height.toFixed(2)} m high ` +
      `(target ${sedanRes.spec.target.length} × ${sedanRes.spec.target.height})`,
  });

  // 2. 1.75 m reference figure standing beside the sedan box
  const rawFigure = createRawMannequin(scCfg.figureColor, scCfg.figureAccent);
  const figureRes = autoScale.normalizeModel(rawFigure, {
    sizeId: 'refFigure',
    assetKey: 'step2_ref_figure_mannequin',
    name: 'ref_figure_1_75m',
  });
  const figX = sedanCenterX;
  const figZ = sedanCenterZ + scCfg.figureOffsetZ;
  figureRes.root.position.set(figX, 0, figZ);
  sampleGroup.add(figureRes.root);

  const figWire = createBoundsOutline(figureRes.measured, scCfg.wireColor);
  figWire.position.x = figX;
  figWire.position.z = figZ;
  debugGroup.add(figWire);

  const figLabel = createLabelSprite(
    `refFigure  ${figureRes.measured.height.toFixed(2)} m high`,
    `target ${figureRes.spec.target.height} m  [${figureRes.check.pass ? 'PASS' : 'FAIL'}]`,
    figureRes.check.pass
  );
  figLabel.position.set(figX, figureRes.measured.height + 0.85, figZ);
  debugGroup.add(figLabel);

  samples.push({
    label: 'refFigure',
    sizeId: 'refFigure',
    root: figureRes.root,
    scale: figureRes.scale,
    measured: autoScale.measureObject(figureRes.root),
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
    const rows = samples.map((s) => {
      const live = autoScale.measureObject(s.root);
      return {
        label: s.label,
        sizeId: s.sizeId,
        scaleApplied: s.scale,
        measured: live,
        target: s.target,
        pass: s.check.pass,
        errorPct: s.check.errorPct,
        summary: s.summary,
      };
    });
    return {
      allPass: rows.every((r) => r.pass),
      tolerancePct: config.scale.tolerancePct,
      rows,
    };
  }

  function dispose() {
    const clean = (grp) => {
      grp.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          if (obj.material.map) obj.material.map.dispose();
          obj.material.dispose();
        }
      });
      scene.remove(grp);
    };
    clean(sampleGroup);
    clean(debugGroup);
  }

  return {
    sampleGroup,
    debugGroup,
    setVisible,
    isVisible,
    toggle,
    getReport,
    dispose,
  };
}
