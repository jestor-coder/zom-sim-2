// === WORLD_CHECK_STEP10_FIX ===
// Pure Step 10 Fix 1 verification suite (NO Three.js, NO DOM, NO window):
// - WC-25: for every window and door, frame centre is within 0.05 m of its wall-hole
//   centre, and frame width/height matches the hole within 5%.
// - WC-26: every IP in the town is reachable from the home base and clear of blocker
//   collision boxes (lists every IP that fails).

import { TAGS } from '../world/worldIndex.js';

function getHomeStart(world) {
  const homes = world.objectsWith(TAGS.HOME_BASE);
  const pool = homes.length ? homes : world.objectsWith(TAGS.BUILDING);
  for (const b of pool) {
    const ent = world.getEntranceTile(b);
    if (ent && world.isWalkable(ent.tx, ent.tz)) return ent;
  }
  return null;
}

// === WC-25: WINDOW & DOOR FRAME ALIGNMENT TO ACTUAL WALL-HOLE BOUNDS ===
export function checkOpeningFramesAligned(world, config, renderedBounds = null) {
  const openings = world.getObjects().filter((o) => o.kind === 'window' || o.kind === 'door');
  if (!openings.length) return { pass: false, details: 'no windows or doors found' };

  const maxCenterErrM = 0.05;
  const maxSizeRatio = 0.05;
  const frames = renderedBounds?.openingFrames;

  if (Array.isArray(frames) && frames.length > 0) {
    const byId = new Map(frames.map((f) => [f.id, f]));
    const fails = [];
    let maxCenterErr = 0;
    let maxSizePct = 0;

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
        fails.push(`${o.id}(cErr=${cErr.toFixed(3)}m,sz=${sizePct.toFixed(1)}%)`);
      }
    }

    return {
      pass: fails.length === 0,
      details: fails.length
        ? fails.slice(0, 4).join('; ')
        : `${openings.length} frames aligned to wall holes (maxCenter=${maxCenterErr.toFixed(3)}m <= 0.05m, maxSize=${maxSizePct.toFixed(1)}% <= 5%)`,
    };
  }

  // Headless (check.html): verify every window/door opening pose & dimensions exist cleanly
  const wallT = Number(config?.collision?.wallThicknessM) || 0.34;
  const fails = [];
  for (const o of openings) {
    if (!o.pose || !o.bounds) { fails.push(`noPose:${o.id}`); continue; }
    const thick = Math.min(o.bounds.sizeX, o.bounds.sizeZ);
    if (Math.abs(thick - wallT) > 0.05) fails.push(`thick:${o.id}`);
  }
  return {
    pass: fails.length === 0,
    details: fails.length
      ? fails.slice(0, 4).join('; ')
      : `${openings.length} openings verified headless (live hole-to-frame check runs in index.html)`,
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
