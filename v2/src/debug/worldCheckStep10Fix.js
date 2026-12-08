// === WORLD_CHECK_STEP10_FIX ===
// Pure Step 10 Fix 1 verification suite (NO Three.js, NO DOM, NO window):
// - WC-25: for every window and door, frame centre is within 0.05 m of its wall-hole
//   centre, and frame width/height matches the hole within 5%.
// - WC-26: every IP in the town is reachable from the home base and clear of blocker
//   collision boxes (lists every IP that fails).

import { createRng } from '../core/rng.js';
import { createEventBus } from '../core/events.js';
import { createGameClock } from '../clock/gameClock.js';
import { createWorld, parseMap, TAGS, isClosedDoor } from '../world/worldIndex.js';
import { createBotManager } from '../bots/botManager.js';
import { moveTo, closeDoor, barricadeDoor } from '../bots/botActions.js';

function getHomeStart(world) {
  const homes = world.objectsWith(TAGS.HOME_BASE);
  const pool = homes.length ? homes : world.objectsWith(TAGS.BUILDING);
  for (const b of pool) {
    const ent = world.getEntranceTile(b);
    if (ent && world.isWalkable(ent.tx, ent.tz)) return ent;
  }
  return null;
}

// === WC-25: WINDOW & DOOR FRAME ALIGNMENT (<= 0.01 m) + SQUARE WINDOW OPENINGS ===
export function checkOpeningFramesAligned(world, config, renderedBounds = null) {
  const openings = world.getObjects().filter((o) => o.kind === 'window' || o.kind === 'door');
  if (!openings.length) return { pass: false, details: 'no windows or doors found' };

  const maxCenterErrM = 0.01;
  const maxSizeRatio = 0.05;
  const winSizeTarget = Number(config?.windows?.size ?? 1.0);
  const sillTarget = Number(config?.windows?.sillHeight ?? 1.0);
  const frames = renderedBounds?.openingFrames;

  if (Array.isArray(frames) && frames.length > 0) {
    const byId = new Map(frames.map((f) => [f.id, f]));
    const fails = [];
    let maxCenterErr = 0;
    let maxSizePct = 0;
    let squareChecked = 0;

    for (const o of openings) {
      const rec = byId.get(o.id);
      if (!rec || !rec.holeBox || !rec.frameBox) {
        fails.push(`missing:${o.id}`);
        continue;
      }
      const hb = rec.holeBox;
      const fb = rec.frameBox;

      const hcx = (hb.minX + hb.maxX) * 0.5;
      const hcy = (hb.minY + hb.maxY) * 0.5;
      const hcz = (hb.minZ + hb.maxZ) * 0.5;
      const fcx = (fb.minX + fb.maxX) * 0.5;
      const fcy = (fb.minY + fb.maxY) * 0.5;
      const fcz = (fb.minZ + fb.maxZ) * 0.5;

      const cErr = Math.hypot(fcx - hcx, fcy - hcy, fcz - hcz);
      if (cErr > maxCenterErr) maxCenterErr = cErr;

      const hSpan = Math.max(hb.maxX - hb.minX, hb.maxZ - hb.minZ);
      const fSpan = Math.max(fb.maxX - fb.minX, fb.maxZ - fb.minZ);
      const hHeight = hb.maxY - hb.minY;
      const fHeight = fb.maxY - fb.minY;

      const spanErr = Math.abs(fSpan - hSpan) / Math.max(hSpan, 1e-4);
      const heightErr = Math.abs(fHeight - hHeight) / Math.max(hHeight, 1e-4);
      const sizePct = Math.max(spanErr, heightErr) * 100;
      if (sizePct > maxSizePct) maxSizePct = sizePct;

      if (cErr > maxCenterErrM || spanErr > maxSizeRatio || heightErr > maxSizeRatio) {
        fails.push(`${o.id}(cErr=${cErr.toFixed(4)}m,sz=${sizePct.toFixed(1)}%)`);
      }

      if (o.kind === 'window') {
        squareChecked += 1;
        if (Math.abs(hSpan - hHeight) > 0.005 || Math.abs(hSpan - winSizeTarget) > 0.01) {
          fails.push(`notSquare:${o.id}(${hSpan.toFixed(2)}x${hHeight.toFixed(2)})`);
        }
        if (Math.abs(hb.minY - sillTarget) > 0.01) {
          fails.push(`sill:${o.id}(${hb.minY.toFixed(2)}!=${sillTarget})`);
        }
      }
    }

    return {
      pass: squareChecked > 0 && fails.length === 0,
      details: fails.length
        ? fails.slice(0, 4).join('; ')
        : `${openings.length} frames (${squareChecked} square ${winSizeTarget}x${winSizeTarget}m windows) aligned (maxCenter=${maxCenterErr.toFixed(4)}m <= 0.01m, maxSize=${maxSizePct.toFixed(1)}%)`,
    };
  }

  // Headless (check.html): verify square window collision & opening numbers match settings.json -> windows
  const wallT = Number(config?.collision?.wallThicknessM) || 0.34;
  const fails = [];
  let winCount = 0;
  for (const o of openings) {
    if (!o.pose || !o.bounds) { fails.push(`noPose:${o.id}`); continue; }
    const thick = Math.min(o.bounds.sizeX, o.bounds.sizeZ);
    if (Math.abs(thick - wallT) > 0.01) fails.push(`thick:${o.id}`);
    if (o.kind === 'window') {
      winCount += 1;
      const wSpan = Math.max(o.bounds.sizeX, o.bounds.sizeZ);
      const wHeight = o.bounds.sizeY;
      if (Math.abs(wSpan - wHeight) > 0.005 || Math.abs(wSpan - winSizeTarget) > 0.01) {
        fails.push(`notSquare:${o.id}(${wSpan.toFixed(2)}x${wHeight.toFixed(2)})`);
      }
      if (Math.abs((o.bounds.minY ?? 0) - sillTarget) > 0.01) {
        fails.push(`sill:${o.id}`);
      }
    }
  }
  return {
    pass: winCount > 0 && fails.length === 0,
    details: fails.length
      ? fails.slice(0, 4).join('; ')
      : `${winCount} square ${winSizeTarget}x${winSizeTarget}m windows (sill=${sillTarget}m) + ${openings.length - winCount} doors verified`,
  };
}

