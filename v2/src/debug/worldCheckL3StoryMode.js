// === WORLD_CHECK_L3_STORY_MODE ===
// Pure Layer 3.19.2 light startup checks (WC-L3-105..110), seed 1337, node-runnable.
// Tests multi-subject chase->fight framing, twoShot/meeting/helicopter/nightBaseWide shots,
// outdoor-first Story rotation, caption speaker lock + redaction, and action-driven auto-clip state machine.

import { TAGS } from '../world/worldIndex.js';
import { createFightCam } from '../camera/fightCam.js';
import { createStoryShots } from '../camera/storyShots.js';
import { createStoryCam } from '../camera/storyCam.js';
import { findContainingBuilding } from '../camera/followCamMath.js';
import { createAutoClipStateMachine, buildClipFilename } from '../record/autoClipRecorder.js';
import { findCollidingVolumes } from '../camera/cameraClamp.js';
import { createBotBody } from '../bots/botBody.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { makeL3Sandbox, makeFakeKey, makeFakeGroqKey } from './worldCheckL3Step2Heavy.js';

const KEY_RE = new RegExp('(?:s' + 'k-[A-Za-z0-9_-]{8,}|gs' + 'k_[A-Za-z0-9_-]{8,}|AI' + 'za[A-Za-z0-9_-]{16,})', 'i');

function inViewCone(pos, lookAt, pt, halfFovDeg = 32) {
  const fx = lookAt.x - pos.x, fy = lookAt.y - pos.y, fz = lookAt.z - pos.z;
  const vx = pt.x - pos.x, vy = (pt.y ?? 0.95) - pos.y, vz = pt.z - pos.z;
  const fL = Math.hypot(fx, fy, fz) || 1, vL = Math.hypot(vx, vy, vz) || 1;
  const c = Math.max(-1, Math.min(1, (fx * vx + fy * vy + fz * vz) / (fL * vL)));
  return (Math.acos(c) * 180) / Math.PI < halfFovDeg;
}

// === WC-L3-105: CHASE-TO-FIGHT LEAD-IN & MULTI-SUBJECT (3+) FRAMING ===
export function checkL3ChaseAndMultiFight(options = {}) {
  const config = options.config || null;
  const fc = createFightCam(config);
  const bot = createBotBody({ id: 'bot1', x: 50, z: 50, config });
  const z1 = createZombieBody({ id: 'z1', x: 59, z: 50, state: 'CHASE', config });
  z1.targetId = 'bot1';

  // Before first bullet: incoming chaser at 9 m activates fightCam in 'chase' phase & sees both
  const rChase = fc.step(0.033, { nowMs: 1000, bot, zombies: [z1], volumes: [], buildings: [], tileSizeM: 2, preferredSide: 1 });
  const chaseOk = Boolean(rChase && rChase.phase === 'chase' && inViewCone(rChase.pos, rChase.lookAt, bot) && inViewCone(rChase.pos, rChase.lookAt, z1));

  // Add 2nd zombie + move closer into multi-zombie fight -> frames ALL 3 subjects
  z1.x = 53; z1.state = 'ATTACK';
  const z2 = createZombieBody({ id: 'z2', x: 52, z: 54, state: 'CHASE', config });
  z2.targetId = 'bot1';
  let rMulti = null;
  for (let i = 0; i < 20; i += 1) {
    rMulti = fc.step(0.05, { nowMs: 1050 + i * 50, bot, bots: [bot], zombies: [z1, z2], volumes: [], buildings: [], tileSizeM: 2 });
  }
  const multiOk = Boolean(rMulti && rMulti.subjectCount === 3 &&
    inViewCone(rMulti.pos, rMulti.lookAt, bot) &&
    inViewCone(rMulti.pos, rMulti.lookAt, z1) &&
    inViewCone(rMulti.pos, rMulti.lookAt, z2));

  const pass = chaseOk && multiOk;
  return {
    pass,
    details: pass
      ? `9m chase triggered early (phase=chase); 3-subject fight framed all 3 in cone (subj=${rMulti.subjectCount})`
      : `chase=${chaseOk}(phase=${rChase?.phase}) multi=${multiOk}(subj=${rMulti?.subjectCount})`,
  };
}

