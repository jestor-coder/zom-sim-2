// === DEBUG_PANEL ===
// Displays map metadata, Scale Check readout, and World Check summary when debug is active.

export function createDebugPanel(rootElement, { version, seed, mapInfo = null, counts = null }) {
  const panel = document.createElement('aside');
  panel.className = 'debug-panel';
  panel.hidden = true;

  const header = document.createElement('div');
  header.className = 'debug-header';

  const title = document.createElement('span');
  title.className = 'debug-title';
  title.textContent = `DEBUG  (${version} · seed ${seed})`;

  const statusBadge = document.createElement('span');
  statusBadge.className = 'debug-status';
  statusBadge.textContent = 'PASS';

  header.appendChild(title);
  header.appendChild(statusBadge);
  panel.appendChild(header);

  const mapLine = document.createElement('div');
  mapLine.className = 'debug-meta';
  if (mapInfo) {
    const objStr = counts
      ? ` · ${counts.buildings} bldgs · ${counts.walkable}/${counts.totalTiles} walkable · ${counts.volumes} vols`
      : '';
    mapLine.textContent =
      `Map: ${mapInfo.id} (${mapInfo.size}×${mapInfo.size} @ ${mapInfo.tileSizeM}m)${objStr}`;
  }
  panel.appendChild(mapLine);

  const meta = document.createElement('div');
  meta.className = 'debug-meta';
  panel.appendChild(meta);

  const list = document.createElement('ul');
  list.className = 'debug-list';
  panel.appendChild(list);

  rootElement.appendChild(panel);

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

  return { element: panel, setVisible, renderReport };
}
