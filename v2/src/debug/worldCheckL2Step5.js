// === WORLD_CHECK_L2_STEP5 ===
// Pure Layer 2 Step 5 verification checks (NO Three.js, NO DOM, NO window):
// WC-L2-26..33: melee kill, pistol ammo+gunshot+no_ammo, gun wall no_los, equipBest+held node,
// unarmed-3z flee vs armed-1z fight, armour bite reduction, 2-day headless + snapshot, indoor follow cam.

import { createRng } from '../core/rng.js';
import { createEventBus } from '../core/events.js';
import { createGameClock } from '../clock/gameClock.js';
import { createWorld, parseMap, TAGS } from '../world/worldIndex.js';
import { createBotBody } from '../bots/botBody.js';
import { createBotManager } from '../bots/botManager.js';
import { createNeedsBrain } from '../bots/needsBrain.js';
import { equipBest } from '../bots/equip.js';
import { attack } from '../bots/combat.js';
import { createZombieManager } from '../zombies/zombieManager.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { createZombieBrain, biteSurvivor } from '../zombies/zombieBrain.js';
import { setHeldItem, inspectWeaponNodes, getWeaponNodeList, itemIdToWeaponNode } from '../render/heldItem.js';
import { createFollowCamState, stepFollowCamState } from '../camera/followCamMath.js';
import { isPointInsideVolume } from '../camera/cameraClamp.js';
import { createFailTraceCollector } from './failTrace.js';

function makeSandbox(options, seedOffset = 0) {
  const { rawMap, config: rawConfig, lootTables } = options;
  if (!rawMap) return null;
  const config = rawConfig ? { ...rawConfig, waves: { ...(rawConfig.waves || {}), enabled: false } } : { waves: { enabled: false } };
  const seed = (Number(options.seed) || 1337) + seedOffset;
  const events = createEventBus();
  const clock = createGameClock(config?.time || {}, { events });
  const rng = createRng(seed);
  const world = createWorld(parseMap(rawMap), { config, lootTables, clock, rng, events });
  const bots = createBotManager(world, { config, clock, rng, events, brain: 'needs' });
  const zombies = createZombieManager(world, { config, clock, rng, events, botLog: bots.botLog, enabled: true });
  return { world, bots, zombies, rng, clock, events, config };
}

function makeMockRig(nodeNames) {
  const children = [{ name: 'Body', visible: true }, ...nodeNames.map((name) => ({ name, visible: true }))];
  return { traverse(fn) { fn({ name: 'Root', visible: true }); for (const c of children) fn(c); } };
}

function findClearPair(world, distTiles) {
  const { size } = world.getMapInfo();
  for (let tz = 8; tz < size - 8; tz += 2) {
    for (let tx = 8; tx < size - 8 - distTiles; tx += 2) {
      const bx = tx + distTiles;
      if (!world.isWalkable(tx, tz, { mode: 'zombie' }) || !world.isWalkable(bx, tz, { mode: 'zombie' })) continue;
      const a = world.tileToWorldCenter(tx, tz);
      const b = world.tileToWorldCenter(bx, tz);
      if (world.hasLineOfSight(a, b)) return { a, b };
    }
  }
  return null;
}

// === LIVE PROBE FOR WC-L2-29 ===
export function buildL2Step5LiveProbe(gltfCache, world, config) {
  if (!gltfCache) return null;
  let heldPass = false;
  let heldDetail = 'surv_matt not loaded';
  const cloned = gltfCache.cloneInstance('surv_matt');
  if (cloned?.object) {
    const obj = cloned.object;
    const b = createBotBody({ id: 'probe', config });
    b.addItem('bat', 1); b.addItem('pistol', 1); b.addItem('pistol_ammo', 2);
    equipBest(b, config);
    setHeldItem(obj, itemIdToWeaponNode(b.heldItem, config), config);
    const vis1 = [...new Set(inspectWeaponNodes(obj, config).visible)];
    b.removeItem('pistol_ammo', 2);
    equipBest(b, config);
    setHeldItem(obj, itemIdToWeaponNode(b.heldItem, config), config);
    const vis2 = [...new Set(inspectWeaponNodes(obj, config).visible)];
    heldPass = b.heldItem === 'bat' && vis1.length === 1 && vis1[0] === 'Pistol' && vis2.length === 1 && vis2[0] === 'WoodenBat_Barbed';
    heldDetail = heldPass ? 'live rig showed Pistol then WoodenBat_Barbed (1 node)' : `vis1=${vis1} vis2=${vis2}`;
  }
  return { live: true, held: { pass: heldPass, details: heldDetail }, worldReady: Boolean(world) };
}

