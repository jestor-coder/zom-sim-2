// === LIGHTING ===
// Stylized sunlit low-poly lighting & atmosphere:
// - HemisphereLight (cool sky top + warm earthy bounce bottom) + warm directional sun
// - Followed real-time PCFSoftShadowMap frustum centered around active camera target
// - Vertex-colored atmospheric sky dome gradient + matching distance FogExp2
// - Smooth dawn/day/dusk/night interpolation with phone-readable night floor & High/Low toggle.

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

function smoothstep(t) {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function createSkyDome(radius = 340) {
  const geo = new THREE.SphereGeometry(radius, 20, 14);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false, fog: false });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -10;
  return { mesh, geo, mat, colors, pos };
}

export function createLighting(scene, config, options = {}) {
  const lightCfg = config.lighting || {};
  const renderCfg = config.render || {};
  const gfxCfg = config.graphics || {};
  const worldSizeM = Number(options.worldSizeM ?? renderCfg.groundSizeM ?? 192);
  const center = worldSizeM * 0.5;
  const nightMinAmbient = Number(lightCfg.nightMinAmbient ?? 0.34);
  const arcRadius = Number(lightCfg.sunArcRadiusM ?? 115);
  const sunMaxH = Number(lightCfg.sunMaxHeightM ?? 88);
  const moonH = Number(lightCfg.moonHeightM ?? 64);

  const rawKeyframes = Array.isArray(lightCfg.keyframes) && lightCfg.keyframes.length >= 2
    ? lightCfg.keyframes
    : [
        { hour: 0, sky: '#14203b', ambient: '#4e6b9e', ambientIntensity: 0.38, sun: '#8bb0e8', sunIntensity: 0.45 },
        { hour: 7, sky: '#f0b17f', ambient: '#ffd7b8', ambientIntensity: 0.65, sun: '#ffb074', sunIntensity: 1.15 },
        { hour: 12.5, sky: '#6db2eb', ambient: '#ffffff', ambientIntensity: 0.72, sun: '#fff4dc', sunIntensity: 1.65 },
        { hour: 19, sky: '#de7f4e', ambient: '#ffb88a', ambientIntensity: 0.58, sun: '#ff8a4d', sunIntensity: 1.05 },
        { hour: 24, sky: '#14203b', ambient: '#4e6b9e', ambientIntensity: 0.38, sun: '#8bb0e8', sunIntensity: 0.45 },
      ];

  const keyframes = [...rawKeyframes].sort((a, b) => a.hour - b.hour).map((kf) => ({
    hour: Number(kf.hour),
    sky: new THREE.Color(kf.sky),
    ambient: new THREE.Color(kf.ambient),
    ambientIntensity: Number(kf.ambientIntensity),
    sun: new THREE.Color(kf.sun),
    sunIntensity: Number(kf.sunIntensity),
  }));

  const skyColor = new THREE.Color(renderCfg.skyColor || '#7ab8eb');
  const horizonColor = new THREE.Color('#d7ebfa');
  const groundBounce = new THREE.Color('#6f6048');
  scene.background = skyColor;

  const baseFogDensity = Number(gfxCfg.fogDensity ?? 0.0042);
  const fog = new THREE.FogExp2(horizonColor.getHex(), gfxCfg.defaultQuality === 'low' ? 0 : baseFogDensity);
  scene.fog = fog;

  const domeRadius = Math.max(320, worldSizeM * 2.1);
  const skyDome = createSkyDome(domeRadius);
  skyDome.mesh.position.set(center, 0, center);
  scene.add(skyDome.mesh);

  // Hemisphere bounce replaces washed-out flat ambient
  const hemi = new THREE.HemisphereLight(0xa8d5ff, 0x726149, 0.75);
  scene.add(hemi);

  const ambient = new THREE.AmbientLight(new THREE.Color(lightCfg.ambientColor || '#ffffff'), 0.32);
  scene.add(ambient);

  const sun = new THREE.DirectionalLight(new THREE.Color(lightCfg.sunColor || '#fff2d2'), 1.55);
  const [sx, sy, sz] = lightCfg.sunPosition || [60, 82, 45];
  sun.position.set(sx, sy, sz);
  sun.target.position.set(center, 0, center);

  const rawShadowSize = isCoarseTouchDevice()
    ? Math.min(Number(gfxCfg.shadowMapSize ?? 1536), 1024)
    : Number(gfxCfg.shadowMapSize ?? 1536);
  const shadowSize = Math.max(512, Math.min(2048, Math.floor(rawShadowSize)));
  const shadowHalf = Number(gfxCfg.shadowFrustumM ?? 46);
  sun.castShadow = gfxCfg.defaultQuality !== 'low';
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 260;
  sun.shadow.camera.left = -shadowHalf;
  sun.shadow.camera.right = shadowHalf;
  sun.shadow.camera.top = shadowHalf;
  sun.shadow.camera.bottom = -shadowHalf;
  sun.shadow.bias = -0.00055;
  sun.shadow.normalBias = 0.035;

  scene.add(sun);
  scene.add(sun.target);

  let sunOffsetX = 48, sunOffsetY = 74, sunOffsetZ = 34;
  let focusX = center, focusZ = center;
  let quality = gfxCfg.defaultQuality === 'low' ? 'low' : 'high';
  let lastSkyHash = '';

  const scratchHoriz = new THREE.Color(), scratchWhite = new THREE.Color('#ffffff'), scratchTmp = new THREE.Color();
  const cWarm = new THREE.Color('#f7c598'), cDay = new THREE.Color('#d6eafb'), cNight = new THREE.Color('#1c2c4d');
  function updateSkyDomeGradient(bucket) {
    const hash = `${bucket}|${skyColor.getHex() >> 4}|${horizonColor.getHex() >> 4}`;
    if (hash === lastSkyHash) return;
    lastSkyHash = hash;
    const { pos, colors } = skyDome;
    for (let i = 0; i < pos.count; i += 1) {
      const ny = Math.max(0, Math.min(1, pos.getY(i) / domeRadius));
      const t = Math.pow(ny, 0.55);
      scratchTmp.lerpColors(horizonColor, skyColor, t);
      colors[i * 3] = scratchTmp.r;
      colors[i * 3 + 1] = scratchTmp.g;
      colors[i * 3 + 2] = scratchTmp.b;
    }
    skyDome.geo.attributes.color.needsUpdate = true;
  }

  function sampleKeyframes(hourFloat) {
    const h = ((hourFloat % 24) + 24) % 24;
    let lo = keyframes[0], hi = keyframes[keyframes.length - 1];
    for (let i = 0; i < keyframes.length - 1; i += 1) {
      if (h >= keyframes[i].hour && h <= keyframes[i + 1].hour) { lo = keyframes[i]; hi = keyframes[i + 1]; break; }
    }
    const t = smoothstep((h - lo.hour) / Math.max(1e-5, hi.hour - lo.hour));
    return { lo, hi, t, h };
  }

  function applySunPosition() {
    // Snap shadow target to 1m grid to prevent shimmering shadow edges while panning!
    const snapX = Math.round(focusX);
    const snapZ = Math.round(focusZ);
    sun.target.position.set(snapX, 0, snapZ);
    sun.position.set(snapX + sunOffsetX, sunOffsetY, snapZ + sunOffsetZ);
    sun.target.updateMatrixWorld();
  }

  function focusShadowOn(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    focusX = x; focusZ = z;
    skyDome.mesh.position.set(x, 0, z);
    applySunPosition();
  }

  function setQuality(next) {
    quality = next === 'low' ? 'low' : 'high';
    sun.castShadow = quality === 'high';
    fog.density = quality === 'high' ? baseFogDensity : 0;
    skyDome.mesh.visible = quality === 'high';
    return quality;
  }

  function update(timeInfo) {
    if (!timeInfo) return;
    const hourFloat = Number.isFinite(timeInfo.hourFloat) ? timeInfo.hourFloat : (Number(timeInfo.hour || 0) + Number(timeInfo.minute || 0) / 60);
    const { lo, hi, t, h } = sampleKeyframes(hourFloat);

    skyColor.lerpColors(lo.sky, hi.sky, t);
    // Warm sunlit horizon during day/dusk, deep navy at night
    const isDay = h >= 6 && h <= 20;
    if (h < 5.5 || h > 20.5) scratchHoriz.copy(cNight);
    else if (h < 7.0) scratchHoriz.lerpColors(cNight, cWarm, smoothstep((h - 5.5) / 1.5));
    else if (h < 9.0) scratchHoriz.lerpColors(cWarm, cDay, smoothstep((h - 7.0) / 2.0));
    else if (h < 17.0) scratchHoriz.copy(cDay);
    else if (h < 19.0) scratchHoriz.lerpColors(cDay, cWarm, smoothstep((h - 17.0) / 2.0));
    else scratchHoriz.lerpColors(cWarm, cNight, smoothstep((h - 19.0) / 1.5));
    horizonColor.lerpColors(skyColor, scratchHoriz, 0.55);
    fog.color.copy(horizonColor);
    updateSkyDomeGradient(Math.floor(h * 12));

    const baseAmb = Math.max(nightMinAmbient, lo.ambientIntensity + (hi.ambientIntensity - lo.ambientIntensity) * t);
    hemi.color.copy(skyColor).lerp(scratchWhite, 0.45);
    hemi.groundColor.copy(groundBounce).lerp(lo.ambient, 0.25);
    hemi.intensity = Math.max(0.42, baseAmb * 0.92);
    ambient.color.lerpColors(lo.ambient, hi.ambient, t);
    ambient.intensity = Math.max(0.18, baseAmb * 0.36);

    sun.color.lerpColors(lo.sun, hi.sun, t);
    sun.intensity = Math.max(0.24, (lo.sunIntensity + (hi.sunIntensity - lo.sunIntensity) * t) * 1.15);

    if (isDay) {
      const angle = ((h - 6) / 14) * Math.PI;
      const elev = Math.max(0.28, Math.sin(angle));
      sunOffsetX = Math.cos(angle) * arcRadius * 0.72;
      sunOffsetY = sunMaxH * elev;
      sunOffsetZ = arcRadius * 0.38;
    } else {
      const nightFrac = ((h >= 20 ? (h - 20) : (h + 4)) / 10);
      const angle = nightFrac * Math.PI;
      const elev = Math.max(0.38, Math.sin(angle));
      sunOffsetX = -Math.cos(angle) * arcRadius * 0.55;
      sunOffsetY = moonH * elev;
      sunOffsetZ = -arcRadius * 0.28;
    }
    applySunPosition();
  }

  return { ambient, hemi, sun, skyColor, fog, focusShadowOn, setQuality, update };
}
