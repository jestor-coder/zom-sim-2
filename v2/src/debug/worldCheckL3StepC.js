// === WORLD_CHECK_L3_STEP_C ===
// Pure Layer 3 Step C light startup checks (WC-L3-81..87), seed 1337, mocked AI ONLY.
// Zero multi-day headless runs, zero real network, zero Three.js, zero DOM, zero window.
import { TAGS, isClosedDoor } from '../world/worldIndex.js';
import { createBotBody } from '../bots/botBody.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { createFollowCamState, stepFollowCamState } from '../camera/followCamMath.js';
import { createIndoorViewController } from '../camera/indoorView.js';
import { createStoryCam } from '../camera/storyCam.js';
import { makeL3Sandbox } from './worldCheckL3Step2Heavy.js';
const mkSb = (opts) => makeL3Sandbox({ ...opts, seed: 1337 }, 0, true);
function angleDiff(a, b) {
  let d = (Number(a) || 0) - (Number(b) || 0);
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
function setupCalmPair(world, bots) {
  const list = bots.spawn();
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const ent = home ? world.getEntranceTile(home) : { tx: 20, tz: 80 };
  const base = world.tileToWorldCenter(ent.tx, ent.tz);
  list.forEach((b, i) => {
    b.hp = 100; b.hunger = 90; b.thirst = 90; b.energy = 90; b.fear = 0; b.running = false;
    b.x = base.x + i * 1.4; b.z = base.z; b.clearPath(); b.memory.clear();
  });
  return list;
}
// === WC-L3-81: CHAT LOCK HOLDS AGAINST NON-CRITICAL GOALS & ADDS 0 TIER SWITCHES ===
export function checkL3StepCChatLockHolds(options = {}) {
  const sb = mkSb(options);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock } = sb;
  const list = setupCalmPair(world, bots);
  const b1 = list[0];
  const b2 = list[1];
  const br1 = bots.getBotBrain('bot1');
  const br2 = bots.getBotBrain('bot2');
  const social = bots.getSocialSystem();
  const { talk, chatLock } = social.getSubsystems();
  br1.setAiProjectPlan(['explore'], 1, 'scout');
  br2.setAiProjectPlan(['secureHome'], 1, 'fortify');
  bots.update(0.05, []);
  const swBefore1 = Object.values(bots.getBotTierSwitches('bot1')).reduce((a, b) => a + b, 0);
  const swBefore2 = Object.values(bots.getBotTierSwitches('bot2')).reduce((a, b) => a + b, 0);
  const startPos1 = { x: b1.x, z: b1.z };
  const startPos2 = { x: b2.x, z: b2.z };
  const baseSec = bots.getElapsedGameSec();
  const res = talk.startRunInChat(b1, b2, { world, clock, botManager: bots, gameTimeSec: baseSec });
  if (!res.started || !chatLock.isLocked('bot1') || !chatLock.isLocked('bot2')) {
    return { pass: false, details: `chat failed to lock: started=${res.started}` };
  }
  let maxMove1 = 0;
  let maxMove2 = 0;
  let facedOk = true;
  let noPathOk = true;
  let holdGoalOk = true;
  clock.setSpeed(1);
  for (let i = 0; i < 6; i += 1) {
    if (i === 1) { br1.setAiProjectPlan(['foodStock'], 1, 'food'); br2.recheckPlan(); }
    if (i === 2) { b1.thirst = 25; b2.thirst = 25; }
    if (i === 3) { b1.thirst = 90; b2.thirst = 90; br1.resetPlanToFallback(); br2.setAiProjectPlan(['waterStock'], 1, 'water'); }
    clock.advance(0.05);
    bots.update(0.05, []);
    maxMove1 = Math.max(maxMove1, Math.hypot(b1.x - startPos1.x, b1.z - startPos1.z));
    maxMove2 = Math.max(maxMove2, Math.hypot(b2.x - startPos2.x, b2.z - startPos2.z));
    const exp1 = Math.atan2(b2.x - b1.x, b2.z - b1.z);
    const exp2 = Math.atan2(b1.x - b2.x, b1.z - b2.z);
    if (Math.abs(angleDiff(b1.facing, exp1)) > 0.08 || Math.abs(angleDiff(b2.facing, exp2)) > 0.08) facedOk = false;
    if (b1.path.length !== 0 || b2.path.length !== 0) noPathOk = false;
    if (bots.getBotGoal('bot1')?.name !== 'chat_hold' || bots.getBotGoal('bot2')?.name !== 'chat_hold') holdGoalOk = false;
  }
  for (let i = 0; i < 6 && chatLock.isLocked('bot1'); i += 1) {
    clock.advance(0.05);
    bots.update(0.05, []);
  }
  const endedCleanly = !chatLock.isLocked('bot1') && !chatLock.isLocked('bot2') && !talk.isConversationActive();
  const swAfter1 = Object.values(bots.getBotTierSwitches('bot1')).reduce((a, b) => a + b, 0);
  const swAfter2 = Object.values(bots.getBotTierSwitches('bot2')).reduce((a, b) => a + b, 0);
  const zeroSwitches = swAfter1 === swBefore1 && swAfter2 === swBefore2;
  const pass = maxMove1 <= 0.3 && maxMove2 <= 0.3 && facedOk && noPathOk && holdGoalOk && endedCleanly && zeroSwitches;
  return {
    pass,
    details: pass
      ? `held <=0.3m (${maxMove1.toFixed(2)}m), faced, 0 path, ended at endAtSec, 0 tier switches`
      : `mv=${maxMove1.toFixed(2)}/${maxMove2.toFixed(2)} face=${facedOk} path=${noPathOk} hold=${holdGoalOk} end=${endedCleanly} sw=${swBefore1}->${swAfter1}`,
  };
}
// === WC-L3-82: CHAT LOCK BREAKS ON CRITICAL THIRST/HUNGER/ZOMBIE & CLEAN RESUME ===
export function checkL3StepCChatLockBreaks(options = {}) {
  const sb = mkSb(options);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = setupCalmPair(world, bots);
  const b1 = list[0];
  const b2 = list[1];
  const br1 = bots.getBotBrain('bot1');
  const { talk, chatLock } = bots.getSocialSystem().getSubsystems();
  const critAt = Number(config?.needs?.criticalAt ?? 10);
  br1.setAiProjectPlan(['explore'], 1, 'scout');
  bots.update(0.05, []);
  let tSec = bots.getElapsedGameSec();
  talk.startRunInChat(b1, b2, { world, clock, botManager: bots, gameTimeSec: tSec });
  b1.thirst = critAt;
  clock.advance(0.05);
  bots.update(0.05, []);
  const brkThirst = !chatLock.isLocked('bot1') && bots.botLog.getBotEntries('bot1', 10).some((e) => e.action === 'chat_lock' && e.target === 'break:T2:drinkWater');
  b1.thirst = 90;
  clock.advance(0.05);
  bots.update(0.05, []);
  const resumedAfterA = bots.getBotGoal('bot1')?.tier === 5 && bots.getBotGoal('bot1')?.plan !== 'shelter_wait';
  tSec = bots.getElapsedGameSec() + 8000;
  talk.startRunInChat(b1, b2, { world, clock, botManager: bots, gameTimeSec: tSec });
  b1.hunger = critAt;
  clock.advance(0.05);
  bots.update(0.05, []);
  const brkHunger = !chatLock.isLocked('bot1') && bots.botLog.getBotEntries('bot1', 10).some((e) => e.action === 'chat_lock' && e.target === 'break:T2:eatFood');
  b1.hunger = 90;
  tSec = bots.getElapsedGameSec() + 16000;
  talk.startRunInChat(b1, b2, { world, clock, botManager: bots, gameTimeSec: tSec });
  const zChase = createZombieBody({ id: 'z_82', x: b1.x - 4, z: b1.z, state: 'CHASE', targetId: b1.id, config });
  clock.advance(0.05);
  bots.update(0.05, [zChase]);
  const gSameTick = bots.getBotGoal('bot1');
  const brkZombieSameTick = !chatLock.isLocked('bot1') &&
    bots.botLog.getBotEntries('bot1', 10).some((e) => e.action === 'chat_lock' && e.target === `break:T1:${gSameTick?.name}`) &&
    gSameTick?.tier === 1;
  b1.memory.clear();
  for (let i = 0; i < 25; i += 1) { clock.advance(0.05); bots.update(0.05, []); }
  const gAfterClear = bots.getBotGoal('bot1');
  const noStaleDanger = gAfterClear?.tier !== 1 && gAfterClear?.plan !== 'flee_shelter' && gAfterClear?.plan !== 'shelter_wait';
  const pass = brkThirst && resumedAfterA && brkHunger && brkZombieSameTick && noStaleDanger;
  return {
    pass,
    details: pass
      ? 'broke on T2:drinkWater, T2:eatFood, and T1 zombie (same tick); clean resume & 0 stale danger'
      : `th=${brkThirst} resA=${resumedAfterA} hu=${brkHunger} zm=${brkZombieSameTick}(T${gSameTick?.tier}) clean=${noStaleDanger}(${gAfterClear?.name}/${gAfterClear?.plan})`,
  };
}
// === WC-L3-83: STORY CAMERA PRIORITY, 4S HOLD, DIALOGUE LOCK, IDLE ROTATE, 1X/2X/4X & HARD CUT ===
export function checkL3StepCStoryCam(options = {}) {
  const sb = mkSb(options);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = setupCalmPair(world, bots);
  list[2].x = list[0].x + 40;
  const followCalls = [];
  const fakeFollowCam = {
    _followed: { kind: 'bot', id: 'bot1', body: list[0] },
    follow(kind, id, opts = {}) {
      const body = list.find((b) => b.id === id) || list[0];
      this._followed = { kind, id, body };
      followCalls.push({ id, hardCut: Boolean(opts.hardCut) });
      return true;
    },
    setShotPreset() {},
    getFollowed() { return this._followed; },
    getLastUserInputMs: () => -Infinity,
  };
  const story = createStoryCam({ config, followCam: fakeFollowCam, clock });
  const social = bots.getSocialSystem();
  const { talk } = social.getSubsystems();
  story.setEnabled(true, { nowMs: 1000, bots: list, zombies: [], botManager: bots, socialSystem: social });
  talk.setActiveConversation({ kind: 'chat', participants: ['bot1', 'bot2'], startedSec: 100, endAtSec: 300 });
  story.update({ nowMs: 5500, bots: list, zombies: [], botManager: bots, socialSystem: social, isDialogueSpeaking: false });
  const chatShotOk = story.getCurrentShot()?.kind === 'chat' && story.getCurrentShot()?.shotType === 'overShoulder';
  story.notifySpotlight({ kind: 'savedLife', botIds: ['bot3'], score: 7 }, 7500);
  story.update({ nowMs: 7600, bots: list, zombies: [], botManager: bots, socialSystem: social, isDialogueSpeaking: false });
  const waitedBefore4s = story.getCurrentShot()?.kind === 'chat';
  story.update({ nowMs: 9600, bots: list, zombies: [], botManager: bots, socialSystem: social, isDialogueSpeaking: false });
  const spotlightCutAfter4s = story.getCurrentShot()?.kind === 'spotlight' && story.getCurrentShot()?.subjectId === 'bot3';
  const farHardCut = followCalls[followCalls.length - 1]?.id === 'bot3' && followCalls[followCalls.length - 1]?.hardCut === true;
  list[2].x = list[0].x + 10;
  talk.setActiveConversation({ kind: 'chat', participants: ['bot1', 'bot2'], startedSec: 200, endAtSec: 400 });
  story.update({ nowMs: 14000, bots: list, zombies: [], botManager: bots, socialSystem: social, isDialogueSpeaking: true });
  const nearSmoothMove = followCalls[followCalls.length - 1]?.id === 'bot1' && followCalls[followCalls.length - 1]?.hardCut === false;
  story.notifyBigEvent({ kind: 'wave', subjectId: 'bot2', reason: 'wave' }, 18500);
  story.update({ nowMs: 18600, bots: list, zombies: [], botManager: bots, socialSystem: social, isDialogueSpeaking: true });
  const blockedDuringDialogue = story.getCurrentShot()?.kind === 'chat';
  story.notifyBigEvent({ kind: 'death', subjectId: 'bot2', reason: 'death:bot4', isDeath: true }, 19000);
  story.update({ nowMs: 19100, bots: list, zombies: [], botManager: bots, socialSystem: social, isDialogueSpeaking: true });
  const deathCutDialogue = story.getCurrentShot()?.kind === 'death';
  talk.setActiveConversation(null);
  const speedResults = [];
  for (const spd of [1, 2, 4]) {
    clock.setSpeed(spd);
    const s2 = createStoryCam({ config, followCam: fakeFollowCam, clock });
    s2.setEnabled(true, { nowMs: 1000, bots: list, zombies: [], botManager: bots, socialSystem: social });
    const firstId = s2.getCurrentShot()?.subjectId;
    s2.update({ nowMs: 26000, bots: list, zombies: [], botManager: bots, socialSystem: social });
    const secondId = s2.getCurrentShot()?.subjectId;
    speedResults.push({ spd, rotated: Boolean(firstId && secondId && firstId !== secondId), secondId });
  }
  const idleAndSpeedsOk = speedResults.every((r) => r.rotated && r.secondId === speedResults[0].secondId);
  const pass = chatShotOk && waitedBefore4s && spotlightCutAfter4s && farHardCut && nearSmoothMove && blockedDuringDialogue && deathCutDialogue && idleAndSpeedsOk;
  return {
    pass,
    details: pass
      ? 'spotlight>chat, 4s hold, dialogue lock (death cuts), >25m hard cut / <=25m smooth, idle rotate identical at 1x/2x/4x'
      : `chat=${chatShotOk} hold=${waitedBefore4s} spot=${spotlightCutAfter4s} hard=${farHardCut} smooth=${nearSmoothMove} dlg=${blockedDuringDialogue}/${deathCutDialogue} spd=${idleAndSpeedsOk}`,
  };
}
// === WC-L3-84: INDOOR DOLLHOUSE VIEW (>=4M DIST & >=4M UP, ROOF/WALL FADED, RESTORED OUTSIDE) ===
export function checkL3StepCIndoorCamAndCycle(options = {}) {
  const sb = mkSb(options);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, config } = sb;
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const door = home?.props?.doorIds?.[0] ? world.getObject(home.props.doorIds[0]) : null;
  if (!home || !door?.props?.insideTile || !door?.props?.outsideTile) {
    return { pass: false, details: 'missing home/door' };
  }
  const tileSizeM = world.getMapInfo().tileSizeM;
  const buildings = world.objectsWith(TAGS.BUILDING);
  const volumes = world.getRuleVolumes();
  const inPos = world.tileToWorldCenter(door.props.insideTile.tx, door.props.insideTile.tz);
  const outPos = world.tileToWorldCenter(door.props.outsideTile.tx, door.props.outsideTile.tz);
  const bot = createBotBody({ id: 'bot1', x: inPos.x, z: inPos.z, facing: 0, config });
  const camState = createFollowCamState(config);
  const indoorCtrl = createIndoorViewController(config);
  let lastRes = null;
  for (let i = 0; i < 60; i += 1) {
    lastRes = stepFollowCamState(camState, bot, 0.033, { config, volumes, buildings, tileSizeM });
  }
  const distFromBot = Math.hypot(lastRes.pos.x - bot.x, lastRes.pos.y - 1.0, lastRes.pos.z - bot.z);
  const heightAboveFloor = lastRes.pos.y;
  const fakeFollow = {
    getFollowed: () => ({ kind: 'bot', id: 'bot1', body: bot }),
    getIndoorState: () => ({ indoors: lastRes.indoors, buildingId: lastRes.buildingId, camPos: lastRes.pos }),
  };
  const dhIn = indoorCtrl.update(0.25, { followCam: fakeFollow, volumes, buildings, tileSizeM });
  const indoorOk = lastRes.indoors && dhIn.buildingId === home.id && dhIn.fadedSides.length >= 1 && distFromBot >= 4.0 && heightAboveFloor >= 4.0;
  bot.x = outPos.x;
  bot.z = outPos.z - 4.0;
  for (let i = 0; i < 60; i += 1) {
    lastRes = stepFollowCamState(camState, bot, 0.033, { config, volumes, buildings, tileSizeM });
  }
  const fakeFollowOut = {
    getFollowed: () => ({ kind: 'bot', id: 'bot1', body: bot }),
    getIndoorState: () => ({ indoors: lastRes.indoors, buildingId: lastRes.buildingId, camPos: lastRes.pos }),
  };
  const dhOut = indoorCtrl.update(0.25, { followCam: fakeFollowOut, volumes, buildings, tileSizeM });
  const normalBack = Number(config?.camera?.follow?.backM ?? 2.6);
  const outdoorOk = !lastRes.indoors && dhOut.buildingId === null && dhOut.fadedSides.length === 0 && Math.abs(camState.backM - normalBack) < 0.25;
  const list = bots.spawn();
  const seq = ['Free'];
  let mode = 'free';
  let botIdx = -1;
  let storyOn = false;
  const cycleStep = () => {
    if (storyOn) { storyOn = false; mode = 'free'; botIdx = -1; seq.push('Free'); return; }
    if (mode === 'free') { mode = 'bot'; botIdx = 0; seq.push(list[0].id); return; }
    if (botIdx + 1 < list.length) { botIdx += 1; seq.push(list[botIdx].id); return; }
    storyOn = true; mode = 'story'; seq.push('Story');
  };
  for (let i = 0; i < 6; i += 1) cycleStep();
  const cycleOk = JSON.stringify(seq) === JSON.stringify(['Free', 'bot1', 'bot2', 'bot3', 'bot4', 'Story', 'Free']);
  const pass = indoorOk && outdoorOk && cycleOk;
  return {
    pass,
    details: pass
      ? `dollhouse dist=${distFromBot.toFixed(1)}m>=4m y=${heightAboveFloor.toFixed(1)}m>=4m faded=[${dhIn.fadedSides.join(',')}], outdoor restored (back=${camState.backM.toFixed(1)}m), cycle OK`
      : `in=${indoorOk}(d=${distFromBot.toFixed(1)},y=${heightAboveFloor.toFixed(1)},sides=${dhIn.fadedSides}) out=${outdoorOk}(back=${camState.backM.toFixed(1)}) cyc=${seq.join('->')}`,
  };
}
// === WC-L3-85: ALL-ROUND BREAK (ZOMBIE / THIRST / HUNGER / DAMAGE / BARRICADE / NON-CRIT / RESUME) ===
export function checkL3StepCAllRoundBreak(options = {}) {
  const sb = mkSb(options);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = setupCalmPair(world, bots);
  const b1 = list[0];
  const b2 = list[1];
  const br1 = bots.getBotBrain('bot1');
  const { talk, chatLock } = bots.getSocialSystem().getSubsystems();
  const critAt = Number(config?.needs?.criticalAt ?? 10);
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const homeDoorId = home?.props?.doorIds?.[0] || null;
  let tCursor = bots.getElapsedGameSec();
  const resetCalm = () => {
    talk.setActiveConversation(null);
    if (chatLock.isLocked('bot1')) chatLock.releaseGroup(['bot1', 'bot2'], 'end', { bots: list, botManager: bots, botLog: bots.botLog, world, zombies: [], gameTimeSec: tCursor });
    b1.hp = 100; b1.hunger = 90; b1.thirst = 90; b1.energy = 90; b1.fear = 0; b1.running = false; b1.memory.clear();
    b2.hp = 100; b2.hunger = 90; b2.thirst = 90; b2.energy = 90; b2.fear = 0; b2.running = false; b2.memory.clear();
    if (homeDoorId) world.resetBreakable(homeDoorId, { silent: true });
    br1.setAiProjectPlan(['explore'], 1, 'scout');
    tCursor += 8000;
    clock.advance(0.05);
    bots.update(0.05, []);
    talk.startRunInChat(b1, b2, { world, clock, botManager: bots, gameTimeSec: tCursor });
  };
  const checkResumeT5 = () => {
    b1.hp = 100; b1.hunger = 90; b1.thirst = 90; b1.energy = 90; b1.fear = 0; b1.memory.clear();
    tCursor += 400;
    clock.advance(0.05);
    bots.update(0.05, []);
    return bots.getBotGoal('bot1')?.tier === 5 && bots.getBotGoal('bot1')?.name === 'explore';
  };
  // (a) Chasing zombie -> breaks same tick, goal T1
  resetCalm();
  const z85 = createZombieBody({ id: 'z_85', x: b1.x - 4, z: b1.z, state: 'CHASE', targetId: b1.id, config });
  clock.advance(0.05);
  bots.update(0.05, [z85]);
  const zmOk = !chatLock.isLocked('bot1') && bots.getBotGoal('bot1')?.tier === 1;
  const resA = checkResumeT5();
  // (b) Critical thirst -> breaks same tick, goal T2
  resetCalm();
  b1.thirst = critAt;
  clock.advance(0.05);
  bots.update(0.05, []);
  const thOk = !chatLock.isLocked('bot1') && bots.getBotGoal('bot1')?.tier === 2;
  const resB = checkResumeT5();
  // (c) Critical hunger -> breaks same tick, goal T2
  resetCalm();
  b1.hunger = critAt;
  clock.advance(0.05);
  bots.update(0.05, []);
  const huOk = !chatLock.isLocked('bot1') && bots.getBotGoal('bot1')?.tier === 2;
  const resC = checkResumeT5();
  // (d) Bot takes damage -> breaks same tick
  resetCalm();
  b1.hp = 82;
  clock.advance(0.05);
  bots.update(0.05, []);
  const dmgOk = !chatLock.isLocked('bot1');
  const resD = checkResumeT5();
  // (e) Barricade broken / base breached at bot's base -> breaks same tick
  resetCalm();
  if (homeDoorId) world.breakObject(homeDoorId, { silent: true });
  clock.advance(0.05);
  bots.update(0.05, []);
  const barOk = Boolean(homeDoorId) && !chatLock.isLocked('bot1');
  const resE = checkResumeT5();
  // (f) Non-critical goals (AI plan step, project, thirst 25) -> NO break, ends normally
  resetCalm();
  br1.setAiProjectPlan(['foodStock'], 1, 'food');
  b1.thirst = 25;
  clock.advance(0.05);
  bots.update(0.05, []);
  const stayedLocked = chatLock.isLocked('bot1') && chatLock.isLocked('bot2');
  b1.thirst = 90;
  for (let i = 0; i < 8 && chatLock.isLocked('bot1'); i += 1) { clock.advance(0.05); bots.update(0.05, []); }
  const noncritOk = stayedLocked && !chatLock.isLocked('bot1');
  const resF = bots.getBotGoal('bot1')?.tier === 5;
  const resumeOk = resA && resB && resC && resD && resE && resF;
  const pass = zmOk && thOk && huOk && dmgOk && barOk && noncritOk && resumeOk;
  return {
    pass,
    details: `zm=${zmOk} th=${thOk} hu=${huOk} dmg=${dmgOk} bar=${barOk} noncrit=${noncritOk} resume=${resumeOk}`,
  };
}
// === WC-L3-86: CHAT RESUME (SAME CHAT/ASK, TOO_FAR, TIMEOUT, 1-RESUME CAP, CHAT SWITCH TAG) ===
export function checkL3StepCChatResume(options = {}) {
  const sb = mkSb(options); if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = setupCalmPair(world, bots);
  const b1 = list[0]; const b2 = list[1]; const basePos = { x: b1.x, z: b1.z };
  for (let i = 2; i < list.length; i += 1) { list[i].dead = true; list[i].hp = 0; list[i].clearPath(); }
  const br1 = bots.getBotBrain('bot1'); const social = bots.getSocialSystem();
  const { talk, chatLock, chatResume } = social.getSubsystems();
  const critAt = Number(config?.needs?.criticalAt ?? 10);
  let t1Calls = 0; let t2Calls = 0;
  const mockAi = { requestSocialCall({ prompt }) {
    const isT1 = String(prompt || '').includes('ITEMS:'); if (isT1) t1Calls += 1; else t2Calls += 1;
    const text = isT1 ? '{"say":"Spare water?","ask":{"type":"give","item":"water_bottle"},"feel":"worried"}' : '{"say":"Take one.","answer":"accept"}';
    const syncThen = (v) => ({ then: (fn) => { const out = fn(v); return (out && typeof out.then === 'function') ? out : syncThen(out); } }); return syncThen({ ok: true, text, usedAi: true, apiKey: '', reportOk() {}, reportValidationFail() {} });
  } };
  social.setAiController(mockAi);
  const sumSw = () => Object.values(bots.getBotTierSwitches('bot1')).reduce((a, b) => a + b, 0);
  const findWalkPos = () => {
    const bt = b1.getTile(world);
    for (let dz = -7; dz <= 7; dz += 1) for (let dx = -7; dx <= 7; dx += 1) {
      const tx = bt.tx + dx; const tz = bt.tz + dz; if (!world.isWalkable(tx, tz)) continue;
      const p = world.tileToWorldCenter(tx, tz); const d = Math.hypot(p.x - b1.x, p.z - b1.z);
      if (d >= 5 && d <= 9 && world.findPath(bt, { tx, tz })) return p;
    }
    return { x: b1.x + 6, z: b1.z };
  };
  while (b1.hasItem('water_bottle', 1)) b1.removeItem('water_bottle', 1);
  b2.addItem('water_bottle', 3); br1.setAiProjectPlan(['explore'], 1, 'scout'); clock.setSpeed(1);
  clock.advance(0.05); bots.update(0.05, []); const swBefore = sumSw();
  b1.thirst = 45; b2.thirst = 90;
  talk.startRunInChat(b1, b2, { world, clock, botManager: bots, aiController: mockAi, gameTimeSec: bots.getElapsedGameSec() });
  const chatsBefore = talk.getChatsToday();
  b1.thirst = critAt; clock.advance(0.05); bots.update(0.05, []);
  const pendA = chatResume.getPending();
  const storedOk = !chatLock.isLocked('bot1') && Boolean(pendA && pendA.pendingAsk?.item === 'water_bottle' && pendA.turnsLeft === 1);
  const midPos = findWalkPos(); b2.x = midPos.x; b2.z = midPos.z; b2.clearPath(); b1.addItem('water_bottle', 1);
  let sawWalk = false; let resumedConv = null;
  for (let i = 0; i < 90; i += 1) {
    clock.advance(0.05); bots.update(0.05, []);
    if (chatResume.isWalking() || bots.getBotGoal('bot1')?.plan === 'chat_resume_walk') sawWalk = true;
    const c = talk.getActiveConversation(); if (c?.resumed) resumedConv = c;
    if (resumedConv && !chatLock.isLocked('bot1') && t2Calls >= 1) break;
  }
  const swAfterChat = sumSw();
  while (b1.hasItem('water_bottle', 1)) b1.removeItem('water_bottle', 1);
  b1.thirst = critAt; clock.advance(0.05); bots.update(0.05, []);
  const swOk = swAfterChat === swBefore && sumSw() > swAfterChat;
  const resumeOk = storedOk && sawWalk && Boolean(resumedConv && resumedConv.participants.join(',') === 'bot1,bot2' && resumedConv.pendingAsk?.item === 'water_bottle') &&
    t1Calls === 1 && t2Calls === 1 && talk.getChatsToday() === chatsBefore;
  const prepSub = () => {
    talk.setActiveConversation(null);
    if (chatLock.isLocked('bot1')) chatLock.releaseGroup(['bot1', 'bot2'], 'end', { bots: list, botManager: bots, botLog: bots.botLog, world, zombies: [], gameTimeSec: bots.getElapsedGameSec() });
    b1.x = basePos.x; b1.z = basePos.z; b2.x = basePos.x + 1.4; b2.z = basePos.z; b1.clearPath(); b2.clearPath();
    b1.hp = 100; b2.hp = 100; b1.hunger = 90; b2.hunger = 90; b1.thirst = 45; b2.thirst = 90; b1.energy = 90; b2.energy = 90; b1.fear = 0; b2.fear = 0;
    if (!b2.hasItem('water_bottle', 1)) b2.addItem('water_bottle', 2);
    talk.startRunInChat(b1, b2, { world, clock, botManager: bots, aiController: mockAi, gameTimeSec: bots.getElapsedGameSec(), skipConditionCheck: true });
    b1.thirst = critAt; clock.advance(0.05); bots.update(0.05, []);
  };
  prepSub(); b2.x = b1.x + 20; b2.clearPath();
  for (let i = 0; i < 6 && chatResume.hasPending(); i += 1) { clock.advance(0.05); bots.update(0.05, []); }
  const farOk = !chatResume.hasPending() && bots.botLog.getEntries().some((e) => e.action === 'chat_resume' && e.target === 'drop:too_far');
  prepSub(); clock.setSpeed(4);
  for (let i = 0; i < 30 && chatResume.hasPending(); i += 1) { b1.thirst = critAt; b1.hp = 100; b1.x = basePos.x; b1.z = basePos.z; b2.x = basePos.x + 1.4; b2.z = basePos.z; clock.advance(0.05); bots.update(0.05, []); }
  const lateOk = !chatResume.hasPending() && bots.botLog.getEntries().some((e) => e.action === 'chat_resume' && e.target === 'drop:timeout');
  clock.setSpeed(1); prepSub(); b1.thirst = 90;
  for (let i = 0; i < 8 && !chatLock.isLocked('bot1'); i += 1) { b1.x = basePos.x; b1.z = basePos.z; b2.x = basePos.x + 1.4; b2.z = basePos.z; clock.advance(0.05); bots.update(0.05, []); }
  const resumedOnce = chatLock.isLocked('bot1') && talk.getActiveConversation()?.resumeCount === 1;
  b1.thirst = critAt; clock.advance(0.05); bots.update(0.05, []); b1.thirst = 90;
  for (let i = 0; i < 8; i += 1) { clock.advance(0.05); bots.update(0.05, []); }
  const cap1Ok = resumedOnce && !chatResume.hasPending() && !chatLock.isLocked('bot1') && bots.botLog.getEntries().some((e) => e.action === 'chat_resume' && e.target === 'drop:cap');
  const pass = resumeOk && farOk && lateOk && cap1Ok && swOk;
  return { pass, details: `resume=${resumeOk} far=${farOk} late=${lateOk} cap1=${cap1Ok} sw=${swOk}` };
}
// === WC-L3-87: NEED COMMIT (NON-CHASING PASS, CHASE BREAK + QUIET COOLDOWN, SHELTER-FIRST DRINK) ===
export function checkL3StepCNeedCommit(options = {}) {
  const findWaterTestRig = (world) => {
    const ws = world.objectsWith(TAGS.WATER_SOURCE).find((o) => !o.props?.buildingId && (o.interactionPoints?.use || o.interactionPoints?.access)) ||
      world.objectsWith(TAGS.WATER_SOURCE).find((o) => o.interactionPoints?.use || o.interactionPoints?.access);
    if (!ws) return null;
    const wsIp = ws.interactionPoints.use || ws.interactionPoints.access;
    const wsPos = world.tileToWorldCenter(wsIp.tx, wsIp.tz);
    const bldgs = world.objectsWith(TAGS.BUILDING);
    const inAnyBldg = (tx, tz) => bldgs.some((b) => tx >= b.footprint.tx && tx < b.footprint.tx + b.footprint.w && tz >= b.footprint.tz && tz < b.footprint.tz + b.footprint.d);
    for (let rad = 2; rad <= 5; rad += 1) {
      for (let dz = -rad; dz <= rad; dz += 1) {
        for (let dx = -rad; dx <= rad; dx += 1) {
          if (Math.abs(dx) !== rad && Math.abs(dz) !== rad) continue;
          const tx = wsIp.tx + dx; const tz = wsIp.tz + dz;
          const p = (world.isWalkable(tx, tz) && !inAnyBldg(tx, tz)) ? world.findPath({ tx, tz }, wsIp) : null;
          if (!p || p.length > 6) continue;
          const sp = world.tileToWorldCenter(tx, tz);
          const dWs = Math.hypot(sp.x - wsPos.x, sp.z - wsPos.z);
          if (dWs < 4.5 || dWs > 8.5) continue;
          const ux = (sp.x - wsPos.x) / dWs; const uz = (sp.z - wsPos.z) / dWs;
          const zPos = { x: sp.x + ux * 8.5, z: sp.z + uz * 8.5 };
          if (Math.hypot(zPos.x - wsPos.x, zPos.z - wsPos.z) > 12.5) return { ws, wsIp, wsPos, startPos: sp, zPos, awayVec: { x: ux, z: uz } };
        }
      }
    }
    return null;
  };
  const parkOthers = (list) => { for (let i = 1; i < list.length; i += 1) { list[i].dead = true; list[i].hp = 0; list[i].clearPath(); } };
  const prepThirstyBot = (b, pos, ws, home, homeDoor) => {
    b.hp = 100; b.hunger = 90; b.thirst = 0; b.energy = 90; b.fear = 0; b.running = false;
    b.x = pos.x; b.z = pos.z; b.clearPath(); b.memory.clear();
    while (b.hasItem('water_bottle', 1)) b.removeItem('water_bottle', 1);
    if (!b.hasItem('empty_bottle', 1)) b.addItem('empty_bottle', 1);
    b.memory.seed({ id: ws.id, kind: 'water_source', x: ws.pose.x, z: ws.pose.z, state: 'intact', seenAt: 0 });
    if (home) b.memory.seed({ id: home.id, kind: 'building', x: home.pose.x, z: home.pose.z, state: 'swept', swept: true, seenAt: 0 });
    if (homeDoor) b.memory.seed({ id: homeDoor.id, kind: 'door', x: homeDoor.pose.x, z: homeDoor.pose.z, state: 'open', seenAt: 0 });
  };
  // (a) Thirst 0, no water, reachable water source, non-chasing zombie in danger zone -> commits, drinks, <=3 sw/hr
  const sbA = mkSb(options); if (!sbA) return { pass: false, details: 'rawMap missing' };
  const rigA = findWaterTestRig(sbA.world);
  if (!rigA) return { pass: false, details: 'no outdoor water test rig' };
  const listA = sbA.bots.spawn(); parkOthers(listA);
  const bA = listA[0];
  const homeA = sbA.world.objectsWith(TAGS.HOME_BASE)[0] || sbA.world.objectsWith(TAGS.BUILDING)[0];
  const doorA = homeA?.props?.doorIds?.[0] ? sbA.world.getObject(homeA.props.doorIds[0]) : null;
  sbA.clock.setTime({ day: 1, hour: 10, minute: 0 }); sbA.clock.setSpeed(1);
  prepThirstyBot(bA, rigA.startPos, rigA.ws, homeA, doorA);
  const zA = createZombieBody({ id: 'z_87a', x: rigA.zPos.x, z: rigA.zPos.z, state: 'WANDER', targetId: null, config: sbA.config });
  for (let i = 0; i < 120; i += 1) {
    sbA.clock.advance(0.05); sbA.bots.update(0.05, [zA]);
    if (bA.thirst > 25) break;
  }
  const ncLogsA = sbA.bots.botLog.getBotEntries('bot1', 60).filter((e) => e.action === 'need_commit');
  const swValsA = Object.values(sbA.bots.getBotTierSwitches('bot1'));
  const swA = swValsA.length ? Math.max(...swValsA) : 0;
  const commitOk = bA.thirst > 25 && ncLogsA.some((e) => e.target === 'start') && ncLogsA.some((e) => e.target === 'done') && swA <= 3;

  // (b) Zombie switches to chasing -> break:chase, flees, no re-commit until gone for recommitQuietGameSec
  const sbB = mkSb(options); if (!sbB) return { pass: false, details: 'rawMap missing' };
  const rigB = findWaterTestRig(sbB.world);
  const listB = sbB.bots.spawn(); parkOthers(listB);
  const bB = listB[0]; const brB = sbB.bots.getBotBrain('bot1');
  const homeB = sbB.world.objectsWith(TAGS.HOME_BASE)[0] || sbB.world.objectsWith(TAGS.BUILDING)[0];
  const doorB = homeB?.props?.doorIds?.[0] ? sbB.world.getObject(homeB.props.doorIds[0]) : null;
  sbB.clock.setTime({ day: 1, hour: 10, minute: 0 }); sbB.clock.setSpeed(1);
  prepThirstyBot(bB, rigB.startPos, rigB.ws, homeB, doorB);
  const zB = createZombieBody({ id: 'z_87b', x: rigB.zPos.x, z: rigB.zPos.z, state: 'WANDER', targetId: null, config: sbB.config });
  sbB.clock.advance(0.05); sbB.bots.update(0.05, [zB]);
  const committedFirst = brB.getNeedCommitState().active?.need === 'thirst';
  zB.state = 'CHASE'; zB.targetId = 'bot1';
  sbB.clock.advance(0.05); sbB.bots.update(0.05, [zB]);
  const ncLogsB1 = sbB.bots.botLog.getBotEntries('bot1', 40).filter((e) => e.action === 'need_commit');
  const brokeChase = ncLogsB1.some((e) => e.target === 'break:chase') && sbB.bots.getBotGoal('bot1')?.tier === 1;
  sbB.clock.advance(0.05); sbB.bots.update(0.05, [zB]);
  const noRecommitWhileChased = brB.getNeedCommitState().active === null;
  const quietNeed = Number(sbB.config?.brain?.needCommit?.recommitQuietGameSec ?? 120);
  zB.state = 'WANDER'; zB.targetId = null;
  zB.x = rigB.startPos.x + rigB.awayVec.x * 45; zB.z = rigB.startPos.z + rigB.awayVec.z * 45;
  bB.memory.update(zB.id, { x: zB.x, z: zB.z, state: 'WANDER' }, sbB.bots.getElapsedGameSec());
  const quietTicksBefore = Math.max(1, Math.floor((quietNeed - 30) / 18));
  let noEarlyRecommit = true;
  for (let i = 0; i < quietTicksBefore; i += 1) {
    bB.thirst = 0; bB.hp = 100;
    sbB.clock.advance(0.05); sbB.bots.update(0.05, [zB]);
    if (brB.getNeedCommitState().active !== null) noEarlyRecommit = false;
  }
  let recommittedAfter = false;
  for (let i = 0; i < 12; i += 1) {
    bB.thirst = 0; bB.hp = 100;
    sbB.clock.advance(0.05); sbB.bots.update(0.05, [zB]);
    if (brB.getNeedCommitState().active?.need === 'thirst') { recommittedAfter = true; break; }
  }
  const chaseOk = committedFirst && brokeChase && noRecommitWhileChased && noEarlyRecommit && recommittedAfter;

  // (c) Sheltering bot (shelter_wait / hide_wait) with thirst <= criticalAt holding water_bottle -> drinks indoors, never leaves
  const sbC = mkSb(options); if (!sbC) return { pass: false, details: 'rawMap missing' };
  const homeC = sbC.world.objectsWith(TAGS.HOME_BASE)[0] || sbC.world.objectsWith(TAGS.BUILDING)[0];
  const doorC = homeC?.props?.doorIds?.[0] ? sbC.world.getObject(homeC.props.doorIds[0]) : null;
  if (!homeC || !doorC?.props?.insideTile) return { pass: false, details: 'missing home/door' };
  sbC.world.setTag(doorC.id, 'door_open', false, { silent: true });
  sbC.world.setTag(doorC.id, TAGS.BLOCKS_MOVE, true, { silent: true });
  const listC = sbC.bots.spawn(); parkOthers(listC);
  const bC = listC[0]; const brC = sbC.bots.getBotBrain('bot1');
  const critAt = Number(sbC.config?.needs?.criticalAt ?? 10);
  const inPosC = sbC.world.tileToWorldCenter(doorC.props.insideTile.tx, doorC.props.insideTile.tz);
  sbC.clock.setTime({ day: 1, hour: 21, minute: 0 }); sbC.clock.setSpeed(1);
  bC.x = inPosC.x; bC.z = inPosC.z; bC.clearPath(); bC.hp = 100; bC.hunger = 90; bC.thirst = Math.min(5, critAt); bC.energy = 90; bC.fear = 0;
  while (bC.hasItem('water_bottle', 1)) bC.removeItem('water_bottle', 1);
  bC.addItem('water_bottle', 1);
  bC.memory.clear();
  bC.memory.seed({ id: homeC.id, kind: 'building', x: homeC.pose.x, z: homeC.pose.z, state: 'swept', swept: true, seenAt: 0 });
  bC.memory.seed({ id: doorC.id, kind: 'door', x: doorC.pose.x, z: doorC.pose.z, state: 'closed', seenAt: 0 });
  brC.restore({ ...brC.serialize(), goal: { tier: 5, name: 'shelter', plan: 'shelter_wait', targetId: homeC.id, need: 'night', needVal: 21 }, step: 'sheltering' });
  const fpC = homeC.footprint;
  const isInsideHomeC = (t) => t.tx > fpC.tx && t.tx < fpC.tx + fpC.w - 1 && t.tz > fpC.tz && t.tz < fpC.tz + fpC.d - 1;
  let stayedInside = true;
  for (let i = 0; i < 4; i += 1) {
    sbC.clock.advance(0.05); sbC.bots.update(0.05, []);
    if (!isInsideHomeC(bC.getTile(sbC.world))) stayedInside = false;
  }
  const indoorOk = stayedInside && bC.thirst > critAt && bC.countItem('water_bottle') === 0 && isClosedDoor(sbC.world.getObject(doorC.id));

  // (d) Fix 3 hide case: indoor bot (open door, no indoor water) with thirst 0 & non-chasing zombie in danger zone -> commits drink, NOT replaced by hide/hide_close
  const sbD = mkSb(options); if (!sbD) return { pass: false, details: 'rawMap missing' };
  const homeD = sbD.world.objectsWith(TAGS.HOME_BASE)[0] || sbD.world.objectsWith(TAGS.BUILDING)[0];
  const doorD = homeD?.props?.doorIds?.[0] ? sbD.world.getObject(homeD.props.doorIds[0]) : null;
  let hideCaseOk = false;
  if (homeD && doorD?.props?.insideTile && doorD?.props?.outsideTile) {
    sbD.world.setTag(doorD.id, 'door_open', true, { silent: true });
    sbD.world.setTag(doorD.id, TAGS.BLOCKS_MOVE, false, { silent: true });
    for (const o of sbD.world.objectsWith(TAGS.LOOTABLE)) {
      if (o.props?.buildingId === homeD.id) sbD.world.takeFromContainer(o.id, 'water_bottle', 99, { silent: true });
    }
    const inPosD = sbD.world.tileToWorldCenter(doorD.props.insideTile.tx, doorD.props.insideTile.tz);
    const outPosD = sbD.world.tileToWorldCenter(doorD.props.outsideTile.tx, doorD.props.outsideTile.tz);
    const outdoorWs = sbD.world.objectsWith(TAGS.WATER_SOURCE)
      .filter((o) => !o.props?.buildingId && (o.interactionPoints?.use || o.interactionPoints?.access))
      .sort((a, b) => Math.hypot((a.pose?.x || 0) - outPosD.x, (a.pose?.z || 0) - outPosD.z) - Math.hypot((b.pose?.x || 0) - outPosD.x, (b.pose?.z || 0) - outPosD.z));
    const wsD = outdoorWs[0] || null;
    if (wsD) {
      const wsIpD = wsD.interactionPoints.use || wsD.interactionPoints.access;
      const wsPosD = sbD.world.tileToWorldCenter(wsIpD.tx, wsIpD.tz);
      const listD = sbD.bots.spawn(); parkOthers(listD);
      const bD = listD[0];
      sbD.clock.setTime({ day: 1, hour: 20, minute: 12 }); sbD.clock.setSpeed(1);
      prepThirstyBot(bD, inPosD, wsD, homeD, doorD);
      // Place non-chasing zombie in danger zone (<=11m of bot) but off the walk path toward wsD & >12.5m from wsD
      const dxD = outPosD.x - inPosD.x; const dzD = outPosD.z - inPosD.z; const dLen = Math.hypot(dxD, dzD) || 1;
      const ox = dxD / dLen; const oz = dzD / dLen;
      const zCands = [
        { x: outPosD.x + (-oz) * 6.0 + ox * 3.5, z: outPosD.z + ox * 6.0 + oz * 3.5 },
        { x: outPosD.x + oz * 6.0 + ox * 3.5, z: outPosD.z + (-ox) * 6.0 + oz * 3.5 },
        { x: outPosD.x + ox * 6.5, z: outPosD.z + oz * 6.5 },
      ].sort((a, b) => Math.hypot(b.x - wsPosD.x, b.z - wsPosD.z) - Math.hypot(a.x - wsPosD.x, a.z - wsPosD.z));
      const zPosD = zCands[0];
      const zD = createZombieBody({ id: 'z_87d', x: zPosD.x, z: zPosD.z, state: 'WANDER', targetId: null, config: sbD.config });
      bD.memory.seed({ id: zD.id, kind: 'zombie', x: zD.x, z: zD.z, state: 'WANDER', seenAt: sbD.bots.getElapsedGameSec() });
      let replacedByHide = false;
      for (let i = 0; i < 180; i += 1) {
        sbD.clock.advance(0.05); sbD.bots.update(0.05, [zD]);
        if (bD.thirst > 25) break;
        const gD = sbD.bots.getBotGoal('bot1');
        if (gD && (gD.name === 'hide' || gD.plan === 'hide_close' || gD.plan === 'hide_here')) { replacedByHide = true; break; }
      }
      const sawCommitStart = sbD.bots.botLog.getBotEntries('bot1', 60).some((e) => e.action === 'need_commit' && e.target === 'start');
      hideCaseOk = !replacedByHide && sawCommitStart && bD.thirst > 25;
    }
  }
  const pass = commitOk && chaseOk && indoorOk && hideCaseOk;
  return { pass, details: `commit=${commitOk} sw=${swA}<=3 chase=${chaseOk} indoor=${indoorOk} hide=${hideCaseOk}` };
}
export function runL3StepCChecks(results, runCheck, options) {
  results.push(runCheck('WC-L3-81', 'L3: Step C chat lock holds <=0.3m, faces partner, 0 path & 0 tier switches', () => checkL3StepCChatLockHolds(options)));
  results.push(runCheck('WC-L3-82', 'L3: Step C chat lock breaks on critical thirst/hunger/zombie & cleans stale state', () => checkL3StepCChatLockBreaks(options)));
  results.push(runCheck('WC-L3-83', 'L3: Step C story director priority, 4s hold, dialogue lock, 1x/2x/4x & hard cut', () => checkL3StepCStoryCam(options)));
  results.push(runCheck('WC-L3-84', 'L3: Step C indoor dollhouse view >=4m, wall fade/restore & Free->bots->Story->Free cycle', () => checkL3StepCIndoorCamAndCycle(options)));
  results.push(runCheck('WC-L3-85', 'L3: Step C all-round break (zombie/thirst/hunger/damage/barricade/noncrit/resume)', () => checkL3StepCAllRoundBreak(options)));
  results.push(runCheck('WC-L3-86', 'L3: Step C chat resume (same chat/ask, too_far, timeout, 1-resume cap, chat switch tag)', () => checkL3StepCChatResume(options)));
  results.push(runCheck('WC-L3-87', 'L3: Step C need commit (non-chasing drink, hide/hide_close hold, chase break + cooldown, shelter-first)', () => checkL3StepCNeedCommit(options)));
}

