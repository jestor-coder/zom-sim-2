// === HUD ===
// Renders version badge, day/time/phase readout, speed buttons, Home, and debug toggles.

function pad2(n) {
  return String(Math.floor(n)).padStart(2, '0');
}

export function createHud(rootElement, options) {
  const {
    version,
    speeds = [0, 1, 2, 4],
    onSpeedChange,
    onHome,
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

  function addToggleBtn(label, title, handler, extraClass = '') {
    if (!handler) return null;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = extraClass ? `hud-btn ${extraClass}` : 'hud-btn';
    btn.textContent = label;
    btn.title = title;
    btn.addEventListener('click', handler);
    bar.appendChild(btn);
    return btn;
  }

  addToggleBtn('Home', 'Frame home base', onHome, 'hud-home');
  const gridBtn = addToggleBtn('1m Grid', 'Toggle 1 metre ground grid', onToggleGrid);
  const scaleBtn = addToggleBtn('Scale', 'Toggle Scale Check readout', onToggleScaleCheck);
  const navBtn = addToggleBtn('Nav', 'Toggle nav walkable grid & paths', onToggleNav);
  const volBtn = addToggleBtn('Volumes', 'Toggle collision rule volumes', onToggleVolumes);
  const ipBtn = addToggleBtn('IPs', 'Toggle interaction points overlay', onToggleIp);
  const cutBtn = addToggleBtn('Roofs', 'Toggle cutaway roofs to inspect interiors & volumes', onToggleCutaway);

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

  function setToggleStates({ gridOn, scaleOn, navOn, volumesOn, ipOn, cutawayOn }) {
    if (gridBtn && typeof gridOn === 'boolean') gridBtn.classList.toggle('is-active', gridOn);
    if (scaleBtn && typeof scaleOn === 'boolean') scaleBtn.classList.toggle('is-active', scaleOn);
    if (navBtn && typeof navOn === 'boolean') navBtn.classList.toggle('is-active', navOn);
    if (volBtn && typeof volumesOn === 'boolean') volBtn.classList.toggle('is-active', volumesOn);
    if (ipBtn && typeof ipOn === 'boolean') ipBtn.classList.toggle('is-active', ipOn);
    if (cutBtn && typeof cutawayOn === 'boolean') cutBtn.classList.toggle('is-active', cutawayOn);
  }

  return { element: bar, update, setToggleStates };
}
