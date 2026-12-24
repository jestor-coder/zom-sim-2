// === BOT_PANEL ===
// Self-styled HUD panel showing per-action pass/fail counts + Download Log button,
// plus the long-press bot inspector popup (5 need bars, memory count, inventory, last 5 logs).
// Injects its own minimal <style> so index.html remains untouched.

import { TRACKED_ACTIONS } from '../bots/botLog.js';
import { getGardenStats } from '../world/worldIndex.js';
import { getNeeds } from '../bots/needs.js';

const NEED_BAR_DEFS = Object.freeze([
  { key: 'hunger', label: 'Hunger', invert: false },
  { key: 'thirst', label: 'Thirst', invert: false },
  { key: 'energy', label: 'Energy', invert: false },
  { key: 'fear', label: 'Fear', invert: true },
  { key: 'injury', label: 'Injury', invert: true },
]);

function barColorFor(val, invert) {
  const health = invert ? (100 - val) : val;
  if (health <= 15) return '#fc8181';
  if (health <= 35) return '#f6e05e';
  return '#68d391';
}

import { readFolded, writeFolded, makeFoldPill } from './panelFold.js';

function ensureStyles() {
  if (document.getElementById('v2-bot-panel-style')) return;
  const style = document.createElement('style');
  style.id = 'v2-bot-panel-style';
  style.textContent = [
    '.bot-panel{position:fixed;right:10px;top:128px;bottom:auto;z-index:15;pointer-events:auto;width:min(340px,calc(100vw - 20px));max-height:50vh;overflow-y:auto;padding:8px 10px;border-radius:10px;background:rgba(12,18,26,0.88);border:1px solid rgba(255,255,255,0.16);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);font-size:11.5px;color:#edf2f7;box-shadow:0 4px 16px rgba(0,0,0,0.45);}',
    '.bot-panel[hidden]{display:none;}',
    '.bot-panel.is-collapsed .bot-panel-body{display:none;}',
    '.bot-head{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:6px;}',
    '.bot-panel.is-collapsed .bot-head{margin-bottom:0;}',
    '.bot-title{font-weight:700;letter-spacing:0.03em;color:#f6e05e;}',
    '.bot-head-btns{display:inline-flex;gap:5px;}',
    '.bot-grid{display:grid;grid-template-columns:1fr 1fr;gap:3px 8px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;margin-bottom:6px;}',
    '.bot-stat{display:flex;justify-content:space-between;gap:4px;padding:2px 5px;border-radius:4px;background:rgba(255,255,255,0.05);}',
    '.bot-ok{color:#9ae6b4;font-weight:700;}',
    '.bot-fail{color:#feb2b2;font-weight:700;}',
    '.bot-feed{list-style:none;display:flex;flex-direction:column;gap:2px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:#cbd5e0;border-top:1px solid rgba(255,255,255,0.1);padding-top:5px;}',
    '.bot-inspect{position:fixed;z-index:26;pointer-events:auto;width:min(300px,calc(100vw - 24px));padding:10px 12px;border-radius:10px;background:rgba(15,22,30,0.95);border:1px solid rgba(104,232,184,0.65);box-shadow:0 8px 24px rgba(0,0,0,0.6);font-size:11.5px;color:#edf2f7;}',
    '.bot-inspect[hidden]{display:none;}',
    '.bot-inspect-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;}',
    '.bot-inspect-dot{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:6px;vertical-align:middle;}',
    '.bot-inspect-sec{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#cbd5e0;margin-top:5px;}',
    '.bot-needs{display:flex;flex-direction:column;gap:3px;margin-top:6px;}',
    '.bot-need-row{display:grid;grid-template-columns:52px 1fr 28px;align-items:center;gap:6px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:#e2e8f0;}',
    '.bot-need-track{height:6px;border-radius:3px;background:rgba(255,255,255,0.12);overflow:hidden;}',
    '.bot-need-fill{height:100%;border-radius:3px;transition:width 0.12s linear;}',
    '.bot-need-val{text-align:right;color:#cbd5e0;}',
    '.bot-inspect-logs{list-style:none;margin-top:4px;display:flex;flex-direction:column;gap:2px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:#a0aec0;}',
  ].join('\n');
  document.head.appendChild(style);
}

