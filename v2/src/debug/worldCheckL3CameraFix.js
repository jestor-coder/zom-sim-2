// === WORLD_CHECK_L3_CAMERA_FIX ===
// Pure Layer 3 v2.L3.20.2 camera & indoor wall/corner cutaway checks (WC-L3-166..167).
// Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { createBotBody } from '../bots/botBody.js';
import { createFollowCamState, stepFollowCamState, resolveFollowCfg } from '../camera/followCamMath.js';
import { findObstructingWallSides, createIndoorViewController } from '../camera/indoorView.js';
import { createStoryCam } from '../camera/storyCam.js';
import { createStoryShots } from '../camera/storyShots.js';
import { makeL3Sandbox } from './worldCheckL3Step2Heavy.js';

// === WC-L3-166: FOLLOW CAM POST-SMOOTH WALL PULL, BOT CLEARANCE & STORY HARD-CUT ===
export function checkL3CameraWallAndBotClearance(options = {}) {
  const sb = makeL3Sandbox(options, 1466);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, clock, config } = sb;
  const fCfg = resolveFollowCfg(config);
  const tileSizeM = world.getMapInfo().tileSizeM;
  const buildings = world.objectsWith(TAGS.BUILDING);
  const volumes = world.getRuleVolumes();

  // 1. Outdoor wall between bot and smoothed camera: pulls onto bot's side (never stays on far side)
  const bot = createBotBody({ id: 'bot1', x: 50, z: 50, facing: 0, config });
  const wallVol = { id: 'test_wall', objectId: 'test_b', kind: 'building_wall', side: 'N', minX: 46, maxX: 54, minY: 0, maxY: 3, minZ: 48.3, maxZ: 48.7, blocksCamera: true };
  const st = createFollowCamState(config);
  st.initialized = true;
  st.x = 50; st.y = 1.6; st.z = 46.5;
  const rWall = stepFollowCamState(st, bot, 0.033, { config, volumes: [wallVol], buildings: [], tileSizeM, bots: [bot] });
  const pulledClear = rWall.pos.z > wallVol.maxZ;

  // 2. Teammate sitting right on desired camera point: camera pushes clear (>= otherBotClearanceM)
  const mate = createBotBody({ id: 'bot2', x: 49.5, z: 47.4, facing: 0, config });
  const st2 = createFollowCamState(config);
  let rMate = null;
  for (let i = 0; i < 20; i += 1) {
    rMate = stepFollowCamState(st2, bot, 0.033, { config, volumes: [], buildings: [], tileSizeM, bots: [bot, mate] });
  }
  const mateDist = Math.hypot(rMate.pos.x - mate.x, rMate.pos.z - mate.z);
  const mateClearOk = mateDist >= fCfg.otherBotClearanceM - 0.02 || rMate.pos.y >= fCfg.headLiftYM;

  // 3. Wall right behind bot: camera keeps >= minBotClearanceM OR lifts >= headLiftYM
  const tightWall = { id: 'tight_w', objectId: 't_b', kind: 'building_wall', side: 'S', minX: 46, maxX: 54, minY: 0, maxY: 3, minZ: 49.0, maxZ: 49.4, blocksCamera: true };
  const st3 = createFollowCamState(config);
  const rTight = stepFollowCamState(st3, bot, 0.033, { config, volumes: [tightWall], buildings: [], tileSizeM, bots: [bot] });
  const selfHoriz = Math.hypot(rTight.pos.x - bot.x, rTight.pos.z - bot.z);
  const selfClearOk = selfHoriz >= fCfg.minBotClearanceM - 0.02 || rTight.pos.y >= fCfg.headLiftYM - 0.02;

  // 4. StoryCam leaving twoShot back to standard followCam requests hardCut=true
  let lastHardCut = null;
  let extFn = null;
  const fakeFollow = {
    follow: (_k, _id, opts) => { lastHardCut = Boolean(opts?.hardCut); return true; },
    setExternalPoseProvider: (fn) => { extFn = fn; },
    setShotPreset: (_p, opts) => { if (opts && 'hardCut' in opts) lastHardCut = Boolean(opts.hardCut); },
    getFollowed: () => ({ kind: 'bot', id: 'bot1', body: bot }),
    getLastUserInputMs: () => -Infinity,
  };
  const sc = createStoryCam({ config, followCam: fakeFollow, clock, storyShots: createStoryShots(config) });
  const fakeSocial = { getSubsystems: () => ({ talk: { getActiveConversation: () => ({ participants: ['bot1', 'bot2'] }) } }) };
  sc.setEnabled(true, { nowMs: 1000, bots: [bot, mate], zombies: [], socialSystem: fakeSocial, volumes, buildings, tileSizeM, world });
  const enteredTwoShot = typeof extFn === 'function';
  const noTalk = { getSubsystems: () => ({ talk: { getActiveConversation: () => null } }) };
  sc.update({ nowMs: 10000, bots: [bot, mate], zombies: [], socialSystem: noTalk, volumes, buildings, tileSizeM, world });
  const leftWithHardCut = enteredTwoShot && extFn === null && lastHardCut === true;

  const pass = pulledClear && mateClearOk && selfClearOk && leftWithHardCut;
  return {
    pass,
    details: pass
      ? `wallPull z=${rWall.pos.z.toFixed(2)}>${wallVol.maxZ}, mate=${mateDist.toFixed(2)}m, self=${selfHoriz.toFixed(2)}m/y=${rTight.pos.y.toFixed(2)}m, twoShot exit hardCut=true`
      : `wall=${pulledClear}(z=${rWall.pos.z.toFixed(2)}) mate=${mateClearOk}(${mateDist.toFixed(2)}) self=${selfClearOk}(${selfHoriz.toFixed(2)}/${rTight.pos.y.toFixed(2)}) cut=${leftWithHardCut}`,
  };
}

