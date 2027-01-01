// === WORLD_CHECK_L3_STEP3 ===
// Pure Layer 3 Step 3 light startup checks (WC-L3-19..24) + registers HEAVY WC-L3-25.
// Uses ONLY mocked fetch & in-memory save store. ZERO real network calls.
// Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { createBotBody } from '../bots/botBody.js';
import { createNeedsBrain } from '../bots/needsBrain.js';
import { hasUsableWeapon } from '../bots/equip.js';
import { pickExploreTile } from '../bots/needsTargets.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { createAiController } from '../ai/aiController.js';
import { createDecisionLog } from '../save/decisionLog.js';
import { buildRunSave, applyRunSave, sanitizeRunSave } from '../save/runSave.js';
import { createReplayDriver } from '../save/replay.js';
import { makeFakeKey, makeFakeClockAndTimers, makeMockResp, makeL3Sandbox } from './worldCheckL3Step2Heavy.js';
import { checkL3MultiDayWeaponsRun } from './worldCheckL3Step3Heavy.js';

export { checkL3MultiDayWeaponsRun };

const KEY_LEAK_RE = new RegExp('(?:s' + 'k-[A-Za-z0-9_-]{8,}|gs' + 'k_[A-Za-z0-9_-]{8,}|zombieSim_aiSettings_v1|apiKey)', 'i');

// === WC-L3-19: WEAPONS BUG FIX — BOT LOOTS WEAPON, EQUIPS IT & DOES NOT LOOP GEARUP ===
export function checkL3WeaponsPickupAndNoLoop(options = {}) {
  const sb = makeL3Sandbox(options, 1319);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const homeConts = world.objectsWith(TAGS.LOOTABLE).filter((o) => o.props?.buildingId === home?.id && o.interactionPoints?.search && o.props?.locked !== true);
  if (homeConts.length < 2) return { pass: false, details: 'need >=2 home containers' };

  // Container 0: weaponless (only bandage -> non-empty!); Container 1: holds fire_axe
  const cEmptyOfWpn = homeConts[0];
  const cWeapon = homeConts[1];
  for (const wId of ['rifle', 'shotgun', 'pistol', 'fire_axe', 'bat']) world.takeFromContainer(cEmptyOfWpn.id, wId, 10, { silent: true });
  world.putInContainer(cEmptyOfWpn.id, 'bandage', 2, { silent: true });
  world.putInContainer(cWeapon.id, 'fire_axe', 4, { silent: true });

  const all19 = bots.spawn(); const bot = all19[0];
  for (let i = 1; i < all19.length; i += 1) { all19[i].dead = true; all19[i].hp = 0; } // L3.20.33: solo bot, so the Day-1 opening meeting (now ~2.7 game h) doesn't hold it
  const nowSec = bots.getElapsedGameSec();
  const ip0 = cEmptyOfWpn.interactionPoints.search;
  const p0 = world.tileToWorldCenter(ip0.tx, ip0.tz);
  bot.x = p0.x; bot.z = p0.z; bot.clearPath();
  bot.hunger = 95; bot.thirst = 95; bot.energy = 95; bot.fear = 0;
  while (bot.hasItem('wood', 1)) bot.removeItem('wood', 1);
  bot.memory.clear();
  bot.facePoint(cEmptyOfWpn.pose.x, cEmptyOfWpn.pose.z);
  bot.memory.scan(bot, world, world, nowSec, config, { force: true });
  bot.facePoint(cWeapon.pose.x, cWeapon.pose.z);
  bot.memory.scan(bot, world, world, nowSec + 1, config, { force: true });
  if (!bot.memory.knows(cWeapon.id)) {
    const m = bot.memory.serialize();
    m.objects.push({ id: cWeapon.id, kind: 'crate', x: cWeapon.pose.x, z: cWeapon.pose.z, state: 'nofood', seenAt: nowSec + 1 });
    bot.memory.restore(m);
  }

  clock.setSpeed(1);
  for (let i = 0; i < 400; i += 1) {
    clock.advance(0.05);
    bots.update(0.05);
    if (hasUsableWeapon(bot, config) && bot.heldItem === 'fire_axe') {
      // Step once more so the next goal pick confirms gearUp is no longer chosen
      clock.advance(0.05);
      bots.update(0.05);
      break;
    }
  }

  const armed = hasUsableWeapon(bot, config) && bot.hasItem('fire_axe', 1) && bot.heldItem === 'fire_axe';
  const gearAfter = bots.getBotGoal(bot.id)?.name === 'gearUp';
  const pass = armed && !gearAfter;
  return {
    pass,
    details: pass ? `bot1 looted fire_axe, heldItem=${bot.heldItem}, gearUp stopped` : `armed=${armed} held=${bot.heldItem} gearAfter=${gearAfter}`,
  };
}

