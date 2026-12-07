// === GAME_CLOCK ===
// Pure fixed-timestep game clock (no three, no DOM, no window).
const VALID_SPEEDS = new Set([0, 1, 2, 4]);
const ACCUM_EPS = 1e-9;

function normalizeHour(hour) {
  if (!Number.isFinite(hour)) return 8;
  const wrapped = hour % 24;
  return wrapped < 0 ? wrapped + 24 : wrapped;
}

function normalizeDay(day) {
  if (!Number.isFinite(day)) return 1;
  return Math.max(1, Math.floor(day));
}

export function createGameClock(timeConfig, events, overrides = {}) {
  const dayRealSeconds = timeConfig.dayRealSeconds;
  const fixedDt = timeConfig.fixedDt;
  const maxDt = timeConfig.maxDt;
  const dawn = timeConfig.dawn;
  const dayStart = timeConfig.dayStart ?? 8;
  const dusk = timeConfig.dusk;
  const nightStart = timeConfig.nightStart;

  const baseDay = normalizeDay(overrides.startDay ?? timeConfig.startDay);
  const baseHour = normalizeHour(overrides.startHour ?? timeConfig.startHour);

  let stepCount = 0;
  let accumulator = 0;
  let speed = 1;

  function computePhase(hour) {
    if (hour >= dawn && hour < dayStart) return 'dawn';
    if (hour >= dayStart && hour < dusk) return 'day';
    if (hour >= dusk && hour < nightStart) return 'dusk';
    return 'night';
  }

  function readTime() {
    const elapsedGameHours = ((stepCount * fixedDt) / dayRealSeconds) * 24;
    const totalHours = baseHour + elapsedGameHours + 1e-9;
    const dayOffset = Math.floor(totalHours / 24);
    const day = baseDay + dayOffset;
    const hourFloat = totalHours - dayOffset * 24;
    const hour = Math.floor(hourFloat);
    const minute = Math.floor((hourFloat - hour) * 60);
    const phase = computePhase(hour);
    const isNight = phase === 'night';
    return { day, hour, minute, phase, isNight, speed };
  }

  let lastSnapshot = readTime();

  function stepFixed() {
    stepCount += 1;
    const next = readTime();
    const hourChanged = next.hour !== lastSnapshot.hour || next.day !== lastSnapshot.day;
    const dayChanged = next.day !== lastSnapshot.day;
    lastSnapshot = next;

    if (hourChanged && events) events.emit('clock:hour', { ...next });
    if (dayChanged && events) events.emit('clock:day', { ...next });
  }

  function advance(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return readTime();
    if (speed === 0) return readTime();

    const clampedDt = Math.min(dt, maxDt);
    accumulator += clampedDt;

    while (accumulator + ACCUM_EPS >= fixedDt) {
      accumulator = Math.max(0, accumulator - fixedDt);
      for (let i = 0; i < speed; i += 1) {
        stepFixed();
      }
    }
    return readTime();
  }

  function setSpeed(nextSpeed) {
    if (!VALID_SPEEDS.has(nextSpeed)) return false;
    speed = nextSpeed;
    if (speed === 0) accumulator = 0;
    lastSnapshot = readTime();
    return true;
  }

  return {
    advance,
    setSpeed,
    getTime: () => readTime(),
  };
}
