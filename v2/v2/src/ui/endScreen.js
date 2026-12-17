// === END_SCREEN ===
// Pure run-summary data builder & [end] Download Log formatter (node-runnable, zero keys)
// plus mobile-friendly full-screen end screen overlay (Download Log + Close).

import { TAGS } from '../world/worldIndex.js';
import { redact } from '../ai/aiStats.js';

function extractDeathTagCause(bot) {
  const line = String(bot?.deathDiagLine || '');
  const m = line.match(/cause=([^\s]+(?:\s+reason=[^\s]+)?)/);
  return m ? m[1] : null;
}

// === BUILD_END_SCREEN_DATA (pure, node-runnable, zero API keys) ===
export function buildSuperlatives({ rows = [], botLog = null, socialSystem = null, currentDay = 1, apiKeys = '' } = {}) {
  if (!rows.length) return [];
  const awards = [];
  const escaped = rows.filter((r) => r.status === 'escaped');
  if (escaped.length === 1) awards.push({ icon: '🏆', title: 'Sole Survivor', winner: escaped[0].name, detail: `Escaped ${escaped[0].escapedAtStamp || `D${currentDay}`}` });
  else if (escaped.length > 1) {
    const first = [...escaped].sort((a, b) => String(a.escapedAtStamp || '').localeCompare(String(b.escapedAtStamp || '')))[0];
    awards.push({ icon: '🏆', title: 'First to Escape', winner: first.name, detail: `${escaped.length}/${rows.length} extracted` });
  } else {
    const last = [...rows].sort((a, b) => (b.daysSurvived - a.daysSurvived) || (b.kills - a.kills))[0];
    awards.push({ icon: '🕯️', title: 'Last Standing', winner: last.name, detail: `Lasted until Day ${last.daysSurvived}` });
  }
  const topKiller = [...rows].sort((a, b) => b.kills - a.kills)[0];
  if (topKiller && topKiller.kills > 0) awards.push({ icon: '⚔️', title: 'Zombie Slayer', winner: topKiller.name, detail: `${topKiller.kills} zombie kills` });
  const mb = socialSystem?.getSubsystems?.()?.memoryBook || null;
  if (mb && typeof mb.getBook === 'function') {
    const betrayScore = new Map(), saveScore = new Map();
    for (const r of rows) {
      const bk = mb.getBook(r.id, currentDay) || {};
      for (const [oid, info] of Object.entries(bk)) {
        for (const ev of (info.events || [])) {
          if (ev.kind === 'abandoned' || ev.kind === 'refused' || ev.kind === 'broke_promise' || ev.kind === 'broke_promise_danger') betrayScore.set(oid, (betrayScore.get(oid) || 0) + Math.abs(Number(ev.weight) || 10));
          if (ev.kind === 'saved' || ev.kind === 'gave' || ev.kind === 'kept_promise') saveScore.set(oid, (saveScore.get(oid) || 0) + Math.abs(Number(ev.weight) || 8));
        }
      }
    }
    const topBetray = [...betrayScore.entries()].sort((a, b) => b[1] - a[1])[0];
    if (topBetray && topBetray[1] > 0) { const w = rows.find((r) => r.id === topBetray[0]); if (w) awards.push({ icon: '🐍', title: 'Coldest Betrayer', winner: w.name, detail: `-${topBetray[1]} trust damage` }); }
    const topSave = [...saveScore.entries()].sort((a, b) => b[1] - a[1])[0];
    if (topSave && topSave[1] > 0) { const w = rows.find((r) => r.id === topSave[0]); if (w) awards.push({ icon: '🛡️', title: 'Lifesaver', winner: w.name, detail: `+${topSave[1]} trust earned` }); }
  }
  const fleeCounts = new Map();
  if (botLog && typeof botLog.getEntries === 'function') {
    for (const e of botLog.getEntries()) {
      if (e && (e.action === 'flee' || (e.action === 'goal' && String(e.target || '').includes('flee')))) fleeCounts.set(e.botId, (fleeCounts.get(e.botId) || 0) + 1);
    }
  }
  const topRunner = [...fleeCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (topRunner && topRunner[1] >= 2) { const w = rows.find((r) => r.id === topRunner[0]); if (w) awards.push({ icon: '🏃', title: 'Cardio King', winner: w.name, detail: `${topRunner[1]} escapes/flees` }); }
  return awards.map((a) => ({ ...a, winner: redact(a.winner, apiKeys), detail: redact(a.detail, apiKeys) }));
}

export function buildEndScreenData({
  bots = [], world = null, botManager = null, zombieManager = null, aiController = null,
  socialSystem = null, clock = null, endReason = 'helicopter_departed', apiKeys = '',
} = {}) {
  const timeInfo = clock?.getTime?.() || world?.getTime?.() || { day: 1, hour: 8, minute: 0 };
  const currentDay = Math.max(1, Math.floor(Number(timeInfo.day ?? 1)));
  const botLog = botManager?.botLog || null;
  const combat = botLog?.getCombatStats?.() || { killsByBot: {} };
  const counts = botLog?.getCounts?.() || {};
  const zStats = zombieManager?.getStats?.() || {};
  const aiStats = aiController?.getStats?.() || { calls: 0 };

  const rows = (Array.isArray(bots) ? bots : []).filter(Boolean).map((b) => {
    const kills = Math.max(0, Math.floor(Number(combat.killsByBot?.[b.id] || 0)));
    const weapon = redact(String(b.heldItem || 'none'), apiKeys);
    if (b.escaped) {
      const d = Math.max(1, Math.floor(Number(b.escapedDay || currentDay)));
      const stamp = redact(String(b.escapedAtStamp || `D${d}`), apiKeys);
      return {
        id: String(b.id), name: redact(String(b.name || b.id), apiKeys),
        status: 'escaped', statusLabel: `escaped (${stamp})`,
        deathCause: null, deathTagCause: null, deathDay: null, escapedAtStamp: stamp,
        daysSurvived: d, kills, weapon,
      };
    }
    if (b.dead) {
      const d = Math.max(1, Math.floor(Number(b.deathDay || currentDay)));
      const cause = redact(String(b.deathCause || 'unknown'), apiKeys);
      const tagCause = extractDeathTagCause(b);
      const tagPart = tagCause ? `, cause=${redact(tagCause, apiKeys)}` : '';
      return {
        id: String(b.id), name: redact(String(b.name || b.id), apiKeys),
        status: 'died', statusLabel: `died (${cause}${tagPart}, D${d})`,
        deathCause: cause, deathTagCause: tagCause ? redact(tagCause, apiKeys) : null,
        deathDay: d, escapedAtStamp: null, daysSurvived: d, kills, weapon,
      };
    }
    return {
      id: String(b.id), name: redact(String(b.name || b.id), apiKeys),
      status: 'died', statusLabel: `missed extraction (D${currentDay})`,
      deathCause: 'missed_helicopter', deathTagCause: 'choice', deathDay: currentDay,
      escapedAtStamp: null, daysSurvived: currentDay, kills, weapon,
    };
  });

  const escapedCount = rows.filter((r) => r.status === 'escaped').length;
  const diedCount = rows.length - escapedCount;
  const totalKills = rows.reduce((s, r) => s + r.kills, 0);
  const gardensBuilt = world ? world.objectsWith(TAGS.GARDEN).length : 0;
  const fenceObjCount = world ? world.objectsWith(TAGS.FENCE).filter((o) => o.kind === 'fence_segment').length : 0;
  const fenceSegmentsBuilt = Math.max(fenceObjCount, Math.floor(Number(counts.buildFence?.pass || 0)));
  const hordesSurvived = Math.max(0, Math.floor(Number(zStats.hordesSpawned ?? 0)));
  const aiCallsUsed = Math.max(0, Math.floor(Number(aiStats.calls || 0)));

  const cleanReason = endReason === 'all_dead' ? 'all_dead' : 'helicopter_departed';
  const title = cleanReason === 'all_dead'
    ? `Run Ended — All Survivors Died (Day ${currentDay})`
    : `Day ${currentDay} Extraction — ${escapedCount}/${rows.length} Escaped`;

  const superlatives = buildSuperlatives({ rows, botLog, socialSystem: socialSystem || botManager?.getSocialSystem?.() || null, currentDay, apiKeys });
  return {
    reason: cleanReason,
    title: redact(title, apiKeys),
    rows,
    superlatives,
    totals: {
      daysSurvived: currentDay,
      escapedCount,
      diedCount,
      totalKills,
      gardensBuilt,
      fenceSegmentsBuilt,
      hordesSurvived,
      aiCallsUsed,
    },
  };
}

// === FORMAT_END_LOG_BLOCK (pure, redacted [end] block for Download Log) ===
export function formatEndLogBlock(endData, apiKeys = '') {
  if (!endData || !endData.totals) return '';
  const t = endData.totals;
  const lines = [
    `[end] reason=${endData.reason} days=${t.daysSurvived} escaped=${t.escapedCount} died=${t.diedCount} kills=${t.totalKills} gardens=${t.gardensBuilt} fences=${t.fenceSegmentsBuilt} hordes=${t.hordesSurvived} aiCalls=${t.aiCallsUsed}`,
  ];
  for (const r of (endData.rows || [])) {
    lines.push(`[end] ${r.id} (${r.name}): ${r.statusLabel} | days=${r.daysSurvived} kills=${r.kills} weapon=${r.weapon}`);
  }
  for (const a of (endData.superlatives || [])) {
    lines.push(`[end] award ${a.title}: ${a.winner} (${a.detail})`);
  }
  return redact(lines.join('\n'), apiKeys);
}

function ensureEndScreenStyles() {
  if (typeof document === 'undefined' || document.getElementById('v2-end-screen-style')) return;
  const s = document.createElement('style');
  s.id = 'v2-end-screen-style';
  s.textContent = [
    '.end-backdrop{position:fixed;inset:0;z-index:60;pointer-events:auto;display:flex;align-items:center;justify-content:center;padding:12px;background:rgba(7,11,17,0.86);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);}',
    '.end-backdrop[hidden]{display:none;}',
    '.end-card{width:min(540px,100%);max-height:90vh;overflow-y:auto;-webkit-overflow-scrolling:touch;display:flex;flex-direction:column;gap:12px;padding:16px;border-radius:12px;background:#121a24;border:1px solid rgba(144,205,244,0.4);box-shadow:0 14px 36px rgba(0,0,0,0.7);color:#edf2f7;}',
    '.end-title{font-size:16px;font-weight:800;color:#f6e05e;}',
    '.end-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;}',
    '.end-stat{padding:7px 8px;border-radius:8px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.08);text-align:center;}',
    '.end-stat-v{font-size:15px;font-weight:800;color:#90cdf4;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;}',
    '.end-stat-k{font-size:10.5px;color:#a0aec0;margin-top:2px;}',
    '.end-rows{display:flex;flex-direction:column;gap:6px;}',
    '.end-row{padding:8px 10px;border-radius:8px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1);display:flex;flex-direction:column;gap:3px;font-size:12px;}',
    '.end-row-top{display:flex;justify-content:space-between;align-items:center;gap:8px;font-weight:700;}',
    '.end-pill-ok{color:#9ae6b4;}',
    '.end-pill-dead{color:#feb2b2;}',
    '.end-row-sub{font-size:11px;color:#cbd5e0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;}',
    '.end-awards{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:6px;}',
    '.end-award{padding:7px 9px;border-radius:8px;background:rgba(246,224,94,0.09);border:1px solid rgba(246,224,94,0.32);display:flex;flex-direction:column;gap:2px;}',
    '.end-award-k{font-size:10.5px;font-weight:800;color:#f6e05e;text-transform:uppercase;letter-spacing:0.04em;}',
    '.end-award-w{font-size:13px;font-weight:800;color:#ffffff;}',
    '.end-award-d{font-size:10.5px;color:#cbd5e0;}',
    '.end-actions{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;}',
  ].join('\n');
  document.head.appendChild(s);
}

// === CREATE_END_SCREEN (mobile-friendly DOM panel) ===
export function createEndScreen(rootElement, { onDownloadLog = null } = {}) {
  ensureEndScreenStyles();
  const backdrop = document.createElement('div');
  backdrop.className = 'end-backdrop';
  backdrop.hidden = true;
  backdrop.addEventListener('pointerdown', (e) => e.stopPropagation());

  const card = document.createElement('div');
  card.className = 'end-card';
  const titleEl = document.createElement('div');
  titleEl.className = 'end-title';
  const statsGrid = document.createElement('div');
  statsGrid.className = 'end-stats';
  const awardsBox = document.createElement('div'); awardsBox.className = 'end-awards';
  const rowsBox = document.createElement('div'); rowsBox.className = 'end-rows';
  const actions = document.createElement('div');
  actions.className = 'end-actions';

  const dlBtn = document.createElement('button');
  dlBtn.type = 'button'; dlBtn.className = 'hud-btn is-active'; dlBtn.textContent = 'Download Log';
  dlBtn.addEventListener('click', () => { if (typeof onDownloadLog === 'function') onDownloadLog(); });
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button'; closeBtn.className = 'hud-btn'; closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', () => { backdrop.hidden = true; });
  actions.append(dlBtn, closeBtn);

  card.append(titleEl, statsGrid, awardsBox, rowsBox, actions);
  backdrop.appendChild(card);
  rootElement.appendChild(backdrop);

  let lastData = null;

  function show(data) {
    if (!data) return;
    lastData = data;
    titleEl.textContent = data.title || 'Run Complete';
    const t = data.totals || {};
    const tiles = [
      ['Days Survived', t.daysSurvived ?? 0],
      ['Total Kills', t.totalKills ?? 0],
      ['Gardens Built', t.gardensBuilt ?? 0],
      ['Fences Built', t.fenceSegmentsBuilt ?? 0],
      ['Hordes Survived', t.hordesSurvived ?? 0],
      ['AI Calls Used', t.aiCallsUsed ?? 0],
    ];
    statsGrid.innerHTML = '';
    for (const [k, v] of tiles) {
      const d = document.createElement('div');
      d.className = 'end-stat';
      const dv = document.createElement('div'); dv.className = 'end-stat-v'; dv.textContent = String(v);
      const dk = document.createElement('div'); dk.className = 'end-stat-k'; dk.textContent = k;
      d.append(dv, dk);
      statsGrid.appendChild(d);
    }
    awardsBox.innerHTML = '';
    const sup = Array.isArray(data.superlatives) ? data.superlatives : [];
    awardsBox.hidden = sup.length === 0;
    for (const a of sup) {
      const c = document.createElement('div'); c.className = 'end-award';
      const k = document.createElement('div'); k.className = 'end-award-k'; k.textContent = `${a.icon} ${a.title}`;
      const w = document.createElement('div'); w.className = 'end-award-w'; w.textContent = a.winner;
      const d = document.createElement('div'); d.className = 'end-award-d'; d.textContent = a.detail;
      c.append(k, w, d); awardsBox.appendChild(c);
    }
    rowsBox.innerHTML = '';
    for (const r of (data.rows || [])) {
      const row = document.createElement('div'); row.className = 'end-row';
      const top = document.createElement('div'); top.className = 'end-row-top';
      const nm = document.createElement('span'); nm.textContent = `${r.name} (${r.id})`;
      const st = document.createElement('span');
      st.className = r.status === 'escaped' ? 'end-pill-ok' : 'end-pill-dead';
      st.textContent = r.statusLabel;
      top.append(nm, st);
      const sub = document.createElement('div'); sub.className = 'end-row-sub';
      sub.textContent = `Days: ${r.daysSurvived} · Kills: ${r.kills} · Weapon: ${r.weapon}`;
      row.append(top, sub);
      rowsBox.appendChild(row);
    }
    backdrop.hidden = false;
  }

  return {
    show,
    hide: () => { backdrop.hidden = true; },
    isOpen: () => !backdrop.hidden,
    getLastData: () => lastData,
    dispose: () => backdrop.remove(),
  };
}