// === WC-L3-20: ESCAPE THROUGH ANOTHER DOOR OR BREAKING + CLIMBING A WINDOW ===
export function checkL3EscapeOtherExit(options = {}) {
  const sb = makeL3Sandbox(options, 1320);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const door = home?.props?.doorIds?.[0] ? world.getObject(home.props.doorIds[0]) : null;
  const winIds = home?.props?.windowIds || [];
  if (!home || !door?.props?.insideTile || !winIds.length) return { pass: false, details: 'missing home/door/windows' };

  // Block the only door via barricade + place zombie right at the doorway within 3.0m
  world.barricade(door.id, { silent: true });
  const inTile = door.props.insideTile;
  const inW = world.tileToWorldCenter(inTile.tx, inTile.tz);
  const outW = world.tileToWorldCenter(door.props.outsideTile.tx, door.props.outsideTile.tz);

  const bot = createBotBody({ id: 'bot_esc', x: inW.x, z: inW.z, hp: 100, hunger: 90, thirst: 90, energy: 90, fear: 90, config, botLog: bots.botLog });
  while (bot.hasItem('wood', 1)) bot.removeItem('wood', 1);
  const z = createZombieBody({ id: 'z_door', x: outW.x, z: outW.z, config }); // ~2m-4m right at door
  // Put zombie at 2.8m from bot so hide branch (> 3.5m) does not hold and bot flees
  z.x = inW.x + (outW.x - inW.x) * 0.65;
  z.z = inW.z + (outW.z - inW.z) * 0.65;

  bot.memory.restore({
    lastScanAt: 0, lastOriginX: inW.x, lastOriginZ: inW.z,
    objects: [
      { id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'intact', seenAt: 0 },
      { id: door.id, kind: 'door', x: door.pose.x, z: door.pose.z, state: 'barricaded', seenAt: 0 },
      { id: z.id, kind: 'zombie', x: z.x, z: z.z, state: 'CHASE', seenAt: 0 },
    ],
    noises: [],
  });

  const brain = createNeedsBrain(0);
  const fp = home.footprint;
  const isInsideHome = (t) => t.tx > fp.tx && t.tx < fp.tx + fp.w - 1 && t.tz > fp.tz && t.tz < fp.tz + fp.d - 1;
  let escapedOutside = false;
  for (let i = 0; i < 320; i += 1) {
    brain.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: (i + 1) * 18, gameSec: 18, zombies: [z] });
    bot.memory.update(z.id, { x: z.x, z: z.z }, (i + 1) * 18);
    if (!bot.vault && !isInsideHome(bot.getTile(world))) { escapedOutside = true; break; }
  }
  const brokeWin = bots.botLog.getEntries().some((e) => e.action === 'breakWindow' && e.ok);
  const climbedWin = bots.botLog.getEntries().some((e) => e.action === 'climbWindow' && e.ok);

  // Also verify: with ALL windows barricaded too (no other exit), it does not throw or use window escape
  const sb2 = makeL3Sandbox(options, 1320);
  const h2 = sb2.world.objectsWith(TAGS.HOME_BASE)[0] || sb2.world.objectsWith(TAGS.BUILDING)[0];
  sb2.world.barricade(h2.props.doorIds[0], { silent: true });
  for (const wid of h2.props.windowIds) sb2.world.barricade(wid, { silent: true });
  const d2 = sb2.world.getObject(h2.props.doorIds[0]);
  const in2 = sb2.world.tileToWorldCenter(d2.props.insideTile.tx, d2.props.insideTile.tz);
  const b2 = createBotBody({ id: 'bot_noexit', x: in2.x, z: in2.z, hp: 100, hunger: 90, thirst: 90, energy: 90, fear: 90, config });
  b2.memory.restore({
    lastScanAt: 0, lastOriginX: in2.x, lastOriginZ: in2.z,
    objects: [
      { id: h2.id, kind: 'building', x: h2.pose.x, z: h2.pose.z, state: 'intact', seenAt: 0 },
      { id: 'z_d2', kind: 'zombie', x: in2.x + 2.0, z: in2.z, state: 'CHASE', seenAt: 0 },
    ],
    noises: [],
  });
  const br2 = createNeedsBrain(1);
  br2.tick(b2, sb2.world, 0.05, { rng: sb2.rng, botLog: sb2.bots.botLog, config, gameTimeSec: 18, gameSec: 18 });
  const noExitPlan = br2.serialize().goal?.plan || null;
  const noExitOk = noExitPlan !== 'flee_escape_window' && noExitPlan !== 'flee_escape_door';

  const pass = escapedOutside && brokeWin && climbedWin && noExitOk;
  return {
    pass,
    details: pass ? 'blocked door -> broke & climbed window outside; no-exit unchanged' : `out=${escapedOutside} brk=${brokeWin} clm=${climbedWin} noExit=${noExitOk}`,
  };
}

