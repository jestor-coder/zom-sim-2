// === WORLD_CHECK_L3_PART2 ===
// Pure Layer 3 Part 2 light startup checks (WC-L3-91..98), seed 1337, node-runnable.
// Zero long multi-day runs, zero real network, zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { planWave, resolveWavesConfig } from '../zombies/waves.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { createZombieBrain } from '../zombies/zombieBrain.js';
import { createHelicopterController, resolveHelipad } from '../endgame/helicopter.js';
import { buildEndScreenData, formatEndLogBlock } from '../ui/endScreen.js';
import { buildProjectPlanPrompt } from '../ai/prompt.js';
import { PROJECT_IDS } from '../bots/projects.js';
import { makeL3Sandbox, makeFakeKey, makeFakeGroqKey } from './worldCheckL3Step2Heavy.js';

const KEY_LEAK_RE = new RegExp('(?:s' + 'k-[A-Za-z0-9_-]{8,}|gs' + 'k_[A-Za-z0-9_-]{8,}|AI' + 'za[A-Za-z0-9_-]{16,})', 'i');
const HINT_WORD_RE = /(?:\b(?:go|must|should|urgent)\b|now!)/i;

// === WC-L3-91: HORDE PLAN (N7/14/21 -> 6/8/10 EVEN WITH 5 ALIVE, CAP 18, NO NORMAL WAVE) ===
export function checkL3Part2HordePlan(options = {}) {
  const cfg = resolveWavesConfig(options.config);
  const wCfg = { ...cfg, enabled: true };
  const h7 = planWave(7, 20, 5, wCfg);
  const h14 = planWave(14, 20, 5, wCfg);
  const h21 = planWave(21, 20, 5, wCfg);
  const capPartial = planWave(14, 20, 15, wCfg);
  const capFull = planWave(21, 20, 18, wCfg);
  const preHour = planWave(7, 19, 0, wCfg);
  const h7At0 = planWave(7, 20, 0, wCfg);

  const okSizes = h7?.kind === 'horde' && h7.size === 6 && h7.headsToBase === true &&
    h14?.kind === 'horde' && h14.size === 8 && h14.headsToBase === true &&
    h21?.kind === 'horde' && h21.size === 10 && h21.headsToBase === true;
  const okCap = capPartial?.kind === 'horde' && capPartial.size === 3 && capFull === null;
  const okNoNormal = preHour === null && h7At0?.kind === 'horde' && h7At0.size === 6;
  const pass = okSizes && okCap && okNoNormal;
  return {
    pass,
    details: pass
      ? 'N7/14/21 hordes 6/8/10 w/ 5 alive, cap 18 (15->3, 18->null), no normal wave on horde nights'
      : `sz=${okSizes} cap=${capPartial?.size}/${capFull} noNorm=${okNoNormal}`,
  };
}

// === WC-L3-92: SIEGE PLAN (N26-29 -> 4 EVEN WITH 10 ALIVE, CAP 14, NONE ON N25 & N30) ===
export function checkL3Part2SiegePlan(options = {}) {
  const cfg = resolveWavesConfig(options.config);
  const wCfg = { ...cfg, enabled: true };
  const nightsOk = [26, 27, 28, 29].every((d) => {
    const r = planWave(d, 20, 10, wCfg);
    return Boolean(r && r.kind === 'siege' && r.size === 4 && r.headsToBase === true);
  });
  const capPartial = planWave(27, 20, 12, wCfg);
  const capFull = planWave(28, 20, 14, wCfg);
  const n25Busy = planWave(25, 20, 5, wCfg);
  const n30Busy = planWave(30, 20, 5, wCfg);
  const n25Zero = planWave(25, 20, 0, wCfg);
  const n30Zero = planWave(30, 20, 0, wCfg);

  const okCap = capPartial?.kind === 'siege' && capPartial.size === 2 && capFull === null;
  const okBounds = n25Busy === null && n30Busy === null && n25Zero?.kind === 'night' && n30Zero?.kind === 'night';
  const pass = nightsOk && okCap && okBounds;
  return {
    pass,
    details: pass
      ? 'N26-29 siege=4 w/ 10 alive, cap 14 (12->2, 14->null), N25 & N30 give no siege'
      : `n26_29=${nightsOk} cap=${capPartial?.size}/${capFull} bounds=${okBounds}`,
  };
}

