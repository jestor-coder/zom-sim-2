// === WORLD_CHECK_L3_GARDEN ===
// Pure Layer 3 Vegetable Garden light checks (WC-L3-51..54) + registers HEAVY WC-L3-55.
// Zero network calls, zero Three.js, zero DOM, zero window.

import { TAGS, planGardenPlots, isPlotRipe, resolveGardenConfig } from '../world/worldIndex.js';
import { computePerimeterLayout } from '../world/fencePerimeter.js';
import { createBotBody } from '../bots/botBody.js';
import { createNeedsBrain } from '../bots/needsBrain.js';
import { harvestGarden, tendGarden } from '../bots/botActions.js';
import { makeL3Sandbox } from './worldCheckL3Step2Heavy.js';
import { checkL3GardenTwentyDaySurvival } from './worldCheckL3GardenHeavy.js';

export { checkL3GardenTwentyDaySurvival };

// === WC-L3-51: GARDEN PLACEMENT (3-5 PLOTS, WALKABLE, CLEAN, DETERMINISTIC, WC-10 OK) ===
export function checkL3GardenPlacement(options = {}) {
  const sb1 = makeL3Sandbox(options, 1351);
  const sb2 = makeL3Sandbox(options, 1351);
  if (!sb1 || !sb2) return { pass: false, details: 'rawMap missing' };
  const { world, config } = sb1;
  const plots1 = world.objectsWith(TAGS.GARDEN);
  const plots2 = sb2.world.objectsWith(TAGS.GARDEN);

  const countOk = plots1.length >= 3 && plots1.length <= 5;
  const detOk = plots1.length === plots2.length && plots1.every((p, i) => p.tx === plots2[i].tx && p.tz === plots2[i].tz && p.props?.buildingId === plots2[i].props?.buildingId);
  const uniqueHouses = new Set(plots1.map((p) => p.props?.buildingId)).size === plots1.length;

  const forbidden = new Set();
  for (const o of world.getObjects()) {
    if (o.kind === 'door') {
      forbidden.add(`${o.tx},${o.tz}`);
      if (o.props?.insideTile) forbidden.add(`${o.props.insideTile.tx},${o.props.insideTile.tz}`);
      if (o.props?.outsideTile) forbidden.add(`${o.props.outsideTile.tx},${o.props.outsideTile.tz}`);
    }
    if (o.kind === 'window') {
      forbidden.add(`${o.tx},${o.tz}`);
      if (o.props?.insideTile) forbidden.add(`${o.props.insideTile.tx},${o.props.insideTile.tz}`);
      if (o.props?.outsideTile) forbidden.add(`${o.props.outsideTile.tx},${o.props.outsideTile.tz}`);
    }
  }
  for (const home of world.objectsWith(TAGS.HOME_BASE)) {
    const lay = computePerimeterLayout(world, home.id);
    for (const p of [...lay.fences, ...lay.gates]) forbidden.add(`${p.tx},${p.tz}`);
  }

  let tilesOk = true;
  for (const p of plots1) {
    if (forbidden.has(`${p.tx},${p.tz}`) || !world.isWalkable(p.tx, p.tz)) { tilesOk = false; break; }
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (!world.isWalkable(p.tx + dx, p.tz + dz)) { tilesOk = false; break; }
    }
    const ip = p.interactionPoints?.search;
    if (!ip || !world.isWalkable(ip.tx, ip.tz)) tilesOk = false;
  }

  // Verify WC-10 open home yard still unaffected (0 blocked yard tiles, 0 fences)
  const yards = world.getPlaces().filter((pl) => pl.tags.includes('yard'));
  const home = world.objectsWith(TAGS.HOME_BASE)[0];
  let wc10Ok = Boolean(yards.length && home);
  if (wc10Ok) {
    const y = yards[0].bounds; const h = home.footprint;
    for (let z = y.tz; z < y.tz + y.d; z += 1) {
      for (let x = y.tx; x < y.tx + y.w; x += 1) {
        if (x >= h.tx && x < h.tx + h.w && z >= h.tz && z < h.tz + h.d) continue;
        if (!world.isWalkable(x, z)) wc10Ok = false;
      }
    }
  }

  const replan = planGardenPlots(world, config, world.getSeed());
  const pass = countOk && detOk && uniqueHouses && tilesOk && wc10Ok && replan.length <= 5;
  return {
    pass,
    details: pass
      ? `${plots1.length} deterministic plots across ${uniqueHouses ? plots1.length : '?'} house yards, all walkable/clear, WC-10 OK`
      : `count=${plots1.length} det=${detOk} uniq=${uniqueHouses} tiles=${tilesOk} wc10=${wc10Ok}`,
  };
}