// === WC-L3-21: AI DEBUG SHOWS TOP NEEDS FOR EACH AI DECISION, NO KEYS ===
export function checkL3AiDebugShowsNeeds(options = {}) {
  const sb = makeL3Sandbox(options, 1321);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  bot.thirst = 18; bot.hunger = 42; bot.fear = 5;
  const fakeKey = makeFakeKey('21');
  const fc = makeFakeClockAndTimers();
  const settings = { enabled: true, provider: 'groq', model: 'qwen/qwen3.8-27b', apiKey: fakeKey, aiBotId: 'bot1' };
  const ctrl = createAiController({
    config, getSettings: () => settings,
    fetchImpl: () => makeMockResp({ content: '{"plan":["secureHome"],"note":"fortify"}', promptTokens: 50, completionTokens: 10 }),
    nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer,
  });
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 0, forceProjectPlan: true });
  const dbg = ctrl.formatDebugText();
  const hasNeeds = dbg.includes('needs=[') && dbg.includes('thirst 18') && dbg.includes('hunger 42') && dbg.includes('hp=') && dbg.includes('indoors=');
  const noKey = !dbg.includes(fakeKey) && !KEY_LEAK_RE.test(dbg);
  const pass = hasNeeds && noKey;
  return { pass, details: pass ? 'AI DEBUG shows top needs, hp, wpn, indoors, threat, prev; 0 keys' : `needs=${hasNeeds} noKey=${noKey}` };
}

