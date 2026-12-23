// === WORLD_CHECK_L3_DIFFICULTY ===
// Pure Layer 3 v2.L3.19.18 Difficulty System verification checks (WC-L3-151..156).
// Zero Three.js, zero DOM, zero window. Saves and restores difficulty state in finally blocks.

import {
  DIFFICULTY_SCALED_PATHS, DIFFICULTY_STORAGE_KEY,
  initDifficulty, setLevel, getLevel, scaled, getScaledCallCount,
  resolveInitialLevel, serializeDifficulty, restoreDifficulty,
} from '../core/difficulty.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { biteSurvivor } from '../zombies/zombieVerbs.js';
import { planWave } from '../zombies/waves.js';
import { createZombieManager } from '../zombies/zombieManager.js';
import { makeL3Sandbox } from './worldCheckL3Step2Heavy.js';
import * as goalLadderMod from '../bots/goalLadder.js';
import * as needCommitMod from '../bots/needCommit.js';
import * as dangerModelMod from '../bots/dangerModel.js';
import * as aiControllerMod from '../ai/aiController.js';
import * as promptMod from '../ai/prompt.js';
import { PROJECT_IDS } from '../bots/projects.js';

function getByPath(obj, path) {
  let cur = obj;
  for (const part of String(path).split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

function valuesEqual(a, b) {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => Number(v) === Number(b[i]));
  }
  return Number(a) === Number(b);
}

function withSavedDifficulty(config, fn) {
  const prevSnap = serializeDifficulty();
  try {
    initDifficulty(config, { urlParam: '3', resetStats: false });
    return fn();
  } finally {
    initDifficulty(config, { urlParam: String(prevSnap.level || 3), resetStats: false });
    restoreDifficulty(prevSnap);
  }
}

// === WC-L3-151: LEVEL 3 RETURNS EXACT RAW SETTINGS.JSON VALUES FOR EVERY ROW ===
export function checkL3DifficultyNormalExact(options = {}) {
  const config = options.config;
  if (!config) return { pass: false, details: 'config missing' };
  return withSavedDifficulty(config, () => {
    setLevel(3, { persist: false, silent: true });
    const mismatches = [];
    for (const path of DIFFICULTY_SCALED_PATHS) {
      const raw = getByPath(config, path);
      const got = scaled(path, config);
      if (!valuesEqual(raw, got)) mismatches.push(`${path}:got=${JSON.stringify(got)}!=raw=${JSON.stringify(raw)}`);
    }
    const ok = mismatches.length === 0 && getLevel() === 3;
    return {
      pass: ok,
      details: ok ? `level 3 matched all ${DIFFICULTY_SCALED_PATHS.length} scaled paths exactly` : mismatches.slice(0, 4).join('; '),
    };
  });
}

// === WC-L3-152: SETLEVEL(5) -> NEXT HIT DEALS 12; SETLEVEL(1) -> NEXT HIT DEALS 4 ===
export function checkL3DifficultyLiveBiteDamage(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, config } = sb;
  return withSavedDifficulty(config, () => {
    const list = bots.spawn();
    const b = list[0];
    b.hp = 100; b.dead = false;
    while (b.hasItem('vest', 1)) b.removeItem('vest', 1);
    while (b.hasItem('helmet', 1)) b.removeItem('helmet', 1);
    const z = createZombieBody({ id: 'z_diff152', x: b.x + 0.5, z: b.z, config });

    setLevel(5, { persist: false, silent: true });
    const r5 = biteSurvivor(z, b, world, config, null);
    const dmg5 = r5?.damage;

    b.hp = 100; b.dead = false;
    setLevel(1, { persist: false, silent: true });
    const r1 = biteSurvivor(z, b, world, config, null);
    const dmg1 = r1?.damage;

    const ok = Boolean(r5?.ok && r1?.ok) && dmg5 === 12 && dmg1 === 4;
    return {
      pass: ok,
      details: ok ? `L5 hit=${dmg5} (8×1.5), L1 hit=${dmg1} (8×0.5)` : `L5=${dmg5}(ok=${r5?.ok}) L1=${dmg1}(ok=${r1?.ok})`,
    };
  });
}

