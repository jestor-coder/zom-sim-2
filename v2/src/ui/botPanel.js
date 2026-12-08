// === BOT_PANEL ===
// Self-styled HUD panel showing per-action pass/fail counts + Download Log button,
// plus the long-press bot inspector popup (inventory + last 5 log lines).
// Injects its own minimal <style> so index.html remains untouched.

import { TRACKED_ACTIONS } from '../bots/botLog.js';

function ensureStyles() {
  if (document.getElementById('v2-bot-panel-style')) return;
  const style = document.createElement('style');
  style.id = 'v2-bot-panel-style';
  style.textContent = [
    '.bot-panel{position:fixed;right:10px;bottom:10px;z-index:15;pointer-events:auto;width:min(340px,calc(100vw - 20px));max-height:50vh;overflow-y:auto;padding:8px 10px;border-radius:10px;background:rgba(12,18,26,0.88);border:1px solid rgba(255,255,255,0.16);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);font-size:11.5px;color:#edf2f7;box-shadow:0 4px 16px rgba(0,0,0,0.45);}',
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
    '.bot-inspect-logs{list-style:none;margin-top:4px;display:flex;flex-direction:column;gap:2px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:#a0aec0;}',
  ].join('\n');
  document.head.appendChild(style);
}

export function createBotPanel(rootElement, { botManager, world, version, seed }) {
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

  let collapsed = false;
  foldBtn.addEventListener('click', () => {
    collapsed = !collapsed;
    panel.classList.toggle('is-collapsed', collapsed);
    foldBtn.textContent = collapsed ? 'Show' : 'Hide';
  });

  dlBtn.addEventListener('click', () => {
    const txt = botManager.botLog.formatDownloadLog({
      version,
      seed,
      mapId: world.getMapInfo().id,
    });
    const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bot-log-${version}-seed${seed}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  });

  // === LONG-PRESS BOT INSPECTOR POPUP ===
  const inspect = document.createElement('div');
  inspect.className = 'bot-inspect';
  inspect.hidden = true;

  const insHead = document.createElement('div');
  insHead.className = 'bot-inspect-head';
  const insTitle = document.createElement('span');
  insTitle.style.fontWeight = '700';
  const insClose = document.createElement('button');
  insClose.type = 'button';
  insClose.className = 'break-popup-close';
  insClose.textContent = '×';
  insHead.append(insTitle, insClose);

  const insMeta = document.createElement('div');
  insMeta.className = 'bot-inspect-sec';
  const insInv = document.createElement('div');
  insInv.className = 'bot-inspect-sec';
  const insLogs = document.createElement('ul');
  insLogs.className = 'bot-inspect-logs';

  inspect.append(insHead, insMeta, insInv, insLogs);
  rootElement.appendChild(inspect);

  let inspectedBotId = null;

  function hideInspector() {
    inspectedBotId = null;
    inspect.hidden = true;
  }
  insClose.addEventListener('click', hideInspector);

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
    const actStr = bot.currentAction ? `${bot.currentAction.type}` : 'idle';
    insMeta.textContent = `HP ${bot.hp}/${bot.maxHp} · (${tile.tx},${tile.tz}) · ${actStr}`;

    const inv = bot.getInventory();
    const invText = inv.length ? inv.map((s) => `${s.item}×${s.qty}`).join(', ') : '(empty)';
    insInv.textContent = `Inv [${inv.length}/${bot.maxSlots}]: ${invText}`;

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
    const top = Math.max(60, Math.min(window.innerHeight - 210, clientY - 30));
    inspect.style.left = `${Math.round(left)}px`;
    inspect.style.top = `${Math.round(top)}px`;
    inspect.hidden = false;
    renderInspector();
  }

  let lastLogCount = -1;

  function update() {
    const isSpawned = botManager.isSpawned();
    panel.hidden = !isSpawned;
    if (!isSpawned) {
      hideInspector();
      return;
    }

    const totals = botManager.botLog.getTotals();
    if (totals.total !== lastLogCount) {
      lastLogCount = totals.total;
      const bots = botManager.getBots();
      titleEl.textContent = `BOTS (${bots.length}) · ${totals.pass} ok / ${totals.fail} fail`;

      const counts = botManager.botLog.getCounts();
      for (const [act, cell] of statCells.entries()) {
        const c = counts[act] || { pass: 0, fail: 0 };
        cell.okEl.textContent = String(c.pass);
        cell.failEl.textContent = String(c.fail);
      }

      feed.innerHTML = '';
      for (const entry of botManager.botLog.getEntries(3)) {
        const li = document.createElement('li');
        li.textContent = entry.line;
        li.style.color = entry.ok ? '#9ae6b4' : '#feb2b2';
        feed.appendChild(li);
      }
    }

    if (inspectedBotId) renderInspector();
  }

  return {
    update,
    showBotInspector,
    hideInspector,
    dispose: () => { panel.remove(); inspect.remove(); },
  };
}