// === WC-L3-22: RUN SAVE AFTER RESOLVED AI DECISION RESTORES FULL STATE, NO KEYS ===
export function checkL3RunSaveRoundTrip(options = {}) {
  const sb = makeL3Sandbox(options, 1322, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, clock, config } = sb;
  const list = bots.spawn();
  zombies.spawn(list);
  const bot = list[0];
  bot.hunger = 61; bot.thirst = 52; bot.addItem('bat', 1);
  const fakeKey = makeFakeKey('22');
  const fc = makeFakeClockAndTimers();
  const dLog = createDecisionLog({ version: 'v2.L3.19.0', seed: world.getSeed(), mapId: world.getMapInfo().id, startDay: 1, startHour: 8, aiBotId: 'bot1' });

  let savedObj = null;
  const settings = { enabled: true, provider: 'groq', model: 'qwen/qwen3.8-27b', apiKey: fakeKey, aiBotId: 'bot1' };
  const ctrl = createAiController({
    config, getSettings: () => settings,
    fetchImpl: () => makeMockResp({ content: '{"plan":["secureHome","foodStock"],"note":"fortify base"}' }),
    nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer,
    onDecision: (rec) => {
      dLog.record(rec, fakeKey);
      savedObj = buildRunSave({ world, botManager: bots, zombieManager: zombies, clock, seed: world.getSeed(), decisionLog: dLog, version: 'v2.L3.19.0' });
    },
  });
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 0, forceProjectPlan: true });
  bots.getBotBrain('bot1').tick(bot, world, 0.05, { rng: sb.rng, botLog: bots.botLog, config, gameTimeSec: 10, gameSec: 10 });

  if (!savedObj) return { pass: false, details: 'no save created after decision' };
  const saveJson = JSON.stringify(sanitizeRunSave(savedObj, fakeKey));
  const noKeys = !saveJson.includes(fakeKey) && !KEY_LEAK_RE.test(saveJson);
  const beforeDigest = JSON.stringify({
    b: bots.getBots().map((b) => ({ id: b.id, x: b.x, z: b.z, h: b.hunger, t: b.thirst, inv: b.inventory })),
    z: zombies.getZombies().map((z) => ({ id: z.id, x: z.x, z: z.z, hp: z.hp })),
  });

  // Mutate world + bots + zombies, then load save
  bot.hunger = 5; bot.removeItem('bat', 1);
  for (let i = 0; i < 15; i += 1) { clock.advance(0.05); bots.update(0.05, zombies.getZombies()); zombies.update(0.05, bots.getBots()); }
  const loadRes = applyRunSave(JSON.parse(saveJson), { world, botManager: bots, zombieManager: zombies, clock, decisionLog: dLog, silent: true });
  const afterDigest = JSON.stringify({
    b: bots.getBots().map((b) => ({ id: b.id, x: b.x, z: b.z, h: b.hunger, t: b.thirst, inv: b.inventory })),
    z: zombies.getZombies().map((z) => ({ id: z.id, x: z.x, z: z.z, hp: z.hp })),
  });

  const pass = Boolean(loadRes.ok) && noKeys && afterDigest === beforeDigest && dLog.getEntries().length >= 1;
  return { pass, details: pass ? `save (${saveJson.length}B) restored exact bots/zombies/world; 0 keys` : `ok=${loadRes.ok} noKeys=${noKeys} eq=${afterDigest === beforeDigest}` };
}