// === WC-L3-153: HORDE SIZES L1=3/4/5, L5=9/12/15; ROUNDING & MINIMUM 1 HOLD ===
export function checkL3DifficultyHordeScaling(options = {}) {
  const config = options.config;
  if (!config) return { pass: false, details: 'config missing' };
  return withSavedDifficulty(config, () => {
    setLevel(1, { persist: false, silent: true });
    const h1 = [7, 14, 21].map((n) => planWave(n, 20, 0, config)?.size ?? 0);
    const tinyCfg = { ...config, waves: { ...config.waves, siege: { ...config.waves.siege, size: 1, maxAlive: 1 } } };
    const minSiege = planWave(26, 20, 0, tinyCfg)?.size ?? 0;

    setLevel(5, { persist: false, silent: true });
    const h5 = [7, 14, 21].map((n) => planWave(n, 20, 0, config)?.size ?? 0);

    const ok1 = h1[0] === 3 && h1[1] === 4 && h1[2] === 5;
    const ok5 = h5[0] === 9 && h5[1] === 12 && h5[2] === 15;
    const okMin = minSiege === 1;
    const ok = ok1 && ok5 && okMin;
    return {
      pass: ok,
      details: ok ? `L1 hordes=${h1.join('/')} L5 hordes=${h5.join('/')} min1=${minSiege}` : `L1=${h1.join('/')} L5=${h5.join('/')} min1=${minSiege}`,
    };
  });
}

// === WC-L3-154: MID-RUN LEVEL CHANGE NEVER ADDS/REMOVES ZOMBIES & PRESERVES HP % ===
export function checkL3DifficultyMidRunHpPreserve(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, rng, clock, config } = sb;
  return withSavedDifficulty(config, () => {
    setLevel(3, { persist: false, silent: true });
    const survivors = bots.spawn();
    const zm = createZombieManager(world, { config, clock, rng, enabled: true });
    try {
      zm.spawn(survivors);
      const list = zm.getZombies();
      if (list.length < 3) return { pass: false, details: `expected >=3 zombies, got ${list.length}` };
      const initialCount = list.length;
      list[0].hp = list[0].maxHp * 0.5;
      list[1].hp = list[1].maxHp * 0.25;
      list[2].hp = 0; list[2].dead = true;
      const beforeRatios = list.map((z) => (z.dead ? -1 : z.hp / z.maxHp));

      setLevel(5, { persist: false, silent: true });
      const countAt5 = zm.getZombies().length;
      const maxAt5 = list[0].maxHp;
      const ratiosAt5Ok = list.every((z, i) => (beforeRatios[i] < 0 ? (z.dead && z.hp === 0) : Math.abs((z.hp / z.maxHp) - beforeRatios[i]) <= 0.01));

      setLevel(1, { persist: false, silent: true });
      const countAt1 = zm.getZombies().length;
      const maxAt1 = list[0].maxHp;
      const ratiosAt1Ok = list.every((z, i) => (beforeRatios[i] < 0 ? (z.dead && z.hp === 0) : Math.abs((z.hp / z.maxHp) - beforeRatios[i]) <= 0.01));

      const ok = countAt5 === initialCount && countAt1 === initialCount && maxAt5 === 140 && maxAt1 === 70 && ratiosAt5Ok && ratiosAt1Ok;
      return {
        pass: ok,
        details: ok
          ? `count=${initialCount} unchanged; maxHp 100→${maxAt5}→${maxAt1}; living HP% preserved & dead stayed dead`
          : `cnt=${initialCount}/${countAt5}/${countAt1} max=${maxAt5}/${maxAt1} r5=${ratiosAt5Ok} r1=${ratiosAt1Ok}`,
      };
    } finally {
      zm.dispose();
    }
  });
}

