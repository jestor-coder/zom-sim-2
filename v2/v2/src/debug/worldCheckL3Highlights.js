// === WORLD_CHECK_L3_HIGHLIGHTS ===
// Pure Layer 3.19.1 light startup checks (WC-L3-99..104), seed 1337, node-runnable.
// Zero long multi-day runs, zero real network, zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { createHighlights, isNiceLootItem } from '../record/highlights.js';
import { createFightCam, DIAGONAL_YAWS } from '../camera/fightCam.js';
import { findCollidingVolumes } from '../camera/cameraClamp.js';
import { createBotBody } from '../bots/botBody.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { makeL3Sandbox, makeFakeKey, makeFakeGroqKey } from './worldCheckL3Step2Heavy.js';

const KEY_LEAK_RE = new RegExp('(?:s' + 'k-[A-Za-z0-9_-]{8,}|gs' + 'k_[A-Za-z0-9_-]{8,}|AI' + 'za[A-Za-z0-9_-]{16,})', 'i');

// === WC-L3-99: KILL LOGGED & 3 KILLS BY SAME BOT WITHIN 5 GAME MIN MERGE TO COUNT 3 ===
export function checkL3HighlightsKill(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const list = bots.spawn();
  const bot2 = list[1];
  const pol = world.getObject('police_station') || world.objectsWith(TAGS.BUILDING)[0];
  if (pol?.pose) { bot2.x = pol.pose.x; bot2.z = pol.pose.z; }

  const hl = createHighlights({ config, world, botManager: bots, clock });
  bots.botLog.record({ day: 3, hour: 14, minute: 5 }, 'bot2', 'kill', 'zombie1 pistol', { ok: true, reason: 'killed' });
  hl.poll({ botLog: bots.botLog, bots: list, world });

  const after1 = hl.getEntries({ filter: 'kill' });
  const singleOk = after1.length === 1 && after1[0].day === 3 && after1[0].gameTime === 'D3 14:05' &&
    after1[0].botIds[0] === 'bot2' && Boolean(after1[0].place) && after1[0].count === 1;

  bots.botLog.record({ day: 3, hour: 14, minute: 7 }, 'bot2', 'kill', 'zombie2 pistol', { ok: true, reason: 'killed' });
  bots.botLog.record({ day: 3, hour: 14, minute: 9 }, 'bot2', 'kill', 'zombie3 pistol', { ok: true, reason: 'killed' });
  hl.poll({ botLog: bots.botLog, bots: list, world });

  const after3 = hl.getEntries({ filter: 'kill' });
  const mergeOk = after3.length === 1 && after3[0].count === 3 && after3[0].label.includes('killed 3 zombies');
  const pass = singleOk && mergeOk;
  return {
    pass,
    details: pass
      ? `1 kill logged (D3 14:05, bot2, ${after3[0].place}); 3 kills in 4m merged to 1 entry (count=3)`
      : `single=${singleOk} len=${after3.length} cnt=${after3[0]?.count} lbl=${after3[0]?.label}`,
  };
}

// === WC-L3-100: NICE LOOT LOGGED (AXE/PISTOL YES; FOOD/AMMO/WATER NO) ===
export function checkL3HighlightsNiceLoot(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const list = bots.spawn();
  const pol = world.getObject('police_station') || world.objectsWith(TAGS.BUILDING)[0];
  if (pol?.pose) { list[0].x = pol.pose.x; list[0].z = pol.pose.z; }
  clock.setTime({ day: 2, hour: 10, minute: 30 });

  const hl = createHighlights({ config, world, botManager: bots, clock });
  const rAxe = hl.notePickup('bot1', 'fire_axe', pol?.id || null, world);
  const rPistol = hl.notePickup('bot1', 'pistol', pol?.id || null, world);
  const rFood = hl.notePickup('bot1', 'food', pol?.id || null, world);
  const rAmmo = hl.notePickup('bot1', 'pistol_ammo', pol?.id || null, world);
  const rWater = hl.notePickup('bot1', 'water_bottle', pol?.id || null, world);

  const lootEntries = hl.getEntries({ filter: 'loot' });
  const niceOk = Boolean(rAxe && rPistol && isNiceLootItem('fire_axe', config) && isNiceLootItem('pistol', config));
  const skipOk = rFood === null && rAmmo === null && rWater === null &&
    !isNiceLootItem('food', config) && !isNiceLootItem('pistol_ammo', config) && !isNiceLootItem('water_bottle', config);
  const countOk = lootEntries.length === 2 && lootEntries.some((e) => e.itemId === 'fire_axe') && lootEntries.some((e) => e.itemId === 'pistol');
  const pass = niceOk && skipOk && countOk;
  return {
    pass,
    details: pass
      ? 'fire_axe & pistol logged as loot; food/pistol_ammo/water_bottle ignored (2 entries)'
      : `nice=${niceOk} skip=${skipOk} cnt=${lootEntries.length}`,
  };
}

