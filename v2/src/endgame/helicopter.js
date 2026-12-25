// === HELICOPTER_ENDGAME ===
// Day 30 helicopter extraction (06:00 land -> <= 6m escape -> 08:00 takeoff & run end).
// Reuses settings.scale.targets.helicopter (12 x 3.2 x 3.6 m).
// Pure & node-runnable at top level (THREE is passed only to createHelicopterVisual in browser).

import { TAGS } from '../world/worldIndex.js';
import { formatClockStamp } from '../bots/botLog.js';
import { createRadioScheduleState, restoreRadioScheduleState, pollRadioBroadcasts } from './radioBroadcasts.js';
import { getZombiesForWorld } from '../bots/combat.js';

export function resolveEndgameConfig(config = null) {
  const e = config?.endgame || {};
  const hSpec = config?.scale?.targets?.helicopter || {};
  return {
    helipadId: String(e.helipadId || 'helipad_hospital'),
    fallbackHelipadId: String(e.fallbackHelipadId || 'helipad_army'),
    day: Math.max(1, Math.floor(Number(e.day ?? 30))),
    arriveHour: Number.isFinite(e.arriveHour) ? Number(e.arriveHour) : 6,
    departHour: Number.isFinite(e.departHour) ? Number(e.departHour) : 8,
    escapeRadiusM: Math.max(2, Number(e.escapeRadiusM ?? 6)),
    aiAllowHour: Number.isFinite(e.aiAllowHour) ? Number(e.aiAllowHour) : 4,
    backupAllowHour: Number.isFinite(e.backupAllowHour) ? Number(e.backupAllowHour) : 5,
    heliGun: {
      radius: Math.max(0, Number(e.heliGun?.radius ?? 18)),
      shotIntervalSec: Math.max(0.05, Number(e.heliGun?.shotIntervalSec ?? 0.6)),
      damage: e.heliGun?.damage ?? 'lethal',
    },
    lengthM: Number(hSpec.length ?? 12.0),
    widthM: Number(hSpec.width ?? 3.2),
    heightM: Number(hSpec.height ?? 3.6),
  };
}

export function resolveHelipad(world, config = null) {
  if (!world) return null;
  const cfg = resolveEndgameConfig(config);
  let obj = world.getObject?.(cfg.helipadId) || null;
  let usedFallback = false;
  if (!obj) {
    obj = world.getObject?.(cfg.fallbackHelipadId) || null;
    usedFallback = Boolean(obj);
  }
  if (!obj) {
    obj = world.objectsWith?.(TAGS.LANDING_ZONE)?.[0] || null;
    usedFallback = Boolean(obj && obj.id !== cfg.helipadId);
  }
  if (!obj) return null;
  const { tileSizeM } = world.getMapInfo();
  const fp = obj.footprint || { tx: obj.tx, tz: obj.tz, w: obj.w || 5, d: obj.d || 5 };
  const x = Number.isFinite(obj.pose?.x) ? Number(obj.pose.x) : (fp.tx + fp.w * 0.5) * tileSizeM;
  const z = Number.isFinite(obj.pose?.z) ? Number(obj.pose.z) : (fp.tz + fp.d * 0.5) * tileSizeM;
  const label = obj.id === 'helipad_hospital' ? 'hospital helipad'
    : (obj.id === 'helipad_army' ? 'army helipad' : String(obj.name || obj.id).toLowerCase());
  return { id: obj.id, obj, usedFallback, label, x, z, footprint: fp, tx: fp.tx + Math.floor(fp.w / 2), tz: fp.tz + Math.floor(fp.d / 2) };
}

export function getHelipadDistanceFromBase(world, config = null) {
  const pad = resolveHelipad(world, config);
  if (!pad) return null;
  const home = world.objectsWith?.(TAGS.HOME_BASE)?.[0] || world.objectsWith?.(TAGS.BUILDING)?.[0];
  if (!home?.pose) return null;
  return Math.round(Math.hypot(pad.x - home.pose.x, pad.z - home.pose.z));
}