// === WC-L3-167: INDOOR FACING-SIDE WALL FADE (360 DEG + INSIDE-SPAN) & HYSTERESIS ===
export function checkL3IndoorFacingWallFade(options = {}) {
  const sb = makeL3Sandbox(options, 1467);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, config } = sb;
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  if (!home?.footprint) return { pass: false, details: 'missing home building' };
  const ts = world.getMapInfo().tileSizeM;
  const fp = home.footprint;
  const bounds = { minX: fp.tx * ts, maxX: (fp.tx + fp.w) * ts, minZ: fp.tz * ts, maxZ: (fp.tz + fp.d) * ts };
  const cx = (bounds.minX + bounds.maxX) * 0.5;
  const cz = (bounds.minZ + bounds.maxZ) * 0.5;
  const botPos = { x: cx, z: cz };

  const sES = findObstructingWallSides({ x: bounds.maxX + 2, z: cz + 1.5 }, botPos, home.id, [], bounds);
  const sNW = findObstructingWallSides({ x: bounds.minX - 2, z: cz - 1.5 }, botPos, home.id, [], bounds);
  const sSW = findObstructingWallSides({ x: cx - 1.5, z: bounds.maxZ + 2 }, botPos, home.id, [], bounds);
  const sNE = findObstructingWallSides({ x: cx + 1.5, z: bounds.minZ - 2 }, botPos, home.id, [], bounds);
  const quadrantsOk = sES.includes('E') && sES.includes('S') && sNW.includes('N') && sNW.includes('W') &&
    sSW.includes('S') && sSW.includes('W') && sNE.includes('N') && sNE.includes('E');

  const noPremature = !findObstructingWallSides({ x: cx + 2, z: cz + 0.25 }, botPos, home.id, [], bounds, { prevSides: [] }).includes('S');
  const hystHolds = findObstructingWallSides({ x: cx + 2, z: cz + 0.25 }, botPos, home.id, [], bounds, { prevSides: ['E', 'S'] }).includes('S');

  const ctrl = createIndoorViewController(config);
  const bBody = { id: 'bot1', x: cx, z: cz };
  const buildings = [home];
  const stA = ctrl.update(0.033, { followCam: { getFollowed: () => ({ body: bBody }), getIndoorState: () => ({ indoors: true, buildingId: home.id, camPos: { x: cx + 3, y: 5.4, z: cz + 2 } }) }, volumes: [], buildings, tileSizeM: ts });
  const stB = ctrl.update(0.033, { followCam: { getFollowed: () => ({ body: bBody }), getIndoorState: () => ({ indoors: true, buildingId: home.id, camPos: { x: cx - 3, y: 5.4, z: cz - 2 } }) }, volumes: [], buildings, tileSizeM: ts });
  const rotOk = stA.fadedSides.includes('E') && stA.fadedSides.includes('S') && stB.fadedSides.includes('N') && stB.fadedSides.includes('W');

  const pass = quadrantsOk && noPremature && hystHolds && rotOk;
  return {
    pass,
    details: pass
      ? `4 quadrants + inside-span facing fade OK, hysteresis (${noPremature}/${hystHolds}), 360 rotation updated ES->NW`
      : `q=${quadrantsOk} pre=${noPremature} hyst=${hystHolds} rot=${rotOk} (${stA.fadedSides}->${stB.fadedSides})`,
  };
}

export function runL3CameraFixChecks(results, runCheck, options) {
  results.push(runCheck('WC-L3-166', 'L3: followCam post-smooth wall pull, bot clearance & Story twoShot exit hardCut', () => checkL3CameraWallAndBotClearance(options)));
  results.push(runCheck('WC-L3-167', 'L3: indoor facing-side wall fade (all 4 quadrants + hysteresis across 360 rotation)', () => checkL3IndoorFacingWallFade(options)));
}