// === WC-L2-26: BAT KILLS ADJACENT ZOMBIE <= 10S; STAYS DEAD & STOPPED ===
export function checkL2MeleeKill(options = {}) {
  const sb = makeSandbox(options, 1026);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;
  const pair = findClearPair(world, 1);
  if (!pair) return { pass: false, details: 'no clear pair' };

  const bot = createBotBody({ id: 'bot1', x: pair.a.x, z: pair.a.z, config, botLog: bots.botLog });
  bot.addItem('bat', 1);
  equipBest(bot, config, { botLog: bots.botLog, world });
  const z = createZombieBody({ id: 'z_melee', x: pair.a.x + 1.0, z: pair.a.z, config });
  const zBrain = createZombieBrain();

  let killTick = -1;
  for (let i = 0; i < 200; i += 1) {
    bot.tickCooldown(0.05);
    const res = attack(bot, world, z, config, { rng, botLog: bots.botLog });
    zBrain.tick(z, world, 0.05, { survivors: [bot], perc: world, rng, config });
    if (z.dead && killTick < 0) killTick = i;
    if (res.killed) break;
  }
  const deadPos = { x: z.x, z: z.z };
  for (let i = 0; i < 40; i += 1) zBrain.tick(z, world, 0.05, { survivors: [bot], perc: world, rng, config });
  const stopped = z.dead && z.hp === 0 && z.x === deadPos.x && z.z === deadPos.z;
  const logged = bots.botLog.getEntries().some((e) => e.action === 'kill' && e.target.includes('z_melee bat'));
  const pass = killTick >= 0 && stopped && logged;
  return { pass, details: pass ? `killed z_melee w/ bat in ${(killTick * 0.05).toFixed(1)}s` : `killTick=${killTick} stopped=${stopped} log=${logged}` };
}

// === WC-L2-27: PISTOL AMMO, GUNSHOT NOISE, NO_AMMO & EQUIP FALLBACK ===
export function checkL2GunAmmoAndNoise(options = {}) {
  const sb = makeSandbox(options, 1027);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, events, rng, config } = sb;
  const pair = findClearPair(world, 3);
  if (!pair) return { pass: false, details: 'no clear pair' };

  const bot = createBotBody({ id: 'bot1', x: pair.a.x, z: pair.a.z, config, botLog: bots.botLog });
  bot.addItem('pistol', 1); bot.addItem('pistol_ammo', 2); bot.addItem('bat', 1);
  equipBest(bot, config, { botLog: bots.botLog, world });
  const z = createZombieBody({ id: 'z_gun', x: pair.b.x, z: pair.b.z, hp: 200, config });
  let gunshots = 0;
  const unsub = events.on('noise', (ev) => { if (ev?.kind === 'gunshot') gunshots += 1; });

  const r1 = attack(bot, world, z, config, { rng, botLog: bots.botLog });
  bot.attackCooldownSec = 0;
  const r2 = attack(bot, world, z, config, { rng, botLog: bots.botLog });
  bot.attackCooldownSec = 0;
  const rEmpty = attack(bot, world, z, config, { rng, botLog: bots.botLog });
  unsub();

  const sw1 = equipBest(bot, config, { botLog: bots.botLog, world });
  bot.removeItem('bat', 1);
  const sw2 = equipBest(bot, config, { botLog: bots.botLog, world });
  const pass = r1.ok && r2.ok && bot.countItem('pistol_ammo') === 0 && gunshots === 2 &&
    !rEmpty.ok && rEmpty.reason === 'no_ammo' && sw1 === 'bat' && sw2 === null;
  return { pass, details: pass ? '2 shots->0 ammo, 2 gunshots, no_ammo, equip->bat->null' : `ok=${r1.ok}/${r2.ok} noise=${gunshots} empty=${rEmpty.reason} sw=${sw1}/${sw2}` };
}