export function isAiHelipadAllowed(timeInfo, config = null) {
  if (!timeInfo) return false;
  const cfg = resolveEndgameConfig(config);
  const day = Math.floor(Number(timeInfo.day ?? 1));
  const hr = Number.isFinite(timeInfo.hourFloat) ? timeInfo.hourFloat : Number(timeInfo.hour ?? 0);
  return day === cfg.day && hr >= cfg.aiAllowHour && hr < cfg.departHour;
}

export function isBackupHelipadAllowed(timeInfo, config = null) {
  if (!timeInfo) return false;
  const cfg = resolveEndgameConfig(config);
  const day = Math.floor(Number(timeInfo.day ?? 1));
  const hr = Number.isFinite(timeInfo.hourFloat) ? timeInfo.hourFloat : Number(timeInfo.hour ?? 0);
  return day === cfg.day && hr >= cfg.backupAllowHour && hr < cfg.departHour;
}

export function isHelipadWindowActive(world, state, config = null) {
  const t = world?.getTime?.();
  if (!t) return false;
  const ps = state?.projects;
  if (ps?.planSource === 'ai') {
    const plan = Array.isArray(ps.dailyPlan) ? ps.dailyPlan : [];
    return plan.includes('go_helipad') && isAiHelipadAllowed(t, config);
  }
  return isBackupHelipadAllowed(t, config);
}

// === HELI_RUN_LOCK (L3.20.15) ===
// Once an AI bot's own AI plan includes go_helipad inside the D30 AI helipad window, the bot stays locked
// on the helicopter run until it dies or escapes. Fallback bots (planSource !== 'ai') are never locked.
export function updateAiHeliRunLock(state, body, world, config = null) {
  const ps = state?.projects;
  if (!ps || !body) return false;
  if (ps.heliRunLock) return true;
  if (ps.planSource !== 'ai' || !Array.isArray(ps.dailyPlan)) return false;
  if (!ps.dailyPlan.some((id) => String(id).split(':')[0] === 'go_helipad')) return false;
  if (!isAiHelipadAllowed(world?.getTime?.(), config)) return false;
  ps.heliRunLock = true;
  return true;
}

// Picks a walkable tile on/near the helipad within escapeRadiusM of pad center (never inside fuselage collider)
export function findHelipadWalkTarget(world, curTile, config = null) {
  const pad = resolveHelipad(world, config);
  if (!pad || !curTile) return null;
  const cfg = resolveEndgameConfig(config);
  const { tx, tz, w, d } = pad.footprint;
  const cands = [];
  for (let z = tz - 1; z <= tz + d; z += 1) {
    for (let x = tx - 1; x <= tx + w; x += 1) {
      if (!world.inBounds(x, z) || !world.isWalkable(x, z)) continue;
      const c = world.tileToWorldCenter(x, z);
      const distCenter = Math.hypot(c.x - pad.x, c.z - pad.z);
      if (distCenter > cfg.escapeRadiusM - 0.5) continue;
      const distSelf = Math.hypot(x - curTile.tx, z - curTile.tz);
      cands.push({ tx: x, tz: z, distCenter, distSelf });
    }
  }
  cands.sort((a, b) => (Math.abs(a.distCenter - b.distCenter) > 1.2 ? a.distCenter - b.distCenter : a.distSelf - b.distSelf));
  for (const c of cands) {
    if (c.tx === curTile.tx && c.tz === curTile.tz) return { pad, ip: { tx: c.tx, tz: c.tz }, onPad: true };
    const p = world.findPath(curTile, { tx: c.tx, tz: c.tz });
    if (p && p.length > 0) return { pad, ip: { tx: c.tx, tz: c.tz }, onPad: false };
  }
  return null;
}

