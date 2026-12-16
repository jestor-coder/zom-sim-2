// === WORLD_CHECK_L3_FIX4 ===
// Pure Layer 3 Fix 4 light startup checks (WC-L3-88..90), seed 1337, mocked AI ONLY.
// Zero multi-day headless runs, zero real network, zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { equipBest } from '../bots/equip.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { createAiController } from '../ai/aiController.js';
import { templateChatTurn1 } from '../ai/chatAi.js';
import { evaluateWeaponChoiceTrigger, recordFleeStart, trackFleeShelterTime } from '../bots/weaponChoice.js';
import { makeL3Sandbox, makeFakeKey, makeFakeClockAndTimers, makeMockResp } from './worldCheckL3Step2Heavy.js';

const mkSb = (opts) => makeL3Sandbox({ ...opts, seed: 1337 }, 0, true);
const parkOthers = (list, keep = 1) => {
  for (let i = keep; i < list.length; i += 1) { list[i].dead = true; list[i].hp = 0; list[i].clearPath(); }
};

// === WC-L3-88 (CHOP): KNOWN REACHABLE TREE ~20M BEATS UNSEARCHED HOUSE FURNITURE ===
export function checkL3Fix4WoodChopFirst(options = {}) {
  const sb = mkSb(options);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const list = bots.spawn(); parkOthers(list, 1);
  const bot = list[0];
  clock.setTime({ day: 1, hour: 10, minute: 0 }); clock.setSpeed(1);

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const furns = world.objectsWith(TAGS.LOOTABLE).filter(
    (o) => o.kind === 'furniture' && o.props?.buildingId && /(?:house|maple_house)/i.test(o.props.buildingId) && o.props?.locked !== true && o.interactionPoints?.search
  );
  const trees = world.objectsWith(TAGS.CHOPPABLE).filter((t) => t.props?.alive !== false && t.interactionPoints?.chop);
  if (!home || !furns.length || !trees.length) return { pass: false, details: 'missing home/furniture/trees' };

  let pickedPair = null;
  for (const f of furns) {
    const fIp = f.interactionPoints.search;
    const fPos = world.tileToWorldCenter(fIp.tx, fIp.tz);
    for (const tr of trees) {
      const tIp = tr.interactionPoints.chop;
      const tPos = world.tileToWorldCenter(tIp.tx, tIp.tz);
      const d = Math.hypot(tPos.x - fPos.x, tPos.z - fPos.z);
      if (d < 10 || d > 24) continue;
      const p = world.findPath(fIp, tIp);
      if (p && p.length > 0 && p.length <= 22) { pickedPair = { furn: f, fPos, tree: tr, dist: d }; break; }
    }
    if (pickedPair) break;
  }
  if (!pickedPair) {
    const f = furns[0]; const fIp = f.interactionPoints.search; const fPos = world.tileToWorldCenter(fIp.tx, fIp.tz);
    const tr = trees.find((t) => world.findPath(fIp, t.interactionPoints.chop));
    if (!tr) return { pass: false, details: 'no reachable tree from furniture' };
    pickedPair = { furn: f, fPos, tree: tr, dist: Math.hypot(tr.pose.x - fPos.x, tr.pose.z - fPos.z) };
  }

  const { furn, fPos, tree } = pickedPair;
  while (bot.hasItem('wood', 1)) bot.removeItem('wood', 1);
  bot.addItem('fire_axe', 1); equipBest(bot, config);
  bot.hp = 100; bot.hunger = 95; bot.thirst = 95; bot.energy = 95; bot.fear = 0;
  bot.x = fPos.x; bot.z = fPos.z; bot.clearPath(); bot.memory.clear();
  bot.memory.seed({ id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'swept', swept: true, seenAt: 0 });
  bot.memory.seed({ id: furn.id, kind: 'cupboard', x: furn.pose.x, z: furn.pose.z, state: 'has_loot', buildingId: furn.props.buildingId, lootable: true, seenAt: 0 });
  bot.memory.seed({ id: tree.id, kind: 'tree', x: tree.pose.x, z: tree.pose.z, state: 'intact', seenAt: 0 });

  const brain = bots.getBotBrain('bot1');
  brain.setAiProjectPlan(['collectWood'], 1, 'chop trees first');
  let choppedAtTick = -1;
  let searchedFurnBeforeChop = false;
  for (let i = 0; i < 400; i += 1) { // up to 2 game hours @ 1x (18 game s/tick)
    clock.advance(0.05);
    bots.update(0.05, []);
    const entries = bots.botLog.getBotEntries('bot1', 40);
    if (choppedAtTick < 0 && entries.some((e) => e.action === 'searchContainer' && e.target === furn.id)) searchedFurnBeforeChop = true;
    if (entries.some((e) => e.action === 'chopTree' && e.ok) && bot.countItem('wood') >= 2) { choppedAtTick = i; break; }
  }
  const pass = choppedAtTick >= 0 && bot.countItem('wood') >= 2 && !searchedFurnBeforeChop;
  return {
    pass,
    details: pass
      ? `chopped ${tree.id} (${pickedPair.dist.toFixed(1)}m), wood=${bot.countItem('wood')}, furn ${furn.id} not searched first`
      : `chopTick=${choppedAtTick} wood=${bot.countItem('wood')} searchedFurn=${searchedFurnBeforeChop}`,
  };
}

