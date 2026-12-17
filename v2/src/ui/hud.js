// === HUD ===
// Renders version badge, day/time/phase readout, speed buttons (0/1/2/4), Home, Record,
// Bots toggle, single-tap 🎥 camera cycle, AI, Radio, Diaries, Roofs, Fullscreen,
// and a small top-right corner button to hide/bring back every UI button on screen.

function pad2(n) {
  return String(Math.floor(n)).padStart(2, '0');
}

function shortCamName(name) {
  const s = String(name || '').trim();
  if (!s) return 'Free';
  return s.length > 8 ? s.slice(0, 8) : s;
}

function ensureHudExtraStyles() {
  if (typeof document === 'undefined' || document.getElementById('v2-hud-extra-style')) return;
  const s = document.createElement('style');
  s.id = 'v2-hud-extra-style';
  s.textContent = [
    '.hud-bar{margin-right:38px;}',
    '.hud-corner-toggle{position:fixed;top:10px;right:10px;z-index:50;pointer-events:auto;touch-action:manipulation;width:32px;height:32px;padding:0;display:flex;align-items:center;justify-content:center;border-radius:8px;border:1px solid rgba(255,255,255,0.24);background:rgba(15,22,30,0.82);color:#f3f6fa;font-size:15px;line-height:1;cursor:pointer;box-shadow:0 3px 12px rgba(0,0,0,0.45);transition:opacity 0.15s ease,background 0.15s ease;}',
    '.hud-corner-toggle:hover{background:rgba(25,36,48,0.95);opacity:1;}',
    '.hud-corner-toggle.is-hud-hidden{opacity:0.42;background:rgba(15,22,30,0.65);border-color:rgba(255,255,255,0.32);}',
    '#hud-root.is-hud-hidden > :not(.hud-corner-toggle):not(.rec-modal){display:none !important;}',
  ].join('\n');
  document.head.appendChild(s);
}

