// === ESCAPE_OTHER_EXIT ===
// Pure indoor escape helper: when a bot is indoors, fleeing a threat, and its primary door
// is blocked or near the threat, pick another usable door of the same building first, or
// fall back to breaking + climbing a reachable window of that building leading outside.
// Uses only openings of the building the bot is currently inside. Zero Three.js/DOM/window.

function tileDistM(world, a, b) {
  const aw = world.tileToWorldCenter(a.tx, a.tz);
  const bw = world.tileToWorldCenter(b.tx, b.tz);
  return Math.hypot(aw.x - bw.x, aw.z - bw.z);
}

function pointDistToTileM(world, pt, tile) {
  const tw = world.tileToWorldCenter(tile.tx, tile.tz);
  return Math.hypot(tw.x - pt.x, tw.z - pt.z);
}

function isDoorBlockedOrThreatened(world, door, threat, doorThreatM) {
  if (!door) return true;
  if (door.props?.locked || door.props?.state === 'barricaded' || door.props?.boarded) return true;
  const outT = door.props?.outsideTile || world.interactionPoint(door.id, 'enter');
  if (!outT || !world.isWalkable(outT.tx, outT.tz)) return true;
  if (!threat) return false;
  const dDoor = Math.hypot((door.pose?.x ?? 0) - threat.x, (door.pose?.z ?? 0) - threat.z);
  const dOut = pointDistToTileM(world, threat, outT);
  const inT = door.props?.insideTile || world.interactionPoint(door.id, 'exit');
  const dIn = inT ? pointDistToTileM(world, threat, inT) : Infinity;
  return Math.min(dDoor, dOut, dIn) <= doorThreatM;
}

// === FIND_ESCAPE_OTHER_EXIT ===
export function findEscapeOtherExit(body, world, curTile, indoors, threat, cfg, isBlacklisted, { getBuildingDoors, isReachable }) {
  if (!body || !world || !indoors?.obj || !threat) return null;
  const bldg = indoors.obj;
  const doorThreatM = Math.max(1.5, Number(cfg?.escapeDoorThreatM ?? 4.5));
  const minAwayM = Math.max(1.0, Number(cfg?.escapeMinAwayM ?? 2.0));

  const doors = getBuildingDoors(world, bldg);
  if (!doors.length) return null;

  // Identify primary door (nearest to bot) and check whether any door is blocked/near threat
  const sortedBySelf = [...doors].sort(
    (a, b) => Math.hypot((a.pose?.x ?? 0) - body.x, (a.pose?.z ?? 0) - body.z) -
              Math.hypot((b.pose?.x ?? 0) - body.x, (b.pose?.z ?? 0) - body.z)
  );
  const primaryDoor = sortedBySelf[0];
  const primaryBad = isDoorBlockedOrThreatened(world, primaryDoor, threat, doorThreatM);
  const anyDoorBad = doors.some((d) => isDoorBlockedOrThreatened(world, d, threat, doorThreatM));
  if (!primaryBad && !anyDoorBad) return null;

  // 1. Prefer another usable door of this building that leads outside away from the zombie
  const altDoors = [];
  for (const d of doors) {
    if (d.id === primaryDoor.id && primaryBad) continue;
    if (isBlacklisted && isBlacklisted(d.id)) continue;
    if (isDoorBlockedOrThreatened(world, d, threat, doorThreatM)) continue;
    const outT = d.props?.outsideTile || world.interactionPoint(d.id, 'enter');
    if (!outT || !isReachable(world, curTile, outT)) continue;
    const distThreat = pointDistToTileM(world, threat, outT);
    if (distThreat < minAwayM) continue;
    altDoors.push({ door: d, ip: { tx: outT.tx, tz: outT.tz }, distThreat, distSelf: tileDistM(world, curTile, outT) });
  }
  if (altDoors.length) {
    altDoors.sort((a, b) => (Math.abs(b.distThreat - a.distThreat) > 1.0 ? b.distThreat - a.distThreat : a.distSelf - b.distSelf));
    const pick = altDoors[0];
    return {
      targetId: indoors.id,
      doorId: pick.door.id,
      windowId: null,
      ip: pick.ip,
      plan: 'flee_escape_door',
    };
  }

  // 2. No other safe door works -> use a reachable non-barricaded window of this building
  const winIds = Array.isArray(bldg.props?.windowIds) ? bldg.props.windowIds : [];
  const winCands = [];
  for (const wid of winIds) {
    if (isBlacklisted && isBlacklisted(wid)) continue;
    const w = world.getObject(wid);
    if (!w || w.kind !== 'window') continue;
    if (w.props?.state === 'barricaded' || w.props?.boarded) continue;
    const inT = w.props?.insideTile || world.interactionPoint(w.id, 'inside');
    const outT = w.props?.outsideTile || world.interactionPoint(w.id, 'outside');
    if (!inT || !outT || !world.isWalkable(outT.tx, outT.tz)) continue;
    if (!isReachable(world, curTile, inT)) continue;
    const distThreat = pointDistToTileM(world, threat, outT);
    if (distThreat < minAwayM) continue;
    winCands.push({ win: w, ip: { tx: inT.tx, tz: inT.tz }, distThreat, distSelf: tileDistM(world, curTile, inT) });
  }
  if (!winCands.length) return null;

  winCands.sort((a, b) => (Math.abs(b.distThreat - a.distThreat) > 1.0 ? b.distThreat - a.distThreat : a.distSelf - b.distSelf));
  const bestW = winCands[0];
  return {
    targetId: indoors.id,
    doorId: null,
    windowId: bestW.win.id,
    ip: bestW.ip,
    plan: 'flee_escape_window',
  };
}
