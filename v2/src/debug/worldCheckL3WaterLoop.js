// === WORLD_CHECK_L3_WATER_LOOP ===
// Light World Check tests for v2.L3.20.46 (WC-L3-200..205):
// - WC-L3-200: bot2's case — spot lock on home container/sink + AI go_outside_need:<other place> -> engine targets AI's place & resets stale needCommit
// - WC-L3-201: Flee / need_commit break releases need spot lock in AI mode only (AI-off keeps lock unchanged)
// - WC-L3-202: AI go_outside_need names outdoor water (well/pond/filter) or unsearched building door/entry
// - WC-L3-203: need_commit timeout clears state.goal, releases spot lock & avoids timed-out target in AI mode (AI-off unchanged)
// - WC-L3-204: Tactical prompt KNOWN WATER: facts-only line (distances + fled/avoided), 0 forbidden words & under length/word limits
// - WC-L3-205: collectWood:house_8 accepted in AI plan validation & thirst-0 T2 drinkWater walk runs in AI mode only
// Works with mock AI and AI off (zero live API calls). Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { avoid, isAvoided } from '../bots/avoidList.js';
import { getNeedSpotLock, noteNeedSpotStart, lockedNeedSpotGoal } from '../bots/goalCommit.js';
import { startNeedCommit, updateNeedCommit } from '../bots/needCommit.js';
import { findAiNamedNeedSource, detectTacticalTrigger } from '../bots/aiDecision.js';
import { validateProjectPlanReply } from '../ai/goals.js';
import { buildTacticalPrompt } from '../ai/prompt.js';
import { makeL3Sandbox } from './worldCheckL3Step2Heavy.js';
import { BANNED_PROMPT_RE } from './mockAiHelper.js';

const FORBIDDEN_PROMPT_RE = /\b(?:you should|should|must|urgent|critical|dangerous|important|hurry)\b/i;

function pickHomeAndOtherPlace(world, excludeBldgId = null) {
  const home = (world?.objectsWith?.(TAGS.HOME_BASE) || [])[0] || null;
  const homeWater = (world?.objectsWith?.(TAGS.WATER_SOURCE) || []).find((o) => o && o.props?.buildingId === home?.id)
    || (world?.objectsWith?.(TAGS.WATER_SOURCE) || [])[0]
    || null;
  const bldgs = (world?.objectsWith?.(TAGS.BUILDING) || []).filter((b) =>
    b && b.id && b.id !== home?.id && b.id !== excludeBldgId && !b.tags?.includes(TAGS.HOME_BASE) &&
    b.props?.locked !== true && !/army/i.test(b.id) && (b.props?.doors || []).some((d) => d && !d.locked && d.insideTile)
  );
  const otherBldg = bldgs.find((b) => b.id === 'cafe') || bldgs.find((b) => b.id === 'grocery') || bldgs[0] || null;
  return { home, homeWater, otherBldg };
}

