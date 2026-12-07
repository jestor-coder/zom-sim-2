// === LIGHTING ===
// Single writer for all scene lights and sky background color.
// Smoothly interpolates dawn (warm), day (bright), dusk (orange), and night (dark blue,
// phone-readable via nightMinAmbient) from settings.json -> lighting.keyframes. Zero flicker.

import * as THREE from 'three';

function smoothstep(t) {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export function createLighting(scene, config, options = {}) {
  const lightCfg = config.lighting || {};
  const renderCfg = config.render || {};
  const worldSizeM = Number(options.worldSizeM ?? renderCfg.groundSizeM ?? 192);
  const center = worldSizeM * 0.5;
  const nightMinAmbient = Number(lightCfg.nightMinAmbient ?? 0.34);
  const arcRadius = Number(lightCfg.sunArcRadiusM ?? 115);
  const sunMaxH = Number(lightCfg.sunMaxHeightM ?? 96);
  const moonH = Number(lightCfg.moonHeightM ?? 68);

  const rawKeyframes = Array.isArray(lightCfg.keyframes) && lightCfg.keyframes.length >= 2
    ? lightCfg.keyframes
    : [
        { hour: 0, sky: '#131e36', ambient: '#4e6b9e', ambientIntensity: 0.36, sun: '#8bb0e8', sunIntensity: 0.42 },
        { hour: 7, sky: '#e8a174', ambient: '#ffd7b8', ambientIntensity: 0.70, sun: '#ffae70', sunIntensity: 0.98 },
        { hour: 12.5, sky: '#7bb4e6', ambient: '#ffffff', ambientIntensity: 0.98, sun: '#fff9eb', sunIntensity: 1.40 },
        { hour: 19, sky: '#d97b4a', ambient: '#ffb88a', ambientIntensity: 0.62, sun: '#ff884d', sunIntensity: 0.92 },
        { hour: 24, sky: '#131e36', ambient: '#4e6b9e', ambientIntensity: 0.36, sun: '#8bb0e8', sunIntensity: 0.42 },
      ];

  const keyframes = [...rawKeyframes]
    .sort((a, b) => a.hour - b.hour)
    .map((kf) => ({
      hour: Number(kf.hour),
      sky: new THREE.Color(kf.sky),
      ambient: new THREE.Color(kf.ambient),
      ambientIntensity: Number(kf.ambientIntensity),
      sun: new THREE.Color(kf.sun),
      sunIntensity: Number(kf.sunIntensity),
    }));

  const skyColor = new THREE.Color(renderCfg.skyColor || '#87b8de');
  scene.background = skyColor;

  const ambient = new THREE.AmbientLight(
    new THREE.Color(lightCfg.ambientColor || '#ffffff'),
    Math.max(nightMinAmbient, Number(lightCfg.ambientIntensity ?? 0.95))
  );
  scene.add(ambient);

  const sun = new THREE.DirectionalLight(
    new THREE.Color(lightCfg.sunColor || '#fff4d6'),
    Number(lightCfg.sunIntensity ?? 1.35)
  );
  const [sx, sy, sz] = lightCfg.sunPosition || [60, 90, 45];
  sun.position.set(sx, sy, sz);
  sun.target.position.set(center, 0, center);
  scene.add(sun);
  scene.add(sun.target);

  function sampleKeyframes(hourFloat) {
    const h = ((hourFloat % 24) + 24) % 24;
    let lo = keyframes[0];
    let hi = keyframes[keyframes.length - 1];
    for (let i = 0; i < keyframes.length - 1; i += 1) {
      if (h >= keyframes[i].hour && h <= keyframes[i + 1].hour) {
        lo = keyframes[i];
        hi = keyframes[i + 1];
        break;
      }
    }
    const span = Math.max(1e-5, hi.hour - lo.hour);
    const t = smoothstep((h - lo.hour) / span);
    return { lo, hi, t, h };
  }

  // === UPDATE_DAY_NIGHT ===
  function update(timeInfo) {
    if (!timeInfo) return;
    const hourFloat = Number.isFinite(timeInfo.hourFloat)
      ? timeInfo.hourFloat
      : (Number(timeInfo.hour || 0) + Number(timeInfo.minute || 0) / 60);

    const { lo, hi, t, h } = sampleKeyframes(hourFloat);

    skyColor.lerpColors(lo.sky, hi.sky, t);
    ambient.color.lerpColors(lo.ambient, hi.ambient, t);
    ambient.intensity = Math.max(
      nightMinAmbient,
      lo.ambientIntensity + (hi.ambientIntensity - lo.ambientIntensity) * t
    );

    sun.color.lerpColors(lo.sun, hi.sun, t);
    sun.intensity = Math.max(0.18, lo.sunIntensity + (hi.sunIntensity - lo.sunIntensity) * t);

    // Smooth east-to-west orbital arc (day sun 6..20, night moon 20..6) with gentle height floor
    if (h >= 6 && h <= 20) {
      const dayFrac = (h - 6) / 14;
      const angle = dayFrac * Math.PI;
      const elev = Math.max(0.22, Math.sin(angle));
      sun.position.set(
        center + Math.cos(angle) * arcRadius,
        sunMaxH * elev,
        center + arcRadius * 0.35
      );
    } else {
      const nightElapsed = h >= 20 ? (h - 20) : (h + 4);
      const nightFrac = nightElapsed / 10;
      const angle = nightFrac * Math.PI;
      const elev = Math.max(0.35, Math.sin(angle));
      sun.position.set(
        center - Math.cos(angle) * (arcRadius * 0.75),
        moonH * elev,
        center - arcRadius * 0.3
      );
    }
  }

  return {
    ambient,
    sun,
    skyColor,
    update,
  };
}
