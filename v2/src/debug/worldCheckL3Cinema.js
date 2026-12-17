// === WORLD_CHECK_L3_CINEMA ===
// Pure Layer 3.19.4 light startup checks (WC-L3-116..120), seed 1337, node-runnable.
// Tests critical head icons, Story slow-mo controller, Rivalries/Trust data + redaction,
// End-Screen Superlatives awards, and headless-safe procedural SFX engine.

import { computeCriticalBadgeIcons, createSlowMoController } from '../ui/castStrip.js';
import { buildRivalryData } from '../ui/rivalryModal.js';
import { buildEndScreenData, formatEndLogBlock } from '../ui/endScreen.js';
import { createSfxEngine } from '../audio/sfx.js';
import { createBotBody } from '../bots/botBody.js';
import { makeL3Sandbox, makeFakeKey, makeFakeGroqKey } from './worldCheckL3Step2Heavy.js';

const KEY_RE = new RegExp('(?:s' + 'k-[A-Za-z0-9_-]{8,}|gs' + 'k_[A-Za-z0-9_-]{8,}|AI' + 'za[A-Za-z0-9_-]{16,})', 'i');

export function checkL3CriticalHeadIcons(options = {}) {
  const b = createBotBody({ id: 'bot1', name: 'Claude', config: options.config });
  b.hp = 100; b.hunger = 90; b.thirst = 90; b.fear = 0; b.running = false;
  const calmEmpty = computeCriticalBadgeIcons(b, options.config) === '';

  b.thirst = 8; b.hp = 28; b.running = true;
  const critIcons = computeCriticalBadgeIcons(b, options.config);
  const critOk = critIcons.includes('💧') && critIcons.includes('🩸') && !critIcons.includes('🍖');

  b.dead = true;
  const deadEmpty = computeCriticalBadgeIcons(b, options.config) === '';
  const pass = calmEmpty && critOk && deadEmpty;
  return { pass, details: pass ? `healthy="", critical="${critIcons}", dead=""` : `calm=${calmEmpty} crit="${critIcons}" dead=${deadEmpty}` };
}

export function checkL3SlowMoController(options = {}) {
  const sm = createSlowMoController(options.config);
  const noTriggerOutsideStory = !sm.trigger(false) && sm.getScale() === 1.0;
  const triggered = sm.trigger(true, 1.0) && sm.getScale() < 0.5 && sm.isActive();
  let cur = sm.getScale();
  for (let i = 0; i < 12; i += 1) cur = sm.step(0.1, true);
  const stillRecoveringOrDone = cur > 0.35;
  for (let i = 0; i < 12; i += 1) cur = sm.step(0.1, true);
  const recovered = Math.abs(cur - 1.0) < 0.01 && !sm.isActive();
  sm.setEnabled(false);
  const disabledBlocks = !sm.trigger(true) && sm.getScale() === 1.0;
  const pass = noTriggerOutsideStory && triggered && stillRecoveringOrDone && recovered && disabledBlocks;
  return { pass, details: pass ? '0.35x triggered in Story Mode, recovered smoothly to 1.0x, blocked when disabled/Free' : `out=${noTriggerOutsideStory} trig=${triggered} rec=${recovered} dis=${disabledBlocks}` };
}

export function checkL3RivalryData(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { bots } = sb;
  const list = bots.spawn();
  list[0].name = 'Claude'; list[1].name = 'Gemini'; list[2].name = 'Grok';
  const fk = makeFakeKey('118');
  const { memoryBook, promises } = bots.getSocialSystem().getSubsystems();
  memoryBook.recordEvent('bot1', 'bot2', { kind: 'saved', day: 5, gameTimeSec: 1000, big: true, fact: 'saved your life D5' });
  memoryBook.recordEvent('bot1', 'bot3', { kind: 'abandoned', day: 6, gameTimeSec: 2000, big: true, fact: `ran away ${fk}` });
  promises.addPromise({ fromId: 'bot2', toId: 'bot1', projectId: 'secureHome', text: 'fortify base', nowSec: 2100, day: 6 });

  const data = buildRivalryData({ bots: list, memoryBook, promises, currentDay: 6, apiKeys: fk });
  const hasAlly = data.edges.some((e) => e.fromName === 'Claude' && e.toName === 'Gemini' && e.trust >= 25 && e.icon === '❤️');
  const hasRival = data.edges.some((e) => e.fromName === 'Claude' && e.toName === 'Grok' && e.trust <= -25 && e.icon === '💢');
  const hasProm = data.openPromises.length === 1 && data.openPromises[0].fromName === 'Gemini';
  const raw = JSON.stringify(data);
  const noKeys = !raw.includes(fk) && !KEY_RE.test(raw);
  const pass = hasAlly && hasRival && hasProm && noKeys;
  return { pass, details: pass ? 'Claude❤️Gemini (+25), Claude💢Grok (-30), 1 open promise, 0 keys' : `ally=${hasAlly} riv=${hasRival} prom=${hasProm} noKeys=${noKeys}` };
}