// === WC-L3-200: AI GO_OUTSIDE_NEED OVERRIDES HOME SPOT LOCK & STALE NEED_COMMIT (BOT2 CASE) ===
export function checkL3AiNeedBeatsSpotLock(options = {}) {
  const sb = makeL3Sandbox(options, 1500);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const bot = list[1] || list[0];
  const brain = bots.getBotBrain(bot.id);
  const { homeWater } = pickHomeAndOtherPlace(world);
  if (!homeWater) return { pass: false, details: 'missing homeWater' };

  clock.setTime({ day: 2, hour: 4, minute: 10 });
  bot.hp = 65; bot.hunger = 60; bot.thirst = 0; bot.energy = 80;
  while (bot.hasItem('water_bottle', 1)) bot.removeItem('water_bottle', 1);
  bot.memory.seed({ id: homeWater.id, kind: 'water_source', x: homeWater.pose.x, z: homeWater.pose.z, buildingId: homeWater.props?.buildingId || null, state: 'intact', seenAt: 100 });
  brain.setAiProjectPlan(['waterStock'], 2, 'get water', { world, body: bot, config });

  // Step 1: tick once so the engine naturally locks drinkWater + needCommit onto the home/nearest water spot
  brain.tick(bot, world, 0.05, { config, gameTimeSec: 100800, gameSec: 5, zombies: [] });
  const beforeGoal = brain.getGoal();
  const beforeSnap = brain.serialize();
  const oldTargetId = beforeGoal?.targetId || beforeSnap.needSpotLocks?.drinkWater?.targetId || null;
  const oldBldgId = oldTargetId ? (world.getObject(oldTargetId)?.props?.buildingId || oldTargetId) : null;
  const { otherBldg } = pickHomeAndOtherPlace(world, oldBldgId);
  if (!oldTargetId || !otherBldg) return { pass: false, details: `setup failed old=${oldTargetId} other=${otherBldg?.id}` };
  bot.memory.seed({ id: otherBldg.id, kind: 'building', x: otherBldg.pose.x, z: otherBldg.pose.z, state: 'unvisited', seenAt: 0, swept: false, localKnowledge: true });

  // Step 2: AI replies go_outside_need targeting the other building (cafe/grocery)
  brain.applyAiTacticalDecision(bot, { action: 'go_outside_need', target: otherBldg.id, note: 'drink elsewhere', triggerKind: 'critical_need' }, 100805, config, world);
  brain.tick(bot, world, 0.05, { config, gameTimeSec: 100810, gameSec: 5, zombies: [] });

  const g = brain.getGoal();
  const after = brain.serialize();
  const targetObj = g?.targetId ? world.getObject(g.targetId) : null;
  const hadOldLock = Boolean(beforeSnap.needSpotLocks?.drinkWater?.targetId === oldTargetId);
  const targetsAiPlace = Boolean(g && g.name === 'drinkWater' && g.targetId !== oldTargetId && (g.targetId === otherBldg.id || targetObj?.props?.buildingId === otherBldg.id));
  const lockMoved = Boolean(after.needSpotLocks?.drinkWater && after.needSpotLocks.drinkWater.targetId !== oldTargetId);
  const ncFresh = Boolean(!after.needCommit?.active || after.needCommit.active.targetId !== oldTargetId);

  const pass = hadOldLock && targetsAiPlace && lockMoved && ncFresh;
  return { pass, details: `old=${oldTargetId} goal=${g?.name}:${g?.targetId} aiPlace=${otherBldg.id} lockMoved=${lockMoved} ncFresh=${ncFresh}` };
}

// === WC-L3-201: FLEE & NEED_COMMIT BREAK RELEASE LOCK IN AI MODE ONLY (AI-OFF UNCHANGED) ===
export function checkL3FleeReleasesLockAiOnly(options = {}) {
  const sb = makeL3Sandbox(options, 1501);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const botAi = list[0];
  const botOff = list[1] || list[0];
  const { homeWater, otherBldg } = pickHomeAndOtherPlace(world);
  if (!homeWater || !otherBldg) return { pass: false, details: 'missing homeWater or otherBldg' };
  const hwIp = world.interactionPoint(homeWater.id, 'use') || world.interactionPoint(homeWater.id, 'access');
  const otherIp = otherBldg.props?.doors?.find((d) => d && !d.locked && d.insideTile)?.insideTile;
  if (!hwIp || !otherIp) return { pass: false, details: 'missing ips' };

  clock.setTime({ day: 2, hour: 5, minute: 0 });
  for (const b of [botAi, botOff]) {
    b.hp = 70; b.hunger = 80; b.thirst = 0; b.energy = 80;
    while (b.hasItem('water_bottle', 1)) b.removeItem('water_bottle', 1);
    b.memory.seed({ id: homeWater.id, kind: 'water_source', x: homeWater.pose.x, z: homeWater.pose.z, buildingId: homeWater.props?.buildingId || null, state: 'intact', seenAt: 100 });
  }

  const makeLockedState = (planSource, bot) => {
    const st = { gameTimeSec: 104400, projects: { planSource }, avoidList: { entries: {}, failCounts: {} }, needCommit: { active: null, blocked: {} } };
    const g = { tier: 2, name: 'drinkWater', score: 96, need: 'thirst', needVal: 0, targetId: homeWater.id, buildingId: homeWater.props?.buildingId || null, ip: { tx: hwIp.tx, tz: hwIp.tz }, plan: 'drink_source' };
    st.goal = g;
    st.step = 'moving';
    noteNeedSpotStart(st, g);
    startNeedCommit(st, bot, g, world, null, config);
    return st;
  };

  // 1. need_commit break:attack_range releases spot lock in AI mode, keeps it in AI-off
  const zAi = createZombieBody({ id: 'z_wc201a', x: botAi.x + 1.0, z: botAi.z, state: 'ATTACK', targetId: botAi.id, config });
  const zOff = createZombieBody({ id: 'z_wc201b', x: botOff.x + 1.0, z: botOff.z, state: 'ATTACK', targetId: botOff.id, config });
  const stAi = makeLockedState('ai', botAi);
  const stOff = makeLockedState('fallback', botOff);
  const resAi = updateNeedCommit(stAi, botAi, world, botAi.getTile(world), { nowSec: 104410, stepGameSec: 10, prevHp: 70, zombies: [zAi] }, config);
  const resOff = updateNeedCommit(stOff, botOff, world, botOff.getTile(world), { nowSec: 104410, stepGameSec: 10, prevHp: 70, zombies: [zOff] }, config);
  const breakUnlockedAi = resAi.broke && !getNeedSpotLock(stAi, 'drinkWater');
  const breakKeptOff = resOff.broke && Boolean(getNeedSpotLock(stOff, 'drinkWater'));

  // 2. lockedNeedSpotGoal skips an avoided spot in AI mode, keeps it in AI-off
  const altPick = { tier: 2, name: 'drinkWater', score: 96, need: 'thirst', needVal: 0, targetId: otherBldg.id, ip: otherIp, plan: 'food_enter' };
  const stLockAi = makeLockedState('ai', botAi);
  avoid(stLockAi, homeWater.id, 'fled', 104400, { config });
  const lockedAi = lockedNeedSpotGoal(stLockAi, botAi, world, altPick);

  const stLockOff = makeLockedState('fallback', botOff);
  avoid(stLockOff, homeWater.id, 'fled', 104400, { config });
  const lockedOff = lockedNeedSpotGoal(stLockOff, botOff, world, altPick);

  const pass = breakUnlockedAi && breakKeptOff && lockedAi === null && Boolean(lockedOff && lockedOff.targetId === homeWater.id);
  return { pass, details: `breakAi=${breakUnlockedAi} breakOff=${breakKeptOff} skipAvoidAi=${lockedAi === null} keepOff=${lockedOff?.targetId || 'null'}` };
}

