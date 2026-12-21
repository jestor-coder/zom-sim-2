// === END_SCREEN (TWO-STAGE BROADCAST FINALE + CREATOR WRAP-UP HUB) ===
// Stage 1 ('viewer'): Clean broadcast-grade finale scoreboard & superlatives to show on camera to viewers.
// Stage 2 ('creator'): Creator Wrap-Up & Downloads Hub — re-download ongoing/finalized recordings,
//   Episode Script (.md), Survivor Diaries (.md), Full Run Log (.txt), Replay (.json), and Run Save (.json).
// Never throws the user out; can be reopened anytime via Story -> 🏁 Finale & Exports.

import { TAGS } from '../world/worldIndex.js';
import { redact } from '../ai/aiStats.js';
import { getLevel, getLevelName, getHoursByLevel, formatSummaryLine } from '../core/difficulty.js';

export const END_SCREEN_STAGES = Object.freeze(['viewer', 'creator']);

function extractDeathTagCause(bot) {
  const line = String(bot?.deathDiagLine || '');
  const m = line.match(/cause=([^\s]+(?:\s+reason=[^\s]+)?)/);
  return m ? m[1] : null;
}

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
  const cumFlees = botLog?.getCombatStats?.()?.fleesByBot;
  if (cumFlees && Object.keys(cumFlees).length) {
    for (const [bid, cnt] of Object.entries(cumFlees)) if (cnt > 0) fleeCounts.set(bid, Number(cnt));
  } else if (botLog && typeof botLog.getEntries === 'function') {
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
    const color = String(b.color || '#7aa7ff');
    if (b.escaped) {
      const d = Math.max(1, Math.floor(Number(b.escapedDay || currentDay)));
      const stamp = redact(String(b.escapedAtStamp || `D${d}`), apiKeys);
      return { id: String(b.id), name: redact(String(b.name || b.id), apiKeys), color, status: 'escaped', statusLabel: `escaped (${stamp})`, deathCause: null, deathTagCause: null, deathDay: null, escapedAtStamp: stamp, daysSurvived: d, kills, weapon };
    }
    if (b.dead) {
      const d = Math.max(1, Math.floor(Number(b.deathDay || currentDay)));
      const cause = redact(String(b.deathCause || 'unknown'), apiKeys);
      const tagCause = extractDeathTagCause(b);
      const tagPart = tagCause ? `, cause=${redact(tagCause, apiKeys)}` : '';
      return { id: String(b.id), name: redact(String(b.name || b.id), apiKeys), color, status: 'died', statusLabel: `died (${cause}${tagPart}, D${d})`, deathCause: cause, deathTagCause: tagCause ? redact(tagCause, apiKeys) : null, deathDay: d, escapedAtStamp: null, daysSurvived: d, kills, weapon };
    }
    const ongoing = endReason === 'in_progress';
    return { id: String(b.id), name: redact(String(b.name || b.id), apiKeys), color, status: ongoing ? 'alive' : 'died', statusLabel: ongoing ? `alive (Day ${currentDay})` : `missed extraction (D${currentDay})`, deathCause: ongoing ? null : 'missed_helicopter', deathTagCause: ongoing ? null : 'choice', deathDay: ongoing ? null : currentDay, escapedAtStamp: null, daysSurvived: currentDay, kills, weapon };
  });

  const escapedCount = rows.filter((r) => r.status === 'escaped').length;
  const diedCount = rows.filter((r) => r.status === 'died').length;
  const totalKills = rows.reduce((s, r) => s + r.kills, 0);
  const gardensBuilt = world ? world.objectsWith(TAGS.GARDEN).length : 0;
  const fenceObjCount = world ? world.objectsWith(TAGS.FENCE).filter((o) => o.kind === 'fence_segment').length : 0;
  const fenceSegmentsBuilt = Math.max(fenceObjCount, Math.floor(Number(counts.buildFence?.pass || 0)));
  const hordesSurvived = Math.max(0, Math.floor(Number(zStats.hordesSpawned ?? 0)));
  const aiCallsUsed = Math.max(0, Math.floor(Number(aiStats.calls || 0)));

  const cleanReason = endReason === 'all_dead' ? 'all_dead' : (endReason === 'in_progress' ? 'in_progress' : 'helicopter_departed');
  const title = cleanReason === 'all_dead'
    ? `Run Ended — All Survivors Died (Day ${currentDay})`
    : (cleanReason === 'in_progress'
      ? `Day ${currentDay} Standings & Creator Exports`
      : `Day ${currentDay} Extraction — ${escapedCount}/${rows.length} Escaped`);

  const superlatives = buildSuperlatives({ rows, botLog, socialSystem: socialSystem || botManager?.getSocialSystem?.() || null, currentDay, apiKeys });
  const difficulty = { level: getLevel(), name: getLevelName(), hoursByLevel: getHoursByLevel(), summaryLine: formatSummaryLine() };
  return {
    reason: cleanReason, title: redact(title, apiKeys), rows, superlatives, difficulty,
    totals: { daysSurvived: currentDay, escapedCount, diedCount, totalKills, gardensBuilt, fenceSegmentsBuilt, hordesSurvived, aiCallsUsed },
  };
}

