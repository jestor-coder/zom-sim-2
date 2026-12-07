// === DEBUG_PANEL ===
// Displays labelled Scale Check readout (measured vs target metres + PASS/FAIL)
// and debug state when ?debug=1 or Scale Check toggle is active.

export function createDebugPanel(rootElement, { version, seed }) {
  const panel = document.createElement('aside');
  panel.className = 'debug-panel';
  panel.hidden = true;

  const header = document.createElement('div');
  header.className = 'debug-header';

  const title = document.createElement('span');
  title.className = 'debug-title';
  title.textContent = `SCALE CHECK  (${version} · seed ${seed})`;

  const statusBadge = document.createElement('span');
  statusBadge.className = 'debug-status';
  statusBadge.textContent = 'PASS';

  header.appendChild(title);
  header.appendChild(statusBadge);
  panel.appendChild(header);

  const meta = document.createElement('div');
  meta.className = 'debug-meta';
  meta.textContent = '1 unit = 1 m · 1 tile = 2 m · grid = 1 m minor / 5 m major';
  panel.appendChild(meta);

  const list = document.createElement('ul');
  list.className = 'debug-list';
  panel.appendChild(list);

  rootElement.appendChild(panel);

  function setVisible(visible) {
    panel.hidden = !visible;
  }

  function renderScaleReport(report, gridVisible) {
    if (!report) return;
    statusBadge.textContent = report.allPass ? 'ALL PASS' : 'FAIL';
    statusBadge.classList.toggle('is-pass', report.allPass);
    statusBadge.classList.toggle('is-fail', !report.allPass);

    meta.textContent =
      `1 unit = 1 m · Grid: ${gridVisible ? 'ON (1 m)' : 'OFF'} · Tolerance: ±${report.tolerancePct}%`;

    list.innerHTML = '';
    for (const row of report.rows) {
      const li = document.createElement('li');
      li.className = 'debug-row';

      const pill = document.createElement('span');
      pill.className = `debug-pill ${row.pass ? 'is-pass' : 'is-fail'}`;
      pill.textContent = row.pass ? 'PASS' : 'FAIL';

      const text = document.createElement('span');
      text.className = 'debug-text';
      text.textContent =
        `${row.summary} · minY=${row.measured.minY.toFixed(2)} m · err ${row.errorPct.toFixed(1)}%`;

      li.appendChild(pill);
      li.appendChild(text);
      list.appendChild(li);
    }
  }

  return {
    element: panel,
    setVisible,
    renderScaleReport,
  };
}
