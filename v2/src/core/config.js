// === CORE_CONFIG ===
// Pure config normalization (no three, no DOM, no window).
export const DEFAULT_CONFIG = Object.freeze({
  tileSizeM: 2,
  time: Object.freeze({
    dayRealSeconds: 240,
    fixedDt: 1 / 30,
    maxDt: 0.05,
    startDay: 1,
    startHour: 8,
    dawn: 6,
    dayStart: 8,
    dusk: 18,
    nightStart: 20,
  }),
  render: Object.freeze({
    maxPixelRatio: 2,
    skyColor: '#87b8de',
    groundColor: '#5c7a4e',
    groundSizeM: 192,
  }),
  camera: Object.freeze({
    fov: 55,
    near: 0.2,
    far: 600,
    startPos: Object.freeze({ x: 0, y: 20, z: 26 }),
    startTarget: Object.freeze({ x: 0, y: 0, z: 0 }),
  }),
});

export function normalizeConfig(raw = {}) {
  const time = { ...DEFAULT_CONFIG.time, ...(raw.time || {}) };
  const render = { ...DEFAULT_CONFIG.render, ...(raw.render || {}) };
  const camera = {
    ...DEFAULT_CONFIG.camera,
    ...(raw.camera || {}),
    startPos: {
      ...DEFAULT_CONFIG.camera.startPos,
      ...(raw.camera?.startPos || {}),
    },
    startTarget: {
      ...DEFAULT_CONFIG.camera.startTarget,
      ...(raw.camera?.startTarget || {}),
    },
  };

  return {
    ...raw,
    tileSizeM: raw.tileSizeM ?? DEFAULT_CONFIG.tileSizeM,
    time,
    render,
    camera,
  };
}