// === WC-L3-89 (NEED SHOUTS CRITICAL ONLY): THIRST/HUNGER 30 -> NONE; 8 -> ONE + COOLDOWN ===
export function checkL3Fix4CriticalNeedShouts(options = {}) {
  const sb = mkSb(options);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { bots, clock, rng, config } = sb;

  const list = bots.spawn(); parkOthers(list, 2);
  const b1 = list[0]; const b2 = list[1];
  b1.hunger = 90; b1.thirst = 90; b2.hunger = 90; b2.thirst = 90;
  while (b1.hasItem('water_bottle', 1)) b1.removeItem('water_bottle', 1);
  while (b1.hasItem('food', 1)) b1.removeItem('food', 1);
  b2.addItem('water_bottle', 2); b2.addItem('food', 2);

  const social = bots.getSocialSystem();
  const { shouts, talk } = social.getSubsystems();
  const bubbles = [];
  const onBubble = (rec) => bubbles.push(rec);
  const onChatLine = (rec) => talk.addChatLine(rec);
  const poll = (bot, tSec) => shouts.pollBotShouts([bot], { gameTimeSec: tSec, timeInfo: clock.getTime(), rng, onChatLine, onBubble });

  // Baseline init
  poll(b1, 1000);
  poll(b2, 1000);

  // Thirst 30 -> 0 shouts, 0 radio lines, 0 bubbles, and AI-off templateChatTurn1 does NOT ask for water
  b1.thirst = 30;
  const th30Res = poll(b1, 1060);
  const th30Tpl = templateChatTurn1(b1, b2, { config, rng });
  const th30Ok = th30Res.length === 0 && talk.getChatLog().length === 0 && bubbles.length === 0 && th30Tpl.ask === null;

  // Thirst 8 -> 1 shout + 1 radio line + 1 bubble; repeat inside 30m cooldown -> 0
  b1.thirst = 8;
  const th8Res = poll(b1, 1120);
  const th8Tpl = templateChatTurn1(b1, b2, { config, rng });
  const th8Ok = th8Res.length === 1 && talk.getChatLog().length === 1 && bubbles.length === 1 && th8Tpl.ask?.item === 'water_bottle';
  b1.thirst = 20; poll(b1, 1200);
  b1.thirst = 8;
  const thCdRes = poll(b1, 1500);
  const thCdOk = thCdRes.length === 0 && talk.getChatLog().length === 1 && bubbles.length === 1;

  // Hunger 30 -> 0; Hunger 8 -> 1 + cooldown holds (on b2 so no bubble guard overlap)
  b2.hunger = 30;
  const hu30Res = poll(b2, 1600);
  const hu30Ok = hu30Res.length === 0 && talk.getChatLog().length === 1 && bubbles.length === 1;
  b2.hunger = 8;
  const hu8Res = poll(b2, 1660);
  const hu8Ok = hu8Res.length === 1 && talk.getChatLog().length === 2 && bubbles.length === 2;
  b2.hunger = 20; poll(b2, 1720);
  b2.hunger = 8;
  const huCdRes = poll(b2, 2000);
  const huCdOk = huCdRes.length === 0 && talk.getChatLog().length === 2 && bubbles.length === 2;

  const pass = th30Ok && th8Ok && thCdOk && hu30Ok && hu8Ok && huCdOk;
  return {
    pass,
    details: pass
      ? 'thirst/hunger 30->0 shouts/lines/bubbles; 8->1 each + 30m cooldown holds'
      : `th=${th30Ok}/${th8Ok}/${thCdOk} hu=${hu30Ok}/${hu8Ok}/${huCdOk}`,
  };
}

