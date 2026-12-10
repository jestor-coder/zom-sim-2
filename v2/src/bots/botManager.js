// === BOT_MANAGER ===
// Pure orchestrator for the 4 scripted test bots: spawns at home_base on walkable cells,
// ticks from the game clock (pausing cleanly at speed 0x), supports tap-to-send nearest bot,
// and exposes unified world+bot snapshot save/load for WC-24.
// Zero Three.js, zero DOM, zero window.

import { createRng } from '../core/rng.js';
import { TAGS } from '../world/worldIndex.js';
import { createBotBody } from './botBody.js';
import { createTestScript, inferActionForIp } from './testScript.js';
import { createBotLog } from './botLog.js';

const DEFAULT_COLORS = ['#ff7a8a', '#68e8b8', '#ffd966', '#7aa7ff'];

function findHomeSpawnTiles(world, count) {
  const tiles = [];
  const seen = new Set();
  const tryPush = (tx, tz) => {
    const k = `${tx},${tz}`;
    if (seen.has(k) || !world.isWalkable(tx, tz)) return;
    seen.add(k);
    tiles.push({ tx, tz });
  };

  // 1. Prefer map spawn_marker tiles first (Rex, Maya, Cole around home_base)
  for (const sp of world.objectsWith(TAGS.SPAWN_MARKER)) {
    tryPush(sp.tx, sp.tz);
    if (tiles.length >= count) return tiles;
  }

  // 2. Home base entrance & open yard tiles
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  if (home) {
    const ent = world.getEntranceTile(home);
    if (ent) tryPush(ent.tx, ent.tz);
    const { tx, tz, w, d } = home.footprint;
    for (let ring = 1; ring <= 4 && tiles.length < count; ring += 1) {
      for (let z = tz - ring; z <= tz + d - 1 + ring && tiles.length < count; z += 1) {
        for (let x = tx - ring; x <= tx + w - 1 + ring && tiles.length < count; x += 1) {
          tryPush(x, z);
        }
      }
    }
  }

  // 3. Fallback scan if map has unusual layout
  const { size } = world.getMapInfo();
  for (let z = 0; z < size && tiles.length < count; z += 1) {
    for (let x = 0; x < size && tiles.length < count; x += 1) {
      tryPush(x, z);
    }
  }
  return tiles;
}

