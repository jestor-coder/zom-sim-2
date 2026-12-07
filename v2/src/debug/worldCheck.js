// === WORLD_CHECK ===
// Pure World Check runner (no three, no DOM, no window).
import { V2_VERSION } from '../version.js';
import { createEventBus } from '../core/events.js';
import { createGameClock } from '../clock/gameClock.js';

function runTest(id, title, fn) {
  try {
    const details = fn();
    return { pass: true, id, title, details };
  } catch (err) {
    return { pass: false, id, title, details: err?.message || String(err) };
  }
}

export function runWorldCheck({ config, seed = 1 }) {
  const results = [];

  results.push(runTest('WC-13', 'clock: 240s at 1x = 1 day, phases, overrides', () => {
    const events = createEventBus();
    let hoursFired = 0;
    let daysFired = 0;
    events.on('clock:hour', () => { hoursFired += 1; });
    events.on('clock:day', () => { daysFired += 1; });

    const clock = createGameClock(config.time, events, { startDay: 1, startHour: 8 });
    const start = clock.getTime();
    if (start.day !== 1 || start.hour !== 8 || start.phase !== 'day') {
      throw new Error(`Unexpected start: ${JSON.stringify(start)}`);
    }

    const totalFrames = Math.round(config.time.dayRealSeconds / config.time.fixedDt);
    for (let i = 0; i < totalFrames; i += 1) {
      clock.advance(config.time.fixedDt);
    }

    const end = clock.getTime();
    if (end.day !== 2 || end.hour !== 8 || hoursFired !== 24 || daysFired !== 1) {
      throw new Error(`End=${JSON.stringify(end)} hours=${hoursFired} days=${daysFired}`);
    }

    const nightClock = createGameClock(config.time, null, { startDay: 3, startHour: 21 });
    const nt = nightClock.getTime();
    if (nt.day !== 3 || nt.hour !== 21 || nt.phase !== 'night' || !nt.isNight) {
      throw new Error(`Override failed: ${JSON.stringify(nt)}`);
    }

    return `240s->Day ${end.day} 08:00, hours=${hoursFired}, days=${daysFired}, override=Day 3 21:00 night`;
  }));

  const allPass = results.every((r) => r.pass);
  return {
    version: V2_VERSION,
    seed,
    allPass,
    results,
  };
}

export function formatWorldCheckReport(report, isoDate = '') {
  const header = [
    `Zombie Sim World Check`,
    `Version: ${report.version}`,
    `Seed: ${report.seed}`,
    `Date: ${isoDate}`,
    `Summary: ${report.allPass ? 'ALL PASS' : 'FAIL'}`,
    '',
  ];
  const lines = report.results.map(
    (r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.id}  ${r.title}  (${r.details})`
  );
  return [...header, ...lines].join('\n');
}