// === WC-L2-28: GUN SHOT THROUGH WALL RETURNS NO_LOS & ZERO DAMAGE ===
export function checkL2GunBlockedByWall(options = {}) {
  const sb = makeSandbox(options, 1028);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, rng, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const fp = home.footprint;
  const inPt = world.tileToWorldCenter(fp.tx + Math.floor(fp.w / 2), fp.tz + Math.floor(fp.d / 2));
  let outPt = null;
  for (let x = fp.tx + 1; x < fp.tx + fp.w - 1 && !outPt; x += 1) {
    for (const oz of [fp.tz - 1, fp.tz + fp.d]) {
      if (!world.isWalkable(x, oz)) continue;
      const cand = world.tileToWorldCenter(x, oz);
      if (!world.hasLineOfSight(inPt, cand)) { outPt = cand; break; }
    }
  }
  if (!outPt) return { pass: false, details: 'no wall-blocked pair' };

  const bot = createBotBody({ id: 'bot1', x: inPt.x, z: inPt.z, config });
  bot.addItem('pistol', 1); bot.addItem('pistol_ammo', 2); equipBest(bot, config);
  const z = createZombieBody({ id: 'z_wall_shot', x: outPt.x, z: outPt.z, hp: 100, config });
  const res = attack(bot, world, z, config, { rng });
  const pass = !res.ok && res.reason === 'no_los' && z.hp === 100 && bot.countItem('pistol_ammo') === 2;
  return { pass, details: pass ? 'wall shot rejected (no_los), 0 dmg' : `res=${res.reason} hp=${z.hp}` };
}

// === WC-L2-29: EQUIP_BEST PRIORITY + SINGLE HELD NODE ===
export function checkL2EquipPriorityAndNode(options = {}) {
  const config = options.config || {};
  const b = createBotBody({ id: 'bot1', config });
  b.addItem('bat', 1); b.addItem('pistol', 1); b.addItem('pistol_ammo', 1);
  const p1 = equipBest(b, config);
  const rig = makeMockRig(getWeaponNodeList(config));
  setHeldItem(rig, itemIdToWeaponNode(p1, config), config);
  const vis1 = inspectWeaponNodes(rig, config).visible;

  b.removeItem('pistol_ammo', 1);
  const p2 = equipBest(b, config);
  setHeldItem(rig, itemIdToWeaponNode(p2, config), config);
  const vis2 = inspectWeaponNodes(rig, config).visible;

  const liveProbe = options.l2Step5Probe?.live ? options.l2Step5Probe.held : null;
  const pass = p1 === 'pistol' && p2 === 'bat' &&
    vis1.length === 1 && vis1[0] === 'Pistol' &&
    vis2.length === 1 && vis2[0] === 'WoodenBat_Barbed' &&
    (liveProbe ? liveProbe.pass : true);
  return { pass, details: pass ? 'pistol+ammo->Pistol, no-ammo->WoodenBat_Barbed (1 node)' : `p1=${p1}(${vis1}) p2=${p2}(${vis2})` };
}

