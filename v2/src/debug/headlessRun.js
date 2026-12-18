// === HEADLESS_RUN ===
// Pure headless multi-day simulation runner (default: 30 game days, 4 survivors, zombies, needs brain).
// No renderer, no Three.js, no DOM, no window. Returns Part E summary + anomalies + invariants.

import { createRng } from '../core/rng.js';
import { createEventBus } from '../core/events.js';
import { createGameClock } from '../clock/gameClock.js';
import { createWorld, parseMap } from '../world/worldIndex.js';
import { createBotManager } from '../bots/botManager.js';
import { createZombieManager } from '../zombies/zombieManager.js';
import { createFailTraceCollector } from './failTrace.js';

export function runHeadlessDays(options = {}) {
  const { rawMap, config: rawConfig, lootTables } = options;
  if (!rawMap) return { ok: false, reason: 'rawMap missing' };
  const config = rawConfig ? { ...rawConfig, waves: { ...(rawConfig.waves || {}), enabled: Boolean(options.wavesEnabled) } } : { waves: { enabled: Boolean(options.wavesEnabled) } };

  const days = Math.max(1, Math.floor(Number(options.days ?? 30)));
  const seed = Number(options.seed ?? 1337);
  const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();

  const events = createEventBus();
  const clock = createGameClock(config?.time || {}, { events });
  const rng = createRng(seed);
  const world = createWorld(parseMap(rawMap), { config, lootTables, clock, rng, events });
  const bots = createBotManager(world, { config, clock, rng, events, brain: 'needs' });
  const zombies = createZombieManager(world, { config, clock, rng, events, botLog: bots.botLog, enabled: true });

  const sList = bots.spawn();
  zombies.spawn(sList);

  const dayReal = Number(config?.time?.dayRealSeconds) || 240;
  const speed = 4;
  const stepDt = 0.05;
  const gameSecPerCall = stepDt * speed * (86400 / dayReal);
  const totalCalls = Math.ceil((days * 86400) / gameSecPerCall);
  const snapAt = Math.min(400, Math.floor(totalCalls / 2));

  let nanFound = false;
  let offWalkable = null;
  let snapOk = false;

  const snapDigest = () => JSON.stringify({
    fences: world.objectsWith('fence').map((f) => ({ id: f.id, mat: f.props?.material, hp: f.props?.hp, broken: f.props?.broken })),
    bots: bots.getBots().map((b) => ({ x: b.x, z: b.z, hp: b.hp, dead: b.dead, inv: b.inventory, h: b.hunger, t: b.thirst })),
    zombies: zombies.getZombies().map((z) => ({ x: z.x, z: z.z, hp: z.hp, dead: z.dead, st: z.state })),
  });

  const trace = createFailTraceCollector(config);
  clock.setSpeed(speed);
  for (let i = 0; i < totalCalls; i += 1) {
    clock.advance(stepDt);
    for (let sub = 0; sub < speed; sub += 1) { bots.update(stepDt, zombies.getZombies(), { steps: 1 }); zombies.update(stepDt, bots.getBots(), { steps: 1 }); }
    trace.sampleIfDue((i + 1) * gameSecPerCall, { world, clock, bots: bots.getBots(), zombies: zombies.getZombies(), getBotGoal: (id) => bots.getBotGoal(id) });

    if (i % 10 === 0 || i === totalCalls - 1) {
      for (const b of bots.getBots()) {
        if (!Number.isFinite(b.x) || !Number.isFinite(b.z)) { nanFound = true; break; }
        const t = b.getTile(world);
        if (!b.dead && !b.vault && !world.isWalkable(t.tx, t.tz)) offWalkable = `${b.id}@(${t.tx},${t.tz})`;
      }
      for (const z of zombies.getZombies()) {
        if (!Number.isFinite(z.x) || !Number.isFinite(z.z)) { nanFound = true; break; }
        const t = z.getTile(world);
        if (!z.dead && !world.isWalkable(t.tx, t.tz, { mode: 'zombie' })) offWalkable = `${z.id}@(${t.tx},${t.tz})`;
      }
    }

    if (i === snapAt) {
      const saved = bots.getSnapshot(zombies);
      const before = snapDigest();
      for (let k = 0; k < 12; k += 1) {
        bots.update(stepDt, zombies.getZombies());
        zombies.update(stepDt, bots.getBots());
      }
      bots.loadSnapshot(saved, { silent: true, zombieManager: zombies });
      snapOk = snapDigest() === before;
    }

    if (nanFound || offWalkable) break;
  }

  const analysis = bots.botLog.getAnalysis();
  const t1 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  const ok = !nanFound && !offWalkable && snapOk;
  const result = {
    ok,
    days,
    nanFound,
    offWalkable,
    snapOk,
    elapsedMs: Math.round(t1 - t0),
    anomalies: analysis.anomalies,
    summary: analysis.summary,
  };
  if (!ok) {
    const worstBot = [...bots.getBots()].sort((a, b) => (a.hp + a.hunger + a.thirst) - (b.hp + b.hunger + b.thirst))[0];
    const focusBotIds = worstBot ? [worstBot.id] : [];
    const focusZombieIds = zombies.getZombies().slice(0, 1).map((z) => z.id);
    result.failTrace = trace.buildTrace({
      wcId: options.wcId || 'WC-L2-41',
      details: `${days}d fail: nan=${nanFound} off=${offWalkable} snap=${snapOk}`,
      world,
      bots: bots.getBots(),
      zombies: zombies.getZombies(),
      getBotGoal: (id) => bots.getBotGoal(id),
      botLog: bots.botLog,
      focusBotIds,
      focusZombieIds,
    });
  }
  return result;
}