// === CREATE_HELICOPTER_CONTROLLER (pure sim state machine) ===
export function createHelicopterController({ world, config = null, botLog = null, events = null, onRadioFact = null, onRunEnded = null } = {}) {
  const cfg = resolveEndgameConfig(config);
  const pad = resolveHelipad(world, config);
  let status = 'waiting'; // 'waiting' | 'landed' | 'departed'
  let runEnded = false;
  let endReason = null;
  let radioSent = false;
  const radioState = createRadioScheduleState();
  let colliderId = null;
  const escapedBots = [];
  // === HELI_GUN (L3.20.15) state ===
  const gun = { lastShotGameSec: null, shots: 0, kills: 0, logged: 0, seq: 0, lastShot: null };

  function applyCollider(shouldExist) {
    if (!world || !pad) return;
    if (shouldExist && !colliderId && typeof world.setHelicopterCollider === 'function') {
      const fp = pad.footprint;
      const colW = Math.max(1, fp.w - 2);
      const colTx = fp.tx + Math.floor((fp.w - colW) / 2);
      const colTz = fp.tz + Math.floor(fp.d / 2);
      const halfL = Math.min(cfg.lengthM * 0.5, (fp.w - 1.2) * (world.getMapInfo().tileSizeM * 0.5));
      const halfW = Math.min(cfg.widthM * 0.5, 1.4);
      colliderId = world.setHelicopterCollider({
        id: 'endgame_helicopter', x: pad.x, z: pad.z, tx: colTx, tz: colTz, w: colW, d: 1,
        sizeX: halfL * 2, sizeY: cfg.heightM, sizeZ: halfW * 2,
        meshBounds: { minX: pad.x - halfL, maxX: pad.x + halfL, minY: 0, maxY: cfg.heightM, minZ: pad.z - halfW, maxZ: pad.z + halfW },
      });
    } else if (!shouldExist && colliderId && typeof world.clearHelicopterCollider === 'function') {
      world.clearHelicopterCollider(colliderId);
      colliderId = null;
    }
  }

  function finishRun(reason, timeInfo) {
    if (runEnded) return;
    runEnded = true;
    endReason = reason;
    if (events && typeof events.emit === 'function') events.emit('endgame:ended', { reason, time: timeInfo, escaped: [...escapedBots] });
    if (typeof onRunEnded === 'function') onRunEnded({ reason, time: timeInfo, escaped: [...escapedBots] });
  }

  // === HELI_GUN (L3.20.15): while landed, shoot the nearest live zombie within radius, one per shot ===
  function tickHeliGun(timeInfo, stamp) {
    if (!pad || status !== 'landed' || cfg.heliGun.radius <= 0) return;
    const dayReal = Number(config?.time?.dayRealSeconds) || 240;
    const nowGameSec = ((Math.floor(Number(timeInfo.day ?? 1)) - 1) * 24 + (Number.isFinite(timeInfo.hourFloat) ? timeInfo.hourFloat : Number(timeInfo.hour ?? 0))) * 3600;
    const intervalGameSec = cfg.heliGun.shotIntervalSec * (86400 / dayReal);
    if (gun.lastShotGameSec !== null && nowGameSec - gun.lastShotGameSec < intervalGameSec) return;
    let best = null, bestD = Infinity;
    for (const z of getZombiesForWorld(world)) {
      if (!z || z.dead || z.hp <= 0) continue;
      const d = Math.hypot(z.x - pad.x, z.z - pad.z);
      if (d <= cfg.heliGun.radius && d < bestD) { best = z; bestD = d; }
    }
    if (!best) return;
    gun.lastShotGameSec = nowGameSec; gun.shots += 1; gun.seq += 1;
    gun.lastShot = { seq: gun.seq, x: best.x, z: best.z };
    const dmg = cfg.heliGun.damage === 'lethal' ? Infinity : Math.max(0, Number(cfg.heliGun.damage) || 0);
    best.hp = Math.max(0, Number(best.hp) - dmg);
    best.lastHitSeq = (Number(best.lastHitSeq) || 0) + 1;
    if (botLog) botLog.record(timeInfo, 'heli', 'attack', best.id + ' rifle', { ok: true, reason: 'hit', weapon: 'rifle' });
    if (best.hp <= 0) {
      best.dead = true; best.deathCause = 'heli_gun'; best.state = 'DEAD';
      best.killedAtSec = typeof world?.getGameTimeSec === 'function' ? world.getGameTimeSec() : null;
      best.killedStamp = stamp; best.killedBy = 'heli gun';
      if (typeof best.clearPath === 'function') best.clearPath();
      gun.kills += 1;
      if (botLog && gun.logged < 40) { gun.logged += 1; botLog.record(timeInfo, 'heli', 'heli_gun', 'heli gun killed ' + best.id, { ok: true, reason: 'killed' }); }
      else if (botLog && gun.kills % 25 === 0) botLog.record(timeInfo, 'heli', 'heli_gun', 'heli gun killed ' + gun.kills + ' zombies so far', { ok: true, reason: 'killed' });
    }
  }

  function update(timeInfo, bots = []) {
    if (!timeInfo) return getState();
    const day = Math.floor(Number(timeInfo.day ?? 1));
    const hr = Number.isFinite(timeInfo.hourFloat) ? timeInfo.hourFloat : (Number(timeInfo.hour ?? 0) + Number(timeInfo.minute ?? 0) / 60);
    const stamp = formatClockStamp(timeInfo);
    const list = Array.isArray(bots) ? bots : [];

    // Scheduled story radio broadcasts: D1 opening, D19-22 army base dawn, D29 18:00 & D30 04/05/06 countdown
    const dueRadio = pollRadioBroadcasts(radioState, timeInfo, pad, config);
    for (const rMsg of dueRadio) {
      if (rMsg.id.startsWith(`d${cfg.day - 1}_`)) radioSent = true;
      if (events && typeof events.emit === 'function') events.emit('endgame:radio', { ...rMsg, time: timeInfo });
      if (typeof onRadioFact === 'function') onRadioFact(rMsg.text, timeInfo, rMsg);
    }

    // All bots dead ends the run immediately (only when bots exist & none escaped)
    if (!runEnded && list.length > 0 && list.every((b) => b && b.dead)) {
      applyCollider(false);
      finishRun('all_dead', timeInfo);
      return getState();
    }

    // Before D30 06:00 -> waiting
    if (day < cfg.day || (day === cfg.day && hr < cfg.arriveHour)) {
      if (status !== 'waiting') { status = 'waiting'; applyCollider(false); }
      return getState();
    }

    // D30 06:00 .. < 08:00 -> landed at helipad
    if (day === cfg.day && hr >= cfg.arriveHour && hr < cfg.departHour) {
      if (status !== 'landed') {
        status = 'landed';
        applyCollider(true);
        if (events && typeof events.emit === 'function') events.emit('endgame:helicopter_landed', { helipadId: pad?.id || null, time: timeInfo });
      }
      tickHeliGun(timeInfo, stamp);
      if (pad) {
        for (const b of list) {
          if (!b || b.dead || b.escaped || b.hp <= 0) continue;
          if (Math.hypot(b.x - pad.x, b.z - pad.z) <= cfg.escapeRadiusM) {
            b.escaped = true;
            b.escapedDay = day;
            b.escapedAtStamp = stamp;
            b.running = false;
            if (typeof b.clearPath === 'function') b.clearPath();
            b.currentAction = { type: 'escaped' };
            escapedBots.push({ botId: b.id, stamp, day });
            if (botLog) botLog.record(timeInfo, b.id, 'escape', `${b.id} ${stamp}`, { ok: true, reason: 'escaped' });
            if (events && typeof events.emit === 'function') events.emit('endgame:escape', { botId: b.id, stamp, day });
          }
        }
      }
      if (!runEnded && list.length > 0 && escapedBots.length > 0 && list.every((b) => b && (b.dead || b.escaped))) {
        status = 'departed'; applyCollider(false);
        if (events && typeof events.emit === 'function') events.emit('endgame:helicopter_departed', { helipadId: pad?.id || null, time: timeInfo });
        finishRun('helicopter_departed', timeInfo);
      }
      return getState();
    }

    // D30 >= 08:00 (or past D30) -> helicopter departs & run ends
    if (status !== 'departed') {
      status = 'departed';
      applyCollider(false);
      if (events && typeof events.emit === 'function') events.emit('endgame:helicopter_departed', { helipadId: pad?.id || null, time: timeInfo });
    }
    finishRun('helicopter_departed', timeInfo);
    return getState();
  }

  function resetForTimeJump(timeInfo) {
    const day = Math.floor(Number(timeInfo?.day ?? 1));
    const hr = Number.isFinite(timeInfo?.hourFloat) ? timeInfo.hourFloat : Number(timeInfo?.hour ?? 0);
    if (day < cfg.day || (day === cfg.day && hr < cfg.departHour)) {
      runEnded = false; endReason = null;
      if (day < cfg.day || hr < cfg.arriveHour) { status = 'waiting'; applyCollider(false); }
    }
  }

  function getState() {
    return {
      status, runEnded, endReason,
      helipadId: pad?.id || null, helipadLabel: pad?.label || 'helipad', usedFallback: Boolean(pad?.usedFallback),
      helipad: pad ? { id: pad.id, label: pad.label, x: pad.x, z: pad.z } : null,
      pos: pad ? { x: pad.x, z: pad.z } : null,
      escapedBots: escapedBots.map((e) => ({ ...e })),
    };
  }

  const serialize = () => ({ status, runEnded, endReason, radioSent, radioState: { sentIds: { ...(radioState.sentIds || {}) } }, escapedBots: escapedBots.map((e) => ({ ...e })) });
  const restore = (data) => {
    if (!data || typeof data !== 'object') return false;
    status = data.status === 'landed' || data.status === 'departed' ? data.status : 'waiting';
    runEnded = Boolean(data.runEnded); endReason = data.endReason || null; radioSent = Boolean(data.radioSent);
    const rs = restoreRadioScheduleState(data.radioState); radioState.sentIds = rs.sentIds;
    escapedBots.length = 0; if (Array.isArray(data.escapedBots)) for (const e of data.escapedBots) if (e?.botId) escapedBots.push({ ...e });
    applyCollider(status === 'landed'); return true;
  };
  return {
    update, resetForTimeJump, getState, serialize, restore,
    isLanded: () => status === 'landed', getHeliGunState: () => ({ shots: gun.shots, kills: gun.kills, seq: gun.seq, lastShot: gun.lastShot ? { ...gun.lastShot } : null }), isDeparted: () => status === 'departed', isRunEnded: () => runEnded,
    getHelipad: () => pad, dispose: () => applyCollider(false),
  };
}