export function createBotPanel(rootElement, { botManager, zombieManager = null, world, version, seed, clutterStats = null, onFollowTarget = null, getWorldCheckReport = null, getAiDebugText = null, getSocialLogText = null, getStoryCamText = null, getEndLogText = null, config = null }) {
  ensureStyles();

  // === PASS/FAIL SUMMARY PANEL ===
  const panel = document.createElement('aside');
  panel.className = 'bot-panel';
  panel.hidden = true;

  const head = document.createElement('div');
  head.className = 'bot-head';

  const titleEl = document.createElement('span');
  titleEl.className = 'bot-title';
  titleEl.textContent = 'BOTS (0)';

  const btns = document.createElement('div');
  btns.className = 'bot-head-btns';

  const dlBtn = document.createElement('button');
  dlBtn.type = 'button';
  dlBtn.className = 'debug-hide-btn';
  dlBtn.textContent = 'Download Log';

  const foldBtn = document.createElement('button');
  foldBtn.type = 'button';
  foldBtn.className = 'debug-hide-btn';
  foldBtn.textContent = 'Hide';

  foldBtn.textContent = '▾ Hide';
  btns.append(dlBtn, foldBtn);
  head.append(titleEl, btns);
  panel.appendChild(head);

  const body = document.createElement('div');
  body.className = 'bot-panel-body';

  const grid = document.createElement('div');
  grid.className = 'bot-grid';
  const statCells = new Map();
  for (const act of TRACKED_ACTIONS) {
    const row = document.createElement('div');
    row.className = 'bot-stat';
    const nameSpan = document.createElement('span');
    nameSpan.textContent = act;
    const valSpan = document.createElement('span');
    valSpan.innerHTML = '<span class="bot-ok">0</span>/<span class="bot-fail">0</span>';
    row.append(nameSpan, valSpan);
    grid.appendChild(row);
    statCells.set(act, {
      okEl: valSpan.querySelector('.bot-ok'),
      failEl: valSpan.querySelector('.bot-fail'),
    });
  }
  body.appendChild(grid);

  const feed = document.createElement('ul');
  feed.className = 'bot-feed';
  body.appendChild(feed);

  panel.appendChild(body);
  rootElement.appendChild(panel);

  let collapsed = readFolded('bots');
  const foldPill = makeFoldPill(rootElement, 'fold-bots', '🤖 BOTS ▸', 'right:10px;top:128px;', () => setCollapsed(false));
  function setCollapsed(v) { collapsed = Boolean(v); writeFolded('bots', collapsed); panel.classList.toggle('is-collapsed', collapsed); update(); }
  panel.classList.toggle('is-collapsed', collapsed);
  foldBtn.addEventListener('click', () => setCollapsed(!collapsed));

  function downloadLog() {
    const txt = botManager.botLog.formatDownloadLog({
      version,
      seed,
      mapId: world.getMapInfo().id,
      zombieStats: zombieManager ? zombieManager.getStats() : null,
      clutterStats,
      gardenStats: getGardenStats(world),
      projectsLines: typeof botManager.getProjectsLogLines === 'function' ? botManager.getProjectsLogLines() : null,
      worldCheckReport: typeof getWorldCheckReport === 'function' ? getWorldCheckReport() : null,
      aiDebugText: typeof getAiDebugText === 'function' ? getAiDebugText() : null,
      socialLogText: typeof getSocialLogText === 'function' ? getSocialLogText() : null,
      storyCamText: typeof getStoryCamText === 'function' ? getStoryCamText() : null,
      endLogText: typeof getEndLogText === 'function' ? getEndLogText() : null,
      config,
    });
    const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bot-log-${version}-seed${seed}.txt`;
    a.click();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* ignore */ } }, 15000);
  }
  dlBtn.addEventListener('click', downloadLog);

  // === LONG-PRESS BOT INSPECTOR POPUP ===
  const inspect = document.createElement('div');
  inspect.className = 'bot-inspect';
  inspect.hidden = true;

  const insHead = document.createElement('div');
  insHead.className = 'bot-inspect-head';
  const insTitle = document.createElement('span');
  insTitle.style.fontWeight = '700';
  const insBtns = document.createElement('div');
  insBtns.className = 'bot-head-btns';
  const insFollow = document.createElement('button');
  insFollow.type = 'button';
  insFollow.className = 'debug-hide-btn';
  insFollow.textContent = '🎥 Follow';
  const insClose = document.createElement('button');
  insClose.type = 'button';
  insClose.className = 'break-popup-close';
  insClose.textContent = '×';
  insBtns.append(insFollow, insClose);
  insHead.append(insTitle, insBtns);

  const insMeta = document.createElement('div');
  insMeta.className = 'bot-inspect-sec';

  const insNeeds = document.createElement('div');
  insNeeds.className = 'bot-needs';
  const needEls = new Map();
  for (const def of NEED_BAR_DEFS) {
    const row = document.createElement('div');
    row.className = 'bot-need-row';
    const lbl = document.createElement('span');
    lbl.textContent = def.label;
    const track = document.createElement('div');
    track.className = 'bot-need-track';
    const fill = document.createElement('div');
    fill.className = 'bot-need-fill';
    track.appendChild(fill);
    const val = document.createElement('span');
    val.className = 'bot-need-val';
    val.textContent = '0';
    row.append(lbl, track, val);
    insNeeds.appendChild(row);
    needEls.set(def.key, { fill, val, invert: def.invert });
  }

  const insGoal = document.createElement('div');
  insGoal.className = 'bot-inspect-sec';
  const insMem = document.createElement('div');
  insMem.className = 'bot-inspect-sec';
  const insInv = document.createElement('div');
  insInv.className = 'bot-inspect-sec';
  const insLogs = document.createElement('ul');
  insLogs.className = 'bot-inspect-logs';

  inspect.append(insHead, insMeta, insNeeds, insGoal, insMem, insInv, insLogs);
  rootElement.appendChild(inspect);

  let inspectedBotId = null;

  function hideInspector() {
    inspectedBotId = null;
    inspect.hidden = true;
  }
  insClose.addEventListener('click', hideInspector);
  insFollow.addEventListener('click', () => {
    if (inspectedBotId && onFollowTarget) onFollowTarget('bot', inspectedBotId);
  });

  function renderInspector() {
    if (!inspectedBotId) return;
    const bot = botManager.getBot(inspectedBotId);
    if (!bot) { hideInspector(); return; }

    insTitle.innerHTML = '';
    const dot = document.createElement('span');
    dot.className = 'bot-inspect-dot';
    dot.style.background = bot.color;
    insTitle.append(dot, document.createTextNode(`${bot.name} (${bot.id})`));

    const tile = bot.getTile(world);
    const goalNow = typeof botManager.getBotGoal === 'function' ? botManager.getBotGoal(bot.id) : null;
    const statusTag = bot.dead ? 'dead' : (goalNow?.name === 'flee' ? 'fleeing' : (goalNow?.name === 'hide' || bot.currentAction?.hiding ? 'hiding' : (bot.currentAction?.type || 'idle')));
    insMeta.textContent = `HP ${Math.round(bot.hp)}/${bot.maxHp} · (${tile.tx},${tile.tz}) · ${statusTag}`;

    const needs = getNeeds(bot);
    for (const [key, els] of needEls.entries()) {
      const v = needs[key] ?? 0;
      els.fill.style.width = `${Math.max(0, Math.min(100, v))}%`;
      els.fill.style.background = barColorFor(v, els.invert);
      els.val.textContent = String(v);
    }

    insGoal.textContent = goalNow ? `Goal: ${goalNow.name} (score ${goalNow.score})` : 'Goal: idle';

    const memCount = bot.memory ? bot.memory.count() : 0;
    insMem.textContent = `remembers ${memCount} things`;

    const inv = bot.getInventory();
    const invText = inv.length ? inv.map((s) => `${s.item}×${s.qty}`).join(', ') : '(empty)';
    const heldTag = bot.heldItem ? ` · Held: ${bot.heldItem}` : '';
    insInv.textContent = `Inv [${inv.length}/${bot.maxSlots}]${heldTag}: ${invText}`;

    insLogs.innerHTML = '';
    const last5 = botManager.botLog.getBotEntries(bot.id, 5);
    if (!last5.length) {
      const li = document.createElement('li');
      li.textContent = '(no actions logged yet)';
      insLogs.appendChild(li);
    } else {
      for (const entry of last5) {
        const li = document.createElement('li');
        li.textContent = entry.line;
        li.style.color = entry.ok ? '#9ae6b4' : '#feb2b2';
        insLogs.appendChild(li);
      }
    }
  }

  function showBotInspector(bot, clientX, clientY) {
    if (!bot) return;
    inspectedBotId = bot.id;
    const left = Math.max(12, Math.min(window.innerWidth - 312, clientX + 10));
    const top = Math.max(60, Math.min(window.innerHeight - 310, clientY - 30));
    inspect.style.left = `${Math.round(left)}px`;
    inspect.style.top = `${Math.round(top)}px`;
    inspect.hidden = false;
    renderInspector();
  }

  // === TAP-ON-ZOMBIE INSPECTOR POPUP ===
  const zPopup = document.createElement('div');
  zPopup.className = 'bot-inspect';
  zPopup.style.borderColor = 'rgba(252,129,129,0.75)';
  zPopup.hidden = true;
  const zHead = document.createElement('div');
  zHead.className = 'bot-inspect-head';
  const zTitle = document.createElement('span');
  zTitle.style.fontWeight = '700';
  const zBtns = document.createElement('div');
  zBtns.className = 'bot-head-btns';
  const zFollow = document.createElement('button');
  zFollow.type = 'button';
  zFollow.className = 'debug-hide-btn';
  zFollow.textContent = '🎥 Follow';
  const zClose = document.createElement('button');
  zClose.type = 'button';
  zClose.className = 'break-popup-close';
  zClose.textContent = '×';
  zBtns.append(zFollow, zClose);
  zHead.append(zTitle, zBtns);
  const zBody = document.createElement('div');
  zBody.className = 'bot-inspect-sec';
  zPopup.append(zHead, zBody);
  rootElement.appendChild(zPopup);

  let inspectedZombieId = null;
  function hideZombieInspector() { inspectedZombieId = null; zPopup.hidden = true; }
  zClose.addEventListener('click', hideZombieInspector);
  zFollow.addEventListener('click', () => {
    if (inspectedZombieId && onFollowTarget) onFollowTarget('zombie', inspectedZombieId);
  });

  function renderZombieInspector() {
    if (!inspectedZombieId || !zombieManager) return;
    const z = zombieManager.getZombie(inspectedZombieId);
    if (!z) { hideZombieInspector(); return; }
    zTitle.textContent = `${z.id} (${z.modelKey})`;
    const stLabel = z.subMode ? `${z.state}/${z.subMode}` : z.state;
    const tLabel = z.targetLabel || z.targetId || 'none';
    const tile = z.getTile(world);
    zBody.textContent = `State: ${stLabel} · Target: ${tLabel} · HP ${Math.round(z.hp)}/${z.maxHp} · (${tile.tx},${tile.tz})`;
  }

  function showZombieInspector(zombie, clientX, clientY) {
    if (!zombie) return;
    hideInspector();
    inspectedZombieId = zombie.id;
    zPopup.style.left = `${Math.round(Math.max(12, Math.min(window.innerWidth - 312, clientX + 10)))}px`;
    zPopup.style.top = `${Math.round(Math.max(60, Math.min(window.innerHeight - 140, clientY - 24)))}px`;
    zPopup.hidden = false;
    renderZombieInspector();
  }

  let lastLogSeq = -1, devVisible = false;

  function update() {
    const isSpawned = botManager.isSpawned();
    panel.hidden = !isSpawned || !devVisible || collapsed;
    foldPill.hidden = !isSpawned || !devVisible || !collapsed;
    if (!isSpawned) {
      hideInspector();
      hideZombieInspector();
      return;
    }
    if (!devVisible && !inspectedBotId && !inspectedZombieId) return;

    const latestEntries = botManager.botLog.getEntries(3);
    const curSeq = latestEntries.length ? latestEntries[latestEntries.length - 1].seq : 0;
    if (curSeq !== lastLogSeq) {
      lastLogSeq = curSeq;
      const totals = botManager.botLog.getTotals();
      const bots = botManager.getBots();
      titleEl.textContent = `BOTS (${bots.length}) · ${totals.pass} ok / ${totals.fail} fail`;

      const counts = botManager.botLog.getCounts();
      for (const [act, cell] of statCells.entries()) {
        const c = counts[act] || { pass: 0, fail: 0 };
        cell.okEl.textContent = String(c.pass);
        cell.failEl.textContent = String(c.fail);
      }

      feed.innerHTML = '';
      for (const entry of latestEntries) {
        const li = document.createElement('li');
        li.textContent = entry.line;
        li.style.color = entry.ok ? '#9ae6b4' : '#feb2b2';
        feed.appendChild(li);
      }
    }

    if (inspectedBotId) renderInspector();
    if (inspectedZombieId) renderZombieInspector();
  }

  return {
    update,
    showBotInspector,
    hideInspector,
    showZombieInspector,
    hideZombieInspector,
    downloadLog,
    setDevVisible: (v) => { devVisible = Boolean(v); update(); },
    isDevVisible: () => devVisible,
    getSelectedTarget: () => (inspectedBotId ? { kind: 'bot', id: inspectedBotId } : (inspectedZombieId ? { kind: 'zombie', id: inspectedZombieId } : null)),
    dispose: () => { panel.remove(); inspect.remove(); zPopup.remove(); },
  };
}
