// === CONFIG ===
// Pure configuration merger with fallback defaults (no DOM, no Three.js).

export const DEFAULT_SETTINGS = Object.freeze({
  version: 'v2.L1.0',
  tileSizeM: 2,
  seedDefault: 1337,
  time: {
    dayRealSeconds: 240,
    fixedDt: 1 / 30,
    maxDt: 0.05,
    startDay: 1,
    startHour: 8,
    defaultSpeed: 1,
    speeds: [0, 1, 2, 4],
    dawn: 6,
    dayStart: 8,
    dusk: 18,
    nightStart: 20,
  },
  scale: {
    tolerancePct: 10,
    vehicleHeightWarnPct: 30,
    buildingHeightFlatRatio: 0.4,
    buildingHeightTallRatio: 1.15,
    targets: {
      refFigure: { mode: 'height', height: 1.75, width: 0.55, depth: 0.4 },
      sedan: { mode: 'length', length: 4.5, width: 1.85, height: 1.5 },
    },
  },
  perception: {
    survivor: { dayM: 40, coneDeg: 120, nightM: 15, flashlightM: 25, closeM: 3 },
    zombie: { dayM: 15, nightM: 8 },
    noise: { footstep: 5, chop: 25, shout: 25, gunshot: 60, hammer: 20 },
  },
  build: {
    path: ['wood', 'concrete', 'steel'],
    hp: [60, 120, 200],
  },
  inventory: {
    slots: 8,
    backpackSlots: 12,
  },
  items: {},
  render: {
    maxPixelRatio: 2,
    fov: 55,
    near: 0.2,
    far: 600,
    groundSizeM: 192,
    groundColor: '#3b5e3c',
    skyColor: '#87b8de',
    furnitureCullDistanceM: 30,
  },
  overlays: {
    gridStepM: 1,
    gridMajorStepM: 5,
    gridMinorColor: '#b8d6b8',
    gridMajorColor: '#f4f9d2',
    gridMinorOpacity: 0.35,
    gridMajorOpacity: 0.72,
    gridYOffset: 0.015,
  },
  scaleCheck: {
    sampleOrigin: [94, 96],
    sedanColor: '#d9534f',
    figureColor: '#ffd166',
    figureAccent: '#2b6cb0',
    wireColor: '#63e6be',
    figureOffsetZ: -2.2,
  },
  lighting: {
    ambientColor: '#ffffff',
    ambientIntensity: 0.68,
    sunColor: '#fff4d6',
    sunIntensity: 1.15,
    sunPosition: [60, 90, 45],
    nightMinAmbient: 0.28,
  },
  camera: {
    homeTarget: [96.25, 0, 95.4],
    homeDistance: 11.5,
    homeYaw: 0.55,
    homePitch: 0.44,
    minDistance: 3.5,
    maxDistance: 180,
    minPitch: 0.16,
    maxPitch: 1.38,
    panSpeed: 0.0018,
    rotateSpeed: 0.005,
    zoomSpeed: 0.0015,
    damping: 10,
  },
});

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function deepMerge(base, override) {
  const result = { ...base };
  if (!isPlainObject(override)) return result;
  for (const [key, val] of Object.entries(override)) {
    if (isPlainObject(val) && isPlainObject(base[key])) {
      result[key] = deepMerge(base[key], val);
    } else if (Array.isArray(val)) {
      result[key] = [...val];
    } else if (val !== undefined) {
      result[key] = val;
    }
  }
  return result;
}

export function createConfig(rawSettings = {}) {
  return deepMerge(DEFAULT_SETTINGS, rawSettings);
}
