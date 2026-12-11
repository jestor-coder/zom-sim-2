// === CONFIG ===
// Pure configuration merger with fallback defaults (no DOM, no Three.js).

export const DEFAULT_SETTINGS = Object.freeze({
  version: 'v2.L2.18',
  tileSizeM: 2,
  seedDefault: 1337,
  defaultMapUrl: './data/maps/town.json',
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
  anim: {
    walkRefSpeed: 1.4,
    runRefSpeed: 3.5,
    fade: 0.2,
    vaultDuration: 0.9,
    vaultClearance: 0.15,
  },
  heldItems: {
    weaponNodes: [
      'Axe',
      'Guitar',
      'Knife',
      'Pistol',
      'Rifle',
      'Shotgun',
      'SMG',
      'Spear',
      'WoodenBat_Barbed',
      'WoodenBat_Saw',
      'Shoulder',
    ],
    itemToNode: {
      fire_axe: 'Axe',
      bat: 'WoodenBat_Barbed',
      pistol: 'Pistol',
      shotgun: 'Shotgun',
      rifle: 'Rifle',
    },
    actionNode: {
      chop: 'Axe',
      chopTree: 'Axe',
      breakDoor: 'Axe',
      breakWindow: 'Axe',
    },
  },
  windows: {
    size: 1.0,
    sillHeight: 1.0,
    frameWidth: 0.08,
  },
  buildings: {
    wallHeightM: 3.0,
    roofSlabThicknessM: 0.28,
    roofOverhangM: 0.3,
    roofPitchDeg: 30,
    parapetHeightM: 0.3,
    parapetThicknessM: 0.24,
    floorTrimHeightM: 0.14,
    chimneyChance: 0.55,
  },
  storeys: {
    hospital: 3, town_hall: 2, police: 2, motel: 2,
    office: 2, apartment: 3, apartments: 3, default: 1,
  },
  buildingColors: {
    houses: [{ name: 'cream', wall: '#f4ebd6', roof: '#8f4a34', trim: '#5c4033' }],
    shops: [{ name: 'terracotta', wall: '#e3b386', roof: '#7a533c', trim: '#4f3424' }],
    hospital: [{ name: 'clinical_white', wall: '#f5f8fa', roof: '#cfdbe3', trim: '#485b6b', stripe: '#d63031' }],
    police: [{ name: 'precinct_blue', wall: '#4e6fa3', roof: '#2a3c5c', trim: '#1b2840' }],
    army: [{ name: 'military_olive', wall: '#808c62', roof: '#4d5739', trim: '#303822' }],
    industrial: [{ name: 'steel_grey', wall: '#9ea6ad', roof: '#586066', trim: '#363c42' }],
    church: [{ name: 'stone', wall: '#ccc6ba', roof: '#5e5a53', trim: '#423e38' }],
    civic: [{ name: 'limestone', wall: '#d6cfc2', roof: '#596573', trim: '#3b444f' }],
    default: [{ name: 'neutral', wall: '#dcd4c6', roof: '#6c7278', trim: '#45494e' }],
  },
  collision: {
    sweepMaxStepTiles: 0.25, defaultAgentRadiusM: 0.35, roofThicknessM: 0.35,
    roofOverhangM: 0.1, wallThicknessM: 0.34, doorClearHeightM: 2.15,
    windowSillHeightM: 0.9, windowHeadHeightM: 2.15, wallAlignToleranceM: 0.2,
    buildingAlignToleranceM: 0.3, meshCollisionTolerancePct: 5,
  },
  breakables: {
    window: { hp: 30, state: 'intact', climbDelaySec: 1.2, brokenClimbDelaySec: 0, barricadeHp: 60 },
    door: { hp: 50, state: 'intact', barricadeHp: 80 },
    furniture: { hp: 40, state: 'intact', dropItem: 'wood', woodDrop: 2, byType: {} },
  },
  scale: {
    tolerancePct: 10, vehicleHeightWarnPct: 30, buildingHeightFlatRatio: 0.4,
    buildingHeightTallRatio: 1.15, minBuildingHeightM: 2.6,
    targets: {
      refFigure: { mode: 'height', height: 1.75, width: 0.55, depth: 0.4 },
      sedan: { mode: 'length', length: 4.5, width: 1.85, height: 1.5 },
      door: { mode: 'height', height: 3.0, width: 2.0, depth: 0.34 },
      window: { mode: 'height', height: 3.0, width: 2.0, depth: 0.34 },
      well: { mode: 'height', height: 2.0, width: 1.6, depth: 1.6 },
      water_filter: { mode: 'height', height: 1.4, width: 1.2, depth: 0.9 },
      bench: { mode: 'length', length: 1.8, width: 0.55, height: 0.85 },
      rug: { mode: 'length', length: 2.0, width: 1.4, height: 0.04 },
    },
  },
  perception: {
    survivor: { dayM: 40, coneDeg: 120, nightM: 15, flashlightM: 25, closeM: 3 },
    zombie: { dayM: 15, nightM: 8 },
    noise: { footstep: 5, chop: 25, shout: 25, gunshot: 60, hammer: 20, door: 8 },
  },
  build: { path: ['wood', 'concrete', 'steel'], hp: [60, 120, 200] },
  inventory: { slots: 8, backpackSlots: 12 },
  items: {},
  furnishing: {},
  mapColors: {
    terrain: {
      jungle: '#1c4e28', forest_edge: '#46824b', lawn: '#96c878', yard: '#b9dc8c',
      park: '#78be78', road: '#46484e', roadDash: '#e2c856', sidewalk: '#bebeb9',
      park_lot: '#787d87', graveyard: '#969696', army_ground: '#969b82',
      pad: '#5a5f69', padRing: '#d2d2d7', padMark: '#20242c', water: '#5aa0dc',
    },
    objects: {
      buildingDefault: '#d4a373', doorBar: '#78320a', doorLocked: '#c53030',
      windowGlass: '#63b3ed', army_wall: '#465037', army_gate: '#28a046',
      tree_small: '#2b6e35', tree_medium: '#1e5c2c', tree_large: '#144220',
      treeTrunk: '#5c4028', bush: '#2e6e32', streetlamp: '#fff078', lampPole: '#59626e',
      sedan: '#d23c3c', ambulance: '#f0f4f8', police_car: '#2c5282',
      pickup: '#c05621', army_truck: '#3b593b', well: '#718096',
      wellRoof: '#8b5a2b', water_filter: '#38b2ac',
    },
    floors: { default: '#b5afa4' },
    furniture: {},
  },
  render: {
    maxPixelRatio: 2, fov: 55, near: 0.2, far: 600,
    groundSizeM: 192, groundColor: '#3b5e3c', skyColor: '#87b8de',
    furnitureCullDistanceM: 30,
  },
  overlays: {
    gridStepM: 1, gridMajorStepM: 5, gridMinorColor: '#b8d6b8', gridMajorColor: '#f4f9d2',
    gridMinorOpacity: 0.35, gridMajorOpacity: 0.72, gridYOffset: 0.025,
    navWalkableColor: '#48bb78', navBlockedColor: '#f56565', navOpacity: 0.34,
    navYOffset: 0.04, pathColor: '#ffd166', pathYOffset: 0.18,
    volumeWallColor: '#63b3ed', volumeRoofColor: '#f6ad55', volumePropColor: '#fc8181',
    ipColor: '#f6e05e', ipYOffset: 0.14,
  },
  scaleCheck: {
    sampleOrigin: [94, 96], sedanColor: '#d9534f', figureColor: '#ffd166',
    figureAccent: '#2b6cb0', wireColor: '#63e6be', figureOffsetZ: -2.2,
  },
  lighting: {
    ambientColor: '#ffffff', ambientIntensity: 0.95, sunColor: '#fff4d6',
    sunIntensity: 1.35, sunPosition: [60, 90, 45], nightMinAmbient: 0.34,
    sunArcRadiusM: 115, sunMaxHeightM: 96, moonHeightM: 68,
    keyframes: [
      { hour: 0.0, sky: '#131e36', ambient: '#4e6b9e', ambientIntensity: 0.36, sun: '#8bb0e8', sunIntensity: 0.42 },
      { hour: 6.8, sky: '#e8a174', ambient: '#ffd7b8', ambientIntensity: 0.70, sun: '#ffae70', sunIntensity: 0.98 },
      { hour: 12.5, sky: '#7bb4e6', ambient: '#ffffff', ambientIntensity: 0.98, sun: '#fff9eb', sunIntensity: 1.40 },
      { hour: 18.8, sky: '#d97b4a', ambient: '#ffb88a', ambientIntensity: 0.62, sun: '#ff884d', sunIntensity: 0.92 },
      { hour: 24.0, sky: '#131e36', ambient: '#4e6b9e', ambientIntensity: 0.36, sun: '#8bb0e8', sunIntensity: 0.42 },
    ],
  },
  camera: {
    homeTarget: [96, 0, 96], homeDistance: 38, homeYaw: 0.35, homePitch: 0.68,
    minDistance: 3.5, maxDistance: 210, minPitch: 0.16, maxPitch: 1.38,
    panSpeed: 0.0018, rotateSpeed: 0.005, zoomSpeed: 0.0015,
    smoothTime: 0.14, targetY: 0.5, clampMarginM: 0.3, minCameraYM: 0.8,
    damping: 10, keyPanSpeed: 36,
    follow: {
      backM: 2.6, upM: 1.7, sideM: 0.5, lookAheadM: 2, smoothTime: 0.12, fov: 60,
      minBackM: 1.2, maxBackM: 8, recenterSec: 2, minPitch: -0.35, maxPitch: 0.85,
      indoorMaxBackM: 1.55, indoorCeilingClearM: 0.35, deathHoldSec: 3,
    },
  },
  world: {
    doorsClosedAtStart: 0.5,
  },
  bots: {
    runSpeedMps: 3.0,
    runSpeedThreshold: 2.5,
  },
  needs: {
    hungerPerGameHour: 2,
    thirstPerGameHour: 6,
    energyPerGameHour: 3,
    fearDecayPerGameHour: 20,
    fearPerZombieSeen: 60,
    starveHpPerGameHour: 5,
    restPerGameHour: 20,
    lowAt: 30,
    criticalAt: 10,
  },
  memory: {
    scanEveryGameSec: 30,
    staleGameHours: 48,
    maxEntries: 300,
    maxNoises: 20,
  },
  brain: {
    default: 'needs',
    rethinkEveryGameSec: 120,
    criticalBonus: 30,
    commitBonus: 15,
    woodWish: 25,
    woodTarget: 6,
    exploreBase: 15,
    exploreRadiusM: 60,
    maxRetries: 2,
    blacklistGameMin: 60,
    restUntil: 90,
    fleeDistM: 20,
    barricadeWood: 2,
    fightDistM: 12,
    fleeHp: 35,
    maxZombiesToFight: 2,
    fightBonusArmed: 20,
    gearUpWish: 20,
    buildFenceWish: 28,
  },
  fence: {
    woodPerSegment: 4,
    upgradeCost: 2,
    hostileDistM: 3.2,
    order: ['wood', 'concrete', 'steel'],
    hp: { wood: 60, concrete: 120, steel: 200 },
    buildSec: { wood: 25, concrete: 25, steel: 25 },
    minGates: 2,
    roadLookTiles: 8,
    colors: { wood: '#a67c52', concrete: '#a0aec0', steel: '#4a5568', damaged: '#6b4423', gate: '#5c3d24', gatePost: '#3d2817' },
  },
  combat: {
    meleeRangeM: 1.4,
    weapons: {
      fists: { damage: 8, cooldownSec: 1.0, rangeM: 1.4, hitChance: 1.0, ammo: null },
      bat: { damage: 25, cooldownSec: 1.0, rangeM: 1.4, hitChance: 1.0, ammo: null },
      fire_axe: { damage: 40, cooldownSec: 1.3, rangeM: 1.4, hitChance: 1.0, ammo: null },
      pistol: { damage: 35, cooldownSec: 0.6, rangeM: 25, hitChance: 0.7, ammo: 'pistol_ammo' },
      shotgun: { damage: 70, cooldownSec: 1.2, rangeM: 10, hitChance: 0.85, ammo: 'shotgun_ammo' },
      rifle: { damage: 60, cooldownSec: 1.0, rangeM: 45, hitChance: 0.8, ammo: 'rifle_ammo' },
    },
    armour: {
      police_vest: 0.3,
      military_armour: 0.5,
    },
  },
  zombies: {
    count: 6,
    walkSpeedMps: 1.0,
    chaseSpeedMps: 2.2,
    wanderRadiusM: 30,
    noticeSec: 1.5,
    replanSec: 2,
    attackRangeM: 1.1,
    damage: 8,
    attackEverySec: 1.5,
    loseAfterSec: 20,
    minSpawnDistM: 40,
    hp: 100,
    radiusM: 0.35,
    barricadeDamage: 15,
    fearOnBite: 20,
    failedOpeningSec: 12,
    flipLimit: 4,
    flipWindowSec: 10,
    ignoreTargetSec: 8,
  },
  lampMood: {
    litCount: 5, minSpacingM: 30, seedSalt: 4099,
    color: '#ffb866', headColor: '#ffe2a8', intensity: 18, distance: 18, decay: 1.6, headRadiusM: 0.24,
    fadeInStartHour: 17.5, fadeInEndHour: 19.5, fadeOutStartHour: 5.5, fadeOutEndHour: 7.5,
  },
  clutter: {
    density: 1.0, maxDensity: 3.0, seedSalt: 7919, maxInstances: 450, maxWrecks: 8,
    minWreckSpacingM: 6, keepClearDoorTiles: 2, decalYMin: 0.015, decalYMax: 0.028,
    wreckMaxTiltRad: 0.08, wreckTintHex: '#66625a', maxDrawCalls: 20,
    types: {
      trashBags: { count: 48, prob: 0.14, scaleMin: 0.8, scaleMax: 1.2 },
      litter: { count: 110, prob: 0.28, scaleMin: 0.16, scaleMax: 0.3 },
      tippedBins: { count: 28, prob: 0.09, scaleMin: 0.9, scaleMax: 1.05 },
      cratesPallets: { count: 32, prob: 0.12, scaleMin: 0.9, scaleMax: 1.1 },
      tires: { count: 30, prob: 0.1, scaleMin: 0.9, scaleMax: 1.1 },
      rubble: { count: 44, prob: 0.12, scaleMin: 0.85, scaleMax: 1.2 },
      carDebris: { count: 26, prob: 0.08, scaleMin: 0.9, scaleMax: 1.2 },
      barriers: { count: 16, prob: 0.06, scaleMin: 0.95, scaleMax: 1.05 },
      bloodStains: { count: 38, prob: 0.1, scale1Min: 0.3, scale1Max: 0.5, scale23Min: 0.4, scale23Max: 0.7 },
      wrecks: { count: 6, prob: 0.08, debrisPerWreck: 2 },
    },
  },
});

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function deepMerge(base, override) {
  const result = { ...base };
  if (!isPlainObject(override)) return result;
  for (const [k, val] of Object.entries(override)) {
    if (isPlainObject(val) && isPlainObject(base[k])) result[k] = deepMerge(base[k], val);
    else if (Array.isArray(val)) result[k] = [...val];
    else if (val !== undefined) result[k] = val;
  }
  return result;
}

export function createConfig(rawSettings = {}) {
  return deepMerge(DEFAULT_SETTINGS, rawSettings);
}