// === WC-L3-202: AI NAMES OUTDOOR WATER (WELL/POND) OR UNSEARCHED BUILDING DOOR/ENTRY ===
export function checkL3AiNamedOutdoorWaterAndEntry(options = {}) {
  const sb = makeL3Sandbox(options, 1502);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  bot.hp = 80; bot.hunger = 80; bot.thirst = 0;
  while (bot.hasItem('water_bottle', 1)) bot.removeItem('water_bottle', 1);

  const outdoorWaters = (world.objectsWith?.(TAGS.WATER_SOURCE) || []).filter((o) => o && !o.props?.buildingId && o.props?.locked !== true);
  const wellOrPond = outdoorWaters.find((o) => /well|pond|water_filter/i.test(o.id)) || outdoorWaters[0] || null;
  const { otherBldg } = pickHomeAndOtherPlace(world);
  if (!wellOrPond || !otherBldg) return { pass: false, details: 'missing outdoor water or unsearched building' };

  const curTile = bot.getTile(world);
  const st = { gameTimeSec: 100000, projects: { planSource: 'ai' }, avoidList: { entries: {}, failCounts: {} } };

  // 1. Outdoor water source named directly -> targets it with drink_source/fill_drink
  const gOutdoor = findAiNamedNeedSource(bot, world, curTile, wellOrPond.id, st, null, config);
  const outdoorOk = Boolean(gOutdoor && gOutdoor.name === 'drinkWater' && gOutdoor.targetId === wellOrPond.id && (gOutdoor.plan === 'drink_source' || gOutdoor.plan === 'fill_drink'));

  // 2. Unsearched building (containers not yet in memory) -> targets building's door/entry (food_enter)
  const gEntry = findAiNamedNeedSource(bot, world, curTile, otherBldg.id, st, null, config);
  const entryOk = Boolean(gEntry && gEntry.name === 'drinkWater' && gEntry.targetId === otherBldg.id && gEntry.plan === 'food_enter' && gEntry.ip);

  const pass = outdoorOk && entryOk;
  return { pass, details: `outdoor=${gOutdoor?.targetId}:${gOutdoor?.plan} entry=${gEntry?.targetId}:${gEntry?.plan}` };
}

