// === GAME_CLOCK ===
// Pure fixed-timestep simulation clock (no Three.js, no DOM, no window).
// 1 game day = dayRealSeconds (240s) at 1x speed.
// Fixed step = fixedDt (1/30 s), raw dt clamped at maxDt (0.05 s).

const SECONDS_PER_GAME_DAY = 24 * 60 * 60;
const ACCUM_EPSILON = 1e-9;

export function createGameClock(timeSettings = {}, options = {}) {
  const dayRealSeconds = Number(timeSettings.dayRealSeconds) || 240;
  const fixedDt = Number(timeSettings.fixedDt) || 1 / 30;
  const maxDt = Number(timeSettings.maxDt) || 0.05;
  const allowedSpeeds = Array.isArray(timeSettings.speeds)
    ? [...timeSettings.speeds]
    : [0, 1, 2, 4];

  const dawnHour = Number.isFinite(timeSettings.dawn) ? timeSettings.dawn : 6;
  const dayStartHour = Number.isFinite(timeSettings.dayStart) ? timeSettings.dayStart : 8;
  const duskHour = Number.isFinite(timeSettings.dusk) ? timeSettings.dusk : 18;
  const nightStartHour = Number.isFinite(timeSettings.nightStart) ? timeSettings.nightStart : 20;

  const events = options.events || null;

  const startDay = Math.max(1, Math.floor(
    Number.isFinite(options.startDay) ? options.startDay : (timeSettings.startDay ?? 1)
  ));
  const rawStartHour = Number.isFinite(options.startHour)
    ? options.startHour
    : (timeSettings.startHour ?? 8);
  const startHour = ((rawStartHour % 24) + 24) % 24;

  const gameSecondsPerRealSecond = SECONDS_PER_GAME_DAY / dayRealSeconds;

  let speed = allowedSpeeds.includes(options.speed)
    ? options.speed
    : (allowedSpeeds.includes(timeSettings.defaultSpeed) ? timeSettings.defaultSpeed : 1);

  let totalGameSeconds = (startDay - 1) * SECONDS_PER_GAME_DAY + startHour * 3600;
  let accumulator = 0;

  function computePhase(hourFloat) {
    if (hourFloat >= dawnHour && hourFloat < dayStartHour) return 'dawn';
    if (hourFloat >= dayStartHour && hourFloat < duskHour) return 'day';
    if (hourFloat >= duskHour && hourFloat < nightStartHour) return 'dusk';
    return 'night';
  }

  function getTime() {
    const dayIndex = Math.floor(totalGameSeconds / SECONDS_PER_GAME_DAY);
    const secondsInDay = totalGameSeconds - dayIndex * SECONDS_PER_GAME_DAY;
    const totalMinutes = Math.floor(secondsInDay / 60);
    const hour = Math.floor(totalMinutes / 60) % 24;
    const minute = totalMinutes % 60;
    const hourFloat = secondsInDay / 3600;
    const phase = computePhase(hourFloat);
    return {
      day: dayIndex + 1,
      hour,
      minute,
      phase,
      isNight: phase === 'night',
      speed,
    };
  }

  function stepFixed() {
    const prev = getTime();
    const prevHourIndex = Math.floor(totalGameSeconds / 3600);
    const prevDayIndex = Math.floor(totalGameSeconds / SECONDS_PER_GAME_DAY);

    totalGameSeconds += fixedDt * gameSecondsPerRealSecond;

    const nextHourIndex = Math.floor(totalGameSeconds / 3600);
    const nextDayIndex = Math.floor(totalGameSeconds / SECONDS_PER_GAME_DAY);

    if (events && nextHourIndex !== prevHourIndex) {
      events.emit('clock:hour', { prev, now: getTime() });
    }
    if (events && nextDayIndex !== prevDayIndex) {
      events.emit('clock:day', { prev, now: getTime() });
    }
  }

  function advance(rawDt) {
    if (!Number.isFinite(rawDt) || rawDt <= 0) return 0;
    if (speed === 0) return 0;

    const clampedDt = Math.min(rawDt, maxDt);
    accumulator += clampedDt;

    let stepsRun = 0;
    while (accumulator + ACCUM_EPSILON >= fixedDt) {
      accumulator = Math.max(0, accumulator - fixedDt);
      for (let i = 0; i < speed; i += 1) {
        stepFixed();
        stepsRun += 1;
      }
    }
    return stepsRun;
  }

  function setSpeed(nextSpeed) {
    const numeric = Number(nextSpeed);
    if (!allowedSpeeds.includes(numeric)) {
      return speed;
    }
    speed = numeric;
    if (speed === 0) {
      accumulator = 0;
    }
    return speed;
  }

  function getSpeed() {
    return speed;
  }

  function setTime({ day = 1, hour = 8, minute = 0 } = {}) {
    const safeDay = Math.max(1, Math.floor(Number(day) || 1));
    const safeHour = ((Number(hour) || 0) % 24 + 24) % 24;
    const safeMinute = Math.max(0, Math.min(59, Math.floor(Number(minute) || 0)));
    totalGameSeconds =
      (safeDay - 1) * SECONDS_PER_GAME_DAY +
      safeHour * 3600 +
      safeMinute * 60;
    accumulator = 0;
    return getTime();
  }

  function getState() {
    return {
      totalGameSeconds,
      accumulator,
      speed,
    };
  }

  function loadState(state) {
    if (!state || !Number.isFinite(state.totalGameSeconds)) return;
    totalGameSeconds = Math.max(0, state.totalGameSeconds);
    accumulator = Number.isFinite(state.accumulator) ? Math.max(0, state.accumulator) : 0;
    if (allowedSpeeds.includes(state.speed)) {
      speed = state.speed;
    }
  }

  return {
    advance,
    getTime,
    setSpeed,
    getSpeed,
    setTime,
    getState,
    loadState,
  };
}