// === WC-L2-30: UNARMED+3Z -> FLEE; ARMED+1Z+HP100 -> FIGHT ===
export function checkL2FightVsFleeDecision(options = {}) {
  const sb = makeSandbox(options, 1030);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;
  const pair = findClearPair(world, 3);
  if (!pair) return { pass: false, details: 'no open area' };

  const z1 = createZombieBody({ id: 'z1', x: pair.b.x, z: pair.b.z, config });
  const z2 = createZombieBody({ id: 'z2', x: pair.b.x + 1, z: pair.b.z, config });
  const z3 = createZombieBody({ id: 'z3', x: pair.b.x, z: pair.b.z + 1, config });

  const b1 = createBotBody({ id: 'bot1', x: pair.a.x, z: pair.a.z, hp: 100, hunger: 90, thirst: 90, energy: 90, fear: 30, config });
  b1.facePoint(z1.x, z1.z);
  b1.memory.scan(b1, world, world, 0, config, { force: true, zombies: [z1, z2, z3] });
  const brain1 = createNeedsBrain(0);
  brain1.tick(b1, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 5, gameSec: 18, zombies: [z1, z2, z3] });
  const g1 = brain1.getGoal()?.name;

  const b2 = createBotBody({ id: 'bot2', x: pair.a.x, z: pair.a.z, hp: 100, hunger: 90, thirst: 90, energy: 90, fear: 30, config });
  b2.addItem('bat', 1); equipBest(b2, config);
  b2.facePoint(z1.x, z1.z);
  b2.memory.scan(b2, world, world, 0, config, { force: true, zombies: [z1] });
  const brain2 = createNeedsBrain(1);
  brain2.tick(b2, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: 5, gameSec: 18, zombies: [z1] });
  const g2 = brain2.getGoal()?.name;

  const pass = (g1 === 'flee' || g1 === 'hide') && g2 === 'fight'; // hide is also right when the spot is indoors
  return { pass, details: pass ? `unarmed+3z->${g1}; armed+1z->fight` : `g1=${g1} g2=${g2}` };
}

// === WC-L2-31: ARMOUR REDUCES BITE DAMAGE BY SET SHARE ===
export function checkL2ArmourReduction(options = {}) {
  const sb = makeSandbox(options, 1031);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, config } = sb;

  const base = Number(config?.zombies?.damage ?? 8);
  const vShare = Number(config?.combat?.armour?.police_vest ?? 0.3);
  const mShare = Number(config?.combat?.armour?.military_armour ?? 0.5);
  const z = createZombieBody({ id: 'z_bite', x: 20, z: 20, config });

  const b0 = createBotBody({ id: 'b0', x: 20.5, z: 20, hp: 100, config });
  const b1 = createBotBody({ id: 'b1', x: 20.5, z: 20, hp: 100, config }); b1.addItem('police_vest', 1);
  const b2 = createBotBody({ id: 'b2', x: 20.5, z: 20, hp: 100, config }); b2.addItem('military_armour', 1);

  biteSurvivor(z, b0, world, config); biteSurvivor(z, b1, world, config); biteSurvivor(z, b2, world, config);
  const d0 = 100 - b0.hp; const d1 = 100 - b1.hp; const d2 = 100 - b2.hp;
  const pass = Math.abs(d0 - base) < 1e-4 && Math.abs(d1 - base * (1 - vShare)) < 1e-4 && Math.abs(d2 - base * (1 - mShare)) < 1e-4;
  return { pass, details: pass ? `bite plain=${d0.toFixed(1)} vest=${d1.toFixed(1)} mil=${d2.toFixed(1)}` : `d=${d0}/${d1}/${d2}` };
}