export function createHud(rootElement, options) {
  ensureHudExtraStyles();
  const {
    version,
    speeds = [0, 1, 2, 4],
    onSpeedChange,
    onHome,
    onRecordToggle,
    onToggleBots,
    onCycleCamera,
    onOpenAi,
    onToggleChat,
    onToggleDiaries,
    onToggleHighlights,
    onToggleAutoClip,
    onToggleCleanView,
    onToggleRivalries,
    onToggleMute,
    onToggleCutaway,
    onFullscreenChange,
    onFullscreenUnsupported,
    onResumeSave,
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
    btn.style.touchAction = 'manipulation';
    btn.textContent = label;
    btn.title = title;
    btn.addEventListener('click', handler);
    parent.appendChild(btn);
    return btn;
  }

  addBtn(bar, 'Home', 'Frame home base', onHome, 'hud-home');
  const recBtn = addBtn(bar, '● Rec', 'Record seekable video clip', onRecordToggle, 'hud-rec');
  const botsBtn = addBtn(bar, 'Bots', 'Spawn or despawn 4 survivor bots', onToggleBots);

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
  const diaryBtn = addBtn(bar, '📓', 'View survivor diaries', onToggleDiaries);
  const rivBtn = addBtn(bar, '💞', 'View alliances & rivalries', onToggleRivalries);
  const hlBtn = addBtn(bar, '⭐ Highlights', 'View notable run highlights', onToggleHighlights);
  const autoClipBtn = addBtn(bar, '📹 Auto', 'Toggle action-driven auto-download highlight clips & Wake Lock', onToggleAutoClip);
  const cleanBtn = addBtn(bar, '🎬 Clean', 'Toggle Clean View for cinematic watching/recording (H)', onToggleCleanView);
  const sfxBtn = addBtn(bar, '🔊', 'Mute or unmute sound effects', onToggleMute);
  const cutBtn = addBtn(bar, 'Roofs', 'Toggle cutaway roofs', onToggleCutaway);

  // === FULLSCREEN TOGGLE BUTTON ===
  const isFullscreenOn = () => Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  function toggleFullscreen() {
    const el = document.documentElement;
    if (isFullscreenOn()) {
      const exitFn = document.exitFullscreen || document.webkitExitFullscreen;
      if (exitFn) Promise.resolve(exitFn.call(document)).catch(() => {});
      return;
    }
    const reqFn = el.requestFullscreen || el.webkitRequestFullscreen;
    if (reqFn) Promise.resolve(reqFn.call(el)).catch(() => { if (onFullscreenUnsupported) onFullscreenUnsupported(); });
    else if (onFullscreenUnsupported) onFullscreenUnsupported();
  }
  const fullBtn = addBtn(bar, '⛶', 'Toggle full screen', toggleFullscreen);
  const syncFullscreenState = () => {
    const on = isFullscreenOn();
    if (fullBtn) {
      fullBtn.classList.toggle('is-active', on);
      fullBtn.title = on ? 'Exit full screen' : 'Enter full screen';
    }
    if (onFullscreenChange) onFullscreenChange(on);
  };
  document.addEventListener('fullscreenchange', syncFullscreenState);
  document.addEventListener('webkitfullscreenchange', syncFullscreenState);

  const resumeBtn = addBtn(bar, 'Resume save', 'Resume last saved run', onResumeSave);
  if (resumeBtn) resumeBtn.hidden = true;

  const aiStatusEl = document.createElement('span');
  aiStatusEl.className = 'hud-time';
  aiStatusEl.style.fontSize = '12px';
  aiStatusEl.hidden = true;
  bar.appendChild(aiStatusEl);

  rootElement.appendChild(bar);

  // === SMALL CORNER HIDE-ALL-UI TOGGLE BUTTON (stays alone in top-right when hidden) ===
  const cornerToggleBtn = document.createElement('button');
  cornerToggleBtn.type = 'button';
  cornerToggleBtn.className = 'hud-corner-toggle';
  cornerToggleBtn.textContent = '👁';
  cornerToggleBtn.title = 'Hide all buttons on screen';
  cornerToggleBtn.setAttribute('aria-label', 'Hide or show all UI buttons');
  let hudHidden = false;
  function setHudHidden(next) {
    hudHidden = Boolean(next);
    rootElement.classList.toggle('is-hud-hidden', hudHidden);
    cornerToggleBtn.classList.toggle('is-hud-hidden', hudHidden);
    cornerToggleBtn.title = hudHidden ? 'Show UI buttons' : 'Hide all buttons on screen';
  }
  cornerToggleBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
  cornerToggleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setHudHidden(!hudHidden);
  });
  rootElement.appendChild(cornerToggleBtn);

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

  function setToggleStates({ botsOn, cutawayOn, diariesOpen, highlightsOpen, rivalriesOpen, autoClipOn, cleanViewOn, sfxMuted } = {}) {
    if (botsBtn && typeof botsOn === 'boolean') botsBtn.classList.toggle('is-active', botsOn);
    if (cutBtn && typeof cutawayOn === 'boolean') cutBtn.classList.toggle('is-active', cutawayOn);
    if (diaryBtn && typeof diariesOpen === 'boolean') diaryBtn.classList.toggle('is-active', diariesOpen);
    if (rivBtn && typeof rivalriesOpen === 'boolean') rivBtn.classList.toggle('is-active', rivalriesOpen);
    if (hlBtn && typeof highlightsOpen === 'boolean') hlBtn.classList.toggle('is-active', highlightsOpen);
    if (autoClipBtn && typeof autoClipOn === 'boolean') { autoClipBtn.classList.toggle('is-active', autoClipOn); autoClipBtn.textContent = autoClipOn ? '📹 Auto ON' : '📹 Auto'; }
    if (cleanBtn && typeof cleanViewOn === 'boolean') cleanBtn.classList.toggle('is-active', cleanViewOn);
    if (sfxBtn && typeof sfxMuted === 'boolean') { sfxBtn.textContent = sfxMuted ? '🔇' : '🔊'; sfxBtn.classList.toggle('is-active', !sfxMuted); }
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

  return {
    element: bar,
    update,
    setRecordingState,
    setToggleStates,
    setCameraButton,
    setAiStatus,
    setResumeAvailable,
    setHudHidden,
    isHudHidden: () => hudHidden,
  };
}