// === WC-L3-101: CATALOG CAP 300 KEEPS NEWEST + == HIGHLIGHTS == LOG HAS ZERO KEYS ===
export function checkL3HighlightsLimitsAndLog(options = {}) {
  const config = options.config || null;
  const hl = createHighlights({ config });
  const fakeKey1 = makeFakeKey('101');
  const fakeKey2 = makeFakeGroqKey();

  for (let i = 1; i <= 325; i += 1) {
    const tSec = 28800 + i * 600;
    const day = Math.floor(tSec / 86400) + 1;
    const hr = Math.floor((tSec % 86400) / 3600);
    const min = Math.floor((tSec % 3600) / 60);
    const stamp = `D${day} ${String(hr).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    hl.addEntry({
      day, gameTime: stamp, gameTimeSec: tSec,
      kind: 'kill', icon: '⚔️', botIds: ['bot1'], x: 10, z: 10, place: 'Main St',
      label: `⚔️ bot1 kill #${i}${i === 325 ? ` ${fakeKey1} ${fakeKey2}` : ''}`,
    });
  }

  const all = hl.getEntries({ order: 'oldest' });
  const capOk = all.length === 300 && all[0].label.includes('#26') && all[all.length - 1].label.includes('#325');
  const logText = hl.formatLogSection([fakeKey1, fakeKey2]);
  const hasHeader = logText.includes('== HIGHLIGHTS ==') && logText.includes('#26') && logText.includes('#325');
  const noKeys = !logText.includes(fakeKey1) && !logText.includes(fakeKey2) && !KEY_LEAK_RE.test(logText);
  const pass = capOk && hasHeader && noKeys;
  return {
    pass,
    details: pass
      ? '325 entries capped at 300 newest (#26..#325), == HIGHLIGHTS == formatted with 0 keys'
      : `len=${all.length} first=${all[0]?.label} last=${all[all.length - 1]?.label} hdr=${hasHeader} noKeys=${noKeys}`,
  };
}

// === WC-L3-102: FIGHT SHOT IS SIDE-ON, LOOKS AT MIDPOINT, SEES BOTH BOT & ZOMBIE ===
export function checkL3FightCamSeesBoth(options = {}) {
  const config = options.config || null;
  const fc = createFightCam(config);
  const bot = createBotBody({ id: 'bot1', x: 50, z: 50, facing: Math.PI * 0.5, config });
  const zmb = createZombieBody({ id: 'z1', x: 53, z: 50, state: 'ATTACK', config });
  zmb.targetId = 'bot1';

  const res = fc.step(0.033, { nowMs: 1000, bot, zombies: [zmb], volumes: [], buildings: [], tileSizeM: 2, preferredSide: 1 });
  if (!res) return { pass: false, details: 'fightCam returned null' };

  const midX = 51.5, midY = 0.95, midZ = 50.0;
  const lookOk = Math.hypot(res.lookAt.x - midX, res.lookAt.y - midY, res.lookAt.z - midZ) < 0.05;
  const ox = res.pos.x - midX, oz = res.pos.z - midZ, oLen = Math.hypot(ox, oz);
  const dotLine = oLen > 0.1 ? Math.abs(ox / oLen) : 1;
  const sideOnOk = dotLine < 0.05 && oLen >= 4.7 && oLen <= 11.3;

  const fx = res.lookAt.x - res.pos.x, fy = res.lookAt.y - res.pos.y, fz = res.lookAt.z - res.pos.z;
  const fLen = Math.hypot(fx, fy, fz) || 1;
  const angleTo = (pt) => {
    const vx = pt.x - res.pos.x, vy = pt.y - res.pos.y, vz = pt.z - res.pos.z;
    const vLen = Math.hypot(vx, vy, vz) || 1;
    const c = Math.max(-1, Math.min(1, (fx * vx + fy * vy + fz * vz) / (fLen * vLen)));
    return (Math.acos(c) * 180) / Math.PI;
  };
  const angBot = angleTo({ x: bot.x, y: 0.95, z: bot.z });
  const angZ = angleTo({ x: zmb.x, y: 0.95, z: zmb.z });
  const halfFov = Number(config?.camera?.follow?.fov ?? 60) * 0.5;
  const bothInCone = angBot < halfFov && angZ < halfFov;

  const pass = lookOk && sideOnOk && bothInCone;
  return {
    pass,
    details: pass
      ? `side-on dist=${oLen.toFixed(2)}m, midpoint OK, bot=${angBot.toFixed(1)}° z=${angZ.toFixed(1)}° < ${halfFov}°`
      : `look=${lookOk} side=${sideOnOk}(dot=${dotLine.toFixed(2)},d=${oLen.toFixed(2)}) cone=${angBot.toFixed(1)}/${angZ.toFixed(1)}`,
  };
}