// === WC-L3-52: GARDEN REGROWTH AFTER garden.regrowDays ===
export function checkL3GardenRegrowth(options = {}) {
  const sb = makeL3Sandbox(options, 1352);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, clock, config } = sb;
  const gCfg = resolveGardenConfig(config);
  const plot = world.objectsWith(TAGS.GARDEN)[0];
  if (!plot) return { pass: false, details: 'no garden plot' };

  const ip = plot.interactionPoints.search;
  const pos = world.tileToWorldCenter(ip.tx, ip.tz);
  const bot = createBotBody({ id: 'b_g52', x: pos.x, z: pos.z, hp: 100, hunger: 50, thirst: 90, energy: 90, config });

  // Advance to first ripening and harvest
  const firstDay = 1 + Math.ceil(gCfg.firstRipeDays);
  clock.setTime({ day: firstDay, hour: 12, minute: 0 });
  const now1 = world.getGameTimeSec();
  const h1 = harvestGarden(bot, world, plot.id, config, { nowGameSec: now1 });
  const got1 = h1.ok && h1.qty === gCfg.yield;

  // regrowDays - eps -> NOT ripe
  const epsSec = 1800;
  const beforeReady = now1 + gCfg.regrowDays * 86400 - epsSec;
  const notRipeBefore = !isPlotRipe(world.getObject(plot.id), beforeReady);
  const failEarly = harvestGarden(bot, world, plot.id, config, { nowGameSec: beforeReady });

  // regrowDays + eps -> RIPE with garden.yield food
  const afterReady = now1 + gCfg.regrowDays * 86400 + epsSec;
  const ripeAfter = isPlotRipe(world.getObject(plot.id), afterReady);
  const h2 = harvestGarden(bot, world, plot.id, config, { nowGameSec: afterReady });
  const got2 = h2.ok && h2.qty === gCfg.yield;

  const pass = got1 && notRipeBefore && failEarly.reason === 'not_ripe' && ripeAfter && got2;
  return {
    pass,
    details: pass
      ? `harvest1=+${h1.qty} food; regrowDays(${gCfg.regrowDays}d)-eps not_ripe; +eps ripe & harvest2=+${h2.qty}`
      : `got1=${got1} before=${notRipeBefore}/${failEarly.reason} after=${ripeAfter}/${got2}`,
  };
}

// === WC-L3-53: HUNGRY BOT PICKS T2 harvest_garden & SKIPS GUARDED PLOT ===
export function checkL3GardenHarvestAndGuard(options = {}) {
  const sb = makeL3Sandbox(options, 1353);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, clock, config } = sb;
  const gCfg = resolveGardenConfig(config);
  const plot = world.objectsWith(TAGS.GARDEN)[0];
  if (!plot) return { pass: false, details: 'no garden plot' };

  clock.setTime({ day: 1 + Math.ceil(gCfg.firstRipeDays), hour: 12, minute: 0 });
  const nowSec = world.getGameTimeSec();
  world.updateGardenPlot(plot.id, { state: 'ripe', readyAtGameSec: nowSec - 60, contents: [{ item: 'food', qty: gCfg.yield }] }, { silent: true });

  const ip = plot.interactionPoints.search;
  const startPos = world.tileToWorldCenter(ip.tx, ip.tz);

  // 1. Unguarded ripe plot -> T2 eatFood plan harvest_garden -> harvests garden.yield food
  const bot = createBotBody({ id: 'b_g53', x: startPos.x, z: startPos.z, hp: 100, hunger: 5, thirst: 90, energy: 90, fear: 0, config });
  bot.memory.seed({ id: plot.id, kind: 'garden_plot', x: plot.pose.x, z: plot.pose.z, state: 'ripe', readyAtGameSec: nowSec - 60, seenAt: nowSec });
  const br = createNeedsBrain(0);
  br.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: nowSec, gameSec: 18 });
  const lp = br.getLastPick();
  const pickedHarvest = Boolean(lp && lp.tier === 2 && lp.name === 'eatFood' && lp.plan === 'harvest_garden');
  const gainedFood = bot.countItem('food') === gCfg.yield;

  // 2. Guarded plot (zombie remembered within guardedTargetM & <= guardedGraceSec) -> skipped
  world.updateGardenPlot(plot.id, { state: 'ripe', readyAtGameSec: nowSec - 60, contents: [{ item: 'food', qty: gCfg.yield }] }, { silent: true });
  const bGuard = createBotBody({ id: 'b_g53g', x: startPos.x, z: startPos.z, hp: 100, hunger: 5, thirst: 90, energy: 90, fear: 0, config });
  bGuard.memory.seed({ id: plot.id, kind: 'garden_plot', x: plot.pose.x, z: plot.pose.z, state: 'ripe', readyAtGameSec: nowSec - 60, seenAt: nowSec });
  // Zombie remembered 60s ago (> threatFreshSec 30s so T1 does not trigger, <= guardedGraceSec 120s so plot is guarded!)
  bGuard.memory.seed({ id: 'z_guard53', kind: 'zombie', x: plot.pose.x + 3, z: plot.pose.z, state: 'WANDER', seenAt: nowSec - 60 });
  const brG = createNeedsBrain(1);
  brG.tick(bGuard, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: nowSec, gameSec: 18 });
  const lpG = brG.getLastPick();
  const skippedGuarded = Boolean(lpG && lpG.targetId !== plot.id && lpG.plan !== 'harvest_garden');

  const pass = pickedHarvest && gainedFood && skippedGuarded;
  return {
    pass,
    details: pass
      ? `T2 eatFood(harvest_garden) yielded +${bot.countItem('food')} food; guarded plot skipped (${lpG.name}/${lpG.plan})`
      : `pick=${lp?.tier}/${lp?.name}/${lp?.plan} food=${bot.countItem('food')} guardSkip=${skippedGuarded}(${lpG?.plan}/${lpG?.targetId})`,
  };
}