// === WC-L3-203: NEED_COMMIT TIMEOUT CLEARS GOAL, RELEASES LOCK & AVOIDS TARGET IN AI MODE ===
export function checkL3NeedCommitTimeoutEndsTrip(options = {}) {
  const sb = makeL3Sandbox(options, 1503);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  const { homeWater } = pickHomeAndOtherPlace(world);
  if (!homeWater) return { pass: false, details: 'missing homeWater' };
  const hwIp = world.interactionPoint(homeWater.id, 'use') || world.interactionPoint(homeWater.id, 'access');
  if (!hwIp) return { pass: false, details: 'missing hwIp' };

  bot.hp = 70; bot.hunger = 80; bot.thirst = 0;
  while (bot.hasItem('water_bottle', 1)) bot.removeItem('water_bottle', 1);

  const runTimeout = (planSource) => {
    const st = { gameTimeSec: 100000, projects: { planSource }, avoidList: { entries: {}, failCounts: {} }, needCommit: { active: null, blocked: {} } };
    const g = { tier: 2, name: 'drinkWater', score: 96, need: 'thirst', needVal: 0, targetId: homeWater.id, ip: { tx: hwIp.tx, tz: hwIp.tz }, plan: 'drink_source' };
    st.goal = g;
    st.step = 'moving';
    noteNeedSpotStart(st, g);
    startNeedCommit(st, bot, g, world, null, config);
    const res = updateNeedCommit(st, bot, world, bot.getTile(world), { nowSec: 110000, stepGameSec: 10, prevHp: 70, zombies: [] }, config);
    return { st, res };
  };

  const ai = runTimeout('ai');
  const off = runTimeout('fallback');
  const aiCleared = Boolean(ai.res.timedOut && ai.st.goal === null && ai.st.step === 'idle' && !getNeedSpotLock(ai.st, 'drinkWater') && isAvoided(ai.st, homeWater.id, 110000));
  const offUnchanged = Boolean(!off.res.timedOut && off.st.goal !== null && off.st.step === 'moving' && Boolean(getNeedSpotLock(off.st, 'drinkWater')) && !isAvoided(off.st, homeWater.id, 110000));

  const pass = aiCleared && offUnchanged;
  return { pass, details: `aiCleared=${aiCleared} offUnchanged=${offUnchanged}` };
}

// === WC-L3-204: TACTICAL PROMPT KNOWN WATER: LINE (FACTS-ONLY, FLED/AVOIDED, UNDER LIMIT) ===
export function checkL3KnownWaterPromptFact(options = {}) {
  const sb = makeL3Sandbox(options, 1504);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const bot = list[0];
  const { homeWater } = pickHomeAndOtherPlace(world);
  const well = (world.objectsWith?.(TAGS.WATER_SOURCE) || []).find((o) => o && !o.props?.buildingId) || null;
  if (!homeWater || !well) return { pass: false, details: 'missing water sources' };

  clock.setTime({ day: 2, hour: 5, minute: 30 });
  bot.hp = 60; bot.hunger = 60; bot.thirst = 0;
  bot.memory.seed({ id: homeWater.id, kind: 'water_source', x: homeWater.pose.x, z: homeWater.pose.z, buildingId: homeWater.props?.buildingId || null, state: 'intact', seenAt: 100 });
  bot.memory.seed({ id: well.id, kind: 'water_source', x: well.pose.x, z: well.pose.z, state: 'intact', seenAt: 100 });

  const bs = bots.getBotBrain(bot.id).serialize();
  bs.gameTimeSec = 106200;
  avoid(bs, homeWater.id, 'fled', 106200, { config });
  const trig = detectTacticalTrigger(bot, world, bs, { nowSec: 106200, zombies: [] }, config);
  const prompt = trig ? buildTacticalPrompt({ body: bot, world, clock, brainState: bs, config, trigger: trig, zombies: [] }) : '';

  const hasKnownWater = prompt.includes('KNOWN WATER:') && prompt.includes(well.id) && prompt.includes('fled');
  const words = prompt.split(/\s+/).filter(Boolean).length;
  const noBanned = !BANNED_PROMPT_RE.test(prompt) && !FORBIDDEN_PROMPT_RE.test(prompt);
  const underLimit = words > 40 && words < 320 && prompt.length < 1900;

  const pass = Boolean(trig) && hasKnownWater && noBanned && underLimit;
  return { pass, details: `hasWater=${hasKnownWater} noBanned=${noBanned} words=${words} chars=${prompt.length}` };
}

