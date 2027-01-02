// === CAST_STRIP (SMART CORNER MONITOR) ===
// Bottom-left broadcast monitor that adapts automatically to the active camera:
// - Overview / Free Cam: slim 4-row Team Cast Monitor (tap any row to follow that survivor)
// - Single-Bot Follow / Story Cam: rich Single-Survivor Monitor (name, model badge, kills,
//   5 slim bars HP/Food/Water/Energy/Fear, active goal, AI thought, gear strip & top trust bonds)
// Pure builders (computeHordeCountdown, buildCastStripRows, buildSingleBotMonitorData,
// computeCriticalBadgeIcons, createSlowMoController) are node-runnable and reused by Broadcast Recorder.

import { redact } from '../ai/aiStats.js';

import { readFolded, writeFolded, makeFoldPill } from './panelFold.js';

export function computeCriticalBadgeIcons(bot, config = null) {
  if (!bot || bot.dead || bot.escaped) return '';
  const crit = Number(config?.needs?.criticalAt ?? 10);
  const lowHp = Number(config?.brain?.fleeHp ?? 35);
  const icons = [];
  if (bot.infected) icons.push('☣️');
  if (Number(bot.thirst ?? 100) <= crit) icons.push('💧');
  if (Number(bot.hunger ?? 100) <= crit) icons.push('🍖');
  if (Number(bot.hp ?? 100) <= lowHp) icons.push('🩸');
  if (Number(bot.fear ?? 0) >= 70 || bot.running) icons.push('😱');
  return icons.slice(0, 3).join('');
}

export function createSlowMoController(config = null) {
  const c = config?.cinema || {};
  let enabled = c.slowMoEnabled !== false;
  const targetScale = Math.max(0.15, Math.min(0.8, Number(c.slowMoScale ?? 0.35)));
  const defaultDur = Math.max(0.3, Math.min(3.0, Number(c.slowMoSec ?? 1.25)));
  let timerSec = 0, scale = 1.0;
  return {
    setEnabled: (v) => { enabled = Boolean(v); if (!enabled) { timerSec = 0; scale = 1.0; } return enabled; },
    toggle: () => { enabled = !enabled; if (!enabled) { timerSec = 0; scale = 1.0; } return enabled; },
    isEnabled: () => enabled,
    trigger: (storyOn = true, durSec = defaultDur) => {
      if (!enabled || !storyOn) return false;
      timerSec = Math.max(timerSec, Number(durSec) || defaultDur);
      scale = targetScale; return true;
    },
    step: (rawDt, storyOn = true) => {
      if (!enabled || !storyOn) { timerSec = 0; scale = 1.0; return 1.0; }
      const dt = Math.max(0, Math.min(Number(rawDt) || 0, 0.1));
      if (timerSec > 0) { timerSec = Math.max(0, timerSec - dt); scale = targetScale; }
      else if (scale < 0.999) { scale = Math.min(1.0, scale + dt * 2.2); }
      return scale;
    },
    getScale: () => scale,
    isActive: () => timerSec > 0 || scale < 0.99,
  };
}

export function weaponIconFor(itemId) {
  const id = String(itemId || '').toLowerCase();
  if (!id || id === 'none' || id === 'fists') return '👊';
  if (id === 'fire_axe') return '🪓';
  if (id === 'bat') return '🏏';
  if (id === 'grenade') return '💣';
  if (id === 'pistol' || id === 'shotgun' || id === 'rifle') return '🔫';
  return '🗡️';
}

// L3.20.38: show the real model name (e.g. 'anthropic/claude-haiku-5.5' -> 'Claude Haiku 5.5')
const MODEL_WORDS = Object.freeze({ gpt: 'GPT', deepseek: 'DeepSeek', openai: 'OpenAI', xai: 'xAI', llama: 'Llama', qwen: 'Qwen' });
export function modelDisplayName(model) {
  let m = String(model || '').trim();
  if (!m) return '';
  m = m.split('/').pop().replace(/[:@].*$/, '').replace(/-(\d{4}|\d{8})$/, '');
  const words = m.split('-').filter(Boolean).map((w) => {
    const lw = w.toLowerCase();
    if (MODEL_WORDS[lw]) return MODEL_WORDS[lw];
    if (/^v\d/.test(lw)) return lw.toUpperCase();
    if (/^\d/.test(lw)) return lw;
    return lw.charAt(0).toUpperCase() + lw.slice(1);
  });
  return words.join(' ').replace(/^GPT (\d)/, 'GPT-$1');
}

