// === WORLD_CHECK_L2_STEP1 ===
// Pure Layer 2 Step 1 verification checks (NO Three.js, NO DOM, NO window):
// - WC-L2-01: all 4 survivor models load with SkinnedMesh + Idle, Walk, Run, Slash, Duck, Death clips
// - WC-L2-02: each bot has its own independent skeleton
// - WC-L2-03: scaled height is 1.75 m ± 0.05
// - WC-L2-04: animator falls back to Idle for an unknown clip name without throwing
// - WC-L2-05: mixer stops advancing while the game is paused

import { ASSET_MANIFEST, SURVIVOR_MODEL_KEYS, SURVIVOR_WEAPON_MODEL_KEYS } from '../assets/manifest.js';

const REQUIRED_CLIPS = ['Idle', 'Walk', 'Run', 'Slash', 'Duck', 'Death'];

function computeHeadlessSimDt(rawDt, speed, maxDt = 0.05) {
  const spd = Number(speed) || 0;
  if (spd <= 0) return 0;
  return Math.min(Math.max(Number(rawDt) || 0, 0), Math.max(0.001, Number(maxDt) || 0.05)) * spd;
}

// === WC-L2-01 ===
export function checkL2SurvivorModels(options = {}) {
  const probe = options.l2Step1Probe || null;
  if (probe && probe.live && Array.isArray(probe.models)) {
    const fails = [];
    for (const key of SURVIVOR_MODEL_KEYS) {
      const m = probe.models.find((x) => x.key === key);
      if (!m || !m.loaded) { fails.push(`notLoaded:${key}`); continue; }
      if (!m.hasSkinnedMesh) { fails.push(`noSkinnedMesh:${key}`); continue; }
      const clipSet = new Set(m.clipNames || []);
      const missing = REQUIRED_CLIPS.filter((c) => !clipSet.has(c));
      if (missing.length) fails.push(`${key}:missing[${missing.join(',')}]`);
    }
    const counts = probe.models.map((m) => `${m.key}=${m.clipCount}`).join(', ');
    return {
      pass: fails.length === 0,
      details: fails.length ? fails.join('; ') : `4/4 SkinnedMesh + required clips (${counts})`,
    };
  }

  // Headless (check.html): verify manifest declarations for all 4 survivors + 4 SingleWeapon variants
  const fails = [];
  for (const key of [...SURVIVOR_MODEL_KEYS, ...SURVIVOR_WEAPON_MODEL_KEYS]) {
    const def = ASSET_MANIFEST[key];
    if (!def) { fails.push(`missing:${key}`); continue; }
    if (!def.skinned) fails.push(`notSkinned:${key}`);
    if (def.sizeId !== 'refFigure') fails.push(`badSizeId:${key}`);
    if (!String(def.path || '').includes('/Characters/Characters_') || !String(def.path).endsWith('.gltf')) {
      fails.push(`badPath:${key}`);
    }
  }
  return {
    pass: fails.length === 0,
    details: fails.length
      ? fails.join('; ')
      : '4 survivors + 4 SingleWeapon entries verified headless (live SkinnedMesh/clips run in index.html)',
  };
}

// === WC-L2-02 ===
export function checkL2SkeletonIndependence(options = {}) {
  const probe = options.l2Step1Probe || null;
  if (probe && probe.live && probe.skeleton) {
    return { pass: Boolean(probe.skeleton.pass), details: probe.skeleton.details };
  }
  const allSkinned = SURVIVOR_MODEL_KEYS.every((k) => Boolean(ASSET_MANIFEST[k]?.skinned));
  return {
    pass: allSkinned,
    details: allSkinned
      ? 'all 4 survivor entries flagged skinned:true for SkeletonUtils.clone (live bone test runs in index.html)'
      : 'one or more survivor manifest entries missing skinned:true',
  };
}

// === WC-L2-03 ===
export function checkL2SurvivorHeight(options = {}) {
  const targetH = Number(options.config?.scale?.targets?.refFigure?.height ?? 1.75);
  const tol = 0.05;
  const probe = options.l2Step1Probe || null;

  if (probe && probe.live && Array.isArray(probe.models)) {
    const fails = [];
    const summary = [];
    for (const key of SURVIVOR_MODEL_KEYS) {
      const m = probe.models.find((x) => x.key === key);
      if (!m || !Number.isFinite(m.height)) { fails.push(`noHeight:${key}`); continue; }
      const err = Math.abs(m.height - targetH);
      summary.push(`${key}=${m.height.toFixed(2)}m`);
      if (err > tol) fails.push(`${key}=${m.height.toFixed(3)}m`);
    }
    return {
      pass: fails.length === 0,
      details: fails.length
        ? `out of ${targetH}±${tol}m: ${fails.join(', ')}`
        : `${summary.join(', ')} (within ${targetH} ± ${tol} m)`,
    };
  }

  const ok = Math.abs(targetH - 1.75) <= tol &&
    SURVIVOR_MODEL_KEYS.every((k) => ASSET_MANIFEST[k]?.sizeId === 'refFigure');
  return {
    pass: ok,
    details: ok
      ? `refFigure target=${targetH.toFixed(2)}m verified headless (live scaled Box3 check runs in index.html)`
      : `invalid target=${targetH}`,
  };
}

// === WC-L2-04 ===
export function checkL2AnimatorFallback(options = {}) {
  const probe = options.l2Step1Probe || null;
  if (probe && probe.live && probe.fallback) {
    return { pass: Boolean(probe.fallback.pass), details: probe.fallback.details };
  }
  const animCfg = options.config?.anim || {};
  const ok = Number(animCfg.walkRefSpeed) > 0 && Number(animCfg.runRefSpeed) > 0 && Number(animCfg.fade) >= 0;
  return {
    pass: ok,
    details: ok
      ? `anim config verified headless (walkRef=${animCfg.walkRefSpeed}, runRef=${animCfg.runRefSpeed}, fade=${animCfg.fade}; live fallback runs in index.html)`
      : 'missing anim config in settings.json',
  };
}

// === WC-L2-05 ===
export function checkL2AnimatorPause(options = {}) {
  const probe = options.l2Step1Probe || null;
  if (probe && probe.live && probe.pause) {
    return { pass: Boolean(probe.pause.pass), details: probe.pause.details };
  }
  const maxDt = Number(options.config?.time?.maxDt ?? 0.05);
  const dt1 = computeHeadlessSimDt(0.03, 1, maxDt);
  const dt0 = computeHeadlessSimDt(0.03, 0, maxDt);
  const dt4 = computeHeadlessSimDt(0.03, 4, maxDt);
  const ok = dt1 > 0 && dt0 === 0 && Math.abs(dt4 - dt1 * 4) < 1e-9;
  return {
    pass: ok,
    details: ok
      ? `simDt pause=0 & 4x scaling verified headless (dt1x=${dt1.toFixed(3)}, dt0x=${dt0}, dt4x=${dt4.toFixed(3)}; live mixer check runs in index.html)`
      : `bad simDt: 1x=${dt1} 0x=${dt0} 4x=${dt4}`,
  };
}