export function createBotManager(world, { config = null, clock = null, rng = null, log = null } = {}) {
  const botCfg = config?.bots || {};
  const botCount = Math.max(1, Math.floor(Number(botCfg.count ?? 4)));
  const colors = Array.isArray(botCfg.colors) && botCfg.colors.length ? botCfg.colors : DEFAULT_COLORS;
  const names = Array.isArray(botCfg.names) ? botCfg.names : [];
  const startingItems = Array.isArray(botCfg.startingItems)
    ? botCfg.startingItems
    : [{ item: 'empty_bottle', qty: 1 }, { item: 'food', qty: 1 }, { item: 'wood', qty: 1 }];

  const botLog = createBotLog();
  let botRng = rng ? rng.fork('test_bots') : createRng(world.getSeed() ^ 0x4b07);
  let bots = []; // [{ body, brain }]
  let spawned = false;

  function spawn() {
    if (spawned) return getBots();
    botRng = rng ? rng.fork('test_bots') : createRng(world.getSeed() ^ 0x4b07);
    const spawnTiles = findHomeSpawnTiles(world, botCount);
    bots = [];

    for (let i = 0; i < botCount; i += 1) {
      const tile = spawnTiles[i] || spawnTiles[0];
      const pos = world.tileToWorldCenter(tile.tx, tile.tz);
      const id = `bot${i + 1}`;
      const body = createBotBody({
        id,
        name: names[i] || `Bot ${i + 1}`,
        color: colors[i % colors.length],
        x: pos.x,
        z: pos.z,
        facing: 0,
        config,
        startingItems,
        botLog,
      });
      // Stagger starting index in action cycle so all 4 bots diversify immediately
      const brain = createTestScript(i * 3);
      bots.push({ body, brain });
    }

    spawned = true;
    if (log) log.info('BOTS', `Spawned ${bots.length} test bots at home base`);
    return getBots();
  }

  function despawn() {
    bots = [];
    spawned = false;
    if (log) log.info('BOTS', 'Despawned test bots');
  }

  function toggle() {
    if (spawned) {
      despawn();
      return false;
    }
    spawn();
    return true;
  }

  // === UPDATE (driven by game clock speed; pauses when clock speed === 0) ===
  function update(rawDt) {
    if (!spawned || !bots.length) return;
    const speed = clock ? clock.getSpeed() : 1;
    if (speed === 0) return;

    const clampedDt = Math.min(Math.max(Number(rawDt) || 0, 0), 0.05);
    if (clampedDt <= 0) return;

    // Run `speed` sub-steps of `clampedDt` so bots stay collision-safe at 2x / 4x
    for (let s = 0; s < speed; s += 1) {
      for (const entry of bots) {
        if (entry.body.vault) {
          entry.body.stepMovement(world, clampedDt, { botLog });
          continue;
        }
        entry.brain.tick(entry.body, world, clampedDt, { rng: botRng, botLog, config });
      }
    }
  }

  // === TAP-TO-SEND NEAREST REACHABLE BOT TO IP ===
  function sendNearestBotToIp(ipInfo) {
    if (!spawned || !bots.length || !ipInfo) return { ok: false, reason: 'no_bots_spawned' };
    const ip = { tx: Math.floor(ipInfo.tx), tz: Math.floor(ipInfo.tz) };
    const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
    const homeStart = home ? world.getEntranceTile(home) : null;
    if (!world.isWalkable(ip.tx, ip.tz) || (homeStart && !world.findPath(homeStart, ip))) {
      botLog.record(world.getTime(), 'tap', 'moveTo', `${ip.tx},${ip.tz}`, { ok: false, reason: 'skipped_unreachable_from_home' });
      if (log) log.warn('BOTS', `Skipped unreachable IP (${ip.tx},${ip.tz}) from home base`);
      return { ok: false, reason: 'unreachable_from_home' };
    }

    const ipWorld = world.tileToWorldCenter(ip.tx, ip.tz);
    const ranked = [...bots].sort(
      (a, b) => Math.hypot(a.body.x - ipWorld.x, a.body.z - ipWorld.z) - Math.hypot(b.body.x - ipWorld.x, b.body.z - ipWorld.z)
    );
    const best = ranked.find((entry) => {
      const p = world.findPath(entry.body.getTile(world), ip);
      return Boolean(p && p.length > 0);
    });
    if (!best) {
      botLog.record(world.getTime(), 'tap', 'moveTo', `${ip.tx},${ip.tz}`, { ok: false, reason: 'skipped_no_bot_path' });
      if (log) log.warn('BOTS', `No bot has a valid A* path to (${ip.tx},${ip.tz})`);
      return { ok: false, reason: 'unreachable' };
    }

    const obj = ipInfo.objectId ? world.getObject(ipInfo.objectId) : null;
    const action = ipInfo.actionName || inferActionForIp(world, obj, ipInfo.use);
    best.brain.queueOverride({ action, targetId: obj ? obj.id : null, ip });
    if (log) log.info('BOTS', `Sent ${best.body.id} -> ${action} @(${ip.tx},${ip.tz})`);
    return { ok: true, botId: best.body.id, action, ip };
  }

  function getBots() {
    return bots.map((e) => e.body);
  }

  function getBot(id) {
    const found = bots.find((e) => e.body.id === id);
    return found ? found.body : null;
  }

  function getSnapshot() {
    return {
      version: config?.version || 'v2.L2.1',
      spawned,
      world: world.getSnapshot(),
      bots: bots.map((e) => ({
        body: e.body.serialize(),
        brain: e.brain.serialize(),
      })),
    };
  }

  function loadSnapshot(snap, options = {}) {
    if (!snap || typeof snap !== 'object' || !snap.world) return false;
    const ok = world.loadSnapshot(snap.world, options);
    if (!ok) return false;

    spawned = Boolean(snap.spawned);
    bots = [];
    if (spawned && Array.isArray(snap.bots)) {
      for (const rec of snap.bots) {
        const body = createBotBody({
          id: rec.body.id,
          name: rec.body.name,
          color: rec.body.color,
          x: rec.body.x,
          z: rec.body.z,
          facing: rec.body.facing,
          config,
          botLog,
        });
        body.restore(rec.body);
        const brain = createTestScript(0);
        brain.restore(rec.brain);
        bots.push({ body, brain });
      }
    }
    return true;
  }

  return {
    spawn,
    despawn,
    toggle,
    isSpawned: () => spawned,
    update,
    sendNearestBotToIp,
    getBots,
    getBot,
    botLog,
    getSnapshot,
    loadSnapshot,
  };
}