// === WC-L3-54: TEND BOOSTS RIPENING, RESPECTS COOLDOWN & not_ripe DOES NOT PERMANENTLY BLACKLIST ===
export function checkL3GardenTendAndNotRipe(options = {}) {
  const sb = makeL3Sandbox(options, 1354);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, config } = sb;
  const gCfg = resolveGardenConfig(config);
  const plot = world.objectsWith(TAGS.GARDEN)[0];
  if (!plot) return { pass: false, details: 'no garden plot' };

  const ip = plot.interactionPoints.search;
  const pos = world.tileToWorldCenter(ip.tx, ip.tz);
  const bot = createBotBody({ id: 'b_g54', x: pos.x, z: pos.z, hp: 100, hunger: 5, thirst: 90, energy: 90, config });

  const now0 = world.getGameTimeSec();
  const remBefore = Number(plot.props.readyAtGameSec) - now0;
  const t1 = tendGarden(bot, world, plot.id, config, { nowGameSec: now0 });
  const remAfter = Number(world.getObject(plot.id).props.readyAtGameSec) - now0;
  const expectedRem = remBefore * (1 - gCfg.tendBoostPct / 100);
  const boostOk = t1.ok && Math.abs(remAfter - expectedRem) < 1;

  const t2 = tendGarden(bot, world, plot.id, config, { nowGameSec: now0 + 60 });
  const cdOk = !t2.ok && t2.reason === 'tend_cooldown';

  // Harvest while not ripe -> returns not_ripe, does NOT permanently blacklist the plot
  bot.memory.seed({ id: plot.id, kind: 'garden_plot', x: plot.pose.x, z: plot.pose.z, state: 'ripe', readyAtGameSec: now0 - 10, seenAt: now0 });
  const br = createNeedsBrain(0);
  br.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: now0, gameSec: 18 });
  const memAfter = bot.memory.get(plot.id);
  const updatedToGrowing = memAfter?.state === 'growing';
  const hNotRipe = harvestGarden(bot, world, plot.id, config, { nowGameSec: now0 });

  // Once ripe, same brain can still pick & harvest it (not blacklisted)
  const ripeAt = Number(world.getObject(plot.id).props.readyAtGameSec) + 60;
  world.updateGardenPlot(plot.id, { state: 'ripe', contents: [{ item: 'food', qty: gCfg.yield }] }, { silent: true });
  br.tick(bot, world, 0.05, { rng, botLog: bots.botLog, config, gameTimeSec: ripeAt, gameSec: 18 });
  const harvestedLater = bot.countItem('food') >= gCfg.yield;

  const pass = boostOk && cdOk && updatedToGrowing && hNotRipe.reason === 'not_ripe' && harvestedLater;
  return {
    pass,
    details: pass
      ? `tend cut rem ${Math.round(remBefore)}s->${Math.round(remAfter)}s (-${gCfg.tendBoostPct}%), cooldown OK, not_ripe updated memory & harvested later`
      : `boost=${boostOk} cd=${cdOk} grow=${updatedToGrowing} nr=${hNotRipe.reason} later=${harvestedLater}`,
  };
}

export function runL3GardenChecks(results, runCheck, options) {
  results.push(runCheck('WC-L3-51', 'L3: planGardenPlots places 3-5 walkable deterministic house-yard plots; WC-10 OK', () => checkL3GardenPlacement(options)));
  results.push(runCheck('WC-L3-52', 'L3: garden plot regrows after garden.regrowDays with garden.yield food', () => checkL3GardenRegrowth(options)));
  results.push(runCheck('WC-L3-53', 'L3: hungry bot picks T2 harvest_garden & gains food; guarded plot skipped', () => checkL3GardenHarvestAndGuard(options)));
  results.push(runCheck('WC-L3-54', 'L3: tendGarden boosts ripening & respects cooldown; not_ripe updates memory cleanly', () => checkL3GardenTendAndNotRipe(options)));
  results.push(runCheck('WC-L3-55', 'L3: 20d headless run (seed 1337, 4 bots, AI off): 0 starve/thirst deaths & <=6h hunger=0', () => checkL3GardenTwentyDaySurvival(options)));
}