export function shortModelTag(aiEntry) {
  if (!aiEntry || !aiEntry.enabled) return 'BOT';
  return modelDisplayName(aiEntry.model) || String(aiEntry.provider || 'AI').toUpperCase().slice(0, 8);
}

export function computeHordeCountdown(timeInfo, config = null) {
  const day = Math.max(1, Math.floor(Number(timeInfo?.day ?? 1)));
  const hr = Number(timeInfo?.hourFloat ?? timeInfo?.hour ?? 8);
  const hordes = Array.isArray(config?.waves?.hordes?.nights) ? config.waves.hordes.nights : [7, 14, 21];
  const siegeFirst = Number(config?.waves?.siege?.firstNight ?? 26);
  const siegeLast = Number(config?.waves?.siege?.lastNight ?? 29);
  const endDay = Number(config?.endgame?.day ?? 30);

  if (day >= endDay) return { text: '🚁 EXTRACTION', tone: 'good' };
  if (day >= siegeFirst && day <= siegeLast) return { text: `🔥 SIEGE N${day}`, tone: 'danger' };
  for (const hn of hordes) {
    if (day === hn && hr >= 20) return { text: '⚠️ HORDE NOW', tone: 'danger' };
    if (day === hn) return { text: '⚠️ HORDE TONIGHT', tone: 'warn' };
    if (day < hn) return { text: `⏱ HORDE IN ${hn - day}D`, tone: 'gold' };
  }
  if (day < siegeFirst) return { text: `⏱ SIEGE IN ${siegeFirst - day}D`, tone: 'warn' };
  return { text: `🚁 HELI IN ${Math.max(0, endDay - day)}D`, tone: 'good' };
}

export function buildCastStripRows({ bots = [], botLog = null, config = null, apiKeys = '' } = {}) {
  const killsByBot = botLog?.getCombatStats?.()?.killsByBot || {};
  return (Array.isArray(bots) ? bots : []).filter(Boolean).slice(0, 4).map((b) => {
    const maxHp = Math.max(1, Number(b.maxHp ?? 100));
    const hp = Math.max(0, Math.round(Number(b.hp ?? 0)));
    const hpPct = b.dead ? 0 : Math.max(0, Math.min(100, Math.round((hp / maxHp) * 100)));
    const kills = Math.max(0, Math.floor(Number(killsByBot[b.id] || 0)));
    const status = b.escaped ? 'escaped' : (b.dead ? 'dead' : 'alive');
    const statusTag = b.escaped ? `🚁 D${b.escapedDay || 30}` : (b.turned ? `🧟 D${b.deathDay || '?'}` : (b.dead ? `💀 D${b.deathDay || '?'}` : `${hpPct}%`));
    return {
      id: String(b.id), name: redact(String(b.name || b.id), apiKeys).slice(0, 14),
      color: String(b.color || '#7aa7ff'), hp, maxHp, hpPct,
      weapon: String(b.heldItem || 'fists'), weaponIcon: weaponIconFor(b.heldItem),
      critIcons: computeCriticalBadgeIcons(b, config), kills, status, statusTag,
    };
  });
}

