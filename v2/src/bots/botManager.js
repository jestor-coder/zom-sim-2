// === BOT_MANAGER ===
// Pure orchestrator for the 4 survivor bots: spawns at home_base on walkable cells,
// drives needs + perception memory + brain (needsBrain by default; ?brain=test selects testScript),
// pauses cleanly at 0x, routes noise events (rate-limited logging), supports tap-to-send & snapshots.
// Zero Three.js, zero DOM, zero window.

import { createRng } from '../core/rng.js';
import { TAGS } from '../world/worldIndex.js';
import { createBotBody } from './botBody.js';
import { registerDoorBodyLookup } from './botActions.js'; import { registerDoorClearanceLookup } from './doorClearance.js';
import { createTestScript, inferActionForIp } from './testScript.js';
import { createNeedsBrain } from './needsBrain.js';
import { createBotLog } from './botLog.js';
import { tickNeeds } from './needs.js';
import { createCachedPerception } from './perceptionCache.js';
import { equipBest } from './equip.js';
import { seedLocalTownKnowledge } from './placeRep.js';
import { createSocialSystem } from './socialSystem.js';
import { resolveShortPlaceForPoint } from './memory.js';
import { registerKillHook } from './combat.js';
import { registerBiteHook } from '../zombies/zombieVerbs.js';

const DEFAULT_COLORS = ['#ff7a8a', '#68e8b8', '#ffd966', '#7aa7ff'];
const SECONDS_PER_GAME_DAY = 24 * 60 * 60;

function findHomeSpawnTiles(world, count) {
  const tiles = [];
  const seen = new Set();
  const tryPush = (tx, tz) => {
    const k = `${tx},${tz}`;
    if (seen.has(k) || !world.isWalkable(tx, tz)) return;
    seen.add(k);
    tiles.push({ tx, tz });
  };
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const fp = home?.footprint || null;
  const isInsideHome = (tx, tz) => Boolean(fp && tx > fp.tx && tx < fp.tx + fp.w - 1 && tz > fp.tz && tz < fp.tz + fp.d - 1);

  for (const sp of world.objectsWith(TAGS.SPAWN_MARKER)) {
    if (isInsideHome(sp.tx, sp.tz)) tryPush(sp.tx, sp.tz);
    if (tiles.length >= count) return tiles;
  }
  if (fp) {
    const cx = fp.tx + (fp.w - 1) * 0.5;
    const cz = fp.tz + (fp.d - 1) * 0.5;
    const doorInsideKeys = new Set(
      (home.props?.doors || [])
        .map((d) => (d?.insideTile ? `${d.insideTile.tx},${d.insideTile.tz}` : null))
        .filter(Boolean)
    );
    const inner = [];
    for (let z = fp.tz + 1; z < fp.tz + fp.d - 1; z += 1) {
      for (let x = fp.tx + 1; x < fp.tx + fp.w - 1; x += 1) {
        if (!world.isWalkable(x, z)) continue;
        const k = `${x},${z}`;
        if (seen.has(k)) continue;
        inner.push({ tx: x, tz: z, nearDoor: doorInsideKeys.has(k) ? 1 : 0, dist: Math.hypot(x - cx, z - cz) });
      }
    }
    inner.sort((a, b) => (a.nearDoor - b.nearDoor) || (a.dist - b.dist) || (a.tz - b.tz) || (a.tx - b.tx));
    for (const c of inner) {
      tryPush(c.tx, c.tz);
      if (tiles.length >= count) return tiles;
    }
  }
  for (const sp of world.objectsWith(TAGS.SPAWN_MARKER)) {
    tryPush(sp.tx, sp.tz);
    if (tiles.length >= count) return tiles;
  }
  if (home) {
    const ent = world.getEntranceTile(home);
    if (ent) tryPush(ent.tx, ent.tz);
    const { tx, tz, w, d } = home.footprint;
    for (let ring = 1; ring <= 4 && tiles.length < count; ring += 1) {
      for (let z = tz - ring; z <= tz + d - 1 + ring && tiles.length < count; z += 1) {
        for (let x = tx - ring; x <= tx + w - 1 + ring && tiles.length < count; x += 1) tryPush(x, z);
      }
    }
  }
  const { size } = world.getMapInfo();
  for (let z = 0; z < size && tiles.length < count; z += 1) {
    for (let x = 0; x < size && tiles.length < count; x += 1) tryPush(x, z);
  }
  return tiles;
}

