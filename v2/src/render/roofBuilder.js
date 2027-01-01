// === ROOF_BUILDER ===
// Procedural code-only roofs & deterministic per-building colour/storey styling.
// - Houses: gable roof (two sloped planes + triangle gable ends), 0.3 m overhang,
//   pitch from settings.json (default 30 deg), plus seeded box chimney.
// - All other buildings: flat roof slab with 0.3 m parapet lip; army & industrial
//   buildings get rooftop HVAC / vent boxes for detail.

import * as THREE from 'three';
import { hashSeed } from '../core/rng.js';
import { isHouseBuilding } from '../assets/manifest.js';
import { getShingleTexture, getShingleBumpTexture, getFlatRoofTexture, getSidingTexture, getSidingBumpTexture, getTownWallTexture } from './proceduralTextures.js';

function resolveColorCategory(bldg) {
  const tags = Array.isArray(bldg.tags) ? bldg.tags : [];
  const cat = bldg.props?.category || '';
  if (isHouseBuilding(bldg)) return 'houses';
  if (tags.includes('hospital') || cat === 'hospital' || bldg.sizeId === 'hospital') return 'hospital';
  if (tags.includes('police') || cat === 'police' || bldg.sizeId === 'police') return 'police';
  if (tags.includes('army') || tags.includes('army_building') || cat === 'army') return 'army';
  if (tags.includes('warehouse') || tags.includes('industrial') || cat === 'warehouse') return 'industrial';
  if (tags.includes('church')) return 'church';
  if (tags.includes('town_hall') || cat === 'civic' || bldg.sizeId === 'civic') return 'civic';
  if (tags.includes('shop') || cat === 'shop' || bldg.sizeId === 'shop') return 'shops';
  return 'default';
}

export function resolveBuildingStoreys(bldg, config) {
  const storeysCfg = config?.storeys || {};
  const idLow = String(bldg.id || '').toLowerCase();
  const catLow = String(bldg.props?.category || '').toLowerCase();
  const sizeLow = String(bldg.sizeId || '').toLowerCase();
  const tagsLow = Array.isArray(bldg.tags) ? bldg.tags.map((t) => String(t).toLowerCase()) : [];

  const keysToCheck = [idLow, ...tagsLow, catLow, sizeLow];
  for (const k of keysToCheck) {
    if (k && Number.isFinite(storeysCfg[k])) {
      return Math.max(1, Math.floor(storeysCfg[k]));
    }
  }
  if (idLow.includes('apartment') || tagsLow.some((t) => t.includes('apartment'))) {
    return Math.max(1, Math.floor(storeysCfg.apartments ?? storeysCfg.apartment ?? 3));
  }
  if (idLow.includes('office') || tagsLow.some((t) => t.includes('office'))) {
    return Math.max(1, Math.floor(storeysCfg.office ?? 2));
  }
  return Math.max(1, Math.floor(storeysCfg.default ?? 1));
}

export function resolveBuildingStyle(bldg, config) {
  const palettes = config?.buildingColors || {};
  const colorCat = resolveColorCategory(bldg);
  const list = Array.isArray(palettes[colorCat]) && palettes[colorCat].length
    ? palettes[colorCat]
    : (Array.isArray(palettes.default) && palettes.default.length
      ? palettes.default
      : [{ wall: '#dcd4c6', roof: '#6c7278', trim: '#45494e' }]);

  const idHash = hashSeed(bldg.id);
  const picked = list[idHash % list.length];
  const storeys = resolveBuildingStoreys(bldg, config);
  const isHouse = isHouseBuilding(bldg);
  const isArmyOrIndustrial = colorCat === 'army' || colorCat === 'industrial';

  return {
    colorCategory: colorCat,
    wallColor: picked.wall || '#dcd4c6',
    roofColor: picked.roof || '#6c7278',
    trimColor: picked.trim || '#45494e',
    stripeColor: picked.stripe || null,
    storeys,
    isHouse,
    isArmyOrIndustrial,
    idHash,
  };
}