// === WC-26: EVERY IP IN THE TOWN IS REACHABLE FROM HOME BASE ===
export function checkAllTownIpsReachable(world, config) {
  const start = getHomeStart(world);
  if (!start) return { pass: false, details: 'no walkable home_base start tile' };

  const botRadius = Number(config?.bots?.radiusM ?? 0.35);
  const lockedBldgs = new Set(
    world.objectsWith(TAGS.BUILDING)
      .filter((b) => b.props?.locked === true)
      .map((b) => b.id)
  );
  const lockedDoors = world.objectsWith(TAGS.ENTRANCE).filter(
    (o) => o.kind === 'door' && o.props?.locked === true
  );

  // Pass 1: Current state — every IP NOT inside a locked building must be reachable & collision-clear
  const reachPublic = world.floodFill(start);
  const unreachable = [];
  let totalIps = 0;

  const isInsideLockedBuilding = (obj, useKey) => {
    const bid = obj.props?.buildingId;
    if (!bid || !lockedBldgs.has(bid)) return false;
    if (obj.kind === 'door' && useKey === 'enter') return false;
    if (obj.kind === 'window' && useKey === 'outside') return false;
    return true;
  };

  for (const obj of world.getObjects()) {
    if (!obj.interactionPoints) continue;
    for (const [useKey, ip] of Object.entries(obj.interactionPoints)) {
      if (!ip || !Number.isFinite(ip.tx) || !Number.isFinite(ip.tz)) continue;
      totalIps += 1;
      if (isInsideLockedBuilding(obj, useKey)) continue;

      const c = world.tileToWorldCenter(ip.tx, ip.tz);
      if (!reachPublic.has(`${ip.tx},${ip.tz}`)) {
        unreachable.push(`${obj.id}.${useKey}@(${ip.tx},${ip.tz}):no_path`);
      } else if (!world.isCircleClear(c.x, c.z, botRadius)) {
        unreachable.push(`${obj.id}.${useKey}@(${ip.tx},${ip.tz}):in_blocker`);
      }
    }
  }

  // Pass 2: Silently unlock locked doors (armoury, warehouse) so 100% of town IPs are verified
  try {
    for (const d of lockedDoors) world.setLocked(d.id, false, { silent: true });
    const reachAll = world.floodFill(start);
    for (const obj of world.getObjects()) {
      if (!obj.interactionPoints) continue;
      for (const [useKey, ip] of Object.entries(obj.interactionPoints)) {
        if (!ip || !Number.isFinite(ip.tx) || !Number.isFinite(ip.tz)) continue;
        if (!isInsideLockedBuilding(obj, useKey)) continue;

        const c = world.tileToWorldCenter(ip.tx, ip.tz);
        if (!reachAll.has(`${ip.tx},${ip.tz}`)) {
          unreachable.push(`${obj.id}.${useKey}@(${ip.tx},${ip.tz}):no_path_unlocked`);
        } else if (!world.isCircleClear(c.x, c.z, botRadius)) {
          unreachable.push(`${obj.id}.${useKey}@(${ip.tx},${ip.tz}):in_blocker`);
        }
      }
    }
  } finally {
    for (const d of lockedDoors) world.setLocked(d.id, true, { silent: true });
  }

  return {
    pass: totalIps > 0 && unreachable.length === 0,
    details: unreachable.length
      ? `${unreachable.length}/${totalIps} unreachable: ${unreachable.slice(0, 8).join(', ')}`
      : `all ${totalIps} town IPs reachable from home base & clear of blocker boxes`,
  };
}