// === WC-L2-32: HEADLESS 2 GAME DAYS (4 SURVIVORS + 6 ZOMBIES) + KILL + AMMO>=0 + SNAPSHOT ===
export function checkL2TwoDayCombatRun(options = {}) {
  const sb = makeSandbox(options, 1032);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, clock, config } = sb;

  const sList = bots.spawn();
  const zList = zombies.spawn(sList);
  sList[0].addItem('pistol', 1); sList[0].addItem('pistol_ammo', 5); equipBest(sList[0], config, { botLog: bots.botLog, world });
  sList[1].addItem('bat', 1); equipBest(sList[1], config, { botLog: bots.botLog, world });
  const pair = findClearPair(world, 2);
  if (zList[0] && pair) {
    sList[0].x = pair.a.x; sList[0].z = pair.a.z; sList[0].clearPath(); sList[0].facePoint(pair.b.x, pair.b.z);
    zList[0].x = pair.b.x; zList[0].z = pair.b.z; zList[0].clearPath();
  }

  const gameSecPerCall = 0.05 * 4 * (86400 / (Number(config?.time?.dayRealSeconds) || 240));
  const totalCalls = Math.ceil((2 * 86400) / gameSecPerCall);
  let nanFound = false; let offWalk = null; let negAmmo = false; let snapOk = false;

  const snapSummary = () => JSON.stringify({
    b: bots.getBots().map((b) => ({ hp: b.hp, dead: b.dead, inv: b.inventory, held: b.heldItem })),
    z: zombies.getZombies().map((z) => ({ hp: z.hp, dead: z.dead })),
  });

  const trace = createFailTraceCollector(config);
  clock.setSpeed(4);
  for (let i = 0; i < totalCalls; i += 1) {
    clock.advance(0.05);
    bots.update(0.05, zombies.getZombies());
    zombies.update(0.05, bots.getBots());
    trace.sampleIfDue((i + 1) * gameSecPerCall, { world, clock, bots: bots.getBots(), zombies: zombies.getZombies(), getBotGoal: (id) => bots.getBotGoal(id) });
    for (const b of bots.getBots()) {
      if (!Number.isFinite(b.x) || !Number.isFinite(b.z)) { nanFound = true; break; }
      const t = b.getTile(world);
      if (!b.dead && !b.vault && !world.isWalkable(t.tx, t.tz)) offWalk = `${b.id}@(${t.tx},${t.tz})`;
      for (const s of b.inventory) if (s.qty < 0) negAmmo = true;
    }
    for (const z of zombies.getZombies()) {
      if (!Number.isFinite(z.x) || !Number.isFinite(z.z)) { nanFound = true; break; }
      const t = z.getTile(world);
      if (!z.dead && !world.isWalkable(t.tx, t.tz, { mode: 'zombie' })) offWalk = `${z.id}@(${t.tx},${t.tz})`;
    }
    if (i === 500) {
      const saved = bots.getSnapshot(zombies);
      const before = snapSummary();
      for (let k = 0; k < 20; k += 1) { bots.update(0.05, zombies.getZombies()); zombies.update(0.05, bots.getBots()); }
      bots.loadSnapshot(saved, { silent: true, zombieManager: zombies });
      snapOk = snapSummary() === before;
    }
    if (nanFound || offWalk || negAmmo) break;
  }

  const kills = zombies.getZombies().filter((z) => z.dead).length; // count dead zombies (log is capped, early kill lines get trimmed)
  const pass = !nanFound && !offWalk && !negAmmo && kills >= 1 && snapOk;
  const details = pass ? `2d 4b+6z: kills=${kills}, 0 NaN, walkable, ammo>=0, snap OK` : `nan=${nanFound} off=${offWalk} neg=${negAmmo} kills=${kills} snap=${snapOk}`;
  if (pass) return { pass, details };
  return {
    pass,
    details,
    failTrace: trace.buildTrace({ wcId: 'WC-L2-32', details, world, bots: bots.getBots(), zombies: zombies.getZombies(), getBotGoal: (id) => bots.getBotGoal(id), botLog: bots.botLog, focusBotIds: [sList[0]?.id].filter(Boolean), focusZombieIds: [zList[0]?.id].filter(Boolean) }),
  };
}

