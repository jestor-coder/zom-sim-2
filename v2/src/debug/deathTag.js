// === DEATH_TAG ===
// Classifies a survivor death as 'bug' or 'choice' from brain & log diagnostics.
// Zero Three.js, zero DOM, zero window.

export function classifyDeathCause(dc = null, config = null) {
  if (!dc || typeof dc !== 'object') return 'choice';
  const lCfg = config?.brain?.ladder || {};
  const dangerClearSec = Math.max(5, Number(lCfg.dangerClearSec ?? 60));
  const staleLimit = Math.max(10, Number(lCfg.staleT1Sec ?? (dangerClearSec + 30)));
  const freshSec = Math.max(5, Number(lCfg.threatFreshSec ?? 30));
  const fleeDistM = Math.max(4, Number(config?.brain?.fleeDistM ?? 20));

  if (dc.step === 'moving' && Number(dc.sameTileGameSec || 0) >= 900) return 'bug';
  if (dc.tier === 1 && Number(dc.t1HeldSec || 0) > staleLimit && !dc.nearZombie) return 'bug';
  if (Number.isFinite(dc.lastPathFailSecAgo) && dc.lastPathFailSecAgo <= 30) return 'bug';
  const zAgo = Number(dc.lastSeenZombieSecAgo);
  const hasNear = Boolean(dc.nearZombie) || (Number.isFinite(dc.nearestZombieDistM) && dc.nearestZombieDistM <= fleeDistM);
  if (dc.tier === 1 && !hasNear && (!Number.isFinite(zAgo) || zAgo > freshSec)) return 'bug';
  if (dc.recentAnomaly) return 'bug';
  return 'choice';
}
