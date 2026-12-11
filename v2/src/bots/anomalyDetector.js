// === ANOMALY_DETECTOR ===
// Pure log analyzer for Download Log and headless 30-day test summaries.
// Detects STUCK, PATH_FAIL, repeated failed actions on the same target (deduped),
// and chopping/attacking air. Zero Three.js, zero DOM, zero window.

const AIR_CHOP_REASONS = new Set(['already_chopped', 'not_choppable_tree', 'too_far']);
const AIR_ATTACK_REASONS = new Set(['target_dead', 'out_of_range', 'no_weapon']);

export function analyzeBotLog(entries = [], counts = {}, combatStats = null) {
  let stuck = 0;
  let pathFail = 0;
  let airAction = 0;
  const stuckBots = new Set();
  const failByKey = new Map();
  const repeatedLines = [];
  const repeatedSeen = new Set();
  const sampleLines = [];
  const sampleSeen = new Set();

  let deaths = 0;
  let fenceBuilt = 0;
  let windowsBoarded = 0;
  let doorsBoarded = 0;
  let treesChopped = 0;
  let kills = 0;
  let itemsUsed = 0;

  for (const e of entries) {
    if (!e) continue;
    const act = e.action;
    const reason = String(e.reason || '');

    if (act === 'death' && e.ok) deaths += 1;
    if (act === 'kill' && e.ok) kills += 1;
    if (act === 'buildFence' && e.ok) { fenceBuilt += 1; itemsUsed += 4; }
    if (act === 'upgradeFence' && e.ok) { itemsUsed += 2; }
    if (act === 'barricadeWindow' && e.ok) { windowsBoarded += 1; itemsUsed += 1; }
    if (act === 'barricadeDoor' && e.ok) { doorsBoarded += 1; itemsUsed += 1; }
    if (act === 'chopTree' && e.ok) treesChopped += 1;
    if ((act === 'eat' || act === 'drink') && e.ok) itemsUsed += 1;

    if (act === 'stuck' || act === 'unstuck' || reason.includes('stuck') || reason.includes('trapped')) {
      stuck += 1;
      if (e.botId) stuckBots.add(e.botId);
      const k = `STUCK:${e.botId}:${e.target}`;
      if (!sampleSeen.has(k) && sampleLines.length < 12) {
        sampleSeen.add(k);
        sampleLines.push(`STUCK ${e.botId} @${e.target} (${reason})`);
      }
      continue;
    }

    if (act === 'moveTo' && !e.ok) {
      pathFail += 1;
      const k = `PATH_FAIL:${e.botId}:${e.target}`;
      if (!sampleSeen.has(k) && sampleLines.length < 12) {
        sampleSeen.add(k);
        sampleLines.push(`PATH_FAIL ${e.botId} -> ${e.target} (${reason})`);
      }
    }

    if (!e.ok && ((act === 'chopTree' && AIR_CHOP_REASONS.has(reason)) || (act === 'attack' && AIR_ATTACK_REASONS.has(reason)))) {
      airAction += 1;
      const k = `AIR:${e.botId}:${act}:${e.target}`;
      if (!sampleSeen.has(k) && sampleLines.length < 12) {
        sampleSeen.add(k);
        sampleLines.push(`AIR_ACTION ${e.botId} ${act} ${e.target} (${reason})`);
      }
    }

    if (!e.ok && act !== 'need' && act !== 'goal' && act !== 'zombie' && act !== 'noise') {
      const fKey = `${e.botId}|${act}|${e.target}`;
      const n = (failByKey.get(fKey) || 0) + 1;
      failByKey.set(fKey, n);
      if (n === 2 && !repeatedSeen.has(fKey) && repeatedLines.length < 10) {
        repeatedSeen.add(fKey);
        repeatedLines.push(`REPEAT_FAIL ${e.botId} ${act} ${e.target} (${reason})`);
      }
    }
  }

  // Reconcile totals with counts table (survives log ring-buffer trimming over 30 days)
  let failedActions = 0;
  for (const [act, c] of Object.entries(counts || {})) {
    failedActions += Number(c?.fail || 0);
    if (act === 'buildFence') fenceBuilt = Math.max(fenceBuilt, Number(c?.pass || 0));
    if (act === 'barricadeWindow') windowsBoarded = Math.max(windowsBoarded, Number(c?.pass || 0));
    if (act === 'barricadeDoor') doorsBoarded = Math.max(doorsBoarded, Number(c?.pass || 0));
    if (act === 'chopTree') treesChopped = Math.max(treesChopped, Number(c?.pass || 0));
  }
  const cStats = combatStats || {};
  if (Number(cStats.deaths || 0) > deaths) deaths = Number(cStats.deaths);
  const kSum = Object.values(cStats.killsByBot || {}).reduce((a, b) => a + Number(b || 0), 0);
  if (kSum > kills) kills = kSum;
  itemsUsed = Math.max(
    itemsUsed,
    Number(counts?.eat?.pass || 0) + Number(counts?.drink?.pass || 0) +
      doorsBoarded + windowsBoarded + fenceBuilt * 4 +
      Number(counts?.upgradeFence?.pass || 0) * 2 + Number(cStats.ammoUsed || 0)
  );

  return {
    anomalies: {
      STUCK: stuck,
      PATH_FAIL: pathFail,
      REPEATED_FAIL: repeatedLines.length,
      AIR_ACTION: airAction,
      lines: [...sampleLines, ...repeatedLines].slice(0, 16),
    },
    summary: {
      deaths,
      stuckAgents: stuckBots.size,
      failedActions,
      itemsUsed,
      fenceBuilt,
      windowsBoarded,
      doorsBoarded,
      treesChopped,
      kills,
    },
  };
}

export function formatAnomalySection(analysis) {
  const a = analysis.anomalies;
  const s = analysis.summary;
  const lines = [
    '--- Anomalies ---',
    `STUCK=${a.STUCK} PATH_FAIL=${a.PATH_FAIL} REPEATED_FAIL=${a.REPEATED_FAIL} AIR_ACTION=${a.AIR_ACTION}`,
  ];
  for (const ln of a.lines) lines.push(`  ! ${ln}`);
  lines.push(
    `Summary: deaths=${s.deaths} stuckAgents=${s.stuckAgents} failedActions=${s.failedActions} itemsUsed=${s.itemsUsed} fenceBuilt=${s.fenceBuilt} windowsBoarded=${s.windowsBoarded}`
  );
  return lines;
}