// === WC-L3-106: TWO-SHOT & 3-BOT MEETINGS, HEIGHT VARIETY, INDOOR DOLLHOUSE & WALL SAFETY ===
export function checkL3TwoShotAndMeetings(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, config } = sb;

  const ss = createStoryShots(config);
  const b1 = createBotBody({ id: 'bot1', x: 40, z: 40, config });
  const b2 = createBotBody({ id: 'bot2', x: 43, z: 40, config });
  const b3 = createBotBody({ id: 'bot3', x: 41.5, z: 42.5, config });

  const wallBehind = { id: 'w1', kind: 'building_wall', blocksCamera: true, minX: 30, maxX: 55, minY: 0, maxY: 4, minZ: 42, maxZ: 44 };
  const r1 = ss.step('twoShot', 0.033, { nowMs: 1000, subjects: [b1, b2], volumes: [wallBehind], buildings: [], tileSizeM: 2, key: 'c1' });
  const r2 = ss.step('twoShot', 0.033, { nowMs: 2000, subjects: [b1, b2, b3], volumes: [], buildings: [], tileSizeM: 2, key: 'c2' });
  const twoOk = Boolean(r1 && r1.subjectCount === 2 && inViewCone(r1.pos, r1.lookAt, b1) && inViewCone(r1.pos, r1.lookAt, b2) && findCollidingVolumes(r1.pos, [wallBehind], 0).length === 0);
  const meetOk = Boolean(r2 && r2.subjectCount === 3 && Math.abs(r2.height - r1.height) > 0.2 &&
    inViewCone(r2.pos, r2.lookAt, b1) && inViewCone(r2.pos, r2.lookAt, b2) && inViewCone(r2.pos, r2.lookAt, b3));

  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const ts = world.getMapInfo().tileSizeM;
  const cx = home.footprint ? (home.footprint.tx + home.footprint.w * 0.5) * ts : home.pose.x;
  const cz = home.footprint ? (home.footprint.tz + home.footprint.d * 0.5) * ts : home.pose.z;
  b1.x = cx - 0.8; b1.z = cz; b2.x = cx + 0.8; b2.z = cz;
  const rIn = ss.step('twoShot', 0.033, { nowMs: 3000, subjects: [b1, b2], volumes: world.getRuleVolumes(), buildings: world.objectsWith(TAGS.BUILDING), tileSizeM: ts, key: 'c3' });
  const inOk = Boolean(rIn && rIn.indoors && Math.abs(rIn.pos.y - 5.8) < 0.3);

  const pass = twoOk && meetOk && inOk;
  return {
    pass,
    details: pass
      ? `2-shot & 3-bot meeting framed cleanly (h=${r1.height}/${r2.height}m, 0 wall clips); indoor dollhouse y=${rIn.pos.y.toFixed(1)}m`
      : `two=${twoOk} meet=${meetOk} in=${inOk}(y=${rIn?.pos?.y?.toFixed(2)})`,
  };
}

