// === STRATEGY_HUD ===
// Compact 4-line on-screen strategy readout (one line per bot), updated ~once per game minute.
// Hidden when bots are not spawned or during clean video recording. Never displays API keys.

import { redact } from '../ai/aiStats.js';

function ensureStyles() {
  if (typeof document === 'undefined' || document.getElementById('v2-strategy-hud-style')) return;
  const style = document.createElement('style');
  style.id = 'v2-strategy-hud-style';
  style.textContent = [
    '.strat-hud{position:fixed;left:10px;top:128px;z-index:16;pointer-events:none;display:flex;flex-direction:column;gap:2px;padding:5px 8px;border-radius:8px;background:rgba(12,18,26,0.74);border:1px solid rgba(255,255,255,0.12);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:1.35;color:#e2e8f0;max-width:min(520px,calc(100vw - 20px));}',
    '.strat-hud[hidden]{display:none;}',
    '.strat-line{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;height:15px;}',
  ].join('\n');
  document.head.appendChild(style);
}

import { readFolded, writeFolded, makeFoldPill } from './panelFold.js';

export function createStrategyHud(rootElement, { botManager, isRecording = null } = {}) {
  ensureStyles();
  const box = document.createElement('div');
  box.className = 'strat-hud';
  box.hidden = true;
  const rows = [];
  for (let i = 0; i < 4; i += 1) {
    const line = document.createElement('div');
    line.className = 'strat-line';
    line.hidden = true;
    box.appendChild(line);
    rows.push(line);
  }
  rootElement.appendChild(box);

  let lastMinKey = '', devVisible = false;
  let folded = readFolded('goals');
  const foldPill = makeFoldPill(rootElement, 'fold-goals', '🎯 GOALS ▸', 'left:10px;top:128px;', () => setFolded(false));
  const hideBtn = document.createElement('button'); hideBtn.type = 'button'; hideBtn.className = 'strat-hide'; hideBtn.textContent = '▾ Hide goals';
  hideBtn.style.cssText = 'align-self:flex-start;pointer-events:auto;cursor:pointer;margin-bottom:2px;padding:1px 7px;border-radius:999px;border:1px solid rgba(255,255,255,0.2);background:rgba(255,255,255,0.08);color:#e2e8f0;font-size:10px;font-weight:800;';
  box.insertBefore(hideBtn, box.firstChild);
  function setFolded(v) { folded = Boolean(v); writeFolded('goals', folded); update(null, true); }
  hideBtn.addEventListener('click', () => setFolded(true));

  function formatBotLine(bot) {
    if (!bot) return '';
    const nm = bot.name || bot.id;
    if (bot.dead) return `${nm} · dead`;
    const brain = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(bot.id) : null;
    const ps = typeof brain?.getProjectsState === 'function' ? brain.getProjectsState() : null;
    const projId = ps?.activeId || ps?.dailyPlan?.[0] || 'localWeapon';
    const hasAi = Boolean(ps?.planSource === 'ai' && Array.isArray(ps?.dailyPlan) && ps.dailyPlan.length);
    const total = Math.max(1, Number(ps?.stepTotal || (Array.isArray(ps?.dailyPlan) && ps.dailyPlan.length ? ps.dailyPlan.length : 5)));
    const idx = Math.max(1, Math.min(total, Number(ps?.stepIndex || 1)));
    if (hasAi) {
      const note = redact(String(ps?.aiNote || '').trim()).slice(0, 110);
      return `${nm} · ${projId} (step ${idx}/${total}) · "${note}"`;
    }
    return `${nm} · ${projId} (step ${idx}/${total}) (fallback)`;
  }

  function update(timeInfo, force = false) {
    const cleanMode = typeof isRecording === 'function' && Boolean(isRecording());
    const spawned = Boolean(botManager && botManager.isSpawned());
    if (cleanMode || !spawned || !devVisible) {
      box.hidden = true; foldPill.hidden = true;
      return;
    }
    foldPill.hidden = !folded;
    if (folded) { box.hidden = true; return; }
    const minKey = timeInfo
      ? `${timeInfo.day ?? 1}|${timeInfo.hour ?? 8}|${timeInfo.minute ?? 0}`
      : 'static';
    if (!force && minKey === lastMinKey && !box.hidden) return;
    lastMinKey = minKey;

    const bots = botManager.getBots().slice(0, 4);
    box.hidden = bots.length === 0;
    for (let i = 0; i < 4; i += 1) {
      const b = bots[i] || null;
      rows[i].hidden = !b;
      if (b) rows[i].textContent = formatBotLine(b);
    }
  }

  return {
    element: box,
    update,
    setDevVisible: (v) => { devVisible = Boolean(v); if (!devVisible) { box.hidden = true; foldPill.hidden = true; } else update(null, true); },
    isDevVisible: () => devVisible,
    dispose: () => box.remove(),
  };
}