const GOAL_LABELS = Object.freeze({
  fight: 'Fighting Zombie', flee: 'Fleeing Danger', flee_shelter: 'Running to Shelter',
  hide: 'Hiding Indoors', hide_close: 'Securing Shelter', eat: 'Eating', drink: 'Drinking',
  rest: 'Resting', heal: 'Bandaging Wounds', cureInfection: 'Seeking Antibiotics', upgradeFence: 'Upgrading Walls', buildFence: 'Building Fence', gearUp: 'Searching for Weapon',
  upgradeGear: 'Upgrading Gear', localWeapon: 'Scavenging Weapons', secureHome: 'Fortifying Base',
  foodStock: 'Gathering Food', waterStock: 'Refilling Water', gardenUpkeep: 'Tending Garden',
  raid_police: 'Raiding Police Station', raid_army: 'Raiding Army Base', go_helipad: 'Heading to Helipad',
  explore: 'Scouting Town', chat_hold: 'Talking', eatFood: 'Finding Food', drinkWater: 'Finding Water', shelter: 'Taking Shelter', lookAround: 'Searching Building', barricadeHome: 'Barricading Base', gatherWood: 'Chopping Wood', collectWood: 'Gathering Wood', tendGarden: 'Tending Garden', goHelipad: 'Heading to Helipad', breakOut: 'Breaking Out', breachDoor: 'Breaching Door', getWeapon: 'Finding Weapon', get_weapon: 'Finding Weapon', weapon: 'Scavenging Weapons', scouting: 'Scouting Town',
});

export function buildSingleBotMonitorData({
  bot = null, bots = [], botManager = null, socialSystem = null, aiSettings = null,
  currentDay = 1, config = null, apiKeys = '',
} = {}) {
  if (!bot) return null;
  const maxHp = Math.max(1, Number(bot.maxHp ?? 100));
  const hpPct = bot.dead ? 0 : Math.max(0, Math.min(100, Math.round((Number(bot.hp ?? 0) / maxHp) * 100)));
  const kills = Math.max(0, Math.floor(Number(botManager?.botLog?.getCombatStats?.()?.killsByBot?.[bot.id] || 0)));
  const goal = typeof botManager?.getBotGoal === 'function' ? botManager.getBotGoal(bot.id) : null;
  const brain = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(bot.id) : null;
  const ps = typeof brain?.getProjectsState === 'function' ? brain.getProjectsState() : null;
  const rawGoal = goal?.name || ps?.activeId || 'scouting';
  const goalLabel = GOAL_LABELS[rawGoal] || String(rawGoal).replace(/_/g, ' ');
  const thought = redact(String(ps?.aiNote || '').trim(), apiKeys).slice(0, 72);
  const aiEntry = aiSettings?.bots?.[bot.id] || null;
  const modelBadge = shortModelTag(aiEntry);

  const count = (id) => (typeof bot.countItem === 'function' ? bot.countItem(id) : 0);
  const gear = [];
  const wpn = String(bot.heldItem || 'fists');
  if (wpn && wpn !== 'none' && wpn !== 'fists') gear.push(`${weaponIconFor(wpn)}`);
  if (count('water_bottle') > 0) gear.push(`💧${count('water_bottle')}`);
  if (count('food') > 0) gear.push(`🥫${count('food')}`);
  if (count('bandage') > 0) gear.push(`🩹${count('bandage')}`);
  if (count('antibiotics') > 0) gear.push(`💊${count('antibiotics')}`);
  if (!gear.length) gear.push('👊 Unarmed');

  const bonds = [];
  const mb = socialSystem?.getSubsystems?.()?.memoryBook || null;
  if (mb && typeof mb.getBook === 'function') {
    const byId = new Map((Array.isArray(bots) ? bots : []).filter(Boolean).map((b) => [b.id, b]));
    const bk = mb.getBook(bot.id, currentDay) || {};
    for (const [oid, info] of Object.entries(bk)) {
      const t = Math.round(Number(info?.trust ?? 0));
      if (t === 0) continue;
      const nm = redact(String(byId.get(oid)?.name || oid), apiKeys).slice(0, 10);
      bonds.push({ name: nm, trust: t, icon: t >= 8 ? '💚' : (t <= -8 ? '💔' : '🤝') });
    }
    bonds.sort((a, b) => Math.abs(b.trust) - Math.abs(a.trust));
  }

  return {
    id: String(bot.id),
    name: redact(String(bot.name || bot.id), apiKeys).slice(0, 14),
    color: String(bot.color || '#7aa7ff'),
    modelBadge, kills, dead: Boolean(bot.dead), escaped: Boolean(bot.escaped),
    bars: [
      { key: 'hp', label: 'HP', pct: hpPct, color: hpPct <= 30 ? '#fc8181' : (hpPct <= 60 ? '#f6e05e' : '#68d391') },
      { key: 'food', label: 'Food', pct: Math.max(0, Math.min(100, Math.round(Number(bot.hunger ?? 100)))), color: '#f6ad55' },
      { key: 'water', label: 'Water', pct: Math.max(0, Math.min(100, Math.round(Number(bot.thirst ?? 100)))), color: '#63b3ed' },
      { key: 'energy', label: 'Energy', pct: Math.max(0, Math.min(100, Math.round(Number(bot.energy ?? 100)))), color: '#f6e05e' },
      { key: 'fear', label: 'Fear', pct: Math.max(0, Math.min(100, Math.round(Number(bot.fear ?? 0)))), color: '#b794f4' },
      ...(bot.infected && !bot.dead ? [{ key: 'infection', label: '☣️ Inf', pct: Math.max(1, Math.min(100, Math.round(Number(bot.infectionProgress ?? 0)))), color: '#48bb78' }] : []),
    ],
    goalLabel: redact(goalLabel, apiKeys),
    thought, gear: gear.slice(0, 5), bonds: bonds.slice(0, 2),
  };
}