// === WC-L3-155: BRAIN FILES DO NOT IMPORT OR CALL DIFFICULTY.JS & PROMPT NEVER MENTIONS IT ===
export function checkL3DifficultyBrainIsolated(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  return withSavedDifficulty(config, () => {
    const mods = [
      ['goalLadder', goalLadderMod],
      ['needCommit', needCommitMod],
      ['dangerModel', dangerModelMod],
      ['aiController', aiControllerMod],
      ['prompt', promptMod],
    ];
    const badFnRefs = [];
    for (const [mName, mod] of mods) {
      for (const [k, v] of Object.entries(mod)) {
        if (typeof v !== 'function') continue;
        const src = Function.prototype.toString.call(v);
        if (/\b(?:difficulty|getLevel|setLevel|scaled\s*\()/.test(src)) badFnRefs.push(`${mName}.${k}`);
      }
    }

    const list = bots.spawn();
    const b = list[0];
    const br = bots.getBotBrain(b.id);
    const brainState = typeof br?.serialize === 'function' ? br.serialize() : null;
    const zNear = createZombieBody({ id: 'z_iso155', x: b.x + 6, z: b.z, state: 'CHASE', targetId: b.id, config });

    const runBrainSnapshot = (lv) => {
      setLevel(lv, { persist: false, silent: true });
      const beforeReads = getScaledCallCount();
      const danger = dangerModelMod.evaluateDanger(b, world, [zNear], 120, config);
      const goal = goalLadderMod.pickGoalFromLadder(b, world, sb.rng, { criticalAt: Number(config?.needs?.criticalAt ?? 10), lowAt: Number(config?.needs?.lowAt ?? 30), ladder: goalLadderMod.resolveLadderConfig(config) }, { ...(brainState || {}), gameTimeSec: 120, visited: brainState?.visited || [] }, null, config, null, null, dangerModelMod.evaluateDanger(b, world, brainState, { nowSec: 120, liveZombies: [zNear], commit: false }, config), null);
      const nc = needCommitMod.updateNeedCommit(brainState || {}, b, world, [zNear], 120, config, null, null);
      const promptTxt = promptMod.buildProjectPlanPrompt({ body: b, world, clock, brainState, config, bots: list, zombies: [zNear] }, PROJECT_IDS);
      const afterReads = getScaledCallCount();
      return {
        reads: afterReads - beforeReads,
        dangerKey: `${danger.shouldAct}|${danger.canFight}|${danger.canHide}`,
        goalKey: `${goal?.tier}|${goal?.name}|${goal?.plan}`,
        ncKey: `${Boolean(nc?.active)}|${nc?.need || ''}`,
        promptTxt,
      };
    };

    const s1 = runBrainSnapshot(1);
    const s5 = runBrainSnapshot(5);
    const promptMentionsDiff = /\b(?:difficulty|very easy|brutal|diff=)\b/i.test(s5.promptTxt);
    const sameOutputs = s1.dangerKey === s5.dangerKey && s1.goalKey === s5.goalKey && s1.ncKey === s5.ncKey && s1.promptTxt === s5.promptTxt;
    const zeroReads = s1.reads === 0 && s5.reads === 0;
    const ok = badFnRefs.length === 0 && zeroReads && sameOutputs && !promptMentionsDiff;
    return {
      pass: ok,
      details: ok
        ? '0 scaled() reads in 5 brain modules; L1==L5 goal/danger/needCommit/prompt; prompt never mentions difficulty'
        : `badRefs=${badFnRefs.join(',')} reads=${s1.reads}/${s5.reads} same=${sameOutputs} promptDiff=${promptMentionsDiff}`,
    };
  });
}

// === WC-L3-156: ?diff=4 OVERRIDES LOCALSTORAGE & INVALID FALLS BACK TO 3 ===
export function checkL3DifficultyUrlAndStorage(options = {}) {
  const config = options.config;
  if (!config) return { pass: false, details: 'config missing' };
  const storeKey = String(config?.difficulty?.storageKey || DIFFICULTY_STORAGE_KEY);
  const makeMockStore = (val) => ({
    map: val !== undefined ? { [storeKey]: String(val) } : {},
    getItem(k) { return Object.prototype.hasOwnProperty.call(this.map, k) ? this.map[k] : null; },
    setItem(k, v) { this.map[k] = String(v); },
  });

  const sSaved2 = makeMockStore('2');
  const fromStore = resolveInitialLevel({ urlParam: null, storage: sSaved2, config });
  const urlOverride = resolveInitialLevel({ urlParam: '4', storage: sSaved2, config });
  const urlInvalidHigh = resolveInitialLevel({ urlParam: '9', storage: sSaved2, config });
  const urlInvalidStr = resolveInitialLevel({ urlParam: 'abc', storage: sSaved2, config });
  const storeInvalid = resolveInitialLevel({ urlParam: null, storage: makeMockStore('0'), config });
  const separateKey = storeKey === 'zombieSim_difficulty_v1' && storeKey !== 'zombieSim_aiSettings_v1';

  const ok = separateKey && fromStore === 2 && urlOverride === 4 && urlInvalidHigh === 3 && urlInvalidStr === 3 && storeInvalid === 3;
  return {
    pass: ok,
    details: ok
      ? `key=${storeKey}; saved=2, ?diff=4->4, ?diff=9/abc->3, badStore->3`
      : `key=${storeKey} saved=${fromStore} url4=${urlOverride} inv9=${urlInvalidHigh} invStr=${urlInvalidStr} badStore=${storeInvalid}`,
  };
}

export function runL3DifficultyChecks(results, runCheck, options) {
  results.push(runCheck('WC-L3-151', 'L3: difficulty level 3 matches raw settings.json for all 15 scaled paths', () => checkL3DifficultyNormalExact(options)));
  results.push(runCheck('WC-L3-152', 'L3: setLevel(5) next hit deals 12, setLevel(1) deals 4', () => checkL3DifficultyLiveBiteDamage(options)));
  results.push(runCheck('WC-L3-153', 'L3: horde sizes L1=3/4/5, L5=9/12/15 with rounding & min 1', () => checkL3DifficultyHordeScaling(options)));
  results.push(runCheck('WC-L3-154', 'L3: mid-run difficulty change keeps zombie count & HP %', () => checkL3DifficultyMidRunHpPreserve(options)));
  results.push(runCheck('WC-L3-155', 'L3: brain & prompt files do not import/call difficulty.js', () => checkL3DifficultyBrainIsolated(options)));
  results.push(runCheck('WC-L3-156', 'L3: ?diff=4 overrides localStorage & invalid falls back to 3', () => checkL3DifficultyUrlAndStorage(options)));
}
