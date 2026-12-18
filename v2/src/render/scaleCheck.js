// === SCALE_CHECK ===
// Toggleable Scale Check view: places a 1.75 m reference figure (rigged glTF via
// SkeletonUtils.clone if loaded, else auto-scaled 1.75 m mannequin) beside ONE example
// of each vehicle type AND next to the door of one house, one shop, the hospital, the
// police station, and an army building — purely data-driven from world queries.

import * as THREE from 'three';
import { TAGS } from '../world/worldIndex.js';

function createRawMannequin(bodyColor, accentColor) {
  const group = new THREE.Group();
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

function createLabelSprite(line1, line2, pass) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = 'rgba(15, 22, 30, 0.88)';
  ctx.strokeStyle = pass ? '#68d391' : '#fc8181';
  ctx.lineWidth = 5;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(6, 6, canvas.width - 12, canvas.height - 12, 16);
  else ctx.rect(6, 6, canvas.width - 12, canvas.height - 12);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#f7fafc';
  ctx.font = 'bold 26px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(line1, canvas.width / 2, 46, canvas.width - 24);

  ctx.fillStyle = pass ? '#9ae6b4' : '#feb2b2';
  ctx.font = '600 22px monospace';
  ctx.fillText(line2, canvas.width / 2, 88, canvas.width - 24);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, depthTest: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(3.4, 0.85, 1);
  sprite.renderOrder = 20;
  return sprite;
}

function makeRefFigureInstance(gltfCache, autoScale, scCfg) {
  const cloned = gltfCache ? gltfCache.cloneInstance('refFigure') : null;
  if (cloned) {
    const entry = gltfCache.getEntry('refFigure');
    return { root: cloned.object || cloned, measured: entry.measured, check: entry.check, target: entry.spec.target };
  }
  const norm = autoScale.normalizeModel(createRawMannequin(scCfg.figureColor, scCfg.figureAccent), {
    sizeId: 'refFigure',
    assetKey: 'ref_figure_mannequin',
    name: 'ref_figure_1_75m',
  });
  return { root: norm.root, measured: norm.measured, check: norm.check, target: norm.spec.target };
}

function pickStandBesideVehicle(world, veh) {
  const ip = world.interactionPoint(veh.id, 'search');
  if (ip && world.isWalkable(ip.tx, ip.tz)) {
    return world.tileToWorldCenter(ip.tx, ip.tz);
  }
  const { tx, tz, w, d } = veh.footprint;
  for (let x = tx; x < tx + w; x += 1) {
    if (world.isWalkable(x, tz - 1)) return world.tileToWorldCenter(x, tz - 1);
    if (world.isWalkable(x, tz + d)) return world.tileToWorldCenter(x, tz + d);
  }
  for (let z = tz; z < tz + d; z += 1) {
    if (world.isWalkable(tx - 1, z)) return world.tileToWorldCenter(tx - 1, z);
    if (world.isWalkable(tx + w, z)) return world.tileToWorldCenter(tx + w, z);
  }
  return { x: veh.pose.x + 2.2, z: veh.pose.z };
}

function pickBuildingSamples(world) {
  const bldgs = world.objectsWith(TAGS.BUILDING);
  const picks = [];
  const usedIds = new Set();

  const tryPick = (label, pred) => {
    const found = bldgs.find((b) => !usedIds.has(b.id) && pred(b));
    if (found) {
      usedIds.add(found.id);
      picks.push({ label, bldg: found });
    }
  };

  tryPick('house', (b) => b.tags.includes(TAGS.HOME_BASE) || b.sizeId === 'house');
  tryPick('shop', (b) => b.sizeId === 'shop' || b.props?.category === 'shop');
  tryPick('hospital', (b) => b.tags.includes('hospital') || b.sizeId === 'hospital');
  tryPick('police', (b) => b.tags.includes('police') || b.sizeId === 'police');
  tryPick('army', (b) => b.tags.includes(TAGS.ARMY_BUILDING) || b.props?.category === 'army');
  return picks;
}

