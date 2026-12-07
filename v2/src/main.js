// === MAIN ===
// Wiring only: loads settings, initializes RNG, clock, autoScale, renderer,
// lighting, overlays, scaleCheck, camera, HUD, and debug panel.

import { V2_VERSION } from './version.js';
import { createConfig } from './core/config.js';
import { createRng } from './core/rng.js';
import { createEventBus } from './core/events.js';
import { createLogger } from './core/log.js';
import { createGameClock } from './clock/gameClock.js';
import { createAutoScale } from './assets/autoScale.js';
import { createWorldRenderer } from './render/worldRenderer.js';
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
    debug: params.get('debug') === '1',
  };
}

async function loadSettings() {
  try {
    const res = await fetch('./data/settings.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    console.warn('[v2] Falling back to default settings:', err);
    return {};
  }
}

async function boot() {
  const urlParams = readUrlParams();
  const rawSettings = await loadSettings();
  const config = createConfig(rawSettings);

  const seed = urlParams.seed ?? config.seedDefault;
  const rng = createRng(seed);
  const events = createEventBus();
  const log = createLogger();
  log.info('BOOT', `Starting Zombie Sim ${V2_VERSION} (seed=${rng.getSeed()})`);

  const clock = createGameClock(config.time, {
    events,
    startDay: urlParams.day,
    startHour: urlParams.hour,
  });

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
  const cameraRig = createCameraRig(worldRenderer.domElement, config);

  // Default debug overlays off unless ?debug=1
  const initialDebugOn = urlParams.debug;
  const overlays = createOverlays(worldRenderer.scene, config, {
    gridVisible: initialDebugOn,
  });
  const scaleCheck = createScaleCheck(worldRenderer.scene, config, autoScale, {
    debugVisible: initialDebugOn,
  });

  const debugPanel = createDebugPanel(hudRoot, {
    version: V2_VERSION,
    seed: rng.getSeed(),
  });

  let hud = null;

  function syncDebugUi() {
    const gridOn = overlays.isGridVisible();
    const scaleOn = scaleCheck.isVisible();
    if (hud) hud.setToggleStates({ gridOn, scaleOn });
    debugPanel.setVisible(scaleOn);
    debugPanel.renderScaleReport(scaleCheck.getReport(), gridOn);
  }

  hud = createHud(hudRoot, {
    version: V2_VERSION,
    speeds: config.time.speeds,
    onSpeedChange: (spd) => {
      clock.setSpeed(spd);
      hud.update(clock.getTime());
    },
    onHome: () => cameraRig.home(),
    onToggleGrid: () => {
      overlays.toggleGrid();
      syncDebugUi();
    },
    onToggleScaleCheck: () => {
      scaleCheck.toggle();
      syncDebugUi();
    },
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
    worldRenderer.render(cameraRig.camera);
    hud.update(timeInfo);

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

boot();