// === WC-L3-205: COLLECTWOOD:HOUSE_8 ACCEPTED & THIRST-0 DRINK WALK RUNS IN AI MODE ONLY ===
export function checkL3CollectWoodPlaceAndThirstRun(options = {}) {
  const sb = makeL3Sandbox(options, 1505);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  const botAi = list[0];
  const botOff = list[1] || list[0];
  const well = (world.objectsWith?.(TAGS.WATER_SOURCE) || []).find((o) => o && !o.props?.buildingId) || null;
  if (!well) return { pass: false, details: 'missing outdoor water' };

  // 1. collectWood:house_8 accepted (stripped cleanly to collectWood); Day-1 army still rejected; unknown project still rejected
  const cw = validateProjectPlanReply('{"plan":["collectWood:house_8"],"note":"wood"}', 4, null, 2);
  const cwD1Army = validateProjectPlanReply('{"plan":["collectWood:army_armoury"],"note":"army"}', 4, null, 1);
  const bogus = validateProjectPlanReply('{"plan":["bogusProject:house_8"],"note":"bad"}', 4, null, 2);
  const parseOk = cw.ok && cw.plan[0] === 'collectWood' && !cwD1Army.ok && !bogus.ok;

  // 2. Thirst-0 T2 drinkWater walk runs in AI mode only; AI-off walks
  clock.setTime({ day: 2, hour: 10, minute: 0 });
  const runCase = (bot, isAi) => {
    const br = bots.getBotBrain(bot.id);
    bot.hp = 80; bot.hunger = 80; bot.thirst = 0; bot.energy = 80;
    bot.x = well.pose.x + 14; bot.z = well.pose.z; // L3.20.46 (mine): start outdoors so the home sink isn't drunk on tick 1
    while (bot.hasItem('water_bottle', 1)) bot.removeItem('water_bottle', 1);
    bot.memory.seed({ id: well.id, kind: 'water_source', x: well.pose.x, z: well.pose.z, state: 'intact', seenAt: 100 });
    if (isAi) br.setAiProjectPlan(['waterStock'], 2, 'water', { world, body: bot, config });
    br.tick(bot, world, 0.05, { config, gameTimeSec: 122400, gameSec: 5, zombies: [] });
    br.tick(bot, world, 0.05, { config, gameTimeSec: 122405, gameSec: 5, zombies: [] });
    return { goal: br.getGoal(), step: br.getStep(), running: Boolean(bot.running) };
  };

  const rAi = runCase(botAi, true);
  const rOff = runCase(botOff, false);
  const runOk = rAi.goal?.name === 'drinkWater' && rAi.goal?.tier === 2 && rAi.step === 'moving' && rAi.running === true &&
    rOff.goal?.name === 'drinkWater' && rOff.goal?.tier === 2 && rOff.step === 'moving' && rOff.running === false;

  const pass = parseOk && runOk;
  return { pass, details: `cw=${cw.ok}:${cw.plan?.[0]} aiRun=${rAi.running}(${rAi.goal?.name}/${rAi.step}) offRun=${rOff.running}(${rOff.goal?.name}/${rOff.step})` };
}

export function runL3WaterLoopChecks(results, runCheck, options = {}) {
  results.push(runCheck('WC-L3-200', 'L3: AI go_outside_need overrides home spot lock & stale needCommit (bot2 case)', () => checkL3AiNeedBeatsSpotLock(options)));
  results.push(runCheck('WC-L3-201', 'L3: flee / need_commit break releases need spot lock in AI mode only', () => checkL3FleeReleasesLockAiOnly(options)));
  results.push(runCheck('WC-L3-202', 'L3: AI go_outside_need targets outdoor well/pond or unsearched building entry', () => checkL3AiNamedOutdoorWaterAndEntry(options)));
  results.push(runCheck('WC-L3-203', 'L3: need_commit timeout clears goal, releases lock & avoids target in AI mode', () => checkL3NeedCommitTimeoutEndsTrip(options)));
  results.push(runCheck('WC-L3-204', 'L3: tactical prompt KNOWN WATER: facts-only line with fled/avoided & under limit', () => checkL3KnownWaterPromptFact(options)));
  results.push(runCheck('WC-L3-205', 'L3: collectWood:house_8 accepted & thirst-0 drink walk runs in AI mode only', () => checkL3CollectWoodPlaceAndThirstRun(options)));
}