// === WC-L3-103: FIGHT HEIGHTS ROTATE 0.7/1.3/2.4, CONSTANT IN FIGHT, INDOOR DOLLHOUSE + LOCKED YAW ===
export function checkL3FightCamHeightsAndIndoor(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, config } = sb;

  const fc = createFightCam(config);
  const bot = createBotBody({ id: 'bot1', x: 50, z: 50, config });
  const zmb = createZombieBody({ id: 'z1', x: 53, z: 50, state: 'ATTACK', config });
  zmb.targetId = 'bot1';

  const heightsSeen = [];
  let maxDriftInFight = 0, nowMs = 1000;
  for (let f = 0; f < 3; f += 1) {
    zmb.dead = false; zmb.hp = 100;
    const r0 = fc.step(0.033, { nowMs, bot, zombies: [zmb], volumes: [], buildings: [], tileSizeM: 2, preferredSide: 1 });
    heightsSeen.push(Number(r0.pos.y.toFixed(2)));
    for (let i = 0; i < 12; i += 1) {
      nowMs += 33;
      const ri = fc.step(0.033, { nowMs, bot, zombies: [zmb], volumes: [], buildings: [], tileSizeM: 2 });
      maxDriftInFight = Math.max(maxDriftInFight, Math.abs(ri.pos.y - r0.pos.y));
    }
    zmb.dead = true; zmb.hp = 0; nowMs += 2500;
    fc.step(0.033, { nowMs, bot, zombies: [zmb], volumes: [], buildings: [], tileSizeM: 2 });
    nowMs += 100;
  }

  const cycleOk = Math.abs(heightsSeen[0] - 0.7) < 0.02 && Math.abs(heightsSeen[1] - 1.3) < 0.02 &&
    Math.abs(heightsSeen[2] - 2.4) < 0.02 && maxDriftInFight < 0.01;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const buildings = world.objectsWith(TAGS.BUILDING);
  const tileSizeM = world.getMapInfo().tileSizeM;
  const volumes = world.getRuleVolumes();
  const fp = home.footprint;
  const cx = fp ? (fp.tx + fp.w * 0.5) * tileSizeM : home.pose.x;
  const cz = fp ? (fp.tz + fp.d * 0.5) * tileSizeM : home.pose.z;
  const bIn = createBotBody({ id: 'bot2', x: cx - 1.0, z: cz, config });
  const zIn = createZombieBody({ id: 'z_in', x: cx + 1.0, z: cz, state: 'ATTACK', config });
  zIn.targetId = 'bot2';

  const rIn0 = fc.step(0.033, { nowMs, bot: bIn, zombies: [zIn], volumes, buildings, tileSizeM });
  let yawLocked = DIAGONAL_YAWS.some((y) => Math.abs(y - rIn0.yaw) < 1e-4);
  const indoorHeightOk = Boolean(rIn0.indoors && Math.abs(rIn0.pos.y - 5.8) < 0.25);
  for (let i = 0; i < 12; i += 1) {
    nowMs += 33; bIn.x += 0.05;
    const ri = fc.step(0.033, { nowMs, bot: bIn, zombies: [zIn], volumes, buildings, tileSizeM });
    if (ri.yaw !== rIn0.yaw) yawLocked = false;
  }

  const pass = cycleOk && indoorHeightOk && yawLocked;
  return {
    pass,
    details: pass
      ? `heights=[${heightsSeen.join(',')}], drift=${maxDriftInFight.toFixed(3)}m; indoor y=${rIn0.pos.y.toFixed(1)}m yaw=${Math.round((rIn0.yaw * 180) / Math.PI)}° locked`
      : `h=[${heightsSeen.join(',')}] drift=${maxDriftInFight.toFixed(3)} inH=${indoorHeightOk}(${rIn0?.pos?.y?.toFixed(2)}) yaw=${yawLocked}`,
  };
}

