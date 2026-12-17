// === RADIO_BROADCASTS ===
// Pure emergency radio schedule visible to viewers (UI banner + video overlay + radio feed) & AIs:
// - Day 1 Opening: helicopter shortage, earliest rescue Day 30.
// - Days 19-22 at Dawn (06:00): northeast Military Armory (4 rifles, 4 grenades, armour).
// - Day 29 18:00 & Day 30 04:00 / 05:00 / 06:00: exact hours to arrival & stay window.
// Zero Three.js, zero DOM, zero window.

import { resolveEndgameConfig } from './helicopter.js';

const pad2 = (n) => String(Math.floor(Math.max(0, Number(n) || 0))).padStart(2, '0');

export function createRadioScheduleState() {
  return { sentIds: {} };
}

export function restoreRadioScheduleState(raw) {
  const sentIds = {};
  if (raw?.sentIds && typeof raw.sentIds === 'object') {
    for (const [k, v] of Object.entries(raw.sentIds)) if (v) sentIds[k] = true;
  }
  return { sentIds };
}

export function buildScheduledRadioMessages(timeInfo, pad = null, config = null) {
  if (!timeInfo) return [];
  const cfg = resolveEndgameConfig(config);
  const day = Math.max(1, Math.floor(Number(timeInfo.day ?? 1)));
  const hr = Number.isFinite(timeInfo.hourFloat) ? timeInfo.hourFloat : (Number(timeInfo.hour ?? 0) + Number(timeInfo.minute ?? 0) / 60);
  const stayH = Math.max(1, Math.round(cfg.departHour - cfg.arriveHour));
  const winTxt = `${pad2(cfg.arriveHour)}:00-${pad2(cfg.departHour)}:00`;
  const loc = pad?.label || 'hospital helipad';
  const out = [];

  if (day === 1) {
    out.push({
      id: 'd1_opening',
      title: 'EMERGENCY RADIO',
      text: `Severe helicopter shortage — earliest rescue is Day ${cfg.day}. Survive, arm up, and fortify.`,
      holdSec: 9.5,
      day: 1,
    });
  }
  if (day >= 19 && day <= 22 && hr >= 6) {
    out.push({
      id: `d${day}_army`,
      title: `RADIO ALERT · DAY ${day}`,
      text: 'Military Armory northeast holds 4 rifles, 4 grenades, heavy ammo & armor — raid it before Siege Nights (26-29).',
      holdSec: 9.0,
      day,
    });
  }
  if (day === cfg.day - 1 && hr >= 18) {
    const hrsLeft = Math.max(1, Math.round((24 - 18) + cfg.arriveHour));
    out.push({
      id: `d${day}_18`,
      title: 'EXTRACTION NOTICE',
      text: `Rescue helicopter arriving in ${hrsLeft} hours at ${loc} — stays ${stayH} hours only (${winTxt}).`,
      holdSec: 9.5,
      day,
    });
  }
  if (day === cfg.day) {
    if (hr >= 4 && hr < 5) {
      out.push({
        id: `d${day}_04`,
        title: 'FINAL COUNTDOWN',
        text: `Rescue helicopter arriving in ${Math.max(1, Math.round(cfg.arriveHour - 4))} hours at ${loc} — stays ${stayH} hours only (${winTxt}).`,
        holdSec: 9.0,
        day,
      });
    }
    if (hr >= 5 && hr < cfg.arriveHour) {
      const rem = Math.max(1, Math.round(cfg.arriveHour - 5));
      out.push({
        id: `d${day}_05`,
        title: 'FINAL COUNTDOWN',
        text: `Rescue helicopter arriving in ${rem} ${rem === 1 ? 'hour' : 'hours'} at ${loc} — stays ${stayH} hours only (${winTxt}).`,
        holdSec: 9.0,
        day,
      });
    }
    if (hr >= cfg.arriveHour && hr < cfg.departHour) {
      out.push({
        id: `d${day}_06`,
        title: 'HELICOPTER LANDED',
        text: `Rescue helicopter is at ${loc}! Departs in ${stayH} hours (${pad2(cfg.departHour)}:00). Board now!`,
        holdSec: 10.5,
        day,
      });
    }
  }
  return out;
}

export function pollRadioBroadcasts(radioState, timeInfo, pad = null, config = null) {
  const st = radioState || createRadioScheduleState();
  st.sentIds ||= {};
  const fired = [];
  for (const msg of buildScheduledRadioMessages(timeInfo, pad, config)) {
    if (st.sentIds[msg.id]) continue;
    st.sentIds[msg.id] = true;
    fired.push(msg);
  }
  return fired;
}

export function getRadioPromptLine(timeInfo, config = null) {
  if (!timeInfo) return '';
  const cfg = resolveEndgameConfig(config);
  const day = Math.max(1, Math.floor(Number(timeInfo.day ?? 1)));
  if (day === 1) return `RADIO: helicopter shortage; earliest rescue Day ${cfg.day} ${pad2(cfg.arriveHour)}:00-${pad2(cfg.departHour)}:00.`;
  if (day >= 19 && day <= 22) return 'RADIO: army_armoury (NE) holds 4 rifles, 4 grenades, rifle_ammo, military_armour.';
  return '';
}