// === WC-L3-107: HELICOPTER SWAY, NIGHT BASE ORBIT & OUTDOOR-FIRST ROTATION ===
export function checkL3HeliNightAndOutdoorRotate(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;

  const ss = createStoryShots(config);
  const h1 = ss.step('helicopter', 0.033, { nowMs: 1000, target: { x: 80, z: 80, alt: 2 }, key: 'h' });
  const h2 = ss.step('helicopter', 0.05, { nowMs: 6000, target: { x: 80, z: 80, alt: 2 }, key: 'h' });
  const heliOk = Boolean(h1 && h2 && h1.pos.y > 5 && Math.hypot(h2.pos.x - h1.pos.x, h2.pos.z - h1.pos.z) > 0.05);

  const n1 = ss.step('nightBaseWide', 0.033, { nowMs: 1000, target: { x: 96, z: 96 }, key: 'n' });
  const n2 = ss.step('nightBaseWide', 0.05, { nowMs: 9000, target: { x: 96, z: 96 }, key: 'n' });
  const nightOk = Boolean(n1 && n2 && n1.pos.y > 12 && Math.hypot(n2.pos.x - n1.pos.x, n2.pos.z - n1.pos.z) > 0.5);

  // StoryCam picks outdoor bot over indoor resting bot, and nightBaseWide when ALL rest indoors at night
  const list = bots.spawn();
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const ts = world.getMapInfo().tileSizeM;
  const hx = home.footprint ? (home.footprint.tx + home.footprint.w * 0.5) * ts : home.pose.x;
  const hz = home.footprint ? (home.footprint.tz + home.footprint.d * 0.5) * ts : home.pose.z;
  for (const b of list) { b.x = hx; b.z = hz; b.currentAction = { type: 'rest' }; }
  const allBldgs = world.objectsWith(TAGS.BUILDING);
  let outPt = { x: 2, z: 2 };
  for (let gx = 4; gx < 180; gx += 4) { if (!findContainingBuilding({ x: gx, z: 4 }, allBldgs, ts)) { outPt = { x: gx, z: 4 }; break; } }
  list[2].x = outPt.x; list[2].z = outPt.z; list[2].currentAction = { type: 'move' }; // guaranteed outdoor awake

  const fakeFollow = { _f: null, follow(k, id) { this._f = { kind: k, id, body: list.find((b) => b.id === id) }; return true; }, getFollowed() { return this._f; }, setExternalPoseProvider() {}, setShotPreset() {}, getLastUserInputMs: () => -Infinity };
  const sc = createStoryCam({ config, followCam: fakeFollow, clock, storyShots: ss });
  sc.setEnabled(true, { nowMs: 1000, bots: list, zombies: [], botManager: bots, buildings: world.objectsWith(TAGS.BUILDING), tileSizeM: ts, timeInfo: { day: 2, hour: 12 } });
  const pickedOutdoor = sc.getCurrentShot()?.subjectId === list[2].id;

  list[2].x = hx; list[2].z = hz; list[2].currentAction = { type: 'rest' };
  sc.update({ nowMs: 7000, bots: list, zombies: [], botManager: bots, buildings: world.objectsWith(TAGS.BUILDING), tileSizeM: ts, timeInfo: { day: 2, hour: 23 } });
  const pickedNightWide = sc.getCurrentShot()?.kind === 'nightBaseWide';

  const pass = heliOk && nightOk && pickedOutdoor && pickedNightWide;
  return {
    pass,
    details: pass
      ? 'helicopter sway & nightBaseWide orbit verified; outdoor awake survivor prioritized; all-resting night -> nightBaseWide'
      : `heli=${heliOk} night=${nightOk} out=${pickedOutdoor} nWide=${pickedNightWide}(${sc.getCurrentShot()?.kind})`,
  };
}

// === WC-L3-108: STORY CAPTIONS TRACK SCENE & REDACT KEYS ===
export function checkL3StoryCaptions(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { bots, clock, config } = sb;
  const list = bots.spawn();
  const fakeKey = makeFakeKey('108');
  const fakeFollow = { _f: null, follow(k, id) { this._f = { kind: k, id, body: list.find((b) => b.id === id) }; return true; }, getFollowed() { return this._f; }, setShotPreset() {}, getLastUserInputMs: () => -Infinity };
  const sc = createStoryCam({ config, followCam: fakeFollow, clock });
  sc.notifyBigEvent({ kind: 'helicopter', captionTitle: '🚁 HELICOPTER', captionSub: `LZ secret ${fakeKey}` }, 1000);
  sc.setEnabled(true, { nowMs: 1000, bots: list, zombies: [], botManager: bots, timeInfo: { day: 30, hour: 6 } });
  const cap = sc.getCaptionState();
  const pass = cap.kind === 'helicopter' && cap.title.includes('HELICOPTER') && !cap.sub.includes(fakeKey) && !KEY_RE.test(cap.sub);
  return { pass, details: pass ? `caption kind=helicopter redacted cleanly ("${cap.sub}")` : `cap=${JSON.stringify(cap)}` };
}