export function checkL3EndScreenSuperlatives(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, clock } = sb;
  const list = bots.spawn();
  list[0].name = 'Claude'; list[1].name = 'Gemini'; list[2].name = 'Grok'; list[3].name = 'DeepSeek';
  list[0].escaped = true; list[0].escapedDay = 30; list[0].escapedAtStamp = 'D30 06:20';
  list[1].dead = true; list[1].deathDay = 15; list[2].dead = true; list[2].deathDay = 22; list[3].dead = true; list[3].deathDay = 10;

  bots.botLog.record({ day: 5, hour: 12, minute: 0 }, 'bot3', 'kill', 'z1 pistol', { ok: true, reason: 'killed' });
  bots.botLog.record({ day: 6, hour: 12, minute: 0 }, 'bot3', 'kill', 'z2 pistol', { ok: true, reason: 'killed' });
  bots.botLog.record({ day: 7, hour: 12, minute: 0 }, 'bot4', 'flee', 'z3', { ok: true, reason: 'flee' });
  bots.botLog.record({ day: 8, hour: 12, minute: 0 }, 'bot4', 'flee', 'z4', { ok: true, reason: 'flee' });
  const { memoryBook } = bots.getSocialSystem().getSubsystems();
  memoryBook.recordEvent('bot1', 'bot2', { kind: 'saved', day: 8, gameTimeSec: 1000, big: true, fact: 'saved life' });
  memoryBook.recordEvent('bot1', 'bot3', { kind: 'abandoned', day: 9, gameTimeSec: 2000, big: true, fact: 'ran away' });

  const fk = makeFakeGroqKey();
  clock.setTime({ day: 30, hour: 8, minute: 0 });
  const data = buildEndScreenData({ bots: list, world, botManager: bots, zombieManager: zombies, clock, endReason: 'helicopter_departed', apiKeys: fk });
  const logTxt = formatEndLogBlock(data, fk);
  const titles = new Map((data.superlatives || []).map((a) => [a.title, a.winner]));
  const ok = titles.get('Sole Survivor') === 'Claude' && titles.get('Zombie Slayer') === 'Grok' &&
    titles.get('Lifesaver') === 'Gemini' && titles.get('Coldest Betrayer') === 'Grok' &&
    titles.get('Cardio King') === 'DeepSeek' && logTxt.includes('[end] award Sole Survivor: Claude') && !KEY_RE.test(logTxt);
  return { pass: ok, details: ok ? 'Sole Survivor(Claude), Slayer(Grok), Lifesaver(Gemini), Betrayer(Grok), Cardio(DeepSeek) OK' : `awards=${JSON.stringify([...titles])}` };
}

export function checkL3SfxEngineHeadless(options = {}) {
  const sfx = createSfxEngine(options.config);
  const initUnmuted = sfx.isMuted() === false;
  sfx.play('gunshot', { weapon: 'pistol' });
  sfx.play('horde');
  const mutedNow = sfx.toggleMute() === true && sfx.isMuted() === true;
  const trackNullSafe = sfx.getAudioTrack() === null;
  sfx.dispose();
  const pass = initUnmuted && mutedNow && trackNullSafe;
  return { pass, details: pass ? 'SFX engine safe no-op in headless, mute toggle & null audioTrack clean' : `init=${initUnmuted} mute=${mutedNow} trk=${trackNullSafe}` };
}

export function runL3CinemaChecks(results, runCheck, options) {
  results.push(runCheck('WC-L3-116', 'L3: critical head status icons show only when parched/starving/low-HP/fleeing', () => checkL3CriticalHeadIcons(options)));
  results.push(runCheck('WC-L3-117', 'L3: Story Mode slow-mo triggers 0.35x, recovers to 1.0x & respects toggle', () => checkL3SlowMoController(options)));
  results.push(runCheck('WC-L3-118', 'L3: Rivalries & Trust Web data builds pairwise bonds/rivalries/promises with 0 keys', () => checkL3RivalryData(options)));
  results.push(runCheck('WC-L3-119', 'L3: End Screen awards Sole Survivor, Slayer, Betrayer, Lifesaver & Cardio King', () => checkL3EndScreenSuperlatives(options)));
  results.push(runCheck('WC-L3-120', 'L3: procedural Web Audio SFX engine is headless-safe with clean mute toggle', () => checkL3SfxEngineHeadless(options)));
}
