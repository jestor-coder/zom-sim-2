import { readFolded, writeFolded } from './panelFold.js';
// === DEBUG_PANEL ===
// Displays FPS/draw-calls, map metadata, Scale Check, World Check rows, WC-17 recorder
// self-test button, and Copy/Download report buttons. Collapses to ALL PASS/FAIL badge.

import { formatWorldCheckReport } from '../debug/worldCheck.js';

export function createDebugPanel(rootElement, options) {
  const { version, seed, mapInfo = null, counts = null, onRunWc17 = null, onRunHeavyChecks = null, onTimeJump = null, onToggleAgentLines = null } = options;

  const panel = document.createElement('aside');
  panel.className = 'debug-panel';
  panel.hidden = true;

  const header = document.createElement('div');
  header.className = 'debug-header';

  const title = document.createElement('span');
  title.className = 'debug-title';
  title.textContent = `DEBUG  (${version} · seed ${seed})`;

  const controls = document.createElement('div');
  controls.className = 'debug-controls';

  const statusBadge = document.createElement('button');
  statusBadge.type = 'button';
  statusBadge.className = 'debug-status';
  statusBadge.textContent = 'PASS';
  statusBadge.title = 'Tap to expand debug panel';

  const hideBtn = document.createElement('button');
  hideBtn.type = 'button';
  hideBtn.className = 'debug-hide-btn';
  hideBtn.textContent = 'Hide';
  hideBtn.title = 'Collapse debug panel to badge';

  controls.append(statusBadge, hideBtn);
  header.append(title, controls);
  panel.appendChild(header);

  const body = document.createElement('div');
  body.className = 'debug-body';

  const perfLine = document.createElement('div');
  perfLine.className = 'debug-meta';
  body.appendChild(perfLine);

  const mapLine = document.createElement('div');
  mapLine.className = 'debug-meta';
  if (mapInfo) {
    const objStr = counts
      ? ` · ${counts.buildings} bldgs · ${counts.furnishings ?? 0} furn · ${counts.volumes} vols${Number.isFinite(counts.litLamps) ? ` · lit lamps: ${counts.litLamps}` : ''}`
      : '';
    mapLine.textContent =
      `Map: ${mapInfo.id} (${mapInfo.size}×${mapInfo.size} @ ${mapInfo.tileSizeM}m)${objStr}`;
  }
  body.appendChild(mapLine);

  const meta = document.createElement('div');
  meta.className = 'debug-meta';
  body.appendChild(meta);

  // Action bar: Run WC-17 (3s), Copy report, Download report
  const actionRow = document.createElement('div');
  actionRow.className = 'debug-actions';

  const wc17Btn = document.createElement('button');
  wc17Btn.type = 'button';
  wc17Btn.className = 'debug-hide-btn';
  wc17Btn.textContent = 'Run WC-17 (3s)';

  const heavyBtn = document.createElement('button');
  heavyBtn.type = 'button';
  heavyBtn.className = 'debug-hide-btn';
  heavyBtn.textContent = 'Run heavy checks';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'debug-hide-btn';
  copyBtn.textContent = 'Copy';

  const dlBtn = document.createElement('button');
  dlBtn.type = 'button';
  dlBtn.className = 'debug-hide-btn';
  dlBtn.textContent = 'Download';

  const linesBtn = document.createElement('button');
  linesBtn.type = 'button';
  linesBtn.className = 'debug-hide-btn';
  linesBtn.textContent = 'Agent Lines: ON';
  if (onToggleAgentLines) linesBtn.addEventListener('click', () => { const on = onToggleAgentLines(); linesBtn.textContent = `Agent Lines: ${on ? 'ON' : 'OFF'}`; });

  const noteEl = document.createElement('span');
  noteEl.className = 'debug-meta';
  noteEl.style.marginBottom = '0';

  if (onRunWc17) actionRow.appendChild(wc17Btn);
  if (onRunHeavyChecks) actionRow.appendChild(heavyBtn);
  if (onToggleAgentLines) actionRow.appendChild(linesBtn);
  actionRow.append(copyBtn, dlBtn, noteEl);
  body.appendChild(actionRow);

  if (onTimeJump) {
    const jumpRow = document.createElement('div');
    jumpRow.className = 'debug-actions';
    const jumps = [
      { label: '⏩ D6 19:55', day: 6, hour: 19, minute: 55 },
      { label: '⏩ D25 19:55', day: 25, hour: 19, minute: 55 },
      { label: '⏩ D29 23:50', day: 29, hour: 23, minute: 50 },
      { label: '⏩ D30 05:50', day: 30, hour: 5, minute: 50 },
    ];
    for (const j of jumps) {
      const jb = document.createElement('button');
      jb.type = 'button'; jb.className = 'debug-hide-btn'; jb.textContent = j.label;
      jb.addEventListener('click', () => { onTimeJump(j); noteEl.textContent = `Jumped ${j.label}`; });
      jumpRow.appendChild(jb);
    }
    body.appendChild(jumpRow);
  }

  const list = document.createElement('ul');
  list.className = 'debug-list';
  body.appendChild(list);

  panel.appendChild(body);
  rootElement.appendChild(panel);

  let collapsed = readFolded('debug');
  panel.classList.toggle('is-collapsed', collapsed);
  let lastRenderArgs = null;
  let wc17Result = null;

  function setCollapsed(nextCollapsed) {
    collapsed = Boolean(nextCollapsed);
    writeFolded('debug', collapsed);
    panel.classList.toggle('is-collapsed', collapsed);
    statusBadge.setAttribute('aria-expanded', String(!collapsed));
    statusBadge.title = collapsed ? 'Tap to open debug panel' : 'Debug status';
  }

  hideBtn.addEventListener('click', () => setCollapsed(true));
  statusBadge.addEventListener('click', () => { if (collapsed) setCollapsed(false); });

  function buildFullReportText() {
    if (!lastRenderArgs?.worldCheckReport) return '';
    const base = lastRenderArgs.worldCheckReport;
    const results = wc17Result ? [...base.results, wc17Result] : base.results;
    const allPass = results.every((r) => r.pass);
    return formatWorldCheckReport({ ...base, allPass, summary: allPass ? 'ALL PASS' : 'FAIL', results });
  }

  copyBtn.addEventListener('click', async () => {
    const txt = buildFullReportText();
    if (!txt) return;
    try {
      await navigator.clipboard.writeText(txt);
      noteEl.textContent = 'Copied!';
    } catch {
      noteEl.textContent = 'Use Download';
    }
  });

  dlBtn.addEventListener('click', () => {
    const txt = buildFullReportText();
    if (!txt) return;
    const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `world-check-${version}.txt`;
    a.click();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* ignore */ } }, 15000);
    noteEl.textContent = 'Downloaded';
  });

  if (onRunWc17) {
    wc17Btn.addEventListener('click', async () => {
      wc17Btn.disabled = true;
      wc17Btn.textContent = 'Recording 3s…';
      noteEl.textContent = '';
      try {
        const res = await onRunWc17();
        wc17Result = {
          id: 'WC-17',
          title: 'Recorder: 3s clip, finite duration & seek',
          pass: Boolean(res?.pass),
          details: String(res?.details || ''),
        };
      } catch (err) {
        wc17Result = {
          id: 'WC-17',
          title: 'Recorder: 3s clip, finite duration & seek',
          pass: false,
          details: err?.message || String(err),
        };
      } finally {
        wc17Btn.disabled = false;
        wc17Btn.textContent = 'Run WC-17 (3s)';
        if (lastRenderArgs) renderReport(lastRenderArgs);
      }
    });
  }

  // === RUN_HEAVY_CHECKS_BUTTON ===
  if (onRunHeavyChecks) {
    heavyBtn.addEventListener('click', async () => {
      heavyBtn.disabled = true;
      heavyBtn.textContent = 'running...';
      noteEl.textContent = '';
      try {
        const updatedReport = await onRunHeavyChecks();
        if (updatedReport && lastRenderArgs) {
          lastRenderArgs = { ...lastRenderArgs, worldCheckReport: updatedReport };
        }
        const heavyRows = (lastRenderArgs?.worldCheckReport?.results || []).filter((r) => r.heavy && !r.skipped);
        const allOk = heavyRows.length > 0 && heavyRows.every((r) => r.pass);
        noteEl.textContent = allOk ? 'Heavy PASS' : 'Heavy FAIL';
      } catch (err) {
        noteEl.textContent = err?.message || 'Heavy check error';
      } finally {
        heavyBtn.disabled = false;
        heavyBtn.textContent = 'Run heavy checks';
        if (lastRenderArgs) renderReport(lastRenderArgs);
      }
    });
  }

  function setVisible(visible) {
    panel.hidden = !visible;
  }

  function renderReport(args) {
    lastRenderArgs = args;
    const { scaleReport, worldCheckReport, gridVisible, navVisible, volumesVisible, ipVisible, agentLinesVisible } = args;
    const wc17Ok = !wc17Result || wc17Result.pass;
    const allPass = Boolean(scaleReport?.allPass) && (!worldCheckReport || worldCheckReport.allPass) && wc17Ok;
    statusBadge.textContent = allPass ? 'ALL PASS' : 'FAIL';
    statusBadge.classList.toggle('is-pass', allPass);
    statusBadge.classList.toggle('is-fail', !allPass);

    if (typeof agentLinesVisible === 'boolean') linesBtn.textContent = `Agent Lines: ${agentLinesVisible ? 'ON' : 'OFF'}`;
    meta.textContent =
      `Grid:${gridVisible ? 'ON' : 'OFF'} · Nav:${navVisible ? 'ON' : 'OFF'} · Vols:${volumesVisible ? 'ON' : 'OFF'} · IPs:${ipVisible ? 'ON' : 'OFF'} · Lines:${agentLinesVisible ? 'ON' : 'OFF'}`;

    list.innerHTML = '';

    const appendRow = (pass, labelText, pillLabel = null) => {
      const li = document.createElement('li');
      li.className = 'debug-row';
      const pill = document.createElement('span');
      pill.className = `debug-pill ${pass ? 'is-pass' : 'is-fail'}`;
      pill.textContent = pillLabel || (pass ? 'PASS' : 'FAIL');
      const text = document.createElement('span');
      text.className = 'debug-text';
      text.textContent = labelText;
      li.append(pill, text);
      list.appendChild(li);
    };

    if (wc17Result) {
      appendRow(wc17Result.pass, `${wc17Result.id} ${wc17Result.title} (${wc17Result.details})`);
    }
    if (scaleReport) {
      for (const row of scaleReport.rows) {
        appendRow(row.pass, `${row.summary} · err ${row.errorPct.toFixed(1)}%`);
      }
    }
    if (worldCheckReport) {
      for (const r of worldCheckReport.results) {
        if (r.skipped) {
          appendRow(true, `${r.id}: ${r.details}`, 'SKIP');
        } else if (r.heavy) {
          appendRow(r.pass, `${r.id} ${r.title} (${r.details})`);
        } else {
          appendRow(r.pass, `${r.id} ${r.title}`);
        }
      }
    }
  }

  function setPerfStats({ fps, calls, assetStats }) {
    const aStr = assetStats ? ` · Assets:${assetStats.loaded}/${assetStats.total} (fail:${assetStats.failedCount})` : '';
    perfLine.textContent = `FPS:${Math.round(fps || 0)} · DrawCalls:${calls ?? 0}${aStr}`;
  }

  return {
    element: panel,
    setVisible,
    setCollapsed,
    isCollapsed: () => collapsed,
    renderReport,
    setPerfStats,
  };
}


