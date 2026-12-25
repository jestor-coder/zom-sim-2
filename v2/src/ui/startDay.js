// === START_DAY === (v2.L3.20.18)
// "Wait for Start Day" setting (default ON, saved in localStorage) + "▶ Start Day" button in the ⚙️ Simulation drawer.
// While waiting the clock is held at speed 0, so bots, zombies, AI calls and the radio stay idle until Start Day is tapped.
// Auto-starts (no waiting) when the setting is OFF, with &autostart=1, with ?day=/?hour=, or for replays.

const KEY = 'zombieSim_waitStartDay_v1';

export function readWaitStartDaySetting() {
  try { const v = globalThis.localStorage?.getItem(KEY); return v === '0' ? false : true; } catch { return true; }
}
function saveWaitStartDaySetting(on) { try { globalThis.localStorage?.setItem(KEY, on ? '1' : '0'); } catch { /* storage unavailable */ } }

export function shouldWaitForStartDay({ urlParams = {}, search = '', replay = false } = {}) {
  if (!readWaitStartDaySetting() || replay) return false;
  const p = new URLSearchParams(search || '');
  if (p.get('autostart') === '1' || p.get('worldcheck') === '1') return false;
  if (urlParams.day !== undefined || urlParams.hour !== undefined) return false;
  return true;
}

export function createStartDayControl({ hud, clock, hudRoot, urlParams, search, replay = false, onStart = null }) {
  const simDrawer = hud?.element?.parentElement?.querySelector?.('.hud-drawer') || hudRoot?.querySelector?.('.hud-drawer');
  let waitOn = readWaitStartDaySetting();
  let waiting = shouldWaitForStartDay({ urlParams, search, replay });
  let savedSpeed = clock.getSpeed() || 1;

  const row = document.createElement('div'); row.className = 'hud-d-grid'; row.id = 'start-day-row';
  const toggleBtn = document.createElement('button'); toggleBtn.type = 'button'; toggleBtn.className = 'hud-d-btn';
  const startBtn = document.createElement('button'); startBtn.type = 'button'; startBtn.className = 'hud-d-btn is-green'; startBtn.textContent = '▶ Start Day';
  row.append(toggleBtn, startBtn);
  const prompt = document.createElement('div'); prompt.id = 'start-day-prompt';
  prompt.style.cssText = 'position:fixed;left:50%;bottom:14px;transform:translateX(-50%);padding:4px 10px;border-radius:12px;background:rgba(10,14,20,0.62);color:#e6edf3;font:12px/1.3 sans-serif;pointer-events:none;z-index:5;';
  prompt.textContent = '⏸ Waiting — tap ▶ Start Day in ⚙️ Sim';
  if (simDrawer) { const foot = simDrawer.querySelector('.hud-d-foot'); if (foot) simDrawer.insertBefore(row, foot); else simDrawer.appendChild(row); }
  if (hudRoot) hudRoot.appendChild(prompt);

  function sync() {
    toggleBtn.textContent = waitOn ? '⏳ Wait for Start: ON' : '⏳ Wait for Start: OFF';
    toggleBtn.classList.toggle('is-active', waitOn);
    startBtn.hidden = !waiting;
    prompt.hidden = !waiting;
  }
  function holdClock() { if (waiting && clock.getSpeed() !== 0) { savedSpeed = clock.getSpeed(); clock.setSpeed(0); } }
  function start() {
    if (!waiting) return false;
    waiting = false;
    clock.setSpeed(savedSpeed || 1);
    if (typeof onStart === 'function') onStart();
    sync();
    return true;
  }
  startBtn.addEventListener('click', (e) => { e.stopPropagation(); start(); hud?.closeDrawers?.(); });
  toggleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    waitOn = !waitOn; saveWaitStartDaySetting(waitOn);
    if (!waitOn && waiting) start();
    sync();
  });
  if (waiting) { savedSpeed = clock.getSpeed() || 1; clock.setSpeed(0); }
  sync();
  return { isWaiting: () => waiting, start, holdClock, sync };
}