// === WC-L3-104: FIGHT CAM NEVER IN WALLS (SIDE SWITCH, RAY PULL, POST-SMOOTHING CLAMP) ===
export function checkL3FightCamNeverInWalls(options = {}) {
  const config = options.config || null;
  const bot = createBotBody({ id: 'bot1', x: 50, z: 50, config });
  const zmb = createZombieBody({ id: 'z1', x: 53, z: 50, state: 'ATTACK', config });
  zmb.targetId = 'bot1';

  const wallPlusZ = { id: 'w_plus', kind: 'building_wall', blocksCamera: true, minX: 40, maxX: 65, minY: 0, maxY: 4, minZ: 52, maxZ: 54 };
  const fcA = createFightCam(config);
  const resA = fcA.step(0.033, { nowMs: 1000, bot, zombies: [zmb], volumes: [wallPlusZ], buildings: [], tileSizeM: 2, preferredSide: 1 });
  const switchedClear = Boolean(resA && resA.side === -1 && resA.pos.z < 50 && findCollidingVolumes(resA.pos, [wallPlusZ], 0).length === 0);

  const wallMinusZ = { id: 'w_minus', kind: 'building_wall', blocksCamera: true, minX: 40, maxX: 65, minY: 0, maxY: 4, minZ: 46, maxZ: 48 };
  const roofBox = { id: 'r_top', kind: 'roof', blocksCamera: true, minX: 40, maxX: 65, minY: 3.0, maxY: 3.5, minZ: 46, maxZ: 54 };
  const tightVols = [wallPlusZ, wallMinusZ, roofBox];
  const fcB = createFightCam(config);
  let everInside = false, sawPull = false, nowMs = 1000;
  for (let i = 0; i < 20; i += 1) {
    bot.x = 50 + i * 0.25; zmb.x = 53 + i * 0.25; nowMs += 33;
    const rb = fcB.step(0.033, { nowMs, bot, zombies: [zmb], volumes: tightVols, buildings: [], tileSizeM: 2, preferredSide: 1 });
    if (rb.pulled) sawPull = true;
    if (findCollidingVolumes(rb.pos, tightVols, 0).length > 0) everInside = true;
  }

  const pass = switchedClear && sawPull && !everInside;
  return {
    pass,
    details: pass
      ? 'blocked side switched to clear side (-1); walled alley pulled forward & 0 wall/roof clips across 20 smoothed frames'
      : `sw=${switchedClear}(side=${resA?.side}) pull=${sawPull} clip=${everInside}`,
  };
}

export function runL3HighlightsChecks(results, runCheck, options) {
  results.push(runCheck('WC-L3-99', 'L3: highlight catalog logs kill & merges 3 kills in 5 game min to count 3', () => checkL3HighlightsKill(options)));
  results.push(runCheck('WC-L3-100', 'L3: highlight catalog logs nice loot (axe/pistol) & skips food/ammo/water', () => checkL3HighlightsNiceLoot(options)));
  results.push(runCheck('WC-L3-101', 'L3: highlight catalog cap 300 keeps newest & == HIGHLIGHTS == log has 0 keys', () => checkL3HighlightsLimitsAndLog(options)));
  results.push(runCheck('WC-L3-102', 'L3: fightCam places side-on, aims at midpoint & frames both bot and zombie', () => checkL3FightCamSeesBoth(options)));
  results.push(runCheck('WC-L3-103', 'L3: fightCam cycles heights 0.7/1.3/2.4 (locked per fight) & indoor dollhouse diagonal', () => checkL3FightCamHeightsAndIndoor(options)));
  results.push(runCheck('WC-L3-104', 'L3: fightCam avoids walls (clear side / ray pull) & 0 wall/roof clips after smoothing', () => checkL3FightCamNeverInWalls(options)));
}