function ensureMonitorStyles() {
  if (typeof document === 'undefined' || document.getElementById('v2-cast-monitor-style')) return;
  const s = document.createElement('style');
  s.id = 'v2-cast-monitor-style';
  s.textContent = [
    '.corner-mon{position:fixed;left:12px;bottom:12px;z-index:15;pointer-events:auto;width:236px;max-width:calc(46vw);border-radius:12px;background:rgba(10,15,24,0.86);border:1px solid rgba(255,255,255,0.16);box-shadow:0 8px 26px rgba(0,0,0,0.58);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);color:#f7fafc;padding:8px 10px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;}',
    '.corner-mon[hidden]{display:none;}',
    '.cm-team-row{display:flex;align-items:center;gap:7px;padding:4px 5px;border-radius:7px;border-left:3.5px solid var(--c-col,#7aa7ff);background:rgba(255,255,255,0.03);margin-bottom:4px;cursor:pointer;touch-action:manipulation;}',
    '.cm-team-row:last-child{margin-bottom:0;}',
    '.cm-team-row:hover,.cm-team-row:active{background:rgba(255,255,255,0.1);}',
    '.cm-team-row.is-dead{opacity:0.5;filter:grayscale(0.85);}',
    '.cm-team-info{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;}',
    '.cm-team-name{font-size:11.5px;font-weight:800;letter-spacing:0.03em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
    '.cm-hp-bg{display:block;width:100%;height:6px;border-radius:999px;background:rgba(255,255,255,0.16);overflow:hidden;}',
    '.cm-hp-fill{display:block;height:100%;border-radius:999px;transition:width 0.15s ease;}',
    '.cm-team-meta{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;font-weight:700;color:#e2e8f0;white-space:nowrap;}',
    '.cm-single{border-left:4px solid var(--c-col,#7aa7ff);}',
    '.cm-s-head{display:flex;align-items:center;gap:5px;margin-bottom:6px;}',
    '.cm-s-name{font-size:13.5px;font-weight:900;letter-spacing:0.04em;color:var(--c-col,#fefcbf);}',
    '.cm-s-tag{font-size:9.5px;font-weight:800;padding:1px 5px;border-radius:4px;background:rgba(255,255,255,0.12);color:#cbd5e0;}',
    '.cm-s-kills{margin-left:auto;font-size:10.5px;font-weight:800;padding:2px 6px;border-radius:6px;background:rgba(246,224,94,0.15);color:#fefcbf;border:1px solid rgba(246,224,94,0.35);}',
    '.cm-bars{display:flex;flex-direction:column;gap:3px;margin-bottom:6px;}',
    '.cm-bar-row{display:grid;grid-template-columns:38px 1fr 28px;align-items:center;gap:5px;font-size:10px;font-weight:700;color:#cbd5e0;}',
    '.cm-bar-val{text-align:right;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#edf2f7;}',
    '.cm-goal{font-size:11px;font-weight:700;color:#f7fafc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
    '.cm-thought{font-size:10.5px;font-style:italic;color:#90cdf4;margin-top:2px;line-height:1.25;}',
    '.cm-foot{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;margin-top:6px;padding-top:5px;border-top:1px solid rgba(255,255,255,0.1);font-size:10.5px;color:#e2e8f0;}',
    '.cm-bonds{font-size:10px;color:#cbd5e0;font-weight:700;}',
  ].join('\n');
  document.head.appendChild(s);
}

