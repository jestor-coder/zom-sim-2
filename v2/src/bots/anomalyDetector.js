// === ANOMALY_DETECTOR ===
// Pure log analyzer for Download Log and headless 30-day test summaries.
// Detects STUCK, PATH_FAIL, repeated failed actions on the same target (deduped),
// chopping/attacking air, and STATE_LOOP (>20 switches between the same two states in 60s).
// Zero Three.js, zero DOM, zero window.

const AIR_CHOP_REASONS = new Set(['already_chopped', 'not_choppable_tree', 'too_far']);
const AIR_ATTACK_REASONS = new Set(['target_dead', 'out_of_range', 'no_weapon']);

function parseStampGameSec(stamp) {
  const m = String(stamp || '').match(/D(\d+)\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const day = Math.max(1, Number(m[1]));
  const hour = Number(m[2]);
  const min = Number(m[3]);
  const sec = m[4] !== undefined ? Number(m[4]) : 0;
  return (day - 1) * 86400 + hour * 3600 + min * 60 + sec;
}

function extractEntryState(e) {
  if (e.state) return String(e.state);
  if (e.action === 'zombie') {
    const raw = String(e.reason || e.target || '').trim().split(/\s+/)[0];
    return raw ? raw.split('/')[0] : null;
  }
  return null;
}

export function analyzeBotLog(entries = [], counts = {}, combatStats = null, moveFailStats = null, actionFailStats = null) {
  let stuck = 0;
  let pathFail = 0;
  let airAction = 0;
  const stuckBots = new Set();
  const failByKey = new Map();
  const repeatedLines = [];
  const repeatedSeen = new Set();
  const sampleLines = [];
  const sampleSeen = new Set();
  const pathFailByReason = {};
  const pathFailByTarget = {};

  // === STATE_LOOP_TRACKING ===
  const lastStateByAgent = new Map();
  const switchTimesByPair = new Map();
  const loopMaxByPair = new Map();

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

    const stName = extractEntryState(e);
    if (stName && e.botId) {
      const prevSt = lastStateByAgent.get(e.botId);
      lastStateByAgent.set(e.botId, stName);
      if (prevSt && prevSt !== stName) {
        const pairKey = `${e.botId}|${[prevSt, stName].sort().join('<->')}`;
        const tSec = Number.isFinite(e.gameTimeSec)
          ? Number(e.gameTimeSec)
          : (Number.isFinite(e.timeSec) ? Number(e.timeSec) : (parseStampGameSec(e.time) ?? 0));
        if (!switchTimesByPair.has(pairKey)) switchTimesByPair.set(pairKey, []);
        const times = switchTimesByPair.get(pairKey);
        times.push(tSec);
        while (times.length && (tSec - times[0]) > 60) times.shift();
        if (times.length > 20) {
          const prevMax = loopMaxByPair.get(pairKey) || 0;
          if (times.length > prevMax) loopMaxByPair.set(pairKey, times.length);
        }
      }
    }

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
      const rKey = reason || 'unknown';
      const tKey = String(e.targetId || e.target || '-').split(' ')[0];
      pathFailByReason[rKey] = (pathFailByReason[rKey] || 0) + 1;
      pathFailByTarget[tKey] = (pathFailByTarget[tKey] || 0) + 1;
      const k = `PATH_FAIL:${e.botId}:${tKey}:${rKey}`;
      if (!sampleSeen.has(k) && sampleLines.length < 12) {
        sampleSeen.add(k);
        sampleLines.push(`PATH_FAIL ${e.botId} -> ${e.target} (${rKey})`);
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

  const stateLoopLines = [];
  for (const [pairKey, count] of loopMaxByPair.entries()) {
    const [agentId, states] = pairKey.split('|');
    stateLoopLines.push(`STATE_LOOP ${agentId} ${states} (${count} in 60s)`);
  }
  const stateLoops = loopMaxByPair.size;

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

  const finalByReason = moveFailStats?.byReason && Object.keys(moveFailStats.byReason).length
    ? { ...moveFailStats.byReason }
    : pathFailByReason;
  const finalByTarget = moveFailStats?.byTarget && Object.keys(moveFailStats.byTarget).length
    ? { ...moveFailStats.byTarget }
    : pathFailByTarget;
  const totalMoveFail = Math.max(pathFail, Number(counts?.moveTo?.fail || 0));
  const topTargets = Object.entries(finalByTarget).sort((a, b) => b[1] - a[1]).slice(0, 5);

  return {
    actionFails: actionFailStats ? JSON.parse(JSON.stringify(actionFailStats)) : {},
    anomalies: {
      STUCK: stuck,
      PATH_FAIL: totalMoveFail,
      pathFailByReason: finalByReason,
      pathFailTopTargets: topTargets,
      REPEATED_FAIL: repeatedLines.length,
      AIR_ACTION: airAction,
      STATE_LOOP: stateLoops,
      lines: [...stateLoopLines, ...sampleLines, ...repeatedLines].slice(0, 16),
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
      stateLoops,
    },
  };
}

export function formatAnomalySection(analysis) {
  const a = analysis.anomalies;
  const s = analysis.summary;
  const lines = [
    '--- Anomalies ---',
    `STUCK=${a.STUCK} PATH_FAIL=${a.PATH_FAIL} REPEATED_FAIL=${a.REPEATED_FAIL} AIR_ACTION=${a.AIR_ACTION} STATE_LOOP=${a.STATE_LOOP}`,
  ];
  const reasonParts = Object.entries(a.pathFailByReason || {}).sort((x, y) => y[1] - x[1]).map(([r, n]) => `${r}=${n}`);
  if (reasonParts.length) lines.push(`  PATH_FAIL by reason: ${reasonParts.join(' ')}`);
  const targetParts = (a.pathFailTopTargets || []).map(([t, n]) => `${t}=${n}`);
  if (targetParts.length) lines.push(`  PATH_FAIL top targets: ${targetParts.join(' ')}`);
  for (const ln of a.lines) lines.push(`  ! ${ln}`);
  lines.push(
    `Summary: deaths=${s.deaths} stuckAgents=${s.stuckAgents} failedActions=${s.failedActions} itemsUsed=${s.itemsUsed} fenceBuilt=${s.fenceBuilt} windowsBoarded=${s.windowsBoarded} stateLoops=${s.stateLoops}`
  );
  return lines;
}

// === FORMAT_ACTION_FAILS_BY_REASON (Part C2: every action with FAIL > 0 by reason + top 3 targets) ===
export function formatActionFailsSection(actionFailStats = null, counts = null) {
  if (!actionFailStats || typeof actionFailStats !== 'object') return [];
  const rows = [];
  for (const [act, st] of Object.entries(actionFailStats)) {
    const total = Number(counts?.[act]?.fail || 0) || Object.values(st?.byReason || {}).reduce((a, b) => a + Number(b || 0), 0);
    if (total <= 0) continue;
    const reasons = Object.entries(st?.byReason || {}).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r}=${n}`).join(' ');
    const topT = Object.entries(st?.byTarget || {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t, n]) => `${t}=${n}`).join(' ');
    rows.push(`  ${act} (FAIL ${total}): ${reasons || 'unknown'}${topT ? ` | top: ${topT}` : ''}`);
  }
  if (!rows.length) return [];
  return ['--- Action fails by reason ---', ...rows];
}