// === WC-27: DOOR-AWARE WALKING (CLOSED DOOR AUTO-OPEN + BARRICADED BLOCKED) ===
export function checkDoorAwareWalking(options = {}) {
  const { rawMap, config, lootTables } = options;
  if (!rawMap) return { pass: false, details: 'rawMap missing for WC-27' };

  const seed = (Number(options.seed) || 1337) + 505;
  const events = createEventBus();
  const clock = createGameClock(config?.time || {}, { events });
  const rng = createRng(seed);
  const world = createWorld(parseMap(rawMap), { config, lootTables, clock, rng, events });
  const manager = createBotManager(world, { config, clock, rng });

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  if (!home) return { pass: false, details: 'missing home_base house' };

  const door = world.objectsWith(TAGS.ENTRANCE).find(
    (o) => o.kind === 'door' && o.props?.buildingId === home.id
  );
  if (!door || !door.props?.insideTile || !door.props?.outsideTile) {
    return { pass: false, details: 'missing home door inside/outside tiles' };
  }

  const inside = door.props.insideTile;
  const outside = door.props.outsideTile;
  const bot = manager.spawn()[0];

  // 1. Place bot inside the house and close the door
  const inWorld = world.tileToWorldCenter(inside.tx, inside.tz);
  bot.x = inWorld.x;
  bot.z = inWorld.z;
  bot.clearPath();

  const clRes = closeDoor(bot, world, door.id);
  if (!clRes.ok || !isClosedDoor(world.getObject(door.id))) {
    return { pass: false, details: `failed to close door: ${clRes.reason}` };
  }

  // Closed door must be walkable in survivor mode so A* can route out of the house
  if (!world.isWalkable(door.tx, door.tz)) {
    return { pass: false, details: 'closed door was marked unwalkable in survivor navGrid' };
  }

  const mv = moveTo(bot, world, outside);
  if (!mv.ok) {
    return { pass: false, details: `bot could not path out through closed door: ${mv.reason}` };
  }

  // Step bot movement — it must stop at the door, run openDoor (logged), leave it open, and walk outside
  let autoOpenedId = null;
  let arrived = false;
  for (let i = 0; i < 200; i += 1) {
    const st = bot.stepMovement(world, 0.05);
    if (st.openedDoor) autoOpenedId = st.openedDoor;
    if (st.arrived) { arrived = true; break; }
    if (st.blocked) return { pass: false, details: 'bot got blocked trying to walk out through closed door' };
  }

  const endTile = bot.getTile(world);
  if (!arrived || endTile.tx !== outside.tx || endTile.tz !== outside.tz) {
    return { pass: false, details: `bot failed to reach outside (${endTile.tx},${endTile.tz} vs ${outside.tx},${outside.tz})` };
  }
  if (autoOpenedId !== door.id) {
    return { pass: false, details: 'bot did not trigger auto openDoor while exiting' };
  }
  const doorAfter = world.getObject(door.id);
  if (isClosedDoor(doorAfter) || doorAfter.tags.includes(TAGS.BLOCKS_MOVE)) {
    return { pass: false, details: 'door was not left open behind the bot' };
  }
  const loggedOpen = manager.botLog.getBotEntries(bot.id, 10).some(
    (e) => e.action === 'openDoor' && e.target === door.id && e.ok === true
  );
  if (!loggedOpen) {
    return { pass: false, details: 'auto openDoor was not recorded in botLog' };
  }

  // 2. Barricaded door must stay BLOCKED: bot inside cannot path out
  bot.x = inWorld.x;
  bot.z = inWorld.z;
  bot.clearPath();
  bot.addItem('wood', 2);

  const barRes = barricadeDoor(bot, world, door.id);
  if (!barRes.ok) return { pass: false, details: `barricadeDoor failed: ${barRes.reason}` };
  if (world.isWalkable(door.tx, door.tz)) {
    return { pass: false, details: 'barricaded door was marked walkable' };
  }
  if (world.findPath(inside, outside) !== null) {
    return { pass: false, details: 'bot was able to path through a barricaded door' };
  }
  if (moveTo(bot, world, outside).ok) {
    return { pass: false, details: 'moveTo succeeded through a barricaded door' };
  }

  return {
    pass: true,
    details: `bot opened closed ${door.id} (logged), walked outside leaving it open, and could not path through barricaded door`,
  };
}