// === WC-L3-109: ACTION-DRIVEN AUTO-CLIP (LONG FIGHT > 7S, CHAT->FIGHT CHAINING, FALSE ALARM DISCARD, CAP) ===
export function checkL3AutoClipLifecycle(options = {}) {
  const sm = createAutoClipStateMachine(options.config);
  const t = { day: 4, hour: 15, minute: 20 };

  // 1. False-alarm chase (< 2s, no fight) -> discarded
  const s0 = sm.tick({ nowMs: 1000, timeInfo: t, chaseActive: true, subjectTag: 'bot1' });
  const d0 = sm.tick({ nowMs: 2200, timeInfo: t, chaseActive: false });
  const discardOk = s0.action === 'start' && d0.action === 'discard';

  // 2. Chat starts -> interrupted by fight -> lasts 18s (> 7s!) -> 2s tail -> saved as 1 continuous clip
  const c1 = sm.tick({ nowMs: 10000, timeInfo: t, chatActive: true, subjectTag: 'bot1' });
  const c2 = sm.tick({ nowMs: 14000, timeInfo: t, fightActive: true, subjectTag: 'bot1' });
  const c3 = sm.tick({ nowMs: 28000, timeInfo: t, fightActive: true, subjectTag: 'bot1' }); // 18s still holding!
  const c4 = sm.tick({ nowMs: 28500, timeInfo: t, fightActive: false }); // enters tail
  const c5 = sm.tick({ nowMs: 31000, timeInfo: t, fightActive: false }); // tail done -> save
  const longChainOk = c1.action === 'start' && c2.action === 'hold' && c3.action === 'hold' &&
    c4.action === 'tail' && c5.action === 'save' && c5.clip.kind === 'fight' && c5.clip.durationSec >= 20;

  // 3. Safety cap (maxFightSec = 45s) stops runaway fight cleanly
  sm.tick({ nowMs: 50000, timeInfo: t, fightActive: true, subjectTag: 'bot2' });
  const capRes = sm.tick({ nowMs: 96000, timeInfo: t, fightActive: true, subjectTag: 'bot2' });
  const capOk = capRes.action === 'save' && capRes.clip.reason === 'max_cap';

  const pass = discardOk && longChainOk && capOk;
  return {
    pass,
    details: pass
      ? `false-alarm discarded; 21s chat->fight chained cleanly into 1 clip; 45s safety cap enforced`
      : `disc=${discardOk} chain=${longChainOk}(${c5?.action},${c5?.clip?.durationSec}) cap=${capOk}(${capRes?.action})`,
  };
}

// === WC-L3-110: AUTO-CLIP FILENAMES, ZERO KEYS, MANUAL REC YIELD & RUN-END FINALIZE ===
export function checkL3AutoClipSafetyAndNames(options = {}) {
  const fk1 = makeFakeKey('110'), fk2 = makeFakeGroqKey();
  const fn1 = buildClipFilename({ day: 7, hour: 20, minute: 4, kind: 'wave', tag: 'horde', ext: 'mp4' });
  const fn2 = buildClipFilename({ day: 12, hour: 9, minute: 5, kind: 'fight', tag: `bot2 ${fk1} ${fk2}`, ext: 'webm', apiKeys: [fk1, fk2] });
  const nameOk = fn1 === 'zom-D07-2004-wave-horde.mp4' && fn2.startsWith('zom-D12-0905-fight-') && !fn2.includes(fk1) && !fn2.includes(fk2) && !KEY_RE.test(fn2);

  const sm = createAutoClipStateMachine(options.config);
  sm.tick({ nowMs: 1000, timeInfo: { day: 30, hour: 6, minute: 5 }, fightActive: true, subjectTag: 'bot1' });
  const yieldRes = sm.tick({ nowMs: 4000, manualRecording: true }); // yields when manual ● Rec starts
  const yieldOk = yieldRes.action === 'save';

  sm.noteEvent('helicopter', { nowMs: 10000, timeInfo: { day: 30, hour: 6, minute: 10 }, tag: 'lz' });
  const endRes = sm.finalizeNow(15000);
  const endOk = endRes.action === 'save' && endRes.clip.reason === 'run_end';

  const pass = nameOk && yieldOk && endOk;
  return {
    pass,
    details: pass
      ? `filename="${fn1}", 0 keys leaked, yields to manual Rec & finalizes on run end`
      : `name=${nameOk}(${fn1}) yield=${yieldOk} end=${endOk}`,
  };
}

export function runL3StoryModeChecks(results, runCheck, options) {
  results.push(runCheck('WC-L3-105', 'L3: fightCam triggers early on 9m chase & frames 3+ multi-subject fights in cone', () => checkL3ChaseAndMultiFight(options)));
  results.push(runCheck('WC-L3-106', 'L3: storyShots twoShot/meetings frame all speakers, vary heights, indoor dollhouse & 0 wall clips', () => checkL3TwoShotAndMeetings(options)));
  results.push(runCheck('WC-L3-107', 'L3: helicopter sway, nightBaseWide orbit & outdoor-first Story rotation', () => checkL3HeliNightAndOutdoorRotate(options)));
  results.push(runCheck('WC-L3-108', 'L3: storyCam lower-third captions track active scene & redact API keys', () => checkL3StoryCaptions(options)));
  results.push(runCheck('WC-L3-109', 'L3: autoClip holds long fights (>7s), chains chat->fight, discards false alarms & enforces cap', () => checkL3AutoClipLifecycle(options)));
  results.push(runCheck('WC-L3-110', 'L3: autoClip chronological filenames, 0 keys, manual Rec yield & run-end finalize', () => checkL3AutoClipSafetyAndNames(options)));
}
