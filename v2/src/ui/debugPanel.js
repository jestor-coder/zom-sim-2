// === DEBUG_PANEL ===
// Displays map metadata, Scale Check readout, and World Check summary.
// Includes a 'Hide' button that collapses the panel down to just the ALL PASS/FAIL badge;
// tapping the badge re-opens the full panel.

export function createDebugPanel(rootElement, { version, seed, mapInfo = null, counts = null }) {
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

  controls.appendChild(statusBadge);
  controls.appendChild(hideBtn);
  header.appendChild(title);
  header.appendChild(controls);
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
      ? ` · ${counts.buildings} bldgs · ${counts.furnishings ?? 0} furn · ${counts.volumes} vols`
      : '';
    mapLine.textContent =
      `Map: ${mapInfo.id} (${mapInfo.size}×${mapInfo.size} @ ${mapInfo.tileSizeM}m)${objStr}`;
  }
  body.appendChild(mapLine);

  const meta = document.createElement('div');
  meta.className = 'debug-meta';
  body.appendChild(meta);

  const list = document.createElement('ul');
  list.className = 'debug-list';
  body.appendChild(list);

  panel.appendChild(body);
  rootElement.appendChild(panel);

  let collapsed = false;

  function setCollapsed(nextCollapsed) {
    collapsed = Boolean(nextCollapsed);
    panel.classList.toggle('is-collapsed', collapsed);
    statusBadge.setAttribute('aria-expanded', String(!collapsed));
    statusBadge.title = collapsed ? 'Tap to open debug panel' : 'Debug status';
  }

  hideBtn.addEventListener('click', () => setCollapsed(true));
  statusBadge.addEventListener('click', () => {
    if (collapsed) setCollapsed(false);
  });

  function setVisible(visible) {
    panel.hidden = !visible;
  }

  function renderReport({ scaleReport, worldCheckReport, gridVisible, navVisible, volumesVisible, ipVisible }) {
    const allPass = Boolean(scaleReport?.allPass) && (!worldCheckReport || worldCheckReport.allPass);
    statusBadge.textContent = allPass ? 'ALL PASS' : 'FAIL';
    statusBadge.classList.toggle('is-pass', allPass);
    statusBadge.classList.toggle('is-fail', !allPass);

    meta.textContent =
      `Grid:${gridVisible ? 'ON' : 'OFF'} · Nav:${navVisible ? 'ON' : 'OFF'} · Vols:${volumesVisible ? 'ON' : 'OFF'} · IPs:${ipVisible ? 'ON' : 'OFF'}`;

    list.innerHTML = '';

    const appendRow = (pass, labelText) => {
      const li = document.createElement('li');
      li.className = 'debug-row';
      const pill = document.createElement('span');
      pill.className = `debug-pill ${pass ? 'is-pass' : 'is-fail'}`;
      pill.textContent = pass ? 'PASS' : 'FAIL';
      const text = document.createElement('span');
      text.className = 'debug-text';
      text.textContent = labelText;
      li.appendChild(pill);
      li.appendChild(text);
      list.appendChild(li);
    };

    if (scaleReport) {
      for (const row of scaleReport.rows) {
        appendRow(row.pass, `${row.summary} · err ${row.errorPct.toFixed(1)}%`);
      }
    }
    if (worldCheckReport) {
      for (const r of worldCheckReport.results) {
        appendRow(r.pass, `${r.id} ${r.title}`);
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