function createGableTriangleGeometry(spanHalf, rise, thick) {
  const ht = thick * 0.5;
  // Front & back triangles + 2 sloped edge strips forming a solid gable prism along local X (width=2*spanHalf), Y (0..rise), Z (-ht..+ht)
  const positions = [
    // Front face (+Z)
    -spanHalf, 0, ht,   spanHalf, 0, ht,   0, rise, ht,
    // Back face (-Z)
     spanHalf, 0, -ht, -spanHalf, 0, -ht,  0, rise, -ht,
    // Left slope cap
    -spanHalf, 0, -ht, -spanHalf, 0, ht,   0, rise, ht,
    -spanHalf, 0, -ht,  0, rise, ht,       0, rise, -ht,
    // Right slope cap
     spanHalf, 0, ht,   spanHalf, 0, -ht,  0, rise, -ht,
     spanHalf, 0, ht,   0, rise, -ht,      0, rise, ht,
  ];
  const uvs = [];
  for (let i = 0; i < positions.length; i += 3) { uvs.push(positions[i] / 2.0, positions[i + 1] / 3.0); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

// === BUILD_HOUSE_GABLE_ROOF ===
function buildHouseGableRoof(parent, widthM, depthM, baseY, style, bldgCfg, disposables) {
  const overhang = Number(bldgCfg.roofOverhangM ?? 0.3);
  const pitchDeg = Number(bldgCfg.roofPitchDeg ?? 30);
  const pitchRad = (pitchDeg * Math.PI) / 180;
  const chimneyChance = Number(bldgCfg.chimneyChance ?? 0.55);

  const ridgeAlongX = widthM >= depthM;
  const wallSpan = ridgeAlongX ? depthM : widthM;
  const wallRun = ridgeAlongX ? widthM : depthM;
  const roofSpan = wallSpan + overhang * 2;
  const roofRun = wallRun + overhang * 2;

  const halfRoofSpan = roofSpan * 0.5;
  const halfWallSpan = wallSpan * 0.5;
  const roofRise = Math.tan(pitchRad) * halfRoofSpan;
  const wallRise = Math.tan(pitchRad) * halfWallSpan;
  const slopeLen = halfRoofSpan / Math.cos(pitchRad) + 0.08;
  const slabT = 0.16;
  const eaveDrop = Math.tan(pitchRad) * overhang;

  // Two sloped roof planes meeting cleanly at the ridge
  const roofMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(style.roofColor), map: getShingleTexture(), bumpMap: getShingleBumpTexture(), bumpScale: 0.03, roughness: 0.86, metalness: 0.02 });
  const slopeGeo = new THREE.BoxGeometry(
    ridgeAlongX ? roofRun : slopeLen,
    slabT,
    ridgeAlongX ? slopeLen : roofRun
  );

  for (const dir of [-1, 1]) {
    const slope = new THREE.Mesh(slopeGeo, roofMat);
    const midY = baseY - eaveDrop + roofRise * 0.5 + slabT * 0.35;
    if (ridgeAlongX) {
      slope.position.set(0, midY, dir * halfRoofSpan * 0.5);
      slope.rotation.x = dir * pitchRad;
    } else {
      slope.position.set(dir * halfRoofSpan * 0.5, midY, 0);
      slope.rotation.z = -dir * pitchRad;
    }
    parent.add(slope);
  }

  // Ridge cap beam along top seam
  const ridgeMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(style.trimColor) });
  const ridgeGeo = new THREE.BoxGeometry(
    ridgeAlongX ? roofRun + 0.04 : 0.24,
    0.16,
    ridgeAlongX ? 0.24 : roofRun + 0.04
  );
  const ridgeMesh = new THREE.Mesh(ridgeGeo, ridgeMat);
  ridgeMesh.position.set(0, baseY + wallRise + 0.06, 0);
  parent.add(ridgeMesh);

  // Two triangle gable ends seated flush on the wall perimeter
  const gableMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(style.wallColor), map: getSidingTexture(), bumpMap: getSidingBumpTexture(), bumpScale: 0.045, roughness: 0.88, metalness: 0.02 });
  const gableGeo = createGableTriangleGeometry(halfWallSpan, wallRise + 0.04, 0.24);
  for (const side of [-1, 1]) {
    const gable = new THREE.Mesh(gableGeo, gableMat);
    if (ridgeAlongX) {
      gable.position.set(side * (wallRun * 0.5 - 0.12), baseY, 0);
      gable.rotation.y = Math.PI * 0.5;
    } else {
      gable.position.set(0, baseY, side * (wallRun * 0.5 - 0.12));
    }
    parent.add(gable);
  }
  disposables.push(roofMat, slopeGeo, ridgeMat, ridgeGeo, gableMat, gableGeo);

  // Seeded box chimney on ~55% of houses (deterministic per building ID)
  const chimRoll = ((style.idHash >>> 3) % 100) / 100;
  if (chimRoll < chimneyChance) {
    const chimH = wallRise + 0.85;
    const chimGeo = new THREE.BoxGeometry(0.75, chimH, 0.75);
    const chimMat = new THREE.MeshStandardMaterial({ color: new THREE.Color('#965c4f'), map: getTownWallTexture(), roughness: 0.9, metalness: 0.02 });
    const chim = new THREE.Mesh(chimGeo, chimMat);
    const sideSign = (style.idHash & 1) === 0 ? 1 : -1;
    const endSign = (style.idHash & 2) === 0 ? 1 : -1;
    if (ridgeAlongX) {
      chim.position.set(endSign * (wallRun * 0.26), baseY + chimH * 0.5, sideSign * (halfWallSpan * 0.35));
    } else {
      chim.position.set(sideSign * (halfWallSpan * 0.35), baseY + chimH * 0.5, endSign * (wallRun * 0.26));
    }
    parent.add(chim);

    const capGeo = new THREE.BoxGeometry(0.9, 0.12, 0.9);
    const cap = new THREE.Mesh(capGeo, ridgeMat);
    cap.position.set(chim.position.x, baseY + chimH + 0.06, chim.position.z);
    parent.add(cap);
    disposables.push(chimGeo, chimMat, capGeo);
  }
}