// === WC-L3-93: NORMAL WAVES UNCHANGED (NIGHTS 3-6) ===
export function checkL3Part2NormalWavesUnchanged(options = {}) {
  const cfg = resolveWavesConfig(options.config);
  const wCfg = { ...cfg, enabled: true };
  const noN2 = planWave(2, 20, 0, wCfg) === null;
  const noBefore20 = planWave(3, 19, 0, wCfg) === null;
  const okN3_6 = [3, 4, 5, 6].every((d) => {
    const r0 = planWave(d, 20, 0, wCfg);
    const r2 = planWave(d, 20, 2, wCfg);
    const r3 = planWave(d, 20, 3, wCfg);
    return r0?.kind === 'night' && r0.size === 3 && r0.headsToBase === false &&
      r2?.kind === 'night' && r2.size === 3 && r3 === null;
  });
  const capOk = planWave(4, 20, 11, { ...wCfg, maxAliveToSpawn: 12, maxAlive: 12 })?.size === 1;
  const pass = noN2 && noBefore20 && okN3_6 && capOk;
  return {
    pass,
    details: pass
      ? 'N3-6 normal waves unchanged (size 3 when alive<=2, null at 3 alive, cap 12, headsToBase=false)'
      : `n2=${noN2} pre20=${noBefore20} n3_6=${okN3_6} cap=${capOk}`,
  };
}