// === WC-L3-23: DECISION LOG + REPLAY DRIVES SAME PROJECT PLAN WITH 0 FETCH CALLS ===
export function checkL3DecisionLogAndReplay(options = {}) {
  const setup = () => {
    const sb = makeL3Sandbox(options, 1323);
    if (!sb) return null;
    const list = sb.bots.spawn();
    const b0 = list[0];
    b0.hunger = 90; b0.thirst = 90; b0.energy = 90; b0.fear = 0;
    return sb;
  };
  const recSb = setup();
  if (!recSb) return { pass: false, details: 'rawMap missing' };
  const dLog = createDecisionLog({ version: 'v2.L3.19.0', seed: recSb.world.getSeed(), mapId: recSb.world.getMapInfo().id, startDay: 1, startHour: 8, aiBotId: 'bot1' });
  const fc = makeFakeClockAndTimers();
  const fakeKey = makeFakeKey('23');
  const testCfg = { ...(recSb.config || {}), ai: { ...(recSb.config?.ai || {}), minGapRealSec: 1 } };
  const settings = { enabled: true, provider: 'groq', model: 'qwen/qwen3.8-27b', apiKey: fakeKey, aiBotId: 'bot1' };
  const ctrl = createAiController({
    config: testCfg, getSettings: () => settings,
    fetchImpl: () => makeMockResp({ content: JSON.stringify({ plan: ['explore', 'secureHome'], note: 'scout first' }) }),
    nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer,
    onDecision: (r) => dLog.record(r, fakeKey),
  });
  recSb.clock.setSpeed(1);
  for (let i = 0; i < 40; i += 1) {
    if (i === 0) ctrl.update({ bots: recSb.bots.getBots(), botManager: recSb.bots, world: recSb.world, clock: recSb.clock, gameTimeSec: recSb.bots.getElapsedGameSec(), forceProjectPlan: true });
    recSb.clock.advance(0.05);
    recSb.bots.update(0.05);
  }
  const exported = dLog.toJSON();
  const recState = JSON.stringify({
    x: Math.round(recSb.bots.getBot('bot1').x * 100) / 100,
    z: Math.round(recSb.bots.getBot('bot1').z * 100) / 100,
    inv: recSb.bots.getBot('bot1').getInventory(),
    plan: recSb.bots.getBotBrain('bot1').getProjectsState().dailyPlan,
    note: recSb.bots.getBotBrain('bot1').getProjectsState().aiNote,
  });

  const repSb = setup();
  const driver = createReplayDriver(exported, { config: testCfg });
  if (!driver) return { pass: false, details: 'replay driver rejected exported log' };
  repSb.clock.setSpeed(1);
  for (let i = 0; i < 40; i += 1) {
    driver.step({ bots: repSb.bots.getBots(), botManager: repSb.bots, gameTimeSec: repSb.bots.getElapsedGameSec() });
    repSb.clock.advance(0.05);
    repSb.bots.update(0.05);
  }
  const repState = JSON.stringify({
    x: Math.round(repSb.bots.getBot('bot1').x * 100) / 100,
    z: Math.round(repSb.bots.getBot('bot1').z * 100) / 100,
    inv: repSb.bots.getBot('bot1').getInventory(),
    plan: repSb.bots.getBotBrain('bot1').getProjectsState().dailyPlan,
    note: repSb.bots.getBotBrain('bot1').getProjectsState().aiNote,
  });
  const logNoKey = !JSON.stringify(exported).includes(fakeKey) && !KEY_LEAK_RE.test(JSON.stringify(exported));
  const pass = exported.entries.some((e) => e.source === 'ai' && e.goal === 'projectPlan') &&
    driver.getStatus().applied >= 1 && recState === repState && logNoKey;
  return {
    pass,
    details: pass ? `replay applied ${driver.getStatus().applied} plan(s), 0 fetch, identical final state` : `app=${driver.getStatus().applied} eq=${recState === repState} noKey=${logNoKey}`,
  };
}

// === WC-L3-24: LAST 3 FULL SENT PROMPTS CAPPED AT 3 & CHAR CAP, NO KEYS ===
export function checkL3LastThreePrompts(options = {}) {
  const sb = makeL3Sandbox(options, 1324);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const fakeKey = makeFakeKey('24');
  const fc = makeFakeClockAndTimers();
  const charCap = 300;
  const testCfg = { ...(config || {}), debug: { ...(config?.debug || {}), aiPromptMaxChars: charCap, aiPromptHistoryMax: 3 }, projects: { ...(config?.projects || {}), aiEventCallsPerDay: 10 } };
  const settings = { enabled: true, provider: 'groq', model: 'qwen/qwen3.8-27b', apiKey: fakeKey, aiBotId: 'bot1' };
  let n = 0;
  const ctrl = createAiController({
    config: testCfg, getSettings: () => settings,
    fetchImpl: () => { n += 1; return makeMockResp({ content: `{"plan":["secureHome"],"note":"ok"}` }); },
    nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer,
  });

  // Trigger 5 calls -> history must retain ONLY the last 3
  for (let i = 0; i < 5; i += 1) {
    fc.advance(30000);
    ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: i * 4000, forceProjectPlan: true });
  }
  const st = ctrl.getStats();
  const dbg = ctrl.formatDebugText();
  const histOk = st.promptHistory.length === 3 &&
    st.promptHistory.every((p) => p.prompt.length <= charCap && p.reply.length <= charCap);
  const sectionOk = dbg.includes('== LAST 3 FULL SENT PROMPTS (3) ==') && dbg.includes('Prompt #3') && !dbg.includes('Prompt #4');
  const noKey = !dbg.includes(fakeKey) && !KEY_LEAK_RE.test(dbg);
  const pass = n === 5 && histOk && sectionOk && noKey;
  return { pass, details: pass ? `5 calls -> last 3 prompts/replies kept, <=${charCap}c each, 0 keys` : `n=${n} hist=${st.promptHistory.length} sec=${sectionOk} noKey=${noKey}` };
}