// === CREATE_HELICOPTER_VISUAL (browser-only display mesh; THREE passed by main.js) ===
export function createHelicopterVisual(THREE, scene, heliCtrl, config = null) {
  const cfg = resolveEndgameConfig(config);
  const pad = heliCtrl?.getHelipad?.();
  const root = new THREE.Group();
  root.name = 'endgame_helicopter_mesh';
  root.visible = false;

  const hullMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#3b4d3b') });
  const accentMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#d69e2e') });
  const glassMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#63b3ed'), transparent: true, opacity: 0.72 });
  const darkMat = new THREE.MeshLambertMaterial({ color: new THREE.Color('#1f2937') });
  const geos = [];
  const addMesh = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0, parent = root) => {
    geos.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    parent.add(m);
    return m;
  };

  // Sized to settings.scale.targets.helicopter (12.0 x 3.2 x 3.6 m)
  addMesh(new THREE.BoxGeometry(5.8, 1.85, 2.5), hullMat, 0.8, 1.45, 0);
  addMesh(new THREE.BoxGeometry(1.5, 1.35, 2.1), hullMat, 4.3, 1.25, 0);
  addMesh(new THREE.BoxGeometry(1.2, 0.85, 2.25), glassMat, 3.6, 1.65, 0);
  addMesh(new THREE.BoxGeometry(5.6, 0.22, 2.56), accentMat, 0.8, 1.15, 0);
  addMesh(new THREE.CylinderGeometry(0.28, 0.45, 5.2, 8), hullMat, -4.4, 1.65, 0, 0, 0, Math.PI * 0.5);
  addMesh(new THREE.BoxGeometry(1.1, 1.5, 0.22), hullMat, -6.7, 2.2, 0);
  // Landing skids
  addMesh(new THREE.CylinderGeometry(0.08, 0.08, 5.4, 6), darkMat, 0.8, 0.12, 1.25, 0, 0, Math.PI * 0.5);
  addMesh(new THREE.CylinderGeometry(0.08, 0.08, 5.4, 6), darkMat, 0.8, 0.12, -1.25, 0, 0, Math.PI * 0.5);
  for (const sx of [-0.6, 2.2]) {
    for (const sz of [-1.1, 1.1]) addMesh(new THREE.CylinderGeometry(0.06, 0.06, 0.6, 6), darkMat, sx, 0.36, sz);
  }
  // Main rotor mast + spinning blades (height ~3.6m, diameter ~11.4m)
  addMesh(new THREE.CylinderGeometry(0.18, 0.22, 1.1, 8), darkMat, 0.6, 2.85, 0);
  const mainRotor = new THREE.Group();
  mainRotor.position.set(0.6, 3.45, 0);
  addMesh(new THREE.BoxGeometry(11.4, 0.07, 0.28), darkMat, 0, 0, 0, 0, 0, 0, mainRotor);
  addMesh(new THREE.BoxGeometry(0.28, 0.07, 11.4), darkMat, 0, 0, 0, 0, 0, 0, mainRotor);
  root.add(mainRotor);
  // Tail rotor
  const tailRotor = new THREE.Group();
  tailRotor.position.set(-6.9, 2.45, 0.24);
  addMesh(new THREE.BoxGeometry(0.12, 1.4, 0.06), darkMat, 0, 0, 0, 0, 0, 0, tailRotor);
  addMesh(new THREE.BoxGeometry(1.4, 0.12, 0.06), darkMat, 0, 0, 0, 0, 0, 0, tailRotor);
  root.add(tailRotor);
  // === HELI_GUN visual (L3.20.15): small door gun on the right side + short bright tracer per shot ===
  addMesh(new THREE.BoxGeometry(0.35, 0.3, 0.3), darkMat, 1.2, 1.35, 1.4);
  addMesh(new THREE.CylinderGeometry(0.05, 0.05, 0.9, 6), darkMat, 1.2, 1.3, 1.95, Math.PI * 0.5, 0, 0);
  const tracerGeo = new THREE.BufferGeometry();
  tracerGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3));
  const tracerMat = new THREE.LineBasicMaterial({ color: new THREE.Color('#fff59d'), transparent: true, opacity: 1 });
  const tracer = new THREE.Line(tracerGeo, tracerMat);
  tracer.visible = false; tracer.frustumCulled = false;
  scene.add(tracer);
  const flashMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff176') });
  const flash = addMesh(new THREE.SphereGeometry(0.22, 6, 6), flashMat, 1.2, 1.3, 2.4);
  flash.visible = false;
  let seenShotSeq = 0, tracerLife = 0;

  if (pad) root.position.set(pad.x, 0, pad.z);
  scene.add(root);

  function update(dt) {
    const landed = Boolean(heliCtrl?.isLanded?.());
    root.visible = landed;
    if (!landed) { tracer.visible = false; return; }
    const safeDt = Math.max(0, Math.min(Number(dt) || 0, 0.1));
    mainRotor.rotation.y += safeDt * 18;
    tailRotor.rotation.z += safeDt * 24;
    const shot = heliCtrl?.getHeliGunState?.();
    if (shot && shot.seq !== seenShotSeq && shot.lastShot && pad) {
      seenShotSeq = shot.seq; tracerLife = 0.12;
      const p = tracerGeo.getAttribute('position');
      p.setXYZ(0, pad.x + 1.2, 1.3, pad.z + 2.4); p.setXYZ(1, shot.lastShot.x, 1.0, shot.lastShot.z); p.needsUpdate = true;
    }
    tracerLife = Math.max(0, tracerLife - safeDt);
    tracer.visible = tracerLife > 0; flash.visible = tracerLife > 0;
  }

  function dispose() {
    for (const g of geos) g.dispose();
    hullMat.dispose(); accentMat.dispose(); glassMat.dispose(); darkMat.dispose();
    scene.remove(root); scene.remove(tracer); tracerGeo.dispose(); tracerMat.dispose(); flashMat.dispose();
  }

  return { root, update, dispose };
}