// === WC-L3-94: HORDE ZOMBIE HEADS TO BASE WHEN NO BOT SEEN; CHASES BOT WHEN SEEN ===
export function checkL3Part2HeadToBase(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const door = home?.props?.doorIds?.[0] ? world.getObject(home.props.doorIds[0]) : null;
  const targetTile = door?.props?.outsideTile || (home ? world.getEntranceTile(home) : null);
  if (!home || !targetTile) return { pass: false, details: 'missing home base' };
  const basePos = world.tileToWorldCenter(targetTile.tx, targetTile.tz);

  // Pick a walkable outdoor tile ~10-16m away from base
  const { size } = world.getMapInfo();
  let startTile = null;
  for (let rad = 5; rad <= 9 && !startTile; rad += 1) {
    for (const [dx, dz] of [[0, -rad], [0, rad], [-rad, 0], [rad, 0]]) {
      const tx = targetTile.tx + dx; const tz = targetTile.tz + dz;
      if (tx < 2 || tz < 2 || tx >= size - 2 || tz >= size - 2) continue;
      if (!world.isWalkable(tx, tz, { mode: 'zombie' })) continue;
      const p = world.findPath({ tx, tz }, targetTile, { mode: 'zombie', adjacent: true });
      if (p && p.length >= 4) { startTile = { tx, tz }; break; }
    }
  }
  if (!startTile) return { pass: false, details: 'no walkable start tile near base' };
  const startPos = world.tileToWorldCenter(startTile.tx, startTile.tz);

  // 1. No bot in sight -> horde zombie moves toward base target
  const zBase = createZombieBody({
    id: 'z_horde_94', x: startPos.x, z: startPos.z, config,
    headsToBase: true, baseTarget: { tx: targetTile.tx, tz: targetTile.tz, x: basePos.x, z: basePos.z, buildingId: home.id },
  });
  const br1 = createZombieBrain();
  const dist0 = Math.hypot(zBase.x - basePos.x, zBase.z - basePos.z);
  for (let i = 0; i < 80; i += 1) {
    br1.tick(zBase, world, 0.05, { survivors: [], perc: world, rng, botLog: bots.botLog, config });
  }
  const dist1 = Math.hypot(zBase.x - basePos.x, zBase.z - basePos.z);
  const movedTowardBase = dist1 < dist0 - 2.0;

  // Touch base door -> logs [wave] base_reached zombie=z_horde_94 once
  zBase.x = basePos.x; zBase.z = basePos.z; zBase.clearPath();
  br1.tick(zBase, world, 0.05, { survivors: [], perc: world, rng, botLog: bots.botLog, config });
  br1.tick(zBase, world, 0.05, { survivors: [], perc: world, rng, botLog: bots.botLog, config });
  const baseReachLogs = bots.botLog.getEntries().filter((e) => e.action === 'wave' && e.target === 'base_reached zombie=z_horde_94');
  const loggedOnce = baseReachLogs.length === 1;

  // 2. Horde zombie that sees a bot chases it
  const sList = bots.spawn();
  const bot = sList[0];
  bot.x = startPos.x; bot.z = startPos.z; bot.clearPath();
  const zSee = createZombieBody({
    id: 'z_horde_see', x: startPos.x, z: startPos.z, config,
    headsToBase: true, baseTarget: { tx: targetTile.tx, tz: targetTile.tz, x: basePos.x, z: basePos.z, buildingId: home.id },
  });
  // Place zSee 4m away with clear LOS
  for (const [dx, dz] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) {
    const tx = startTile.tx + dx; const tz = startTile.tz + dz;
    if (!world.isWalkable(tx, tz, { mode: 'zombie' })) continue;
    const c = world.tileToWorldCenter(tx, tz);
    if (world.hasLineOfSight(c, { x: bot.x, z: bot.z })) { zSee.x = c.x; zSee.z = c.z; break; }
  }
  const br2 = createZombieBrain();
  let chasedBot = false;
  for (let i = 0; i < 60; i += 1) {
    br2.tick(zSee, world, 0.05, { survivors: [bot], perc: world, rng, botLog: bots.botLog, config });
    if ((zSee.state === 'CHASE' || zSee.state === 'ATTACK') && zSee.targetId === bot.id) { chasedBot = true; break; }
  }

  const pass = movedTowardBase && loggedOnce && chasedBot;
  return {
    pass,
    details: pass
      ? `horde moved ${dist0.toFixed(1)}->${dist1.toFixed(1)}m to base, base_reached logged 1x, visible bot chased`
      : `move=${movedTowardBase}(${dist0.toFixed(1)}->${dist1.toFixed(1)}) log=${baseReachLogs.length} chase=${chasedBot}(${zSee.state})`,
  };
}

// === WC-L3-95: HELICOPTER (NONE BEFORE D30 06:00, LANDS 06:00, <=6M ESCAPED, DEPARTS 08:00 & RUN ENDS) ===
export function checkL3Part2Helicopter(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const pad = resolveHelipad(world, config);
  if (!pad) return { pass: false, details: 'no helipad found' };
  const list = bots.spawn();
  const bNear = list[0]; const bFar = list[1];
  bNear.x = pad.x + 3.0; bNear.z = pad.z; bNear.clearPath();
  bFar.x = pad.x + 12.0; bFar.z = pad.z; bFar.clearPath();

  let endedEvent = null;
  const heli = createHelicopterController({
    world, config, botLog: bots.botLog,
    onRunEnded: (ev) => { endedEvent = ev; },
  });

  // 1. Before D30 06:00 -> waiting, no escape
  clock.setTime({ day: 30, hour: 5, minute: 55 });
  heli.update(clock.getTime(), list);
  const beforeOk = !heli.isLanded() && !heli.isRunEnded() && !bNear.escaped;

  // 2. D30 06:00 -> lands at helipad, solid collider added, <=6m bot escapes, >6m stays
  clock.setTime({ day: 30, hour: 6, minute: 0 });
  heli.update(clock.getTime(), list);
  const landedOk = heli.isLanded() && !world.isCircleClear(pad.x, pad.z, 0.35);
  const escapedOk = bNear.escaped === true && !bFar.escaped &&
    bots.botLog.getEntries().some((e) => e.action === 'escape' && e.line === '[escape] bot1 D30 06:00');

  // 3. D30 08:00 -> departs, collider cleared, run ends
  clock.setTime({ day: 30, hour: 8, minute: 0 });
  heli.update(clock.getTime(), list);
  const departedOk = heli.isDeparted() && heli.isRunEnded() && endedEvent?.reason === 'helicopter_departed' &&
    world.isCircleClear(pad.x, pad.z, 0.35);

  const pass = beforeOk && landedOk && escapedOk && departedOk;
  return {
    pass,
    details: pass
      ? `helipad=${pad.id}: <06:00 none, 06:00 landed+solid, bot1(3m) escaped, 08:00 departed & run ended`
      : `before=${beforeOk} land=${landedOk} esc=${escapedOk} dep=${departedOk}`,
  };
}