// === WC-L2-33: FOLLOW CAM INSIDE HOME BASE STAYS IN BUILDING & CLEAR OF WALLS (200F) ===
export function checkL2FollowCamIndoors(world, config) {
  if (!world?.objectsWith) { const sb = makeSandbox(world || {}, 1033); if (!sb) return { pass: false, details: 'rawMap missing' }; world = sb.world; config = sb.config; } // headless harness passes options
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  if (!home?.footprint) return { pass: false, details: 'missing home_base' };
  const tileSizeM = world.getMapInfo().tileSizeM;
  const fp = home.footprint;
  const minX = fp.tx * tileSizeM; const maxX = (fp.tx + fp.w) * tileSizeM;
  const minZ = fp.tz * tileSizeM; const maxZ = (fp.tz + fp.d) * tileSizeM;
  const wallH = Number(config?.buildings?.wallHeightM ?? 3.0);

  const innerTiles = [];
  for (let z = fp.tz + 1; z < fp.tz + fp.d - 1; z += 1) {
    for (let x = fp.tx + 1; x < fp.tx + fp.w - 1; x += 1) {
      if (world.isWalkable(x, z)) innerTiles.push({ tx: x, tz: z });
    }
  }
  if (innerTiles.length < 2) return { pass: false, details: 'too few indoor walkable tiles' };

  const startPos = world.tileToWorldCenter(innerTiles[0].tx, innerTiles[0].tz);
  const bot = createBotBody({ id: 'cam_bot', x: startPos.x, z: startPos.z, config });
  const buildings = world.objectsWith(TAGS.BUILDING);
  const volumes = world.getRuleVolumes();
  const wallVols = volumes.filter((v) => v.kind === 'building_wall' || v.kind === 'army_wall');
  const camState = createFollowCamState(config);

  let wpIdx = 1; let outOfBldg = 0; let insideWall = 0; const badFrames = [];
  for (let f = 0; f < 200; f += 1) {
    if (!bot.path.length) {
      const p = world.findPath(bot.getTile(world), innerTiles[wpIdx % innerTiles.length]);
      wpIdx += 1;
      if (p && p.length > 0) bot.setPath(p);
    }
    bot.stepMovement(world, 0.033);
    const p = stepFollowCamState(camState, bot, 0.033, { config, volumes, buildings, tileSizeM }).pos;
    const isOut = p.x < minX || p.x > maxX || p.z < minZ || p.z > maxZ || p.y < 0 || p.y > wallH;
    const isWall = wallVols.some((v) => isPointInsideVolume(p, v, 0));
    if (isOut) outOfBldg += 1;
    if (isWall) insideWall += 1;
    if ((isOut || isWall) && badFrames.length < 15) badFrames.push(`f=${f} cam=(${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}) out=${isOut} wall=${isWall}`);
  }
  const pass = outOfBldg === 0 && insideWall === 0;
  const details = pass ? `200f inside ${home.id}: 0 out-of-bldg, 0 wall-clip` : `out=${outOfBldg} wall=${insideWall}`;
  if (pass) return { pass, details };
  const trace = createFailTraceCollector(config);
  return { pass, details, failTrace: trace.buildTrace({ wcId: 'WC-L2-33', details, world, bots: [bot], extraLines: badFrames }) };
}

export function runL2Step5Checks(world, results, runSafe, options) {
  results.push(runSafe('WC-L2-26', 'L2: bat kills adjacent zombie <= 10s; zombie stays dead', () => checkL2MeleeKill(options)));
  results.push(runSafe('WC-L2-27', 'L2: pistol ammo, gunshot noise, no_ammo & equip fallback', () => checkL2GunAmmoAndNoise(options)));
  results.push(runSafe('WC-L2-28', 'L2: gun shot through wall returns no_los & 0 dmg', () => checkL2GunBlockedByWall(options)));
  results.push(runSafe('WC-L2-29', 'L2: equipBest priority & single held weapon node shown', () => checkL2EquipPriorityAndNode(options)));
  results.push(runSafe('WC-L2-30', 'L2: unarmed+3z flees; armed+1z hp100 fights', () => checkL2FightVsFleeDecision(options)));
  results.push(runSafe('WC-L2-31', 'L2: armour reduces bite damage by configured share', () => checkL2ArmourReduction(options)));
  results.push(runSafe('WC-L2-32', 'L2: 2d headless 4b+6z kill, ammo>=0, walkable, snap OK', () => checkL2TwoDayCombatRun(options)));
  results.push(runSafe('WC-L2-33', 'L2: follow cam indoors stays in building & clear of walls (200f)', () => checkL2FollowCamIndoors(world, options.config)));
}
