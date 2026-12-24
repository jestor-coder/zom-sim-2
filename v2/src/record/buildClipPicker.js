// === BUILD_CLIP_PICKER ===
// v2.L3.20.9: picks at most ONE "build" auto-clip (chopping wood / boarding a door or window / building a fence)
// per game day across ALL bots, rotating bots round-robin. Recording only: reads bot currentAction + botLog, never changes bots.
// Hooks: chop start = body.currentAction.type 'chopTree' rising edge; fence build start = 'barricade' rising edge;
// door/window boarding is instant, so = new ok botLog entries 'barricadeDoor' / 'barricadeWindow'.

const BUILD_TYPES = { chopTree: 'chop', barricade: 'fence' };
const BOARD_LOG = { barricadeDoor: 'door', barricadeWindow: 'window' };

export function buildClipLabel(name, what) {
  if (what === 'chop') return `🪓 ${name} chopping wood`;
  if (what === 'fence') return `🔨 ${name} building a fence`;
  return `🔨 ${name} boarding the ${what === 'door' ? 'door' : 'window'}`;
}

export function createBuildClipPicker(config = null) {
  const everyDays = Math.max(1, Math.floor(Number(config?.autoClip?.buildClipEveryDays ?? 1)));
  let turn = 0, lastClipDay = -Infinity, lastSeq = 0, lastDay = null;
  const prevKey = new Map(), startsToday = new Map();

  function poll({ bots = [], botLog = null, day = 1, claim = true } = {}) {
    const list = Array.isArray(bots) ? bots : [];
    const d = Math.max(1, Math.floor(Number(day) || 1));
    if (lastDay !== null && d < lastDay) { lastClipDay = -Infinity; turn = 0; lastSeq = 0; } // new run
    if (d !== lastDay) startsToday.clear();
    lastDay = d;
    const fresh = [];
    list.forEach((b, i) => {
      const key = BUILD_TYPES[b?.currentAction?.type] ? `${b.currentAction.type}:${b.currentAction.targetId || ''}` : '';
      if (key && key !== prevKey.get(b.id)) fresh.push({ idx: i, what: BUILD_TYPES[b.currentAction.type] });
      prevKey.set(b?.id, key);
    });
    if (botLog && typeof botLog.getEntries === 'function') {
      const rows = botLog.getEntries();
      const maxSeq = rows.length ? Number(rows[rows.length - 1]?.seq || 0) : 0;
      if (maxSeq < lastSeq) lastSeq = 0;
      for (const e of rows) {
        if (!e || e.seq <= lastSeq) continue;
        lastSeq = e.seq;
        if (e.ok && BOARD_LOG[e.action]) { const idx = list.findIndex((b) => String(b?.id) === String(e.botId)); if (idx >= 0) fresh.push({ idx, what: BOARD_LOG[e.action] }); }
      }
    }
    const alive = (b) => b && !b.dead && !b.escaped;
    for (const f of fresh) if (alive(list[f.idx]) && !startsToday.has(f.idx)) startsToday.set(f.idx, f.what);
    if (!claim) { startsToday.clear(); return null; }
    if (!startsToday.size || d < lastClipDay + everyDays) return null;
    const n = list.length;
    for (let k = 0; k < n; k++) {
      const idx = (turn + k) % n;
      if (!alive(list[idx]) || !startsToday.has(idx)) continue;
      const what = startsToday.get(idx), bot = list[idx];
      turn = (idx + 1) % n; lastClipDay = d;
      return { botId: bot.id, name: bot.name || bot.id, what, label: buildClipLabel(bot.name || bot.id, what), day: d };
    }
    return null;
  }

  return { poll, getState: () => ({ turn, lastClipDay, everyDays }) };
}