// === WC-L3-96: END SCREEN DATA (ALL ROWS & TOTALS, ZERO KEY-LIKE TEXT) ===
export function checkL3Part2EndScreenData(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, clock } = sb;

  const list = bots.spawn();
  zombies.spawn(list);
  const fakeKey1 = makeFakeKey('96');
  const fakeKey2 = makeFakeGroqKey();

  list[0].escaped = true; list[0].escapedDay = 30; list[0].escapedAtStamp = 'D30 06:15'; list[0].heldItem = 'pistol';
  list[1].dead = true; list[1].deathCause = 'zombie1'; list[1].deathDay = 14; list[1].deathDiagLine = `[death] bot2 D14 21:00 by zombie1 cause=choice ${fakeKey1}`;
  list[2].dead = true; list[2].deathCause = 'starvation'; list[2].deathDay = 20; list[2].deathDiagLine = '[death] bot3 D20 12:00 by starvation cause=bug reason=need_no_progress';
  list[3].escaped = true; list[3].escapedDay = 30; list[3].escapedAtStamp = 'D30 07:10'; list[3].heldItem = 'rifle';
  bots.botLog.record({ day: 10, hour: 12, minute: 0 }, 'bot1', 'kill', 'zombie1 pistol', { ok: true, reason: 'killed' });
  bots.botLog.record({ day: 11, hour: 12, minute: 0 }, 'bot4', 'kill', 'zombie2 rifle', { ok: true, reason: 'killed' });
  clock.setTime({ day: 30, hour: 8, minute: 0 });

  const fakeAi = { getStats: () => ({ calls: 17 }) };
  const data = buildEndScreenData({
    bots: list, world, botManager: bots, zombieManager: zombies, aiController: fakeAi,
    clock, endReason: 'helicopter_departed', apiKeys: [fakeKey1, fakeKey2],
  });
  const logBlock = formatEndLogBlock(data, [fakeKey1, fakeKey2]);

  const rowsOk = data.rows.length === 4 &&
    data.rows[0].status === 'escaped' && data.rows[0].kills === 1 && data.rows[0].weapon === 'pistol' &&
    data.rows[1].status === 'died' && data.rows[1].deathDay === 14 && data.rows[1].deathTagCause === 'choice' &&
    data.rows[2].status === 'died' && data.rows[2].deathDay === 20;
  const totalsOk = data.totals.daysSurvived === 30 && data.totals.totalKills === 2 &&
    data.totals.gardensBuilt >= 1 && Number.isFinite(data.totals.fenceSegmentsBuilt) &&
    Number.isFinite(data.totals.hordesSurvived) && data.totals.aiCallsUsed === 17;
  const serialized = JSON.stringify(data) + '\n' + logBlock;
  const noKeys = !serialized.includes(fakeKey1) && !serialized.includes(fakeKey2) && !KEY_LEAK_RE.test(serialized);
  const hasLogLines = logBlock.includes('[end] reason=helicopter_departed') && logBlock.includes('[end] bot1');

  const pass = rowsOk && totalsOk && noKeys && hasLogLines;
  return {
    pass,
    details: pass
      ? '4 bot rows + all 6 totals + [end] log block verified, 0 keys'
      : `rows=${rowsOk} tot=${totalsOk} noKeys=${noKeys} log=${hasLogLines}`,
  };
}

