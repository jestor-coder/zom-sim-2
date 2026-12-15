// === DEATH_TAG ===
// Classifies a survivor death as 'bug' or 'choice' from brain & log diagnostics.
// N7 / L16: hunger or thirst <= criticalAt > 12 game hours with no eat/drink/harvest -> cause=bug reason=need_no_progress.
// Zero Three.js, zero DOM, zero window.

import { resolveDangerConfig } from '../bots/dangerModel.js';

const STARVE_NO_PROGRESS_SEC = 12 * 3600;

export function classifyDeathDetailed(dc = null, config = null) {
  if (!dc || typeof dc !== 'object') return { cause: 'choice', reason: null };
  const dCfg = resolveDangerConfig(config);
  const fleeDistM = Math.max(4, Number(config?.brain?.fleeDistM ?? 20));

  // N7 / L16: hunger or thirst <= criticalAt for > 12 game hours with no eat, drink, or harvest
  if (Number.isFinite(dc.criticalSinceSec) && Number.isFinite(dc.nowSec)) {
    const critDur = dc.nowSec - dc.criticalSinceSec;
    if (critDur > STARVE_NO_PROGRESS_SEC) {
      const lastAct = dc.lastEatDrinkHarvestSec;
      const noProgress = !Number.isFinite(lastAct) || lastAct < dc.criticalSinceSec || (dc.nowSec - lastAct) > STARVE_NO_PROGRESS_SEC;
      if (noProgress) return { cause: 'bug', reason: 'need_no_progress' };
    }
  }

  if (dc.step === 'moving' && Number(dc.sameTileGameSec || 0) >= 900) return { cause: 'bug', reason: null };
  if (dc.tier === 1 && Number(dc.t1HeldSec || 0) > dCfg.staleT1Sec && !dc.nearZombie) return { cause: 'bug', reason: null };
  if (Number.isFinite(dc.lastPathFailSecAgo) && dc.lastPathFailSecAgo <= 30) return { cause: 'bug', reason: null };
  const zAgo = Number(dc.lastSeenZombieSecAgo);
  const hasNear = Boolean(dc.nearZombie) || (Number.isFinite(dc.nearestZombieDistM) && dc.nearestZombieDistM <= fleeDistM);
  if (dc.tier === 1 && !hasNear && (!Number.isFinite(zAgo) || zAgo > dCfg.clockSec)) return { cause: 'bug', reason: null };
  if (dc.recentAnomaly) return { cause: 'bug', reason: null };
  return { cause: 'choice', reason: null };
}

export function classifyDeathCause(dc = null, config = null) {
  const res = classifyDeathDetailed(dc, config);
  return res.reason ? `${res.cause} reason=${res.reason}` : res.cause;
}
