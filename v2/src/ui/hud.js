// === HUD ===
const SPEEDS = [0, 1, 2, 4];

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatTimeText(t) {
  const icon = t.isNight ? '🌙' : '☀';
  return `Day ${t.day}  ${pad2(t.hour)}:${pad2(t.minute)}  ${icon}  ${t.speed}x`;
}

export function createHud(rootEl, { version, initialTime, onSpeedChange }) {
  const topBar = document.createElement('div');
  topBar.className = 'hud-top';

  const versionBadge = document.createElement('div');
  versionBadge.className = 'hud-pill hud-version';
  versionBadge.textContent = version;

  const clockPill = document.createElement('div');
  clockPill.className = 'hud-pill hud-clock-group';

  const timeLabel = document.createElement('span');
  timeLabel.className = 'hud-time';

  const speedGroup = document.createElement('div');
  speedGroup.className = 'hud-speeds';

  const speedButtons = new Map();
  for (const s of SPEEDS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hud-btn';
    btn.textContent = s === 0 ? '❚❚' : `${s}x`;
    btn.setAttribute('aria-label', s === 0 ? 'Pause' : `Speed ${s}x`);
    btn.addEventListener('click', () => onSpeedChange(s));
    speedGroup.appendChild(btn);
    speedButtons.set(s, btn);
  }

  clockPill.append(timeLabel, speedGroup);
  topBar.append(versionBadge, clockPill);
  rootEl.appendChild(topBar);

  let lastText = '';
  let lastSpeed = -1;

  function update(timeState) {
    const text = formatTimeText(timeState);
    if (text !== lastText) {
      timeLabel.textContent = text;
      lastText = text;
    }
    if (timeState.speed !== lastSpeed) {
      for (const [s, btn] of speedButtons.entries()) {
        btn.setAttribute('aria-pressed', String(s === timeState.speed));
      }
      lastSpeed = timeState.speed;
    }
  }

  update(initialTime);
  return { update };
}