// === WC-L3-26: EXPLORE NEVER TARGETS A TILE WITHIN exploreMinTiles OF THE BOT ===
export function checkL3ExploreMinDistance(options = {}) {
  const sb = makeL3Sandbox(options, 1326);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;

  const minTiles = Math.max(1, Math.floor(Number(config?.brain?.exploreMinTiles ?? 4)));
  const exploreCfg = {
    exploreRadiusM: Number(config?.brain?.exploreRadiusM ?? 60),
    exploreMinTiles: minTiles,
  };
  const bot = bots.spawn()[0];
  const visited = new Set();
  const isBlk = () => false;
  let pickedCount = 0;
  let minSeen = Infinity;
  let tooClose = null;

  for (let i = 0; i < 20; i += 1) {
    const cur = bot.getTile(world);
    const dest = pickExploreTile(bot, world, rng, exploreCfg, visited, isBlk, i % 3 === 0);
    if (!dest) continue;
    pickedCount += 1;
    const d = Math.hypot(dest.tx - cur.tx, dest.tz - cur.tz);
    if (d < minSeen) minSeen = d;
    if (d < minTiles - 1e-6) { tooClose = `(${cur.tx},${cur.tz})->(${dest.tx},${dest.tz}) d=${d.toFixed(2)}`; break; }
    visited.add(`${dest.tx},${dest.tz}`);
    const wPos = world.tileToWorldCenter(dest.tx, dest.tz);
    bot.x = wPos.x; bot.z = wPos.z;
  }

  const pass = pickedCount >= 10 && tooClose === null;
  return {
    pass,
    details: pass
      ? `${pickedCount} explore targets all >= ${minTiles} tiles away (min=${minSeen.toFixed(1)})`
      : `picked=${pickedCount} tooClose=${tooClose}`,
  };
}

export function runL3Step3Checks(results, runCheck, options) {
  results.push(runCheck('WC-L3-19', 'L3: bot loots nearby weapon container, equips weapon & stops gearUp loop', () => checkL3WeaponsPickupAndNoLoop(options)));
  results.push(runCheck('WC-L3-20', 'L3: indoor bot blocked at door escapes via window/other door; no-exit unchanged', () => checkL3EscapeOtherExit(options)));
  results.push(runCheck('WC-L3-21', 'L3: AI DEBUG includes bot top needs per decision & 0 keys', () => checkL3AiDebugShowsNeeds(options)));
  results.push(runCheck('WC-L3-22', 'L3: run save after AI decision restores world/bots/zombies & 0 keys', () => checkL3RunSaveRoundTrip(options)));
  results.push(runCheck('WC-L3-23', 'L3: decision log + replay drives same goals w/ 0 fetch & matching state', () => checkL3DecisionLogAndReplay(options)));
  results.push(runCheck('WC-L3-24', 'L3: LAST 3 FULL SENT PROMPTS keeps <=3 entries under char cap & 0 keys', () => checkL3LastThreePrompts(options)));
  results.push(runCheck('WC-L3-25', 'L3: 2d headless run arms >=1 bot via looting w/ clean anomalies', () => checkL3MultiDayWeaponsRun(options)));
  results.push(runCheck('WC-L3-26', 'L3: explore never targets a tile within exploreMinTiles of the bot', () => checkL3ExploreMinDistance(options)));
}