// === WC-L3-90 (WEAPON CHOICE): TRIGGER, FACT LINE, ARMY EXCLUDED, GET_WEAPON VS FLEE REPEAT, AI-OFF ===
export function checkL3Fix4WeaponChoice(options = {}) {
  const sb = mkSb(options);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const list = bots.spawn(); parkOthers(list, 1);
  const bot = list[0];
  const brain = bots.getBotBrain('bot1');
  const pol = world.getObject('police_station');
  const polDoor = pol?.props?.doorIds?.[0] ? world.getObject(pol.props.doorIds[0]) : null;
  if (!pol || !polDoor?.props?.outsideTile) return { pass: false, details: 'missing police_station door' };

  const outW = world.tileToWorldCenter(polDoor.props.outsideTile.tx, polDoor.props.outsideTile.tz);
  bot.x = outW.x; bot.z = outW.z; bot.clearPath();
  bot.hp = 100; bot.hunger = 90; bot.thirst = 90; bot.energy = 90; bot.fear = 0;
  while (bot.hasItem('bat', 1)) bot.removeItem('bat', 1);
  while (bot.hasItem('fire_axe', 1)) bot.removeItem('fire_axe', 1);
  bot.heldItem = null;
  clock.setTime({ day: 1, hour: 10, minute: 0 }); clock.setSpeed(1);

  const zChase = createZombieBody({ id: 'z_90', x: bot.x + 12, z: bot.z, state: 'CHASE', targetId: 'bot1', config });
  const zIdle = createZombieBody({ id: 'z_90w', x: bot.x + 12, z: bot.z, state: 'WANDER', targetId: null, config });

  // 1. Negative gates: 1 flee -> null; 2 flees + not chased -> null; 2 flees + armed -> null
  const st1 = brain.serialize();
  recordFleeStart(st1, 35000, config);
  const noOn1Flee = evaluateWeaponChoiceTrigger(bot, world, st1, config, { zombies: [zChase], nowSec: 36000 }) === null;

  recordFleeStart(st1, 35600, config);
  trackFleeShelterTime(st1, 36000, 14400, true, config);
  const noWhenNotChased = evaluateWeaponChoiceTrigger(bot, world, st1, config, { zombies: [zIdle], nowSec: 36000 }) === null;

  bot.addItem('bat', 1); equipBest(bot, config);
  const noWhenArmed = evaluateWeaponChoiceTrigger(bot, world, st1, config, { zombies: [zChase], nowSec: 36000 }) === null;
  bot.removeItem('bat', 1); equipBest(bot, config);

  // Army base must NEVER be returned as a likely weapon place even when standing right next to army_armoury (shelter fact stays honest)
  const army = world.getObject('army_armoury');
  let armyNeverOk = true;
  if (army?.pose) {
    const savedPos = { x: bot.x, z: bot.z };
    bot.x = army.pose.x; bot.z = army.pose.z;
    const trArmy = evaluateWeaponChoiceTrigger(bot, world, st1, config, { zombies: [zChase], nowSec: 36000 });
    const wpnField = trArmy ? (trArmy.fact.split('nearest likely weapon place:')[1] || '') : '';
    if (trArmy && (/army|armoury|barracks|watchtower/i.test(trArmy.placeId || '') || /army|armoury|barracks|watchtower/i.test(wpnField))) armyNeverOk = false;
    bot.x = savedPos.x; bot.z = savedPos.z;
  }

  // 2. Active case (unarmed + 2 flees + chased) -> mock AI picks flee -> no repeat <8h, repeats >=8h with last time
  // Stock food/water so mid-day need_low stays quiet and run Day 1 dawn plan first (also verifies dawn prompt has no weapon-choice fact)
  bot.addItem('food', 10); bot.addItem('water_bottle', 6);
  const fc = makeFakeClockAndTimers();
  const settings = { bots: { bot1: { enabled: true, provider: 'groq', model: 'qwen/qwen3.8-27b', apiKey: makeFakeKey('90') } } };
  const prompts = [];
  let replyPlan = ['localWeapon'];
  const mockFetch = (_u, init) => {
    const body = JSON.parse(String(init?.body || '{}'));
    prompts.push(String(body?.messages?.[1]?.content || ''));
    return makeMockResp({ content: JSON.stringify({ plan: replyPlan, note: 'decided' }), promptTokens: 80, completionTokens: 15 });
  };
  const ctrl = createAiController({ config, getSettings: () => settings, fetchImpl: mockFetch, nowMs: fc.nowMs, setTimer: fc.setTimer, clearTimer: fc.clearTimer });

  // Normal Day 1 dawn plan first (0 weapon-choice fact on dawn prompt)
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 28800, zombies: [] });
  const dawnClean = prompts.length === 1 && !prompts[0].includes('nearest likely weapon place:');

  // Seed 2 flees in window and fire #1 (at 36000): AI chooses flee (does not pick get_weapon)
  brain.restore({ ...brain.serialize(), weaponChoice: st1.weaponChoice, gameTimeSec: 36000 });
  fc.advance(30000);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 36000, zombies: [zChase] });
  const p1 = prompts[1] || '';
  const dangerLine1 = p1.split('\n').find((l) => l.startsWith('DANGER NOW:')) || '';
  const fact1Ok = dawnClean && prompts.length === 2 &&
    p1.includes('chased now: zombie') &&
    p1.includes('fleeing/hiding in shelters:') &&
    p1.includes('nearest shelter:') &&
    p1.includes('nearest likely weapon place: police_station') &&
    !/army|armoury/i.test(dangerLine1.split('nearest likely weapon place:')[1] || '');

  // Check before 8 game hours (36000 + 14400 = 50400, 4h later) -> NO repeat (0 new calls)
  fc.advance(30000);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 50400, zombies: [zChase] });
  const noEarlyRepeat = prompts.length === 2;

  // Check after 8 game hours (36000 + 28860 = 64860) -> repeats with "last time (8 h ago) you chose: flee", mock AI picks get_weapon
  replyPlan = ['get_weapon:police_station'];
  fc.advance(30000);
  ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 64860, zombies: [zChase] });
  const p2 = prompts[2] || '';
  const repeatOk = prompts.length === 3 && /last time \(\d+ h ago\) you chose: flee/.test(p2);

  // Bot travels into police_station and searches a container
  let searchedPolice = false;
  for (let i = 0; i < 200; i += 1) {
    clock.advance(0.05);
    bots.update(0.05, []);
    if (bots.botLog.getBotEntries('bot1', 40).some((e) => e.action === 'searchContainer' && e.ok && world.getObject(e.target)?.props?.buildingId === 'police_station')) {
      searchedPolice = true;
      break;
    }
  }

  // 3. AI off -> backup never targets police_station
  const sbOff = mkSb(options);
  const offBots = sbOff.bots.spawn(); parkOthers(offBots, 1);
  const bOff = offBots[0];
  bOff.x = outW.x; bOff.z = outW.z; bOff.clearPath();
  bOff.hp = 100; bOff.hunger = 90; bOff.thirst = 90; bOff.energy = 90; bOff.fear = 0;
  sbOff.clock.setTime({ day: 1, hour: 10, minute: 0 }); sbOff.clock.setSpeed(1);
  let backupTargetedPolice = false;
  for (let i = 0; i < 20; i += 1) {
    sbOff.clock.advance(0.05);
    sbOff.bots.update(0.05, []);
    if (sbOff.bots.getBotGoal('bot1')?.targetId === 'police_station') { backupTargetedPolice = true; break; }
  }
  const backupSafeOk = !backupTargetedPolice;

  const pass = noOn1Flee && noWhenNotChased && noWhenArmed && armyNeverOk && fact1Ok && noEarlyRepeat && repeatOk && searchedPolice && backupSafeOk;
  return {
    pass,
    details: pass
      ? 'gates OK, fact line + police allowed + army excluded, flee 8h repeat OK, get_weapon entered & searched police_station, AI-off backup safe'
      : `g=${noOn1Flee}/${noWhenNotChased}/${noWhenArmed} army=${armyNeverOk} f1=${fact1Ok} noRep=${noEarlyRepeat} rep=${repeatOk} srch=${searchedPolice} bak=${backupSafeOk}`,
  };
}

export function runL3Fix4Checks(results, runCheck, options) {
  results.push(runCheck('WC-L3-88', 'L3: Fix 4 collectWood chops known reachable tree (~20m) before searching house furniture', () => checkL3Fix4WoodChopFirst(options)));
  results.push(runCheck('WC-L3-89', 'L3: Fix 4 need shouts/lines/bubbles fire only at <= criticalAt (not 30) & hold cooldown', () => checkL3Fix4CriticalNeedShouts(options)));
  results.push(runCheck('WC-L3-90', 'L3: Fix 4 weapon choice (chased_unarmed fact, police/no-army, get_weapon travel+search, 8h flee repeat, AI-off safe)', () => checkL3Fix4WeaponChoice(options)));
}

