// === FREE_SHOUTS ===
// Zero-AI template shouts with per-bot per-kind cooldown (default 30 game min) and
// 1-bubble-at-a-time per bot limit. Logged into CHAT with kind="shout".
// Zero Three.js, zero DOM, zero window.

import { resolveSocialConfig } from './memoryBook.js';

export const SHOUT_TEMPLATES = Object.freeze({
  zombie_near_base: [
    'Zombie near the house!',
    'Heads up, dead one by base!',
    'Got a walker right outside base!',
    'Movement by the fence—watch out!',
  ],
  found_weapon: [
    'Found a weapon—much better!',
    'Got myself some firepower!',
    'Armed up now!',
    'Score—found a solid weapon!',
  ],
  crit_hunger: [
    'Stomach is empty, need food soon.',
    'Getting really hungry out here.',
    'Need to find something to eat.',
    'Running low on food.',
  ],
  crit_thirst: [
    'Mouth is dry, need water.',
    'Really need a drink soon.',
    'Running dry—looking for water.',
    'Thirst is catching up with me.',
  ],
  bitten: [
    'Argh! It got me!',
    'I am bitten—need help!',
    'Damn it, took a bite!',
    'Hit! Bleeding here!',
  ],
  killed_zombie: [
    'One less walker!',
    'Got it! Stay down!',
    'Zombie down!',
    'Took that one out!',
  ],
  infected: [
    'I am infected—need antibiotics fast!',
    'The bite is turning bad—anyone got antibiotics?',
    'Fever is setting in, I need antibiotics!',
  ],
  cured: [
    'Antibiotics worked—fever is breaking!',
    'I am cured! Thought I was done for!',
  ],
  wave_starting: [
    'Here they come—wave incoming!',
    'More walkers heading in!',
    'Night wave starting, stay sharp!',
    'Heads up, more dead ones outside!',
  ],
});

// === CREATE_SHOUT_SYSTEM ===
export function createShoutSystem(config = null) {
  const cfg = resolveSocialConfig(config);
  const cooldowns = new Map(); // "botId|kind" -> lastGameSec
  const activeBubbleUntil = new Map(); // botId -> gameTimeSec (keeps 1 shout bubble per bot)
  const prevState = new Map(); // botId -> { critH, critT, armed }
  let lastBaseShoutSec = -Infinity;

  function tryShout(botId, kind, { gameTimeSec = 0, timeInfo = null, rng = null, onChatLine = null, onBubble = null } = {}) {
    const variants = SHOUT_TEMPLATES[kind];
    if (!botId || !variants || !variants.length) return null;
    const nowSec = Math.max(0, Number(gameTimeSec) || 0);
    const cdKey = `${botId}|${kind}`;
    const minCd = kind === 'zombie_near_base' ? Math.max(cfg.shoutCooldownGameSec, 7200) : cfg.shoutCooldownGameSec;
    if (kind === 'zombie_near_base' && Number.isFinite(lastBaseShoutSec) && (nowSec - lastBaseShoutSec) < 7200) return null;
    const lastSec = cooldowns.get(cdKey);
    if (Number.isFinite(lastSec) && (nowSec - lastSec) < minCd) return null;
    const busyUntil = activeBubbleUntil.get(botId);
    if (Number.isFinite(busyUntil) && nowSec < busyUntil) return null;

    cooldowns.set(cdKey, nowSec); if (kind === 'zombie_near_base') lastBaseShoutSec = nowSec;
    activeBubbleUntil.set(botId, nowSec + 120); // 2 game min bubble guard per bot
    const idx = rng && typeof rng.int === 'function' ? rng.int(0, variants.length - 1) : (Math.floor(nowSec) % variants.length);
    const text = variants[idx];
    const rec = { kind: 'shout', shoutKind: kind, speaker: String(botId), listener: 'all', text, gameTimeSec: nowSec, timeInfo };
    if (typeof onChatLine === 'function') onChatLine(rec);
    if (typeof onBubble === 'function') onBubble({ botId: String(botId), text, kind: 'shout', durationSec: cfg.bubbleRealSec });
    return rec;
  }

  function pollBotShouts(bots = [], { gameTimeSec = 0, timeInfo = null, rng = null, hasUsableWeaponFn = null, homePos = null, zombies = [], onChatLine = null, onBubble = null } = {}) {
    const critAt = Number(config?.needs?.criticalAt ?? 10);
    const out = [];
    for (const b of bots) {
      if (!b || b.dead || b.escaped) continue;
      const st = prevState.get(b.id) || { critH: false, critT: false, armed: Boolean(hasUsableWeaponFn?.(b)) };
      const nowCritH = b.hunger <= critAt;
      const nowCritT = b.thirst <= critAt;
      const nowArmed = Boolean(hasUsableWeaponFn?.(b));
      if (nowCritH && !st.critH) {
        const s = tryShout(b.id, 'crit_hunger', { gameTimeSec, timeInfo, rng, onChatLine, onBubble });
        if (s) out.push(s);
      } else if (nowCritT && !st.critT) {
        const s = tryShout(b.id, 'crit_thirst', { gameTimeSec, timeInfo, rng, onChatLine, onBubble });
        if (s) out.push(s);
      } else if (nowArmed && !st.armed) {
        const s = tryShout(b.id, 'found_weapon', { gameTimeSec, timeInfo, rng, onChatLine, onBubble });
        if (s) out.push(s);
      } else if (homePos && Array.isArray(zombies) && zombies.length) {
        const nearBaseZ = zombies.find((z) => z && !z.dead && Math.hypot(z.x - homePos.x, z.z - homePos.z) <= 14 && b.memory?.knows(z.id));
        if (nearBaseZ) {
          const s = tryShout(b.id, 'zombie_near_base', { gameTimeSec, timeInfo, rng, onChatLine, onBubble });
          if (s) out.push(s);
        }
      }
      prevState.set(b.id, { critH: nowCritH, critT: nowCritT, armed: nowArmed });
    }
    return out;
  }

  function serialize() {
    return { cooldowns: Object.fromEntries(cooldowns.entries()), lastBaseShoutSec: Number.isFinite(lastBaseShoutSec) ? lastBaseShoutSec : null };
  }

  function restore(data) {
    cooldowns.clear();
    activeBubbleUntil.clear();
    prevState.clear();
    lastBaseShoutSec = Number.isFinite(data?.lastBaseShoutSec) ? Number(data.lastBaseShoutSec) : -Infinity;
    if (data?.cooldowns && typeof data.cooldowns === 'object') {
      for (const [k, v] of Object.entries(data.cooldowns)) if (Number.isFinite(v)) cooldowns.set(k, Number(v));
    }
  }

  return { tryShout, pollBotShouts, serialize, restore };
}