export function formatEndLogBlock(endData, apiKeys = '') {
  if (!endData || !endData.totals) return '';
  const t = endData.totals;
  const lines = [`[end] reason=${endData.reason} days=${t.daysSurvived} escaped=${t.escapedCount} died=${t.diedCount} kills=${t.totalKills} gardens=${t.gardensBuilt} fences=${t.fenceSegmentsBuilt} hordes=${t.hordesSurvived} aiCalls=${t.aiCallsUsed}`];
  if (endData.difficulty?.summaryLine) lines.push(`[end] ${endData.difficulty.summaryLine}`);
  for (const r of (endData.rows || [])) lines.push(`[end] ${r.id} (${r.name}): ${r.statusLabel} | days=${r.daysSurvived} kills=${r.kills} weapon=${r.weapon}`);
  for (const a of (endData.superlatives || [])) lines.push(`[end] award ${a.title}: ${a.winner} (${a.detail})`);
  return redact(lines.join('\n'), apiKeys);
}

function ensureEndScreenStyles() {
  if (typeof document === 'undefined' || document.getElementById('v2-end-screen-style')) return;
  const s = document.createElement('style');
  s.id = 'v2-end-screen-style';
  s.textContent = [
    '.end-backdrop{position:fixed;inset:0;z-index:60;pointer-events:auto;display:flex;align-items:center;justify-content:center;padding:12px;background:rgba(6,10,16,0.9);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);}',
    '.end-backdrop[hidden]{display:none;}',
    '.end-card{width:min(580px,100%);max-height:92vh;overflow-y:auto;-webkit-overflow-scrolling:touch;display:flex;flex-direction:column;gap:11px;padding:16px;border-radius:14px;background:linear-gradient(180deg,#152030,#0f1722);border:1px solid rgba(246,224,94,0.38);box-shadow:0 18px 44px rgba(0,0,0,0.75);color:#edf2f7;}',
    '.end-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}',
    '.end-title{font-size:17px;font-weight:900;color:#fefcbf;letter-spacing:0.02em;}',
    '.end-stage-badge{font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:0.08em;padding:3px 8px;border-radius:999px;background:rgba(144,205,244,0.16);color:#90cdf4;border:1px solid rgba(144,205,244,0.35);}',
    '.end-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;}',
    '.end-stat{padding:7px 8px;border-radius:8px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.08);text-align:center;}',
    '.end-stat-v{font-size:15px;font-weight:800;color:#90cdf4;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;}',
    '.end-stat-k{font-size:10px;color:#a0aec0;margin-top:2px;text-transform:uppercase;letter-spacing:0.04em;}',
    '.end-rows{display:flex;flex-direction:column;gap:6px;}',
    '.end-row{padding:8px 10px;border-radius:9px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1);border-left:4px solid var(--r-col,#7aa7ff);display:flex;flex-direction:column;gap:3px;font-size:12.5px;}',
    '.end-row-top{display:flex;justify-content:space-between;align-items:center;gap:8px;font-weight:800;}',
    '.end-pill-ok{color:#9ae6b4;}',
    '.end-pill-dead{color:#feb2b2;}',
    '.end-row-sub{font-size:11px;color:#cbd5e0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;}',
    '.end-awards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:6px;}',
    '.end-award{padding:8px 10px;border-radius:9px;background:rgba(246,224,94,0.1);border:1px solid rgba(246,224,94,0.36);display:flex;flex-direction:column;gap:2px;}',
    '.end-award-k{font-size:10px;font-weight:800;color:#f6e05e;text-transform:uppercase;letter-spacing:0.05em;}',
    '.end-award-w{font-size:13.5px;font-weight:900;color:#ffffff;}',
    '.end-award-d{font-size:10.5px;color:#cbd5e0;}',
    '.end-sec{font-size:11px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:#90cdf4;margin-top:2px;}',
    '.end-export-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:7px;}',
    '.end-clip-list{display:flex;flex-direction:column;gap:5px;max-height:28vh;overflow-y:auto;}',
    '.end-clip-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 9px;border-radius:8px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.1);font-size:11.5px;}',
    '.end-clip-name{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#f7fafc;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;}',
    '.end-clip-meta{font-size:10.5px;color:#a0aec0;white-space:nowrap;}',
    '.end-note{padding:7px 10px;border-radius:8px;background:rgba(246,224,94,0.12);border:1px solid rgba(246,224,94,0.35);font-size:11.5px;color:#fefcbf;}',
    '.end-actions{display:flex;gap:8px;justify-content:space-between;align-items:center;flex-wrap:wrap;padding-top:4px;border-top:1px solid rgba(255,255,255,0.1);}',
  ].join('\n');
  document.head.appendChild(s);
}