const normalizeBrainType = (raw) => (String(raw || '').toLowerCase() === 'test' ? 'test' : 'needs');

export function createBotManager(world, { config = null, clock = null, rng = null, events = null, log = null, brain = null, onFirstThreat = null } = {}) {
  const botCfg = config?.bots || {};
  const botCount = Math.max(1, Math.floor(Number(botCfg.count ?? 4)));
  const colors = Array.isArray(botCfg.colors) && botCfg.colors.length ? botCfg.colors : DEFAULT_COLORS;
  const names = Array.isArray(botCfg.names) ? botCfg.names : [];
  const startingItems = Array.isArray(botCfg.startingItems)
    ? botCfg.startingItems
    : [{ item: 'empty_bottle', qty: 1 }, { item: 'food', qty: 1 }, { item: 'wood', qty: 1 }];

  const dayRealSeconds = Number(config?.time?.dayRealSeconds) || 240;
  const maxDt = Number(config?.time?.maxDt ?? 0.05);
  const gameSecondsPerRealSecond = SECONDS_PER_GAME_DAY / dayRealSeconds;

  let activeBrainType = normalizeBrainType(brain || config?.brain?.default || 'needs');
  let customIdentities = {};
  const botLog = createBotLog(1000, config);
  const cachedPerc = events ? createCachedPerception(world, config) : null;
  let botRng = rng ? rng.fork('test_bots') : createRng(world.getSeed() ^ 0x4b07);
  let bots = [];
  let spawned = false;
  let elapsedGameSec = clock ? Number(clock.getState().totalGameSeconds || 0) : 0;
  const noiseLogMinute = new Map();
  const socialSystem = activeBrainType === 'needs' ? createSocialSystem({ world, config, clock, rng: botRng.fork('social'), events }) : null;
  if (socialSystem) { registerKillHook(world, (k, z) => socialSystem.onZombieKilled(k, z, getBots(), elapsedGameSec)); registerBiteHook(world, (v, z) => socialSystem.onBotBitten(v, z, getBots(), elapsedGameSec)); }

  const makeBrain = (type, index) => (type === 'test' ? createTestScript(index * 3) : createNeedsBrain(index));
  function attachDeathCtx(body, botBrain) {
    body.getDeathContext = () => {
      const g = typeof botBrain.getGoal === 'function' ? botBrain.getGoal() : null;
      const ps = typeof botBrain.getProjectsState === 'function' ? botBrain.getProjectsState() : null;
      const lz = typeof botBrain.getLastDangerSeenSec === 'function' ? botBrain.getLastDangerSeenSec() : null;
      const diag = typeof botBrain.getDiagnostics === 'function' ? botBrain.getDiagnostics() : null;
      const fails = typeof botLog.getFailureEntries === 'function' ? botLog.getFailureEntries() : [];
      const recentAnomaly = fails.some((e) => e && e.botId === body.id && (e.action === 'stuck' || e.action === 'pinDiag') && Number.isFinite(e.gameTimeSec) && (elapsedGameSec - e.gameTimeSec) <= 3600);
      return {
        goal: g?.name || 'idle', tier: g?.tier ?? '-', project: ps?.activeId || '-',
        lastSeenZombieSecAgo: Number.isFinite(lz) ? Math.max(0, Math.round(elapsedGameSec - lz)) : 'none',
        step: diag?.step || 'idle', sameTileGameSec: Number(diag?.sameTileGameSec || 0), t1HeldSec: Number(diag?.t1HeldSec || 0),
        lastPathFailSecAgo: Number.isFinite(diag?.lastPathFailGameSec) ? Math.max(0, elapsedGameSec - diag.lastPathFailGameSec) : Infinity,
        criticalSinceSec: diag?.criticalSinceSec ?? null, lastEatDrinkHarvestSec: diag?.lastEatDrinkHarvestSec ?? null, nowSec: elapsedGameSec,
        recentAnomaly,
      };
    };
  }

  function handleNoise(event) {
    if (!event) return [];
    const src = String(event.sourceId || event.source || 'world');
    const curMin = Math.floor(elapsedGameSec / 60);
    if (noiseLogMinute.get(src) !== curMin) {
      noiseLogMinute.set(src, curMin);
      const r = Math.round(Number(event.radius) || 0);
      botLog.record(world.getTime(), src, 'noise', `${event.kind || 'noise'} ${r} ${src}`, { ok: true, reason: 'noise' });
    }
    if (!spawned || !bots.length || typeof world.whoHears !== 'function') return [];
    const alive = bots.filter((e) => !e.body.dead && !e.body.escaped);
    if (!alive.length) return [];
    const listeners = alive.map((e) => ({ id: e.body.id, x: e.body.x, z: e.body.z }));
    const heard = world.whoHears({ x: event.x, z: event.z, kind: event.kind, radius: event.radius, listeners });
    const srcBot = alive.find((e) => e.body.id === src)?.body || null;
    const tNoiseDay = Math.max(1, Math.floor(Number(world.getTime?.()?.day ?? 1)));
    const noisePlace = srcBot ? resolveShortPlaceForPoint(world, event.x, event.z) : null;
    for (const listener of heard) {
      const target = alive.find((e) => e.body.id === listener.id);
      if (!target || !target.body.memory) continue;
      target.body.memory.hear(event, elapsedGameSec, config);
      if (srcBot && srcBot.id !== target.body.id && typeof target.body.memory.noteTeammate === 'function') {
        target.body.memory.noteTeammate(srcBot.id, { name: srcBot.name, x: event.x, z: event.z, place: noisePlace, seenAt: elapsedGameSec, day: tNoiseDay, via: 'heard' });
      }
      if (event.kind === 'chop') {
        for (const tr of target.body.memory.recall('tree', target.body)) {
          if (Math.hypot(tr.x - event.x, tr.z - event.z) <= 3.5 && world.getObject(tr.id)?.props?.alive === false) {
            target.body.memory.update(tr.id, { kind: 'stump', state: 'chopped' }, elapsedGameSec);
          }
        }
      }
    }
    return heard;
  }

  let unsubNoise = null;
  let unsubWorld = null;
  let unsubWave = null;
  let firstThreatHandler = typeof onFirstThreat === 'function' ? onFirstThreat : null;
  let firstThreatReported = false;
  if (events && typeof events.on === 'function') {
    unsubNoise = events.on('noise', handleNoise);
    unsubWorld = events.on('world:changed', () => { if (cachedPerc) cachedPerc.refresh(); });
    unsubWave = events.on('wave:spawned', (ev) => {
      for (const e of bots) if (e.brain && typeof e.brain.notifyWave === 'function') e.brain.notifyWave(ev);
      if (socialSystem) socialSystem.onWaveStarted(getBots(), elapsedGameSec, ev);
    });
  }

  function spawn() {
    if (spawned) return getBots();
    botRng = rng ? rng.fork('test_bots') : createRng(world.getSeed() ^ 0x4b07);
    elapsedGameSec = clock ? Number(clock.getState().totalGameSeconds || 0) : 0;
    noiseLogMinute.clear();
    if (cachedPerc) cachedPerc.refresh();
    const spawnTiles = findHomeSpawnTiles(world, botCount);
    bots = [];

    for (let i = 0; i < botCount; i += 1) {
      const tile = spawnTiles[i] || spawnTiles[0];
      const pos = world.tileToWorldCenter(tile.tx, tile.tz);
      const cid = `bot${i + 1}`, cust = customIdentities[cid];
      const body = createBotBody({
        id: cid, name: cust?.name || names[i] || `Bot ${i + 1}`, color: cust?.color || colors[i % colors.length],
        x: pos.x, z: pos.z, facing: 0, config, startingItems, botLog,
      });
      equipBest(body, config, { botLog, world });
      seedLocalTownKnowledge(body, world, config);
      const br = makeBrain(activeBrainType, i); attachDeathCtx(body, br);
      bots.push({ body, brain: br, brainType: activeBrainType, lastZombiesSeen: 0 });
    }

    if (bots.length >= 2) {
      const gx = bots.reduce((sum, e) => sum + e.body.x, 0) / bots.length;
      const gz = bots.reduce((sum, e) => sum + e.body.z, 0) / bots.length;
      for (const e of bots) {
        if (Math.hypot(gx - e.body.x, gz - e.body.z) > 0.1) e.body.facePoint(gx, gz);
      }
    }
    const spawnDay = Math.max(1, Math.floor(Number(world.getTime?.()?.day ?? 1)));
    for (const a of bots) {
      for (const b of bots) {
        if (a.body.id === b.body.id || !a.body.memory?.noteTeammate) continue;
        a.body.memory.noteTeammate(b.body.id, {
          name: b.body.name, dead: false, x: b.body.x, z: b.body.z,
          place: resolveShortPlaceForPoint(world, b.body.x, b.body.z),
          weapon: b.body.heldItem || 'none', seenAt: elapsedGameSec, day: spawnDay, via: 'seen',
        });
      }
    }
    spawned = true;
    if (log) log.info('BOTS', `Spawned ${bots.length} bots (brain=${activeBrainType})`);
    return getBots();
  }

  function applyBotIdentities(map = {}) {
    if (!map || typeof map !== 'object') return;
    customIdentities = { ...map };
    for (const e of bots) {
      const c = customIdentities[e.body.id];
      if (!c) continue;
      if (c.name) e.body.name = String(c.name);
      if (c.color) e.body.color = String(c.color);
    }
  }
  function despawn() { bots = []; spawned = false; if (log) log.info('BOTS', 'Despawned bots'); }
  function toggle() { if (spawned) { despawn(); return false; } spawn(); return true; }

  function update(rawDt, zombies = [], opts = null) {
    if (!spawned || !bots.length) return;
    const speed = clock ? clock.getSpeed() : 1;
    if (speed === 0) return;
    const steps = Number.isFinite(opts?.steps) ? Math.max(1, Math.floor(opts.steps)) : speed;
    const clampedDt = Math.min(Math.max(Number(rawDt) || 0, 0), maxDt);
    if (clampedDt <= 0) return;

    const subGameSec = clampedDt * gameSecondsPerRealSecond;
    for (let s = 0; s < steps; s += 1) {
      elapsedGameSec += subGameSec;
      const stamp = world.getTime();
      const liveSurv = getBots();
      const scanOpts = cachedPerc
        ? { cachedObjects: cachedPerc.getObjects(), worldVersion: cachedPerc.getVersion(), zombies, survivors: liveSurv }
        : { zombies, survivors: liveSurv };
      const perc = cachedPerc || world;
      if (socialSystem && typeof socialSystem.ensureStartMeeting === 'function') {
        socialSystem.ensureStartMeeting(elapsedGameSec, { bots: liveSurv, zombies });
      }

      for (const entry of bots) {
        if (entry.body.dead || entry.body.escaped) continue;
        if (typeof entry.body.tickCooldown === 'function') entry.body.tickCooldown(clampedDt);
        if (entry.body.memory) {
          const sr = entry.body.memory.scan(entry.body, world, perc, elapsedGameSec, config, scanOpts);
          if (sr.scanned) {
            entry.lastZombiesSeen = sr.zombiesSeen || 0;
            if (!firstThreatReported && sr.zombiesSeen > 0 && Array.isArray(zombies) && zombies.length) {
              const fleeM = Number(config?.brain?.fleeDistM ?? 20);
              const nearZ = zombies.find((z) => z && !z.dead && entry.body.memory.knows(z.id) && Math.hypot(z.x - entry.body.x, z.z - entry.body.z) <= fleeM);
              if (nearZ) {
                firstThreatReported = true;
                if (firstThreatHandler) firstThreatHandler(entry.body.id, nearZ.id, stamp, Math.hypot(nearZ.x - entry.body.x, nearZ.z - entry.body.z));
                if (events && typeof events.emit === 'function') events.emit('threat:first', { botId: entry.body.id, zombieId: nearZ.id, time: stamp, distM: Math.hypot(nearZ.x - entry.body.x, nearZ.z - entry.body.z) });
              }
            }
          }
        }
        tickNeeds(entry.body, subGameSec, config, botLog, stamp, { zombiesSeen: entry.lastZombiesSeen, world, events });
        if (entry.body.dead || entry.body.escaped) continue;
        if (entry.body.vault) { entry.body.stepMovement(world, clampedDt, { botLog }); continue; }
        if (typeof entry.brain.syncHeliRunLock === 'function') entry.brain.syncHeliRunLock(entry.body, world, config); // L3.20.15
        if (socialSystem && socialSystem.tickChatLock(entry.body, clampedDt, { zombies, gameTimeSec: elapsedGameSec, gameSec: subGameSec })) continue;
        if (typeof entry.brain.setWaitFirstAiPlan === 'function') entry.brain.setWaitFirstAiPlan(Boolean(socialSystem?.getAiController?.()?.isBotAiActive?.(entry.body.id))); // L3.20.11
        entry.brain.tick(entry.body, world, clampedDt, {
          rng: botRng, botLog, config, gameTimeSec: elapsedGameSec, gameSec: subGameSec, zombies, survivors: getBots(), perc,
          squads: socialSystem?.getSubsystems?.()?.squads || null,
        });
      }
      if (socialSystem) socialSystem.tick(elapsedGameSec, { bots: getBots(), zombies });
    }
  }

  function sendNearestBotToIp(ipInfo) {
    if (!spawned || !bots.length || !ipInfo) return { ok: false, reason: 'no_bots_spawned' };
    const ip = { tx: Math.floor(ipInfo.tx), tz: Math.floor(ipInfo.tz) };
    const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
    const homeStart = home ? world.getEntranceTile(home) : null;
    if (!world.isWalkable(ip.tx, ip.tz) || (homeStart && !world.findPath(homeStart, ip))) {
      botLog.record(world.getTime(), 'tap', 'moveTo', `${ip.tx},${ip.tz}`, { ok: false, reason: 'skipped_unreachable_from_home' });
      return { ok: false, reason: 'unreachable_from_home' };
    }

    const ipWorld = world.tileToWorldCenter(ip.tx, ip.tz);
    const alive = bots.filter((e) => !e.body.dead && !e.body.escaped);
    const ranked = [...alive].sort(
      (a, b) => Math.hypot(a.body.x - ipWorld.x, a.body.z - ipWorld.z) - Math.hypot(b.body.x - ipWorld.x, b.body.z - ipWorld.z)
    );
    const best = ranked.find((entry) => {
      const p = world.findPath(entry.body.getTile(world), ip);
      return Boolean(p && p.length > 0);
    });
    if (!best) {
      botLog.record(world.getTime(), 'tap', 'moveTo', `${ip.tx},${ip.tz}`, { ok: false, reason: 'skipped_no_bot_path' });
      return { ok: false, reason: 'unreachable' };
    }

    const obj = ipInfo.objectId ? world.getObject(ipInfo.objectId) : null;
    const action = ipInfo.actionName || inferActionForIp(world, obj, ipInfo.use);
    best.brain.queueOverride({ action, targetId: obj ? obj.id : null, ip });
    if (log) log.info('BOTS', `Sent ${best.body.id} -> ${action} @(${ip.tx},${ip.tz})`);
    return { ok: true, botId: best.body.id, action, ip };
  }

  const getBots = () => bots.map((e) => e.body);
  registerDoorBodyLookup(world, getBots, Number(botCfg.doorClearMarginM ?? 0.15)); registerDoorClearanceLookup(world, getBots, Number(botCfg.doorClearMarginM ?? 0.15));
  const getBot = (id) => (bots.find((e) => e.body.id === id)?.body || null);
  const getBotBrain = (id) => (bots.find((e) => e.body.id === id)?.brain || null);

  function getBotGoal(id) {
    const found = bots.find((e) => e.body.id === id);
    if (!found) return null;
    if (found.body.dead) return { tier: null, name: 'dead', score: 0, targetId: null };
    if (found.body.escaped) return { tier: null, name: 'escaped', score: 0, targetId: null };
    if (typeof found.brain.getGoal === 'function') return found.brain.getGoal();
    return found.brainType === 'test' ? { tier: null, name: 'testScript', score: 0, targetId: null } : null;
  }
  function getBotTierSwitches(id) {
    const found = bots.find((e) => e.body.id === id);
    return (found && typeof found.brain.getTierSwitches === 'function') ? found.brain.getTierSwitches() : {};
  }
  function getBotSwitchJournal(id) {
    const found = bots.find((e) => e.body.id === id);
    return (found && typeof found.brain.getSwitchJournal === 'function') ? found.brain.getSwitchJournal() : [];
  }
  function getBotLastPick(id) {
    const found = bots.find((e) => e.body.id === id);
    return (found && typeof found.brain.getLastPick === 'function') ? found.brain.getLastPick() : null;
  }
  function getBotProjects(id) {
    const found = bots.find((e) => e.body.id === id);
    return (found && typeof found.brain.getProjectsSummary === 'function') ? found.brain.getProjectsSummary(found.body, world, config) : null;
  }
  function getProjectsLogLines() {
    const out = [];
    for (const e of bots) {
      const s = typeof e.brain.getProjectsSummary === 'function' ? e.brain.getProjectsSummary(e.body, world, config) : null;
      if (s && Array.isArray(s.logLines)) out.push(...s.logLines);
    }
    return out;
  }
  function setFirstThreatHandler(fn) { firstThreatHandler = typeof fn === 'function' ? fn : null; }

  function getSnapshot(zombieManager = null) {
    const snap = {
      version: config?.version || 'v2.L3.19.0',
      spawned,
      brainType: activeBrainType,
      elapsedGameSec,
      world: world.getSnapshot(),
      bots: bots.map((e) => ({ brainType: e.brainType, body: e.body.serialize(), brain: e.brain.serialize() })),
      ...(socialSystem ? { social: socialSystem.serialize() } : {}),
    };
    if (zombieManager && typeof zombieManager.getSnapshot === 'function') snap.zombies = zombieManager.getSnapshot();
    return snap;
  }

  function loadSnapshot(snap, options = {}) {
    if (!snap || typeof snap !== 'object' || !snap.world) return false;
    const ok = world.loadSnapshot(snap.world, options);
    if (!ok) return false;
    if (cachedPerc) cachedPerc.refresh();

    spawned = Boolean(snap.spawned);
    activeBrainType = normalizeBrainType(snap.brainType || activeBrainType);
    elapsedGameSec = Number.isFinite(snap.elapsedGameSec)
      ? Number(snap.elapsedGameSec)
      : (clock ? Number(clock.getState().totalGameSeconds || 0) : 0);
    bots = [];
    if (spawned && Array.isArray(snap.bots)) {
      snap.bots.forEach((rec, idx) => {
        const bType = normalizeBrainType(rec.brainType || activeBrainType);
        const body = createBotBody({
          id: rec.body.id, name: rec.body.name, color: rec.body.color,
          x: rec.body.x, z: rec.body.z, facing: rec.body.facing, config, botLog,
        });
        body.restore(rec.body);
        const botBrain = makeBrain(bType, idx);
        botBrain.restore(rec.brain); attachDeathCtx(body, botBrain);
        bots.push({ body, brain: botBrain, brainType: bType, lastZombiesSeen: 0 });
      });
    }
    if (socialSystem && snap.social) socialSystem.restore(snap.social);
    if (options.zombieManager && snap.zombies) options.zombieManager.loadSnapshot(snap.zombies);
    return true;
  }

  function serialize() {
    return {
      spawned,
      brainType: activeBrainType,
      elapsedGameSec,
      bots: bots.map((e) => ({ brainType: e.brainType, body: e.body.serialize(), brain: e.brain.serialize() })),
      ...(socialSystem ? { social: socialSystem.serialize() } : {}),
    };
  }

  function restore(data) {
    if (!data || typeof data !== 'object') return false;
    if (cachedPerc) cachedPerc.refresh();
    spawned = Boolean(data.spawned);
    activeBrainType = normalizeBrainType(data.brainType || activeBrainType);
    elapsedGameSec = Number.isFinite(data.elapsedGameSec)
      ? Number(data.elapsedGameSec)
      : (clock ? Number(clock.getState().totalGameSeconds || 0) : 0);
    bots = [];
    if (spawned && Array.isArray(data.bots)) {
      data.bots.forEach((rec, idx) => {
        const bType = normalizeBrainType(rec.brainType || activeBrainType);
        const body = createBotBody({
          id: rec.body.id, name: rec.body.name, color: rec.body.color,
          x: rec.body.x, z: rec.body.z, facing: rec.body.facing, config, botLog,
        });
        body.restore(rec.body);
        const botBrain = makeBrain(bType, idx);
        botBrain.restore(rec.brain); attachDeathCtx(body, botBrain);
        bots.push({ body, brain: botBrain, brainType: bType, lastZombiesSeen: 0 });
      });
    }
    if (socialSystem && data.social) socialSystem.restore(data.social);
    return true;
  }

  function dispose() {
    if (unsubNoise) unsubNoise();
    if (unsubWorld) unsubWorld();
    if (unsubWave) unsubWave();
    despawn();
  }

  const api = {
    getWorld: () => world,
    spawn, despawn, toggle, applyBotIdentities, getSocialSystem: () => socialSystem, isSpawned: () => spawned, getBrainType: () => activeBrainType,
    getBotGoal, getBotBrain, getBotTierSwitches, getBotSwitchJournal, getBotLastPick, getBotProjects, getProjectsLogLines, setFirstThreatHandler, getElapsedGameSec: () => elapsedGameSec, setElapsedGameSec: (sec) => { if (Number.isFinite(sec)) elapsedGameSec = Math.max(0, Number(sec)); }, update, handleNoise, sendNearestBotToIp, getBots, getBot, botLog,
    getSnapshot, loadSnapshot, serialize, restore, dispose,
  };
  if (socialSystem) socialSystem.setBotManager(api);
  return api;
}
