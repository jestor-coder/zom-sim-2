// === MAIN_WIRING ===
import { V2_VERSION } from './version.js';
import { normalizeConfig } from './core/config.js';
import { createEventBus } from './core/events.js';
import { createLogger } from './core/log.js';
import { createGameClock } from './clock/gameClock.js';
import { createWorldRenderer } from './render/worldRenderer.js';
import { createLighting } from './render/lighting.js';
import { createCameraRig } from './camera/cameraRig.js';
import { createHud } from './ui/hud.js';

function parseUrlOverrides(search) {
  const params = new URLSearchParams(search);
  const dayRaw = params.get('day');
  const hourRaw = params.get('hour');
  const seedRaw = params.get('seed');

  return {
    startDay: dayRaw !== null ? Number(dayRaw) : undefined,
    startHour: hourRaw !== null ? Number(hourRaw) : undefined,
    seed: seedRaw !== null ? Number(seedRaw) : undefined,
    debug: params.get('debug') === '1',
  };
}

async function loadSettings(log) {
  try {
    const res = await fetch('./data/settings.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.json();
    return normalizeConfig(raw);
  } catch (err) {
    log.warn('config', 'Falling back to DEFAULT_CONFIG (serve over HTTP for fetch)', {
      error: err?.message || String(err),
    });
    return normalizeConfig({});
  }
}

async function boot() {
  const viewportEl = document.getElementById('viewport');
  const hudEl = document.getElementById('hud');
  const overrides = parseUrlOverrides(window.location.search);

  const events = createEventBus();
  const log = createLogger();
  const config = await loadSettings(log);
  const clock = createGameClock(config.time, events, overrides);

  const worldRenderer = createWorldRenderer(viewportEl, config.render);
  createLighting(worldRenderer.scene);

  const width = viewportEl.clientWidth || window.innerWidth;
  const height = viewportEl.clientHeight || window.innerHeight;
  const cameraRig = createCameraRig(config.camera, width / Math.max(1, height));

  const hud = createHud(hudEl, {
    version: V2_VERSION,
    initialTime: clock.getTime(),
    onSpeedChange: (speed) => {
      clock.setSpeed(speed);
      hud.update(clock.getTime());
    },
  });

  events.on('clock:hour', (t) => log.info('clock', `Hour ${t.hour} (Day ${t.day}, ${t.phase})`));
  events.on('clock:day', (t) => log.info('clock', `Day ${t.day} started`));
  log.info('boot', `Started ${V2_VERSION}`, { debug: overrides.debug });

  window.addEventListener('resize', () => {
    const w = viewportEl.clientWidth || window.innerWidth;
    const h = viewportEl.clientHeight || window.innerHeight;
    worldRenderer.resize(w, h);
    cameraRig.resize(w, h);
  });

  let lastMs = performance.now();
  function frame(nowMs) {
    const dt = (nowMs - lastMs) / 1000;
    lastMs = nowMs;

    clock.advance(dt);
    hud.update(clock.getTime());
    worldRenderer.render(cameraRig.getCamera());

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

boot();