// === WC-L3-97: BACKUP RULES (AI OFF NEVER RAIDS POLICE/ARMY; D30 05:00 TARGETS HELIPAD) ===
export function checkL3Part2BackupRules(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const list = bots.spawn();
  for (let i = 1; i < list.length; i += 1) { list[i].dead = true; list[i].hp = 0; list[i].clearPath(); }
  const bot = list[0];
  bot.hp = 100; bot.hunger = 95; bot.thirst = 95; bot.energy = 95; bot.fear = 0;
  bot.addItem('food', 4); bot.addItem('water_bottle', 3);

  // 1. Daytime D5 with AI off -> never targets police_station or any army building
  clock.setTime({ day: 5, hour: 10, minute: 0 }); clock.setSpeed(1);
  let raidedForbidden = false;
  for (let i = 0; i < 40; i += 1) {
    clock.advance(0.05);
    bots.update(0.05, []);
    const g = bots.getBotGoal('bot1');
    if (g?.targetId && /(?:police_station|army_armoury|army_barracks|army_watchtower)/i.test(g.targetId)) {
      raidedForbidden = true;
      break;
    }
  }

  // 2. D30 05:00 with AI off -> targets helipad
  const pad = resolveHelipad(world, config);
  clock.setTime({ day: 30, hour: 5, minute: 0 });
  bots.setElapsedGameSec(clock.getState().totalGameSeconds);
  bot.hp = 100; bot.hunger = 95; bot.thirst = 95; bot.energy = 95; bot.fear = 0;
  bots.getBotBrain('bot1').recheckPlan();
  let targetedHelipad = false;
  for (let i = 0; i < 20; i += 1) {
    clock.advance(0.05);
    bots.update(0.05, []);
    const g = bots.getBotGoal('bot1');
    if (g && (g.name === 'goHelipad' || g.plan === 'go_helipad' || g.plan === 'helipad_wait' || (pad && g.targetId === pad.id))) {
      targetedHelipad = true;
      break;
    }
  }

  const pass = !raidedForbidden && targetedHelipad;
  return {
    pass,
    details: pass
      ? `AI-off never raided police/army; D30 05:00 targeted ${pad?.id || 'helipad'}`
      : `forb=${raidedForbidden} heli=${targetedHelipad} goal=${bots.getBotGoal('bot1')?.name}/${bots.getBotGoal('bot1')?.targetId}`,
  };
}