// === BUILD_FLAT_PARAPET_ROOF ===
function buildFlatParapetRoof(parent, widthM, depthM, baseY, style, bldgCfg, disposables) {
  const slabT = Number(bldgCfg.roofSlabThicknessM ?? 0.28);
  const parapetH = Number(bldgCfg.parapetHeightM ?? 0.3);
  const parapetT = Number(bldgCfg.parapetThicknessM ?? 0.24);

  const slabMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(style.roofColor), map: getFlatRoofTexture(), bumpMap: getShingleBumpTexture(), bumpScale: 0.015, roughness: 0.9, metalness: 0.02 });
  const slabGeo = new THREE.BoxGeometry(widthM, slabT, depthM);
  const slab = new THREE.Mesh(slabGeo, slabMat);
  slab.position.set(0, baseY + slabT * 0.5, 0);
  parent.add(slab);

  // 0.3 m parapet lip around all 4 edges
  const lipMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(style.trimColor) });
  const lipY = baseY + slabT + parapetH * 0.5;
  const nsGeo = new THREE.BoxGeometry(widthM, parapetH, parapetT);
  const ewGeo = new THREE.BoxGeometry(parapetT, parapetH, Math.max(0.2, depthM - parapetT * 2));

  const northLip = new THREE.Mesh(nsGeo, lipMat);
  northLip.position.set(0, lipY, -depthM * 0.5 + parapetT * 0.5);
  const southLip = new THREE.Mesh(nsGeo, lipMat);
  southLip.position.set(0, lipY, depthM * 0.5 - parapetT * 0.5);
  const westLip = new THREE.Mesh(ewGeo, lipMat);
  westLip.position.set(-widthM * 0.5 + parapetT * 0.5, lipY, 0);
  const eastLip = new THREE.Mesh(ewGeo, lipMat);
  eastLip.position.set(widthM * 0.5 - parapetT * 0.5, lipY, 0);
  parent.add(northLip, southLip, westLip, eastLip);
  disposables.push(slabMat, slabGeo, lipMat, nsGeo, ewGeo);

  // Army & industrial rooftop vents / AC unit boxes for detail
  if (style.isArmyOrIndustrial && widthM >= 6 && depthM >= 6) {
    const unitMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#6b7280') });
    const ventMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#374151') });
    const count = widthM >= 14 ? 3 : 2;
    const roofTopY = baseY + slabT;

    for (let i = 0; i < count; i += 1) {
      const h = (style.idHash + i * 2654435761) >>> 0;
      const ux = ((h % 100) / 100 - 0.5) * Math.max(1, widthM - 3.2);
      const uz = (((h >>> 8) % 100) / 100 - 0.5) * Math.max(1, depthM - 3.2);
      const isAc = i % 2 === 0;
      const bw = isAc ? 1.5 : 0.9;
      const bh = isAc ? 0.85 : 0.55;
      const bd = isAc ? 1.15 : 0.9;
      const geo = new THREE.BoxGeometry(bw, bh, bd);
      const mesh = new THREE.Mesh(geo, isAc ? unitMat : ventMat);
      mesh.position.set(ux, roofTopY + bh * 0.5, uz);
      parent.add(mesh);
      disposables.push(geo);
    }
    disposables.push(unitMat, ventMat);
  }
}