export function createEndScreen(rootElement, {
  clipVault = null, onDownloadLog = null, onDownloadScript = null,
  onDownloadDiaries = null, onDownloadReplay = null, onDownloadSave = null,
} = {}) {
  ensureEndScreenStyles();
  const backdrop = document.createElement('div');
  backdrop.className = 'end-backdrop'; backdrop.hidden = true;
  backdrop.addEventListener('pointerdown', (e) => e.stopPropagation());

  const card = document.createElement('div'); card.className = 'end-card';
  const head = document.createElement('div'); head.className = 'end-head';
  const titleEl = document.createElement('div'); titleEl.className = 'end-title';
  const stageBadge = document.createElement('span'); stageBadge.className = 'end-stage-badge';
  head.append(titleEl, stageBadge);

  const viewerPane = document.createElement('div');
  viewerPane.style.cssText = 'display:flex;flex-direction:column;gap:10px;';
  const statsGrid = document.createElement('div'); statsGrid.className = 'end-stats';
  const diffLine = document.createElement('div'); diffLine.className = 'end-row-sub'; diffLine.style.cssText = 'text-align:center;padding:4px 8px;border-radius:7px;background:rgba(255,255,255,0.04);';
  const awardsBox = document.createElement('div'); awardsBox.className = 'end-awards';
  const rowsBox = document.createElement('div'); rowsBox.className = 'end-rows';
  viewerPane.append(statsGrid, diffLine, awardsBox, rowsBox);

  const creatorPane = document.createElement('div');
  creatorPane.style.cssText = 'display:flex;flex-direction:column;gap:9px;';
  creatorPane.hidden = true;
  const finNote = document.createElement('div'); finNote.className = 'end-note'; finNote.hidden = true;
  const expSec = document.createElement('div'); expSec.className = 'end-sec'; expSec.textContent = 'Story & Data Exports (One-Click)';
  const expGrid = document.createElement('div'); expGrid.className = 'end-export-grid';
  const mkBtn = (txt, fn, cls = 'hud-btn') => { const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = txt; if (fn) b.addEventListener('click', fn); return b; };
  const btnScript = mkBtn('📄 Episode Script (.md)', () => onDownloadScript?.(), 'hud-btn is-active');
  const btnDiaries = mkBtn('📓 All Diaries (.md)', () => onDownloadDiaries?.(), 'hud-btn is-active');
  const btnLog = mkBtn('📋 Full Run Log (.txt)', () => onDownloadLog?.());
  const btnReplay = mkBtn('🎬 Replay Log (.json)', () => onDownloadReplay?.());
  const btnSave = mkBtn('💾 Run Save (.json)', () => onDownloadSave?.());
  expGrid.append(btnScript, btnDiaries, btnLog, btnReplay, btnSave);

  const recSec = document.createElement('div'); recSec.className = 'end-sec';
  const dlAllBtn = mkBtn('⬇ Download All Ready Clips', () => clipVault?.downloadAllAvailable(), 'hud-btn is-active');
  const clipList = document.createElement('div'); clipList.className = 'end-clip-list';
  creatorPane.append(finNote, expSec, expGrid, recSec, dlAllBtn, clipList);

  const actions = document.createElement('div'); actions.className = 'end-actions';
  const switchBtn = mkBtn('📦 Creator Exports & Recordings →', () => setStage(stage === 'viewer' ? 'creator' : 'viewer'), 'hud-btn is-active');
  const closeBtn = mkBtn('Close', () => { backdrop.hidden = true; });
  actions.append(switchBtn, closeBtn);

  card.append(head, viewerPane, creatorPane, actions);
  backdrop.appendChild(card);
  rootElement.appendChild(backdrop);

  let lastData = null, stage = 'viewer';

  function renderCreatorClips() {
    const clips = clipVault ? clipVault.getClips() : [];
    const finalizing = Boolean(clipVault?.isFinalizing?.());
    finNote.hidden = !finalizing;
    if (finalizing) finNote.textContent = '⏳ Finalizing your ongoing recording... stay on this screen for 2 seconds until it appears below!';
    const readyCount = clips.filter((c) => c.hasBlob).length;
    recSec.textContent = `Session Recordings (${clips.length} total · ${readyCount} ready to re-download here)`;
    dlAllBtn.hidden = readyCount === 0;
    clipList.innerHTML = '';
    if (!clips.length) {
      const empty = document.createElement('div'); empty.className = 'end-clip-meta';
      empty.textContent = 'No video clips recorded in this session yet (turn on 📹 Auto-Clip or 🔴 Broadcast Rec).';
      clipList.appendChild(empty);
      return;
    }
    for (const c of clips) {
      const row = document.createElement('div'); row.className = 'end-clip-row';
      const nm = document.createElement('span'); nm.className = 'end-clip-name'; nm.textContent = c.filename;
      const meta = document.createElement('span'); meta.className = 'end-clip-meta'; meta.textContent = `${c.durationSec}s · ${c.sizeKb}KB`;
      row.append(nm, meta);
      if (c.hasBlob) row.appendChild(mkBtn('⬇ Save', () => clipVault.downloadClip(c.id), 'hud-btn is-active'));
      else { const tag = document.createElement('span'); tag.className = 'end-clip-meta'; tag.textContent = 'In Downloads'; row.appendChild(tag); }
      clipList.appendChild(row);
    }
  }

  function setStage(next) {
    stage = next === 'creator' ? 'creator' : 'viewer';
    viewerPane.hidden = stage !== 'viewer';
    creatorPane.hidden = stage !== 'creator';
    stageBadge.textContent = stage === 'viewer' ? '📺 Viewer Finale' : '📦 Creator Downloads';
    switchBtn.textContent = stage === 'viewer' ? '📦 Creator Exports & Recordings →' : '← Back to Viewer Scoreboard';
    if (stage === 'creator') renderCreatorClips();
  }

  function show(data, initialStage = 'viewer') {
    if (!data) return;
    lastData = data;
    titleEl.textContent = data.title || 'Run Complete';
    const t = data.totals || {};
    const tiles = [
      ['Days Survived', t.daysSurvived ?? 0], ['Total Kills', t.totalKills ?? 0],
      ['Hordes Survived', t.hordesSurvived ?? 0], ['Fences Built', t.fenceSegmentsBuilt ?? 0],
      ['Gardens Built', t.gardensBuilt ?? 0], ['AI Calls Used', t.aiCallsUsed ?? 0],
    ];
    statsGrid.innerHTML = '';
    for (const [k, v] of tiles) {
      const d = document.createElement('div'); d.className = 'end-stat';
      const dv = document.createElement('div'); dv.className = 'end-stat-v'; dv.textContent = String(v);
      const dk = document.createElement('div'); dk.className = 'end-stat-k'; dk.textContent = k;
      d.append(dv, dk); statsGrid.appendChild(d);
    }
    diffLine.textContent = data.difficulty?.summaryLine ? `⚔ ${data.difficulty.summaryLine}` : '';
    diffLine.hidden = !diffLine.textContent;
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
    const ranked = [...(data.rows || [])].sort((a, b) => {
      const rank = (s) => (s === 'escaped' ? 2 : (s === 'alive' ? 1 : 0));
      return (rank(b.status) - rank(a.status)) || (b.daysSurvived - a.daysSurvived) || (b.kills - a.kills);
    });
    rowsBox.innerHTML = '';
    for (const r of ranked) {
      const row = document.createElement('div'); row.className = 'end-row';
      row.style.setProperty('--r-col', r.color || '#7aa7ff');
      const top = document.createElement('div'); top.className = 'end-row-top';
      const nm = document.createElement('span'); nm.textContent = r.name;
      const st = document.createElement('span'); st.className = r.status === 'died' ? 'end-pill-dead' : 'end-pill-ok'; st.textContent = r.statusLabel;
      top.append(nm, st);
      const sub = document.createElement('div'); sub.className = 'end-row-sub';
      sub.textContent = `Days: ${r.daysSurvived} · Kills: ${r.kills} · Weapon: ${r.weapon}`;
      row.append(top, sub); rowsBox.appendChild(row);
    }
    setStage(initialStage);
    backdrop.hidden = false;
  }

  return {
    show, setStage, refreshClips: () => { if (!backdrop.hidden && stage === 'creator') renderCreatorClips(); },
    hide: () => { backdrop.hidden = true; },
    isOpen: () => !backdrop.hidden,
    getLastData: () => lastData,
    dispose: () => backdrop.remove(),
  };
}