// === WC-L3-98: HORDE, SIEGE & HELICOPTER FACT LINES ON RIGHT DAYS, NO HINT WORDS ===
export function checkL3Part2Facts(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const list = bots.spawn();
  const bot = list[0];
  bot.hp = 100; bot.hunger = 90; bot.thirst = 90; bot.energy = 90; bot.fear = 0;
  const buildAt = (day, hour, minute = 15) => {
    clock.setTime({ day, hour, minute });
    return buildProjectPlanPrompt({ body: bot, world, clock, brainState: { gameTimeSec: clock.getState().totalGameSeconds, visited: [] }, config, bots: list }, PROJECT_IDS);
  };

  const pD12 = buildAt(12, 6, 15);
  const pD22 = buildAt(22, 6, 15);
  const pD28 = buildAt(28, 6, 15);
  const pD29 = buildAt(29, 6, 15);
  const pD30 = buildAt(30, 4, 15);

  const hordeD12Ok = pD12.includes('next horde: night 14 (in 2 days), size 8');
  const hordeGoneD22 = !pD22.includes('next horde:');
  const siegeOk = pD12.includes('siege: nights 26-29, 4 per night') && pD22.includes('siege: nights 26-29, 4 per night');
  const heliHiddenD28 = !pD28.includes('helicopter: D30');
  const heliShownD29 = /helicopter: D30 06:00-08:00 at hospital helipad, \d+ m from base/.test(pD29);
  const heliShownD30 = /helicopter: D30 06:00-08:00 at hospital helipad, \d+ m from base/.test(pD30);
  const pickD29 = pD29.split('\n').find((l) => l.startsWith('PICK 1-3 from:')) || '';
  const pickD30 = pD30.split('\n').find((l) => l.startsWith('PICK 1-3 from:')) || '';
  const menuOk = !pickD29.includes('go_helipad') && pickD30.includes('go_helipad') &&
    pickD12IncludesRaids(pD12);

  const factLines = [pD12, pD22, pD29, pD30].flatMap((p) =>
    p.split('\n').filter((l) => l.startsWith('next horde:') || l.startsWith('siege:') || l.startsWith('helicopter:'))
  );
  const noHintWords = factLines.length >= 6 && factLines.every((l) => !HINT_WORD_RE.test(l));
  const lenOk = [pD12, pD22, pD28, pD29, pD30].every((p) => p.length < 1900);

  const pass = hordeD12Ok && hordeGoneD22 && siegeOk && heliHiddenD28 && heliShownD29 && heliShownD30 && menuOk && noHintWords && lenOk;
  return {
    pass,
    details: pass
      ? `D12 horde+siege OK, D22 horde gone, D28 no heli, D29+ heli w/ dist OK, D30 04:15 go_helipad in PICK, 0 hints`
      : `h12=${hordeD12Ok} h22=${hordeGoneD22} sg=${siegeOk} noH28=${heliHiddenD28} h29=${heliShownD29} h30=${heliShownD30} m=${menuOk} hint=${noHintWords} len=${lenOk}`,
  };
}

function pickD12IncludesRaids(prompt) {
  const line = prompt.split('\n').find((l) => l.startsWith('PICK 1-3 from:')) || '';
  return line.includes('raid_police') && line.includes('raid_army');
}

export function runL3Part2Checks(results, runCheck, options) {
  results.push(runCheck('WC-L3-91', 'L3: Part 2 horde plan (N7/14/21 sizes 6/8/10 w/ 5 alive, cap 18, no normal wave)', () => checkL3Part2HordePlan(options)));
  results.push(runCheck('WC-L3-92', 'L3: Part 2 siege plan (N26-29 size 4 w/ 10 alive, cap 14, none on N25/N30)', () => checkL3Part2SiegePlan(options)));
  results.push(runCheck('WC-L3-93', 'L3: Part 2 normal night waves unchanged (N3-6)', () => checkL3Part2NormalWavesUnchanged(options)));
  results.push(runCheck('WC-L3-94', 'L3: Part 2 horde zombie heads to base & logs base_reached; chases visible bot', () => checkL3Part2HeadToBase(options)));
  results.push(runCheck('WC-L3-95', 'L3: Part 2 helicopter lands D30 06:00, <=6m bot escapes, leaves 08:00 & ends run', () => checkL3Part2Helicopter(options)));
  results.push(runCheck('WC-L3-96', 'L3: Part 2 end screen data has all rows, totals & [end] log with 0 keys', () => checkL3Part2EndScreenData(options)));
  results.push(runCheck('WC-L3-97', 'L3: Part 2 backup never raids police/army; targets helipad on D30 05:00', () => checkL3Part2BackupRules(options)));
  results.push(runCheck('WC-L3-98', 'L3: Part 2 horde/siege/helicopter facts on right days with 0 hint words', () => checkL3Part2Facts(options)));
}