export function createScaleCheck(scene, config, autoScale, initial = {}) {
  const scCfg = config.scaleCheck;
  const world = initial.world || null;
  const gltfCache = initial.gltfCache || null;
  const renderedBounds = initial.renderedBounds || null;
  const tolerancePct = Number(config.scale?.tolerancePct ?? 10);
  const tolRatio = tolerancePct / 100;
  const targets = config.scale?.targets || {};

  const debugGroup = new THREE.Group();
  debugGroup.name = 'scale_check_group';
  debugGroup.visible = Boolean(initial.debugVisible);
  scene.add(debugGroup);

  const rows = [];
  const blockerById = new Map((renderedBounds?.blockers || []).map((m) => [m.id, m]));
  const bldgBoxById = new Map((renderedBounds?.buildings || []).map((m) => [m.id, m]));

  // 1. Reference figure height row (1.75 m)
  const figSample = makeRefFigureInstance(gltfCache, autoScale, scCfg);
  const figTargetH = targets.refFigure?.height ?? 1.75;
  const figH = figSample.measured?.height ?? 1.75;
  const figErrPct = (Math.abs(figH - figTargetH) / Math.max(figTargetH, 1e-5)) * 100;
  rows.push({
    label: 'refFigure',
    kind: 'figure',
    measured: { height: figH, length: figSample.measured?.length ?? 0.55 },
    target: { height: figTargetH },
    errorPct: figErrPct,
    pass: figErrPct <= tolerancePct,
    summary: `refFigure ${figH.toFixed(2)} m high (target ${figTargetH} m)`,
  });

  if (world) {
    const { tileSizeM } = world.getMapInfo();

    // 2. Stand a 1.75 m reference figure beside ONE example of each vehicle type
    const seenVehTypes = new Set();
    for (const obj of world.getObjects()) {
      if (obj.kind !== 'vehicle') continue;
      const vType = obj.sizeId || 'sedan';
      if (seenVehTypes.has(vType)) continue;
      seenVehTypes.add(vType);

      const stand = pickStandBesideVehicle(world, obj);
      const fig = makeRefFigureInstance(gltfCache, autoScale, scCfg);
      fig.root.position.set(stand.x, 0, stand.z);
      debugGroup.add(fig.root);

      const box = blockerById.get(obj.id);
      const tSpec = targets[vType] || targets.sedan || { length: 4.5, height: 1.5 };
      const measLen = box ? Math.max(box.maxX - box.minX, box.maxZ - box.minZ) : Math.max(obj.bounds?.sizeX ?? 4.5, obj.bounds?.sizeZ ?? 4.5);
      const measH = box ? (box.maxY - box.minY) : (obj.bounds?.sizeY ?? 1.5);
      const tgtLen = Number(tSpec.length ?? 4.5);
      const tgtH = Number(tSpec.height ?? 1.5);
      const errPct = (Math.abs(measLen - tgtLen) / Math.max(tgtLen, 1e-5)) * 100;
      const pass = errPct <= tolerancePct;

      const lbl = createLabelSprite(
        `${vType} ${measLen.toFixed(2)} m × ${measH.toFixed(2)} m`,
        `target ${tgtLen} × ${tgtH} m  [${pass ? 'PASS' : 'FAIL'}]`,
        pass
      );
      lbl.position.set(obj.pose.x, measH + 1.15, obj.pose.z);
      debugGroup.add(lbl);

      rows.push({
        label: vType,
        kind: 'vehicle',
        objectId: obj.id,
        measured: { length: measLen, height: measH },
        target: { length: tgtLen, height: tgtH },
        errorPct: errPct,
        pass,
        summary: `${vType} ${measLen.toFixed(2)} m long × ${measH.toFixed(2)} m high (target ${tgtLen} × ${tgtH})`,
      });
    }

    // 3. Stand a 1.75 m reference figure beside the door of house, shop, hospital, police, and army
    for (const { label, bldg } of pickBuildingSamples(world)) {
      const ent = world.getEntranceTile(bldg);
      const stand = ent ? world.tileToWorldCenter(ent.tx, ent.tz) : { x: bldg.pose.x, z: bldg.pose.z };
      const fig = makeRefFigureInstance(gltfCache, autoScale, scCfg);
      fig.root.position.set(stand.x, 0, stand.z);
      debugGroup.add(fig.root);

      const bBox = bldgBoxById.get(bldg.id);
      const expW = bldg.footprint.w * tileSizeM;
      const expD = bldg.footprint.d * tileSizeM;
      const measW = bBox ? (bBox.maxX - bBox.minX) : expW;
      const measD = bBox ? (bBox.maxZ - bBox.minZ) : expD;
      const errPct = Math.max(
        Math.abs(measW - expW) / Math.max(expW, 1e-5),
        Math.abs(measD - expD) / Math.max(expD, 1e-5)
      ) * 100;
      const pass = errPct <= tolerancePct;

      const lbl = createLabelSprite(
        `${label}: ${bldg.name || bldg.id}`,
        `${measW.toFixed(1)}×${measD.toFixed(1)} m · ref ${figH.toFixed(2)} m [${pass ? 'PASS' : 'FAIL'}]`,
        pass
      );
      lbl.position.set(stand.x, figH + 1.05, stand.z);
      debugGroup.add(lbl);

      rows.push({
        label,
        kind: 'building',
        objectId: bldg.id,
        measured: { width: measW, depth: measD },
        target: { width: expW, depth: expD },
        errorPct: errPct,
        pass,
        summary: `${label} ${measW.toFixed(1)}×${measD.toFixed(1)} m (target ${expW.toFixed(1)}×${expD.toFixed(1)} m)`,
      });
    }
  }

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
    return {
      allPass: rows.length > 0 && rows.every((r) => r.pass),
      tolerancePct,
      tolRatio,
      rows: rows.map((r) => ({ ...r })),
    };
  }

  function dispose() {
    debugGroup.traverse((obj) => {
      if (obj.isSkinnedMesh) { if (obj.skeleton?.dispose) obj.skeleton.dispose(); return; }
      if (obj.geometry && !obj.userData.sharedGeo) obj.geometry.dispose();
      if (obj.material && !obj.userData.sharedMat) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => { if (m.map && obj.isSprite) m.map.dispose(); m.dispose(); });
      }
    });
    scene.remove(debugGroup);
  }

  return { debugGroup, setVisible, isVisible, toggle, getReport, dispose };
}
