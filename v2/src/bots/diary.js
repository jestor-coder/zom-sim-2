// === NIGHTLY_DIARY ===
// Fires once per game day per bot around 21:00 or when the bot goes to sleep (whichever first).
// AI-on bots make ONE own call (kind='diary'); AI-off/fallback bots get a template diary (tomorrow='none').
// Stores intention for next dawn prompt ("Last night you decided: ...") and goSolo day flag.
// Zero Three.js, zero DOM, zero window.

import { evaluateProjects } from './projects.js';
import { resolveSocialConfig } from './memoryBook.js';
import { buildAmmoSummary } from '../ai/prompt.js';
import { buildDaySummary, buildDiaryPrompt, validateDiaryReply, buildTemplateDiary } from '../ai/diaryAi.js';

const DIARY_SYS_PROMPT = 'Write a brief emotional survivor diary entry and tomorrow choice. Reply with a single JSON object only.';

export function createDiarySystem({ config = null, memoryBook = null, promises = null, drama = null } = {}) {
  const cfg = resolveSocialConfig(config);
  const entries = []; // [{ day, botId, diary, tomorrow, source }]
  const archivedLines = []; // v2.L3.20.17: diary lines pushed out of the 200 cap, kept for the Download Log
  const writtenDayByBot = new Map(); // botId -> lastDayWritten
  const dawnIntentionByBot = new Map(); // botId -> { forDay, tomorrow }
  const goSoloByBot = new Map(); // botId -> { forDay, placeId }
  const listeners = new Set();

  function emitEntry(rec) {
    for (const fn of [...listeners]) { try { fn(rec); } catch { /* ignore */ } }
  }

  function saveDiaryRecord(bot, day, { diary, tomorrow, source }, { gameTimeSec = 0, timeInfo = null } = {}) {
    const rec = { day, botId: bot.id, diary, tomorrow: tomorrow || 'none', source: source || 'template' };
    entries.push(rec);
    if (entries.length > 200) { const d = entries.shift(); archivedLines.push(`  [D${d.day}] ${d.botId} (${d.source}) tomorrow=${d.tomorrow}: "${d.diary}"`); }
    const nextDay = day + 1;
    if (rec.tomorrow && rec.tomorrow !== 'none') {
      dawnIntentionByBot.set(bot.id, { forDay: nextDay, tomorrow: rec.tomorrow });
      if (rec.source === 'ai' && rec.tomorrow.startsWith('goSolo:')) {
        const placeId = rec.tomorrow.slice(7).trim();
        goSoloByBot.set(bot.id, { forDay: nextDay, placeId });
        if (drama) {
          drama.recordMoment({
            day, gameTimeSec, timeInfo, kind: 'goSolo', botIds: [bot.id],
            fact: `${bot.id} decided to go solo to ${placeId}`,
          });
        }
      }
    }
    emitEntry(rec);
    return rec;
  }

  function writeDiaryForBot(bot, ctx = {}) {
    const { world, clock, botManager = null, aiController = null, gameTimeSec = 0, killsToday = 0, bittenToday = false, worldEvents = [] } = ctx;
    const timeInfo = clock?.getTime?.() || world?.getTime?.() || { day: 1, hour: 21, minute: 0 };
    const day = Math.max(1, Math.floor(Number(timeInfo.day ?? 1)));
    writtenDayByBot.set(bot.id, day);

    const brain = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(bot.id) : null;
    const bState = typeof brain?.serialize === 'function' ? brain.serialize() : { gameTimeSec, visited: [] };
    const ps = typeof brain?.getProjectsState === 'function' ? brain.getProjectsState() : bState?.projects;
    const ev = world ? evaluateProjects(bot, world, bState, config) : null;
    const projectsDone = ev ? ev.list.filter((p) => p.done && p.id !== 'explore').map((p) => p.id) : [];
    const validPlaces = world && typeof world.getPlaces === 'function' ? world.getPlaces().map((p) => p.id) : [];
    const planList = Array.isArray(ps?.dailyPlan) && ps.dailyPlan.length ? ps.dailyPlan.join('>') : (ps?.activeId || 'none');
    const planSummary = ps?.activeId ? `${planList} (active: ${ps.activeId})` : planList;
    const ammoStr = buildAmmoSummary(bot, config);
    const weaponSummary = bot.heldItem ? `${bot.heldItem}${ammoStr ? ` (${ammoStr})` : ''}` : (ammoStr ? `unarmed (${ammoStr})` : 'unarmed');

    const summary = buildDaySummary(bot, {
      day, memoryBook, promises, drama, killsToday, bittenToday, projectsDone,
      bots: botManager?.getBots?.() || [], worldEvents, planSummary, weaponSummary, config,
    });
    const fallbackSave = () => {
      const tpl = buildTemplateDiary(bot, summary);
      return saveDiaryRecord(bot, day, { ...tpl, source: 'template' }, { gameTimeSec, timeInfo });
    };

    if (!aiController || typeof aiController.requestSocialCall !== 'function') {
      const rec = fallbackSave();
      return { then(fn) { return fn(rec); } };
    }
    const prompt = buildDiaryPrompt(bot, summary, { validPlaces });
    return aiController.requestSocialCall({
      botId: bot.id, kind: 'diary', prompt, systemPrompt: DIARY_SYS_PROMPT, maxTokens: 320, clock, world,
    }).then((res) => {
      if (!res || !res.ok) return fallbackSave();
      const chk = validateDiaryReply(res.text, { validPlaces, maxWords: cfg.diaryMaxWords, apiKeys: res.apiKey });
      if (!chk.ok) {
        if (typeof res.reportValidationFail === 'function') res.reportValidationFail(chk.reason);
        return fallbackSave();
      }
      if (typeof res.reportOk === 'function') res.reportOk(chk.tomorrow);
      return saveDiaryRecord(bot, day, { diary: chk.diary, tomorrow: chk.tomorrow, source: 'ai' }, { gameTimeSec, timeInfo });
    });
  }

  function pollNightlyDiaries(bots = [], ctx = {}) {
    const { world, clock, botManager = null } = ctx;
    const t = clock?.getTime?.() || world?.getTime?.();
    if (!t) return [];
    const day = Math.max(1, Math.floor(Number(t.day ?? 1)));
    const hour = Number.isFinite(t.hourFloat) ? t.hourFloat : Number(t.hour ?? 8);
    const out = [];
    for (const b of bots) {
      if (!b || b.dead) continue;
      if (writtenDayByBot.get(b.id) === day) continue;
      const brain = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(b.id) : null;
      const sleeping = Boolean(b.currentAction?.resting || brain?.getStep?.() === 'resting');
      if (hour >= cfg.diaryHour || (hour >= 18 && sleeping)) {
        out.push(writeDiaryForBot(b, ctx));
      }
    }
    return out;
  }

  function getDawnIntentionLine(botId, currentDay) {
    const rec = dawnIntentionByBot.get(String(botId));
    if (!rec || rec.forDay !== Math.floor(Number(currentDay || 1)) || !rec.tomorrow || rec.tomorrow === 'none') return '';
    return `Last night you decided: ${rec.tomorrow}`;
  }

  function getGoSoloForDay(botId, currentDay) {
    const rec = goSoloByBot.get(String(botId));
    if (!rec || rec.forDay !== Math.floor(Number(currentDay || 1))) return { active: false, placeId: null };
    return { active: true, placeId: rec.placeId };
  }

  function formatDiarySection() {
    const lines = ['== DIARY =='];
    for (const ln of archivedLines) lines.push(ln);
    if (!entries.length && !archivedLines.length) { lines.push('  (no diary entries yet)'); return lines; }
    for (const e of entries) {
      lines.push(`  [D${e.day}] ${e.botId} (${e.source}) tomorrow=${e.tomorrow}: "${e.diary}"`);
    }
    return lines;
  }

  function serialize() {
    return {
      entries: entries.map((e) => ({ ...e })),
      writtenDayByBot: Object.fromEntries(writtenDayByBot.entries()),
      dawnIntentionByBot: Object.fromEntries(dawnIntentionByBot.entries()),
      goSoloByBot: Object.fromEntries(goSoloByBot.entries()),
    };
  }

  function restore(data) {
    entries.length = 0; writtenDayByBot.clear(); dawnIntentionByBot.clear(); goSoloByBot.clear();
    if (!data || typeof data !== 'object') return;
    if (Array.isArray(data.entries)) for (const e of data.entries) if (e && e.botId) entries.push({ ...e });
    if (data.writtenDayByBot) for (const [k, v] of Object.entries(data.writtenDayByBot)) writtenDayByBot.set(k, Number(v));
    if (data.dawnIntentionByBot) for (const [k, v] of Object.entries(data.dawnIntentionByBot)) if (v) dawnIntentionByBot.set(k, { ...v });
    if (data.goSoloByBot) for (const [k, v] of Object.entries(data.goSoloByBot)) if (v) goSoloByBot.set(k, { ...v });
  }

  return {
    writeDiaryForBot, pollNightlyDiaries, getDawnIntentionLine, getGoSoloForDay,
    getEntries: () => entries.map((e) => ({ ...e })), formatDiarySection,
    onDiaryEntry(fn) { if (typeof fn !== 'function') return () => {}; listeners.add(fn); return () => listeners.delete(fn); },
    serialize, restore,
  };
}