export function createCastStrip(rootElement, {
  botManager = null, socialSystem = null, getAiSettings = null, getFollowedBot = null,
  onSelectBot = null, isRecording = null, config = null,
} = {}) {
  ensureMonitorStyles();
  const box = document.createElement('div');
  box.className = 'corner-mon';
  box.hidden = true;
  box.addEventListener('pointerdown', (e) => e.stopPropagation());
  rootElement.appendChild(box);

  let lastKey = '';
  let lastMode = 'hidden';
  // v2.L3.20.8: fold the cast strip to a small CAST pill (bottom-left)
  let folded = readFolded('cast');
  const foldPill = makeFoldPill(rootElement, 'fold-cast', '👥 CAST ▸', 'left:12px;bottom:12px;', () => setFolded(false));
  const hideBtn = document.createElement('button'); hideBtn.type = 'button'; hideBtn.className = 'cm-hide'; hideBtn.textContent = '▾'; hideBtn.title = 'Hide cast strip';
  hideBtn.style.cssText = 'position:absolute;top:-9px;right:-9px;width:22px;height:22px;border-radius:999px;border:1px solid rgba(255,255,255,0.25);background:rgba(12,18,26,0.95);color:#e2e8f0;font-size:11px;font-weight:800;cursor:pointer;padding:0;';
  function setFolded(v) { folded = Boolean(v); writeFolded('cast', folded); lastKey = ''; update(true); }
  hideBtn.addEventListener('click', (e) => { e.stopPropagation(); setFolded(true); });

  function update(force = false, currentDay = 1) {
    const recOn = Boolean(typeof isRecording === 'function' && isRecording());
    const spawned = Boolean(botManager && botManager.isSpawned());
    if (recOn || !spawned) { box.hidden = true; foldPill.hidden = true; lastMode = 'hidden'; return; }
    foldPill.hidden = !folded;
    if (folded) { box.hidden = true; lastMode = 'folded'; return; }

    const bots = botManager.getBots();
    if (!bots.length) { box.hidden = true; lastMode = 'hidden'; return; }
    const focused = typeof getFollowedBot === 'function' ? getFollowedBot() : null;

    if (focused) {
      const sd = buildSingleBotMonitorData({
        bot: focused, bots, botManager, socialSystem,
        aiSettings: typeof getAiSettings === 'function' ? getAiSettings() : null,
        currentDay, config,
      });
      if (!sd) { box.hidden = true; return; }
      const key = `S|${sd.id}|${sd.name}|${sd.color}|${sd.kills}|${sd.bars.map((b) => b.pct).join(',')}|${sd.goalLabel}|${sd.thought}|${sd.gear.join(',')}|${sd.bonds.map((x) => `${x.name}${x.trust}`).join(',')}`;
      box.hidden = false; lastMode = 'single';
      if (!force && key === lastKey) return;
      lastKey = key;
      box.className = 'corner-mon cm-single';
      box.style.setProperty('--c-col', sd.color);
      box.innerHTML = '';
      box.appendChild(hideBtn);

      const head = document.createElement('div'); head.className = 'cm-s-head';
      const nm = document.createElement('span'); nm.className = 'cm-s-name'; nm.textContent = sd.name.toUpperCase();
      const tg = document.createElement('span'); tg.className = 'cm-s-tag'; tg.textContent = sd.modelBadge;
      const kl = document.createElement('span'); kl.className = 'cm-s-kills'; kl.textContent = `💀 ${sd.kills}`;
      head.append(nm, tg, kl);

      const bars = document.createElement('div'); bars.className = 'cm-bars';
      for (const br of sd.bars) {
        const r = document.createElement('div'); r.className = 'cm-bar-row';
        const lb = document.createElement('span'); lb.textContent = br.label;
        const tr = document.createElement('div'); tr.className = 'cm-hp-bg';
        const fl = document.createElement('div'); fl.className = 'cm-hp-fill'; fl.style.width = `${br.pct}%`; fl.style.backgroundColor = br.color;
        tr.appendChild(fl);
        const vl = document.createElement('span'); vl.className = 'cm-bar-val'; vl.textContent = `${br.pct}%`;
        r.append(lb, tr, vl); bars.appendChild(r);
      }

      const gl = document.createElement('div'); gl.className = 'cm-goal'; gl.textContent = `🎯 ${sd.goalLabel}`;
      box.append(head, bars, gl);
      if (sd.thought) { const th = document.createElement('div'); th.className = 'cm-thought'; th.textContent = `"${sd.thought}"`; box.appendChild(th); }

      const ft = document.createElement('div'); ft.className = 'cm-foot';
      const gr = document.createElement('span'); gr.textContent = sd.gear.join('  ');
      ft.appendChild(gr);
      if (sd.bonds.length) {
        const bd = document.createElement('span'); bd.className = 'cm-bonds';
        bd.textContent = sd.bonds.map((x) => `${x.icon}${x.name} ${x.trust > 0 ? `+${x.trust}` : x.trust}`).join(' · ');
        ft.appendChild(bd);
      }
      box.appendChild(ft);
      return;
    }

    // Overview / Free Cam -> Team Cast Monitor
    const rows = buildCastStripRows({ bots, botLog: botManager.botLog, config });
    const key = `T|${rows.map((r) => `${r.id}|${r.name}|${r.color}|${r.hpPct}|${r.weaponIcon}|${r.kills}|${r.critIcons}|${r.status}`).join(';')}`;
    box.hidden = false; lastMode = 'team';
    if (!force && key === lastKey) return;
    lastKey = key;
    box.className = 'corner-mon';
    box.innerHTML = '';

    for (const r of rows) {
      const row = document.createElement('div');
      row.className = `cm-team-row${r.status === 'dead' ? ' is-dead' : ''}`;
      row.style.setProperty('--c-col', r.color);
      row.title = `Follow ${r.name}`;
      row.addEventListener('click', () => { if (typeof onSelectBot === 'function') onSelectBot(r.id); });

      const info = document.createElement('div'); info.className = 'cm-team-info';
      const nm = document.createElement('div'); nm.className = 'cm-team-name'; nm.textContent = r.name.toUpperCase();
      const bg = document.createElement('div'); bg.className = 'cm-hp-bg';
      const fl = document.createElement('div'); fl.className = 'cm-hp-fill';
      fl.style.width = `${r.hpPct}%`;
      fl.style.background = r.hpPct <= 30 ? '#fc8181' : (r.hpPct <= 60 ? '#f6e05e' : '#68d391');
      bg.appendChild(fl); info.append(nm, bg);

      const meta = document.createElement('span'); meta.className = 'cm-team-meta';
      meta.textContent = r.status === 'alive' ? `${r.weaponIcon} ${r.kills}${r.critIcons ? ` ${r.critIcons}` : ''}` : r.statusTag;
      row.append(info, meta);
      box.appendChild(row);
    }
    box.appendChild(hideBtn);
  }

  return { element: box, update, getMode: () => lastMode, dispose: () => box.remove() };
}
