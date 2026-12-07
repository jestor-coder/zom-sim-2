// === MAIN ===
// Wiring only: loads settings, lootTables, and map data; builds world & renders scene.

import { V2_VERSION } from './version.js';
import { createConfig } from './core/config.js';
import { createRng } from './core/rng.js';
import { createEventBus } from './core/events.js';
import { createLogger } from './core/log.js';
import { createGameClock } from './clock/gameClock.js';
import { loadMap, createWorld, TAGS } from './world/worldIndex.js';
import { runWorldCheck } from './debug/worldCheck.js';
import { createAutoScale } from './assets/autoScale.js';
import { createWorldRenderer } from './render/worldRenderer.js';
import { createMapRenderer } from './render/mapRenderer.js';
import { createLighting } from './render/lighting.js';
import { createOverlays } from './render/overlays.js';
import { createScaleCheck } from './render/scaleCheck.js';
import { createCameraRig } from './camera/cameraRig.js';
import { createHud } from './ui/hud.js';
import { createDebugPanel } from './ui/debugPanel.js';

function readUrlParams() {
  const params = new URLSearchParams(window.location.search);
  const parseNum = (key) => {
    if (!params.has(key)) return undefined;
    const n = Number(params.get(key));
    return Number.isFinite(n) ? n : undefined;
  };
  return {
    day: parseNum('day'),
    hour: parseNum('hour'),
    seed: parseNum('seed'),
    map: params.get('map') || null,
    debug: params.get('debug') === '1',
  };
}

async function fetchJsonSafe(url, fallback = {}) {
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    console.warn(`[v2] Fallback for ${url}:`, err);
    return fallback;
  }
}

async function boot() {
  const urlParams = readUrlParams();
  const [rawSettings, lootTables] = await Promise.all([
    fetchJsonSafe('./data/settings.json', {}),
    fetchJsonSafe('./data/lootTables.json', {}),
  ]);
  const config = createConfig(rawSettings);

  const mapUrl = urlParams.map ? `./data/maps/${urlParams.map}.json` : config.defaultMapUrl;
  const mapData = await loadMap(mapUrl);

  const seed = urlParams.seed ?? mapData.seedDefault ?? config.seedDefault;
  const rng = createRng(seed);
  const events = createEventBus();
  const log = createLogger();
  log.info('BOOT', `Starting Zombie Sim ${V2_VERSION} (seed=${rng.getSeed()})`);

  const clock = createGameClock(config.time, {
    events,
    startDay: urlParams.day,
    startHour: urlParams.hour,
  });

  const world = createWorld(mapData, { config, lootTables, clock, rng, events, log });
  const mapInfo = world.getMapInfo();
  const worldCheckReport = runWorldCheck(world, { version: V2_VERSION, seed: rng.getSeed(), config });

  events.on('clock:hour', ({ now }) => {
    log.info('CLOCK', `Day ${now.day} ${String(now.hour).padStart(2, '0')}:00 (${now.phase})`);
  });
  events.on('clock:day', ({ now }) => {
    log.info('CLOCK', `Day ${now.day} started`);
  });

  const stage = document.getElementById('stage');
  const hudRoot = document.getElementById('hud-root');

  const autoScale = createAutoScale(config, log);
  const worldRenderer = createWorldRenderer(stage, config);
  const lighting = createLighting(worldRenderer.scene, config);
  const mapRenderer = createMapRenderer(worldRenderer.scene, world, config, rng);

  const cameraRig = createCameraRig(worldRenderer.domElement, config, {
    worldBoundsM: mapInfo.worldSizeM,
    homeTarget: world.getHomeFocus(),
  });

  const initialDebugOn = urlParams.debug;
  const overlays = createOverlays(worldRenderer.scene, config, {
    world,
    worldSizeM: mapInfo.worldSizeM,
    gridVisible: initialDebugOn,
    navVisible: false,
    volumesVisible: false,
    ipVisible: false,
  });
  const scaleCheck = createScaleCheck(worldRenderer.scene, config, autoScale, {
    world,
    debugVisible: initialDebugOn,
  });

  const debugPanel = createDebugPanel(hudRoot, {
    version: V2_VERSION,
    seed: rng.getSeed(),
    mapInfo,
    counts: {
      buildings: world.objectsWith(TAGS.BUILDING).length,
      furnishings: world.objectsWith(TAGS.FURNITURE).length,
      volumes: world.getRuleVolumes().length,
    },
  });

  let hud = null;

  function syncDebugUi() {
    const gridOn = overlays.isGridVisible();
    const scaleOn = scaleCheck.isVisible();
    const navOn = overlays.isNavVisible();
    const volumesOn = overlays.isVolumesVisible();
    const ipOn = overlays.isIpVisible();
    if (hud) hud.setToggleStates({ gridOn, scaleOn, navOn, volumesOn, ipOn });
    debugPanel.setVisible(scaleOn || gridOn || navOn || volumesOn || ipOn);
    debugPanel.renderReport({
      scaleReport: scaleCheck.getReport(),
      worldCheckReport,
      gridVisible: gridOn,
      navVisible: navOn,
      volumesVisible: volumesOn,
      ipVisible: ipOn,
    });
  }

  hud = createHud(hudRoot, {
    version: V2_VERSION,
    speeds: config.time.speeds,
    onSpeedChange: (spd) => {
      clock.setSpeed(spd);
      hud.update(clock.getTime());
    },
    onHome: () => cameraRig.home(),
    onToggleGrid: () => { overlays.toggleGrid(); syncDebugUi(); },
    onToggleScaleCheck: () => { scaleCheck.toggle(); syncDebugUi(); },
    onToggleNav: () => { overlays.toggleNav(); syncDebugUi(); },
    onToggleVolumes: () => { overlays.toggleVolumes(); syncDebugUi(); },
    onToggleIp: () => { overlays.toggleIp(); syncDebugUi(); },
  });

  hud.update(clock.getTime());
  syncDebugUi();

  window.addEventListener('resize', () => {
    worldRenderer.resize();
    cameraRig.resize();
  });

  let lastTs = performance.now();

  function frame(nowTs) {
    const rawDt = Math.max(0, (nowTs - lastTs) / 1000);
    lastTs = nowTs;

    clock.advance(rawDt);
    const timeInfo = clock.getTime();

    lighting.update(timeInfo);
    cameraRig.update(rawDt);
    mapRenderer.update(cameraRig.getTarget());
    worldRenderer.render(cameraRig.camera);
    hud.update(timeInfo);

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

boot().catch((err) => {
  console.error('[v2] Boot failed:', err);
});
