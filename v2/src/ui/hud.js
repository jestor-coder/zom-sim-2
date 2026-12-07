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
    btn.addEventListener('click', () => {
      if (onSpeedChange) onSpeedChange(spd);
    });
    speedGroup.appendChild(btn);
    speedButtons.set(spd, btn);
  }
  bar.appendChild(speedGroup);

  if (onHome) {
    const homeBtn = document.createElement('button');
    homeBtn.type = 'button';
    homeBtn.className = 'hud-btn hud-home';
    homeBtn.textContent = 'Home';
    homeBtn.addEventListener('click', onHome);
    bar.appendChild(homeBtn);
  }

  let gridBtn = null;
  if (onToggleGrid) {
    gridBtn = document.createElement('button');
    gridBtn.type = 'button';
    gridBtn.className = 'hud-btn';
    gridBtn.textContent = '1m Grid';
    gridBtn.title = 'Toggle 1 metre ground grid';
    gridBtn.addEventListener('click', onToggleGrid);
    bar.appendChild(gridBtn);
  }

  let scaleBtn = null;
  if (onToggleScaleCheck) {
    scaleBtn = document.createElement('button');
    scaleBtn.type = 'button';
    scaleBtn.className = 'hud-btn';
    scaleBtn.textContent = 'Scale';
    scaleBtn.title = 'Toggle Scale Check readout & labels';
    scaleBtn.addEventListener('click', onToggleScaleCheck);
    bar.appendChild(scaleBtn);
  }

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

  function setToggleStates({ gridOn, scaleOn }) {
    if (gridBtn && typeof gridOn === 'boolean') {
      gridBtn.classList.toggle('is-active', gridOn);
    }
    if (scaleBtn && typeof scaleOn === 'boolean') {
      scaleBtn.classList.toggle('is-active', scaleOn);
    }
  }

  return {
    element: bar,
    update,
    setToggleStates,
  };
}