// === BUILD_CODE_ROOF ===
export function buildCodeRoof(bldg, style, config, tileSizeM, disposables) {
  const bldgCfg = config.buildings || {};
  const wallHeightM = Number(bldgCfg.wallHeightM) || 3.0;
  const widthM = bldg.footprint.w * tileSizeM;
  const depthM = bldg.footprint.d * tileSizeM;
  const baseY = style.storeys * wallHeightM;

  const roofGroup = new THREE.Group();
  roofGroup.name = `${bldg.id}_roof`;
  roofGroup.position.set(bldg.pose.x, 0, bldg.pose.z);

  if (style.isHouse) {
    buildHouseGableRoof(roofGroup, widthM, depthM, baseY, style, bldgCfg, disposables);
  } else {
    buildFlatParapetRoof(roofGroup, widthM, depthM, baseY, style, bldgCfg, disposables);
  }

  roofGroup.traverse((c) => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; } });
  return roofGroup;
}

// === BUILD_BATCHED_ROOFS (L3.20.36) ===
// Batches ALL buildings' roofs across the town into ~5 draw calls (shingle slopes,
// flat slabs, trim/parapets/ACs, chimneys, and vertex-colored gables) with instant
// O(1) per-building visibility toggling for indoor cutaways.
export function buildBatchedRoofs(parent, buildingEntries, config, tileSizeM, disposables) {
  const bldgCfg = config.buildings || {};
  const wallHeightM = Number(bldgCfg.wallHeightM) || 3.0;
  const overhang = Number(bldgCfg.roofOverhangM ?? 0.3);
  const pitchDeg = Number(bldgCfg.roofPitchDeg ?? 30);
  const pitchRad = (pitchDeg * Math.PI) / 180;
  const chimneyChance = Number(bldgCfg.chimneyChance ?? 0.55);
  const slabT = Number(bldgCfg.roofSlabThicknessM ?? 0.28);
  const parapetH = Number(bldgCfg.parapetHeightM ?? 0.3);
  const parapetT = Number(bldgCfg.parapetThicknessM ?? 0.24);

  const roofGroup = new THREE.Group();
  roofGroup.name = 'map_roofs_batched';
  parent.add(roofGroup);

  const shingleItems = [];
  const flatSlabItems = [];
  const trimItems = [];
  const chimneyItems = [];
  const gablePos = [], gableNrm = [], gableUvs = [], gableCol = [], gableIdx = [];
  const gableSlicesByBldg = new Map();
  let gableVOff = 0;

  const tmpCol = new THREE.Color();
  const pushGableTri = (bId, cx, cy, cz, rotY, spanHalf, rise, thick, colorHex) => {
    const startIdx = gableIdx.length;
    const ht = thick * 0.5;
    const cosY = Math.cos(rotY), sinY = Math.sin(rotY);
    tmpCol.set(colorHex);
    const localTris = [
      [-spanHalf, 0, ht], [spanHalf, 0, ht], [0, rise, ht],
      [spanHalf, 0, -ht], [-spanHalf, 0, -ht], [0, rise, -ht],
      [-spanHalf, 0, -ht], [-spanHalf, 0, ht], [0, rise, ht],
      [-spanHalf, 0, -ht], [0, rise, ht], [0, rise, -ht],
      [spanHalf, 0, ht], [spanHalf, 0, -ht], [0, rise, -ht],
      [spanHalf, 0, ht], [0, rise, -ht], [0, rise, ht],
    ];
    const pA = new THREE.Vector3(), pB = new THREE.Vector3(), pC = new THREE.Vector3();
    const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), n = new THREE.Vector3();
    for (let t = 0; t < localTris.length; t += 3) {
      const pts = [localTris[t], localTris[t + 1], localTris[t + 2]];
      const wPts = pts.map(([lx, ly, lz]) => [
        cx + lx * cosY + lz * sinY,
        cy + ly,
        cz - lx * sinY + lz * cosY,
      ]);
      pA.set(wPts[0][0], wPts[0][1], wPts[0][2]);
      pB.set(wPts[1][0], wPts[1][1], wPts[1][2]);
      pC.set(wPts[2][0], wPts[2][1], wPts[2][2]);
      e1.subVectors(pB, pA); e2.subVectors(pC, pA); n.crossVectors(e1, e2).normalize();
      for (let k = 0; k < 3; k += 1) {
        gablePos.push(wPts[k][0], wPts[k][1], wPts[k][2]);
        gableNrm.push(n.x, n.y, n.z);
        gableUvs.push(pts[k][0] / 2.0, pts[k][1] / 3.0);
        gableCol.push(tmpCol.r, tmpCol.g, tmpCol.b);
        gableIdx.push(gableVOff++);
      }
    }
    let slice = gableSlicesByBldg.get(bId);
    if (!slice) { slice = []; gableSlicesByBldg.set(bId, slice); }
    slice.push({ start: startIdx, count: gableIdx.length - startIdx });
  };

  for (const { bldg, style } of buildingEntries) {
    const widthM = bldg.footprint.w * tileSizeM;
    const depthM = bldg.footprint.d * tileSizeM;
    const baseY = style.storeys * wallHeightM;
    const px = bldg.pose.x;
    const pz = bldg.pose.z;

    if (style.isHouse) {
      const ridgeAlongX = widthM >= depthM;
      const wallSpan = ridgeAlongX ? depthM : widthM;
      const wallRun = ridgeAlongX ? widthM : depthM;
      const roofSpan = wallSpan + overhang * 2;
      const roofRun = wallRun + overhang * 2;
      const halfRoofSpan = roofSpan * 0.5;
      const halfWallSpan = wallSpan * 0.5;
      const roofRise = Math.tan(pitchRad) * halfRoofSpan;
      const wallRise = Math.tan(pitchRad) * halfWallSpan;
      const slopeLen = halfRoofSpan / Math.cos(pitchRad) + 0.08;
      const slopeT = 0.16;
      const eaveDrop = Math.tan(pitchRad) * overhang;
      const midY = baseY - eaveDrop + roofRise * 0.5 + slopeT * 0.35;

      for (const dir of [-1, 1]) {
        shingleItems.push({
          bldgId: bldg.id,
          x: px + (ridgeAlongX ? 0 : dir * halfRoofSpan * 0.5),
          y: midY,
          z: pz + (ridgeAlongX ? dir * halfRoofSpan * 0.5 : 0),
          rotX: ridgeAlongX ? dir * pitchRad : 0,
          rotY: 0,
          rotZ: ridgeAlongX ? 0 : -dir * pitchRad,
          sx: ridgeAlongX ? roofRun : slopeLen,
          sy: slopeT,
          sz: ridgeAlongX ? slopeLen : roofRun,
          color: style.roofColor,
        });
      }

      trimItems.push({
        bldgId: bldg.id,
        x: px, y: baseY + wallRise + 0.06, z: pz,
        sx: ridgeAlongX ? roofRun + 0.04 : 0.24,
        sy: 0.16,
        sz: ridgeAlongX ? 0.24 : roofRun + 0.04,
        color: style.trimColor,
      });

      for (const side of [-1, 1]) {
        const gx = ridgeAlongX ? px + side * (wallRun * 0.5 - 0.12) : px;
        const gz = ridgeAlongX ? pz : pz + side * (wallRun * 0.5 - 0.12);
        pushGableTri(bldg.id, gx, baseY, gz, ridgeAlongX ? Math.PI * 0.5 : 0, halfWallSpan, wallRise + 0.04, 0.24, style.wallColor);
      }

      const chimRoll = ((style.idHash >>> 3) % 100) / 100;
      if (chimRoll < chimneyChance) {
        const chimH = wallRise + 0.85;
        const sideSign = (style.idHash & 1) === 0 ? 1 : -1;
        const endSign = (style.idHash & 2) === 0 ? 1 : -1;
        const cx = px + (ridgeAlongX ? endSign * (wallRun * 0.26) : sideSign * (halfWallSpan * 0.35));
        const cz = pz + (ridgeAlongX ? sideSign * (halfWallSpan * 0.35) : endSign * (wallRun * 0.26));
        chimneyItems.push({ bldgId: bldg.id, x: cx, y: baseY + chimH * 0.5, z: cz, sx: 0.75, sy: chimH, sz: 0.75, color: '#965c4f' });
        trimItems.push({ bldgId: bldg.id, x: cx, y: baseY + chimH + 0.06, z: cz, sx: 0.9, sy: 0.12, sz: 0.9, color: style.trimColor });
      }
    } else {
      flatSlabItems.push({ bldgId: bldg.id, x: px, y: baseY + slabT * 0.5, z: pz, sx: widthM, sy: slabT, sz: depthM, color: style.roofColor });
      const lipY = baseY + slabT + parapetH * 0.5;
      const ewLen = Math.max(0.2, depthM - parapetT * 2);
      trimItems.push(
        { bldgId: bldg.id, x: px, y: lipY, z: pz - depthM * 0.5 + parapetT * 0.5, sx: widthM, sy: parapetH, sz: parapetT, color: style.trimColor },
        { bldgId: bldg.id, x: px, y: lipY, z: pz + depthM * 0.5 - parapetT * 0.5, sx: widthM, sy: parapetH, sz: parapetT, color: style.trimColor },
        { bldgId: bldg.id, x: px - widthM * 0.5 + parapetT * 0.5, y: lipY, z: pz, sx: parapetT, sy: parapetH, sz: ewLen, color: style.trimColor },
        { bldgId: bldg.id, x: px + widthM * 0.5 - parapetT * 0.5, y: lipY, z: pz, sx: parapetT, sy: parapetH, sz: ewLen, color: style.trimColor }
      );
      if (style.isArmyOrIndustrial && widthM >= 6 && depthM >= 6) {
        const count = widthM >= 14 ? 3 : 2;
        const roofTopY = baseY + slabT;
        for (let i = 0; i < count; i += 1) {
          const h = (style.idHash + i * 2654435761) >>> 0;
          const ux = ((h % 100) / 100 - 0.5) * Math.max(1, widthM - 3.2);
          const uz = (((h >>> 8) % 100) / 100 - 0.5) * Math.max(1, depthM - 3.2);
          const isAc = i % 2 === 0;
          const bw = isAc ? 1.5 : 0.9, bh = isAc ? 0.85 : 0.55, bd = isAc ? 1.15 : 0.9;
          trimItems.push({ bldgId: bldg.id, x: px + ux, y: roofTopY + bh * 0.5, z: pz + uz, sx: bw, sy: bh, sz: bd, color: isAc ? '#6b7280' : '#374151' });
        }
      }
    }
  }

  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  disposables.push(unitBox);
  const instRecords = [];
  const dummy = new THREE.Object3D();

  const buildInst = (items, mat) => {
    if (!items.length) { mat.dispose(); return; }
    const mesh = new THREE.InstancedMesh(unitBox, mat, items.length);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const byBldg = new Map();
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(it.rotX || 0, it.rotY || 0, it.rotZ || 0);
      dummy.scale.set(it.sx, it.sy, it.sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, tmpCol.set(it.color || '#ffffff'));
      let arr = byBldg.get(it.bldgId);
      if (!arr) { arr = []; byBldg.set(it.bldgId, arr); }
      arr.push(i);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    roofGroup.add(mesh);
    disposables.push(mat);
    instRecords.push({ mesh, orig: new Float32Array(mesh.instanceMatrix.array), byBldg });
  };

  buildInst(shingleItems, new THREE.MeshStandardMaterial({ color: 0xffffff, map: getShingleTexture(), bumpMap: getShingleBumpTexture(), bumpScale: 0.03, roughness: 0.86, metalness: 0.02 }));
  buildInst(flatSlabItems, new THREE.MeshStandardMaterial({ color: 0xffffff, map: getFlatRoofTexture(), bumpMap: getShingleBumpTexture(), bumpScale: 0.015, roughness: 0.9, metalness: 0.02 }));
  buildInst(trimItems, new THREE.MeshLambertMaterial({ color: 0xffffff }));
  buildInst(chimneyItems, new THREE.MeshStandardMaterial({ color: 0xffffff, map: getTownWallTexture(), roughness: 0.9, metalness: 0.02 }));

  let gableMesh = null;
  let gableOrigIdx = null;
  if (gableIdx.length) {
    const gGeo = new THREE.BufferGeometry();
    gGeo.setAttribute('position', new THREE.Float32BufferAttribute(gablePos, 3));
    gGeo.setAttribute('normal', new THREE.Float32BufferAttribute(gableNrm, 3));
    gGeo.setAttribute('uv', new THREE.Float32BufferAttribute(gableUvs, 2));
    gGeo.setAttribute('color', new THREE.Float32BufferAttribute(gableCol, 3));
    gableOrigIdx = new Uint32Array(gableIdx);
    gGeo.setIndex(new THREE.BufferAttribute(new Uint32Array(gableIdx), 1));
    gGeo.computeBoundingSphere();
    const gMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, map: getSidingTexture(), bumpMap: getSidingBumpTexture(), bumpScale: 0.045, roughness: 0.88, metalness: 0.02 });
    gableMesh = new THREE.Mesh(gGeo, gMat);
    gableMesh.castShadow = true;
    gableMesh.receiveShadow = true;
    roofGroup.add(gableMesh);
    disposables.push(gGeo, gMat);
  }

  const hiddenSet = new Set();
  function setBuildingVisible(bldgId, visible) {
    const wantHidden = !visible;
    if (wantHidden === hiddenSet.has(bldgId)) return;
    if (wantHidden) hiddenSet.add(bldgId); else hiddenSet.delete(bldgId);
    for (const r of instRecords) {
      const indices = r.byBldg.get(bldgId);
      if (!indices) continue;
      const arr = r.mesh.instanceMatrix.array;
      for (let k = 0; k < indices.length; k += 1) {
        const off = indices[k] * 16;
        if (wantHidden) arr.fill(0, off, off + 16);
        else arr.set(r.orig.subarray(off, off + 16), off);
      }
      r.mesh.instanceMatrix.needsUpdate = true;
    }
    if (gableMesh && gableOrigIdx) {
      const slices = gableSlicesByBldg.get(bldgId);
      if (slices) {
        const idxArr = gableMesh.geometry.index.array;
        for (const s of slices) {
          if (wantHidden) idxArr.fill(0, s.start, s.start + s.count);
          else idxArr.set(gableOrigIdx.subarray(s.start, s.start + s.count), s.start);
        }
        gableMesh.geometry.index.needsUpdate = true;
      }
    }
  }

  return { group: roofGroup, setBuildingVisible };
}
