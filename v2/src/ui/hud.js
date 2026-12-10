// === HUD ===
// Renders version badge, day/time/phase readout, speed buttons (0/1/2/4), Home, Record,
// Bots toggle, and debug toggles (shown automatically on ?debug=1, or via Debug button).

function ensureCamBarStyles() {
  if (document.getElementById('v2-hud-cam-style')) return;
  const st = document.createElement('style');
  st.id = 'v2-hud-cam-style';
  st.textContent = [
    '.hud-cam-bar{position:fixed;top:52px;left:50%;transform:translateX(-50%);z-index:16;pointer-events:auto;display:inline-flex;align-items:center;gap:6px;padding:4px 8px;border-radius:9px;background:rgba(12,18,26,0.86);border:1px solid rgba(255,255,255,0.16);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);font-size:11.5px;color:#edf2f7;box-shadow:0 3px 12px rgba(0,0,0,0.4);max-width:calc(100vw - 20px);}',
    '.hud-cam-bar[hidden]{display:none;}',
    '.hud-cam-label{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:190px;color:#9ae6b4;font-weight:700;}',
  ].join('\n');
  document.head.appendChild(st);
}

function pad2(n) {
  return String(Math.floor(n)).padStart(2, '0');
}

export function createHud(rootElement, options) {
  const {
    version,
    speeds = [0, 1, 2, 4],
    showDebugControls = false,
    onSpeedChange,
    onHome,
    onRecordToggle,
    onToggleBots,
    onToggleGrid,
    onToggleScaleCheck,
    onToggleNav,
    onToggleVolumes,
    onToggleIp,
    onToggleCutaway,
    onCamPrev,
    onCamNext,
    onCamOverview,
  } = options;
  ensureCamBarStyles();

  const bar = document.createElement('div');
  bar.className = 'hud-bar';

  const versionBadge = document.createElement('span');
  versionBadge.className = 'hud-badge';
  versionBadge.textContent = version;
  bar.appendChild(versionBadge);

  const timeDisplay = document.createElement('span');
  timeDisplay.className = 'hud-time';
  timeDisplay.textContent = 'Day 1  08:00  ☀  1x';
  bar.appendChild(timeDisplay);

  const speedGroup = document.createElement('div');
  speedGroup.className = 'hud-speeds';
  const speedButtons = new Map();

  for (const spd of speeds) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hud-btn';
    btn.dataset.speed = String(spd);
    btn.textContent = spd === 0 ? '❚❚' : `${spd}x`;
    btn.title = spd === 0 ? 'Pause (0x)' : `Speed ${spd}x`;
    btn.addEventListener('click', () => { if (onSpeedChange) onSpeedChange(spd); });
    speedGroup.appendChild(btn);
    speedButtons.set(spd, btn);
  }
  bar.appendChild(speedGroup);

  function addBtn(parent, label, title, handler, extraClass = '') {
    if (!handler) return null;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = extraClass ? `hud-btn ${extraClass}` : 'hud-btn';
    btn.textContent = label;
    btn.title = title;
    btn.addEventListener('click', handler);
    parent.appendChild(btn);
    return btn;
  }

  addBtn(bar, 'Home', 'Frame home base', onHome, 'hud-home');
  const recBtn = addBtn(bar, '● Rec', 'Record seekable video clip', onRecordToggle, 'hud-rec');
  const botsBtn = addBtn(bar, 'Bots', 'Spawn or despawn 4 scripted test bots', onToggleBots);

  const debugGroup = document.createElement('div');
  debugGroup.className = 'hud-debug-group';
  debugGroup.hidden = !showDebugControls;

  const gridBtn = addBtn(debugGroup, '1m Grid', 'Toggle 1 metre ground grid', onToggleGrid);
  const scaleBtn = addBtn(debugGroup, 'Scale', 'Toggle Scale Check figures & readout', onToggleScaleCheck);
  const navBtn = addBtn(debugGroup, 'Nav', 'Toggle nav walkable grid & paths', onToggleNav);
  const volBtn = addBtn(debugGroup, 'Volumes', 'Toggle collision rule volumes', onToggleVolumes);
  const ipBtn = addBtn(debugGroup, 'IPs', 'Toggle interaction points & tap-to-send', onToggleIp);
  const cutBtn = addBtn(debugGroup, 'Roofs', 'Toggle cutaway roofs', onToggleCutaway);

  if (!showDebugControls) {
    const dbgToggle = addBtn(bar, 'Debug', 'Show debug controls', () => {
      debugGroup.hidden = !debugGroup.hidden;
      dbgToggle.classList.toggle('is-active', !debugGroup.hidden);
    });
  }
  bar.appendChild(debugGroup);

  rootElement.appendChild(bar);

  // === FOLLOW CAMERA BAR ===
  const camBar = document.createElement('div');
  camBar.className = 'hud-cam-bar';
  camBar.hidden = true;
  const prevBtn = addBtn(camBar, '◀', 'Previous survivor / zombie ([)', onCamPrev);
  const camLabel = document.createElement('span');
  camLabel.className = 'hud-cam-label';
  camLabel.textContent = 'Overview';
  camBar.appendChild(camLabel);
  const nextBtn = addBtn(camBar, '▶', 'Next survivor / zombie (])', onCamNext);
  const ovBtn = addBtn(camBar, 'Overview', 'Return to overview camera (Esc)', onCamOverview);
  rootElement.appendChild(camBar);

  let lastRenderedKey = '';

  function update(timeInfo) {
    const icon = timeInfo.isNight ? '🌙' : '☀';
    const speedLabel = timeInfo.speed === 0 ? '0x' : `${timeInfo.speed}x`;
    const key = `${timeInfo.day}|${timeInfo.hour}|${timeInfo.minute}|${icon}|${speedLabel}`;
    if (key === lastRenderedKey) return;
    lastRenderedKey = key;

    timeDisplay.textContent =
      `Day ${timeInfo.day}  ${pad2(timeInfo.hour)}:${pad2(timeInfo.minute)}  ${icon}  ${speedLabel}`;

    for (const [spd, btn] of speedButtons.entries()) {
      btn.classList.toggle('is-active', spd === timeInfo.speed);
    }
  }

  function setRecordingState(isRecording, elapsedLabel = '00:00') {
    if (!recBtn) return;
    recBtn.classList.toggle('is-recording', Boolean(isRecording));
    recBtn.textContent = isRecording ? `■ ${elapsedLabel}` : '● Rec';
  }

  function setToggleStates({ botsOn, gridOn, scaleOn, navOn, volumesOn, ipOn, cutawayOn }) {
    if (botsBtn && typeof botsOn === 'boolean') botsBtn.classList.toggle('is-active', botsOn);
    if (gridBtn && typeof gridOn === 'boolean') gridBtn.classList.toggle('is-active', gridOn);
    if (scaleBtn && typeof scaleOn === 'boolean') scaleBtn.classList.toggle('is-active', scaleOn);
    if (navBtn && typeof navOn === 'boolean') navBtn.classList.toggle('is-active', navOn);
    if (volBtn && typeof volumesOn === 'boolean') volBtn.classList.toggle('is-active', volumesOn);
    if (ipBtn && typeof ipOn === 'boolean') ipBtn.classList.toggle('is-active', ipOn);
    if (cutBtn && typeof cutawayOn === 'boolean') cutBtn.classList.toggle('is-active', cutawayOn);
  }

  let lastCamKey = '';
  function setCameraBar({ visible = false, following = false, label = 'Overview' } = {}) {
    camBar.hidden = !visible;
    const key = `${visible}|${following}|${label}`;
    if (key === lastCamKey) return;
    lastCamKey = key;
    camLabel.textContent = label;
    camLabel.style.color = following ? '#9ae6b4' : '#cbd5e0';
    if (ovBtn) ovBtn.classList.toggle('is-active', !following);
    if (prevBtn) prevBtn.disabled = false;
    if (nextBtn) nextBtn.disabled = false;
  }

  return { element: bar, update, setRecordingState, setToggleStates, setCameraBar };
}
