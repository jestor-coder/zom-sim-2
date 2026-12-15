// === HUD ===
// Renders version badge, day/time/phase readout, speed buttons (0/1/2/4), Home, Record,
// Bots toggle, single-tap 🎥 camera cycle button (normal flow), and debug toggles.

function pad2(n) {
  return String(Math.floor(n)).padStart(2, '0');
}

function shortCamName(name) {
  const s = String(name || '').trim();
  if (!s) return 'Free';
  return s.length > 8 ? s.slice(0, 8) : s;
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
    onCycleCamera,
    onOpenAi,
    onToggleChat,
    onResumeSave,
    onToggleGrid,
    onToggleScaleCheck,
    onToggleNav,
    onToggleVolumes,
    onToggleIp,
    onToggleCutaway,
  } = options;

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

  // === CAMERA_CYCLE_BUTTON (normal flow inside HUD bar, single-tap on mobile) ===
  let camBtn = null;
  if (onCycleCamera) {
    camBtn = document.createElement('button');
    camBtn.type = 'button';
    camBtn.className = 'hud-btn';
    camBtn.style.touchAction = 'manipulation';
    camBtn.textContent = '🎥 Free';
    camBtn.title = 'Cycle camera: Free -> survivors -> Story -> Free';
    let lastTapTs = 0;
    const triggerCycle = (e) => {
      const now = performance.now();
      if (now - lastTapTs < 250) return;
      lastTapTs = now;
      e.stopPropagation();
      onCycleCamera();
    };
    camBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    camBtn.addEventListener('pointerup', (e) => {
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        e.preventDefault();
        triggerCycle(e);
      }
    });
    camBtn.addEventListener('click', triggerCycle);
    bar.appendChild(camBtn);
  }
  addBtn(bar, '🔑 AI', 'AI settings & prompt preview', onOpenAi);
  addBtn(bar, '📻', 'Toggle chat & radio log', onToggleChat);
  const resumeBtn = addBtn(bar, 'Resume save', 'Resume last saved run', onResumeSave);
  if (resumeBtn) resumeBtn.hidden = true;
  const aiStatusEl = document.createElement('span');
  aiStatusEl.className = 'hud-time';
  aiStatusEl.style.fontSize = '12px';
  aiStatusEl.hidden = true;
  bar.appendChild(aiStatusEl);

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
  function setCameraButton({ following = false, story = false, name = 'Free' } = {}) {
    if (!camBtn) return;
    const active = Boolean(story || following);
    const label = story ? '🎥 Story' : (following ? `🎥 ${shortCamName(name)}` : '🎥 Free');
    const key = `${active}|${label}`;
    if (key === lastCamKey) return;
    lastCamKey = key;
    camBtn.textContent = label;
    camBtn.classList.toggle('is-active', active);
  }

  let lastAiKey = '';
  function setResumeAvailable(avail) {
    if (resumeBtn) resumeBtn.hidden = !avail;
  }

  function setAiStatus({ visible = false, status = 'off', calls = 0, tokens = 0, text = null } = {}) {
    const txt = visible ? (text || `AI: ${status} · ${calls} calls · ${tokens} tok`) : '';
    const key = `${visible ? 1 : 0}|${txt}`;
    if (key === lastAiKey) return;
    lastAiKey = key;
    aiStatusEl.hidden = !visible;
    if (visible) aiStatusEl.textContent = txt;
  }

  return { element: bar, update, setRecordingState, setToggleStates, setCameraButton, setAiStatus, setResumeAvailable };
}


