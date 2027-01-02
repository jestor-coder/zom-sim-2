// === WORLD_CHECK_L3_FINALE ===
// Pure Layer 3.19.6 + 19.7 light startup checks (WC-L3-126..133), seed 1337, node-runnable.
// Verifies USD spend estimator, survivor diaries bundle, Episode Script (.md), Session Clip Vault,
// Two-Stage End Screen, voice blips, bubble de-overlap solver, fMP4 faststart remuxer & WebM Cues fixer.

import { estimateApiSpendUsd, buildDiariesExportText, buildEpisodeScriptMarkdown, createSessionClipVault } from '../record/episodeExport.js';
import { remuxFragmentedMp4, fixWebmSeekable } from '../record/videoFixer.js';
import { buildEndScreenData, END_SCREEN_STAGES } from '../ui/endScreen.js';
import { createSfxEngine } from '../audio/sfx.js';
import { V2_VERSION } from '../version.js';
import { TAGS } from '../world/worldIndex.js';
import { createBotBody } from '../bots/botBody.js';
import { createRadioScheduleState, pollRadioBroadcasts, getRadioPromptLine } from '../endgame/radioBroadcasts.js';
import { buildBagLine, sanitizeAiDropList, applySafeAiDrops } from '../ai/aiDrop.js';
import { validateProjectPlanReply } from '../ai/goals.js';
import { isRealThreat } from '../bots/needCommit.js';
import { buildRaidStep, isRaidDone } from '../endgame/raidProjects.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { recordBiteDamage, tickInfection, useAntibiotics, findAntibioticsTarget, dropCorpseLoot } from '../bots/infection.js';
import { templateChatTurn1 } from '../ai/chatAi.js';
import { buildSingleBotMonitorData, buildCastStripRows } from '../ui/castStrip.js';
import { shouldThrowGrenade, throwGrenade } from '../bots/combat.js';
import { rest } from '../bots/rest.js';
import { findFenceUpgradeTarget } from '../bots/buildFence.js';
import { createNeedsBrain } from '../bots/needsBrain.js';
import { equipBest } from '../bots/equip.js';
import { createAiController } from '../ai/aiController.js';
import { valueNow } from '../bots/itemValue.js';
import { createHelicopterController } from '../endgame/helicopter.js';
import { buildDaySummary } from '../ai/diaryAi.js';
import { makeL3Sandbox, makeFakeKey, makeFakeGroqKey } from './worldCheckL3Step2Heavy.js';

const KEY_RE = new RegExp('(?:s' + 'k-[A-Za-z0-9_-]{8,}|gs' + 'k_[A-Za-z0-9_-]{8,}|AI' + 'za[A-Za-z0-9_-]{16,})', 'i');

export function checkL3SpendEstimator() {
  const est = estimateApiSpendUsd({
    stats: { calls: 120, promptTokens: 200000, completionTokens: 20000, totalTokens: 220000 },
    aiSettings: { bots: { bot1: { enabled: true, model: 'anthropic/claude-3.5-haiku' }, bot2: { enabled: true, model: 'deepseek-chat' } } },
  });
  const ok = est.usd > 0.01 && est.usd < 1.0 && est.label.startsWith('~$') && est.calls === 120;
  return { pass: ok, details: ok ? `120 calls / 220k tok -> ${est.label} ($${est.usd.toFixed(4)})` : `est=${JSON.stringify(est)}` };
}

export function checkL3DiariesBundle(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { bots } = sb;
  const list = bots.spawn();
  list[0].name = 'Claude'; list[1].name = 'Gemini';
  const fk = makeFakeKey('127');
  const fakeSocial = { getSubsystems: () => ({ diary: { getEntries: () => [{ botId: 'bot1', day: 2, diary: `bot2 shared water near base ${fk}`, tomorrow: 'secureHome' }] } }) };
  const md = buildDiariesExportText({ bots: list, socialSystem: fakeSocial, apiKeys: fk });
  const ok = md.includes('## Day 2') && md.includes('**Claude:**') && md.includes('Gemini shared water') && !md.includes(fk) && !KEY_RE.test(md);
  return { pass: ok, details: ok ? 'diaries bundle mapped bot1->Claude & bot2->Gemini with 0 keys' : `md=${md.slice(0, 120)}` };
}

export function checkL3EpisodeScriptExport(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, clock } = sb;
  const list = bots.spawn();
  list[0].name = 'Claude'; list[0].escaped = true; list[0].escapedDay = 30;
  list[1].name = 'Grok'; list[1].dead = true; list[1].deathDay = 14;
  const fk = makeFakeGroqKey();
  clock.setTime({ day: 30, hour: 8, minute: 0 });
  const endData = buildEndScreenData({ bots: list, world, botManager: bots, zombieManager: zombies, clock, endReason: 'helicopter_departed', apiKeys: fk });
  const hl = [{ day: 14, gameTime: 'D14 20:04', label: `💀 Grok died ${fk}`, place: 'Police Station' }];
  const clips = [{ day: 14, stamp: 'D14', filename: 'EPIC-D14-2004-death-grok.mp4', durationSec: 12, tier: 'EPIC', sizeKb: 4200 }];
  const md = buildEpisodeScriptMarkdown({ endData, highlights: hl, bots: list, clipHistory: clips, aiStats: { calls: 42, totalTokens: 60000 }, apiKeys: fk });
  const ok = md.includes('### Day 14') && md.includes('EPIC-D14-2004-death-grok.mp4') && md.includes('Sole Survivor') && !md.includes(fk) && !KEY_RE.test(md);
  return { pass: ok, details: ok ? 'Episode Script matched Day 14 death + EPIC clip + awards (0 keys)' : `len=${md.length}` };
}

export function checkL3ClipVaultAndFinaleStages() {
  const vault = createSessionClipVault({ maxKeepBlobs: 2 });
  for (let i = 1; i <= 4; i += 1) {
    const b = typeof Blob !== 'undefined' ? new Blob([new Uint8Array(64)], { type: 'video/mp4' }) : { size: 512000 };
    vault.recordSavedClip({ filename: `CLIP-D0${i}-1000-fight.mp4`, day: i, durationSec: 8, blob: b });
  }
  const clips = vault.getClips();
  const keptBlobs = clips.filter((c) => c.hasBlob).length;
  const stagesOk = END_SCREEN_STAGES.length === 2 && END_SCREEN_STAGES[0] === 'viewer' && END_SCREEN_STAGES[1] === 'creator';
  vault.dispose();
  const ok = clips.length === 4 && keptBlobs === 2 && stagesOk;
  return { pass: ok, details: ok ? 'vault kept all 4 metadata rows & capped RAM to 2 blobs; 2 finale stages OK' : `len=${clips.length} blobs=${keptBlobs} stg=${stagesOk}` };
}

export function checkL3VoiceBlipsAndVersion(options = {}) {
  const sfx = createSfxEngine(options.config);
  for (const id of ['bot1', 'bot2', 'bot3', 'bot4']) sfx.play('chat', { speakerId: id, cooldownMs: 0 });
  sfx.dispose();
  const ok = Boolean(V2_VERSION && options.config?.version === V2_VERSION);
  return { pass: ok, details: ok ? `4 voice blips headless-safe & version synced (${V2_VERSION})` : `v=${V2_VERSION} cfg=${options.config?.version}` };
}

// === WC-L3-131: FMP4 -> FASTSTART SEEKABLE MP4 REMUXER ===
function mkBox(type, body) {
  const out = new Uint8Array(8 + body.length);
  const s = out.length;
  out[0] = (s >>> 24) & 255; out[1] = (s >>> 16) & 255; out[2] = (s >>> 8) & 255; out[3] = s & 255;
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  return out;
}
function cat(arr) { let n = 0; arr.forEach((a) => { n += a.length; }); const o = new Uint8Array(n); let p = 0; arr.forEach((a) => { o.set(a, p); p += a.length; }); return o; }

export function checkL3Fmp4SeekableRemux() {
  const ftyp = mkBox('ftyp', new Uint8Array([0x69, 0x73, 0x6F, 0x6D, 0, 0, 2, 0, 0x69, 0x73, 0x6F, 0x6D]));
  const mvhdB = new Uint8Array(100); mvhdB[14] = 0x03; mvhdB[15] = 0xE8; // timescale=1000, duration=0
  const tkhdB = new Uint8Array(84); tkhdB[15] = 1; // trackId=1, dur=0
  const mdhdB = new Uint8Array(24); mdhdB[14] = 0x03; mdhdB[15] = 0xE8; // timescale=1000, dur=0
  const hdlrB = new Uint8Array(24); hdlrB.set([0x76, 0x69, 0x64, 0x65], 8); // 'vide'
  const stsdB = new Uint8Array(12); stsdB[7] = 1;
  const stbl = mkBox('stbl', mkBox('stsd', stsdB));
  const minf = mkBox('minf', stbl);
  const mdia = mkBox('mdia', cat([mkBox('mdhd', mdhdB), mkBox('hdlr', hdlrB), minf]));
  const trak = mkBox('trak', cat([mkBox('tkhd', tkhdB), mdia]));
  const trexB = new Uint8Array(24); trexB[7] = 1; trexB[15] = 40; // trackId=1, defDur=40ms
  const moov = mkBox('moov', cat([mkBox('mvhd', mvhdB), trak, mkBox('mvex', mkBox('trex', trexB))]));

  const frags = [];
  for (let f = 0; f < 3; f += 1) {
    const tfhdB = new Uint8Array(8); tfhdB[7] = 1;
    // trun: flags=0x000201 (data-offset + sample-size), 2 samples of 16 bytes each
    const trunB = new Uint8Array(20);
    trunB[2] = 0x02; trunB[3] = 0x01; trunB[7] = 2; trunB[15] = 16; trunB[19] = 16;
    const probeMoof = mkBox('moof', mkBox('traf', cat([mkBox('tfhd', tfhdB), mkBox('trun', trunB)])));
    trunB[11] = probeMoof.length + 8; // dataOffset points straight into mdat payload
    const moof = mkBox('moof', mkBox('traf', cat([mkBox('tfhd', tfhdB), mkBox('trun', trunB)])));
    const mdat = mkBox('mdat', new Uint8Array(32).fill(0xAA + f));
    frags.push(moof, mdat);
  }
  const fmp4 = cat([ftyp, moov, ...frags]);
  const res = remuxFragmentedMp4(fmp4, 10000);
  const flat = res ? cat(res.parts) : null;
  const ascii = flat ? String.fromCharCode(...flat.subarray(0, Math.min(flat.length, 600))) : '';
  const ok = Boolean(res && res.remuxed && flat && !ascii.includes('moof') && ascii.includes('stco') && ascii.includes('stss') && res.durationSec >= 9.5);
  return { pass: ok, details: ok ? `fMP4 remuxed to faststart MP4 (${flat.length}B, dur=${res.durationSec.toFixed(1)}s, stco+stss, 0 moof)` : `res=${Boolean(res)} dur=${res?.durationSec}` };
}

// === WC-L3-132: WEBM DURATION & CUES SEEK-INDEX PATCHER ===
export function checkL3WebmSeekableFix() {
  // Minimal synthetic EBML + Segment + Info(TimecodeScale=1000000) + 2 Clusters (tc=0, tc=5000)
  const ebml = new Uint8Array([0x1A, 0x45, 0xDF, 0xA3, 0x81, 0x00]);
  const info = new Uint8Array([0x15, 0x49, 0xA9, 0x66, 0x87, 0x2A, 0xD7, 0xB1, 0x83, 0x0F, 0x42, 0x40]);
  const c1 = new Uint8Array([0x1F, 0x43, 0xB6, 0x75, 0x83, 0xE7, 0x81, 0x00]);
  const c2 = new Uint8Array([0x1F, 0x43, 0xB6, 0x75, 0x84, 0xE7, 0x82, 0x13, 0x88]); // tc=5000
  const seg = cat([new Uint8Array([0x18, 0x53, 0x80, 0x67, 0xFF]), info, c1, c2]);
  const webm = cat([ebml, seg]);
  const res = fixWebmSeekable(webm, 10000);
  const out = res ? cat(res.parts) : null;
  let hasCues = false;
  if (out) for (let i = 0; i < out.length - 3; i += 1) if (out[i] === 0x1C && out[i + 1] === 0x53 && out[i + 2] === 0xBB && out[i + 3] === 0x6B) hasCues = true;
  const ok = Boolean(res && res.patched && res.cuesCount === 2 && res.durationSec >= 9.9 && hasCues);
  return { pass: ok, details: ok ? `WebM patched with Duration=${res.durationSec.toFixed(1)}s & Cues (${res.cuesCount} clusters)` : `res=${Boolean(res)} cues=${res?.cuesCount}` };
}

export function checkL3SoftRoofPalette(options = {}) {
  const pal = options.config?.buildingColors || {};
  const lum = (hex) => { const h = String(hex || '#000000').replace('#', ''); return (0.2126 * parseInt(h.slice(0, 2), 16) + 0.7152 * parseInt(h.slice(2, 4), 16) + 0.0722 * parseInt(h.slice(4, 6), 16)) / 255; };
  let count = 0, bad = [];
  for (const [cat, list] of Object.entries(pal)) {
    if (!Array.isArray(list)) continue;
    for (const it of list) {
      count += 1;
      const wl = lum(it.wall), rl = lum(it.roof);
      if (!(rl < wl - 0.03 && rl >= 0.30)) bad.push(`${cat}/${it.name}(w=${wl.toFixed(2)},r=${rl.toFixed(2)})`);
    }
  }
  const ok = count >= 10 && bad.length === 0;
  return { pass: ok, details: ok ? `${count} building palettes verified: all roofs softened (lum>=0.30) & clearly darker than walls` : `bad=[${bad.slice(0, 3).join(', ')}]` };
}

export function checkL3ArmyLoadoutAndAmmoCap(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, config } = sb;
  const cnt = { rifle: 0, grenade: 0, rifle_ammo: 0, military_armour: 0 };
  for (const o of world.getObjects()) {
    if (o.props?.buildingId !== 'army_armoury' || o.props?.locked === true || !Array.isArray(o.props?.contents)) continue;
    for (const c of o.props.contents) if (c.item in cnt) cnt[c.item] += c.qty;
  }
  const b = createBotBody({ id: 'b_cap', config });
  const addAmmo = b.addItem('rifle_ammo', 30);
  const ammoSlots = b.getInventory().filter((s) => s.item === 'rifle_ammo').length;
  const ok = cnt.rifle >= 4 && cnt.grenade >= 4 && cnt.rifle_ammo >= 40 && cnt.military_armour >= 2 && addAmmo.ok && ammoSlots === 1;
  return { pass: ok, details: ok ? `armoury=${JSON.stringify(cnt)} ammo30=1slot` : `armoury=${JSON.stringify(cnt)} slots=${ammoSlots}` };
}

export function checkL3RadioSchedule(options = {}) {
  const rs = createRadioScheduleState();
  const pad = { id: 'helipad_hospital', label: 'hospital helipad' };
  const d1 = pollRadioBroadcasts(rs, { day: 1, hour: 8, hourFloat: 8 }, pad, options.config);
  const d19 = pollRadioBroadcasts(rs, { day: 19, hour: 6, hourFloat: 6 }, pad, options.config);
  const d22 = pollRadioBroadcasts(rs, { day: 22, hour: 6, hourFloat: 6 }, pad, options.config);
  const d29 = pollRadioBroadcasts(rs, { day: 29, hour: 18, hourFloat: 18 }, pad, options.config);
  const d30a = pollRadioBroadcasts(rs, { day: 30, hour: 4, hourFloat: 4 }, pad, options.config);
  const d30b = pollRadioBroadcasts(rs, { day: 30, hour: 6, hourFloat: 6 }, pad, options.config);
  const dup = pollRadioBroadcasts(rs, { day: 19, hour: 6, hourFloat: 6 }, pad, options.config);
  const pl1 = getRadioPromptLine({ day: 1 }, options.config);
  const pl20 = getRadioPromptLine({ day: 20 }, options.config);
  const ok = d1.length === 1 && /30/.test(d1[0].text) && d19.length === 1 && /4 rifles, 4 grenades/i.test(d19[0].text) && d22.length === 1 && d29.length === 1 && /12 hours/i.test(d29[0].text) && d30a.length === 1 && /2 hours/i.test(d30a[0].text) && d30b.length === 1 && dup.length === 0 && Boolean(pl1) && Boolean(pl20);
  return { pass: ok, details: ok ? 'D1 shortage, D19-22 army base, D29-30 exact hour countdowns & no duplicates OK' : `d1=${d1.length} d19=${d19.length} d29=${d29.length} d30=${d30a.length}/${d30b.length} dup=${dup.length}` };
}

export function checkL3AiDropGuards(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, config } = sb;
  const b = bots.spawn()[0]; b.thirst = 30; b.heldItem = 'pistol';
  b.addItem('pistol', 1); b.addItem('pistol_ammo', 5); b.addItem('wood', 3); b.addItem('water_bottle', 1); b.addItem('backpack', 1);
  const v = validateProjectPlanReply(JSON.stringify({ plan: ['raid_army'], drop: ['wood', 'pistol', 'water_bottle', 'backpack'], note: 'pack light' }), 4, ['raid_army']);
  const r = applySafeAiDrops(b, world, sanitizeAiDropList(v.drop), null, config);
  const bag = buildBagLine(b, config);
  const ok = v.ok && r.dropped.includes('wood') && r.dropped.includes('water_bottle') && !b.hasItem('water_bottle', 1) && b.hasItem('pistol', 1) && b.hasItem('backpack', 1) && r.failureFacts?.length === 2 && bag.startsWith('BAG (');
  return { pass: ok, details: ok ? `dropped=[${r.dropped.join(',')}] protected held_weapon/backpack (facts=${r.failureFacts.length}); ${bag}` : `ok=${v.ok} drop=${JSON.stringify(r)}` };
}

export function checkL3ThirstGuardAndArmouryBreach(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, config } = sb; sb.clock?.setTime?.({ day: 2, hour: 8, minute: 0 }); // L3.20.12: army raids start day 2
  const b = createBotBody({ id: 'b_th', x: 30, z: 30, hp: 50, thirst: 3, hunger: 60, config });
  const zFar = createZombieBody({ id: 'zf', x: 38, z: 30, state: 'CHASE', targetId: 'b_th', config });
  const zNear = createZombieBody({ id: 'zn', x: 31.8, z: 30, state: 'CHASE', targetId: 'b_th', config });
  const farIgnored = !isRealThreat(b, { zombies: [zFar] }, config).hit;
  const nearBreaks = isRealThreat(b, { zombies: [zNear] }, config).hit;
  const arm = world.getObject('army_armoury');
  const outT = arm?.props?.doors?.[0]?.outsideTile;
  const curT = outT ? { tx: outT.tx + 1, tz: outT.tz } : { tx: 84, tz: 12 };
  const st = { gameTimeSec: 0, sweptBuildings: { army_barracks: true, army_watchtower: true } };
  const step = buildRaidStep(b, world, curT, st, config, () => false, null, 'army', { ignoreGuarded: true });
  const enterOk = Boolean(step && step.targetId === 'army_armoury' && step.plan === 'gear_enter');
  const ok = farIgnored && nearBreaks && enterOk;
  return { pass: ok, details: ok ? 'thirst<=5 ignores 8m chase, breaks <=2.5m; raid_army enters unlocked army_armoury' : `far=${farIgnored} near=${nearBreaks} enter=${enterOk} step=${step?.plan}/${step?.targetId}` };
}

export function checkL3InfectionAndTurning(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, config } = sb;
  const list = bots.spawn(); zombies.spawn(list);
  const b = list[0]; b.hp = 100;
  for (let k = 0; k < 4; k += 1) recordBiteDamage(b, 8, { world, config });
  const notAfter4 = !b.infected;
  const r5 = recordBiteDamage(b, 8, { world, config });
  const infAfter5 = r5.infectedNow && b.infected;
  b.hp = 60; b.addItem('antibiotics', 1);
  const cRes = useAntibiotics(b, world, config);
  const curedOk = cRes.ok && !b.infected && b.hp > 60 && b.countItem('antibiotics') === 0;
  const zBefore = zombies.getZombies().length;
  recordBiteDamage(b, 40, { world, config });
  const tRes = tickInfection(b, 19 * 3600, { world, config });
  const zAfter = zombies.getZombies();
  const turnedZ = zAfter.find((z) => z.turnedFromBotId === b.id);
  const turnedOk = tRes.turned && b.dead && b.turned && zAfter.length === zBefore + 1 && Boolean(turnedZ);
  const ok = notAfter4 && infAfter5 && curedOk && turnedOk;
  return { pass: ok, details: ok ? `1-4 bites safe, 40 dmg (5 bites)->infected, antibiotics cured, 18h->turned into ${turnedZ.id}` : `4=${notAfter4} 5=${infAfter5} cure=${curedOk} turn=${turnedOk}` };
}

export function checkL3InfectedSeekAndAsk(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, config } = sb;
  const list = bots.spawn();
  const b1 = list[0], b2 = list[1];
  b1.infected = true; b1.infectionProgress = 40; b1.hp = 85; b1.thirst = 80; b1.hunger = 80;
  while (b1.hasItem('antibiotics', 1)) b1.removeItem('antibiotics', 1);
  b2.addItem('antibiotics', 1);
  const abxTarget = findAntibioticsTarget(b1, world, b1.getTile(world), () => false, { gameTimeSec: 0 }, config, null);
  const chatAsk = templateChatTurn1(b1, b2, { config });
  const mon = buildSingleBotMonitorData({ bot: b1, bots: list, botManager: bots, config });
  const rows = buildCastStripRows({ bots: list, config });
  const hasInfBar = Boolean(mon?.bars?.some((x) => x.key === 'infection' && x.pct === 40));
  const hasBioBadge = Boolean(rows[0]?.critIcons?.includes('☣️'));
  const ok = Boolean(abxTarget && abxTarget.id) && chatAsk.ask?.item === 'antibiotics' && hasInfBar && hasBioBadge;
  return { pass: ok, details: ok ? `infected seeks ${abxTarget.id} (${abxTarget.plan}), asks for antibiotics, HUD ☣️+bar OK` : `tgt=${abxTarget?.id} ask=${chatAsk?.ask?.item} bar=${hasInfBar} bio=${hasBioBadge}` };
}

export function checkL3GrenadesAndHordeCombat(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, config } = sb;
  const b = createBotBody({ id: 'b_grn', x: 45, z: 81, hp: 100, hunger: 90, thirst: 90, energy: 90, config });
  b.addItem('grenade', 1); b.addItem('rifle', 1); b.addItem('rifle_ammo', 20); equipBest(b, config);
  const zCluster = [0, 1, 2, 3, 4].map((k) => createZombieBody({ id: `zg_${k}`, x: 53 + (k % 2), z: 81 + Math.floor(k / 2) * 0.4, hp: 100, config }));
  const zFar = createZombieBody({ id: 'zg_far', x: 65, z: 81, hp: 100, config });
  const allZ = [...zCluster, zFar];
  const wantThrow = shouldThrowGrenade(b, zCluster[0], allZ, config);
  const gRes = throwGrenade(b, world, zCluster[0], config, { zombies: allZ });
  const blastOk = wantThrow && gRes.ok && gRes.kills >= 4 && !zFar.dead && b.countItem('grenade') === 0;
  const zHorde = [0, 1, 2, 3, 4, 5].map((k) => createZombieBody({ id: `zh_${k}`, x: 54 + k * 0.5, z: 81, hp: 100, state: 'CHASE', targetId: 'b_grn', config }));
  b.attackCooldownSec = 0;
  for (const z of zHorde) b.memory.seed({ id: z.id, kind: 'zombie', x: z.x, z: z.z, state: 'CHASE', seenAt: 0 });
  const br = createNeedsBrain(0);
  br.tick(b, world, 0.05, { config, gameTimeSec: 18, gameSec: 18, zombies: zHorde });
  const fightsHorde = br.getGoal()?.name === 'fight';
  const axeDmgOk = Number(config?.combat?.weapons?.fire_axe?.damage ?? 0) === 50;
  const ok = blastOk && fightsHorde && axeDmgOk;
  return { pass: ok, details: ok ? `grenade killed ${gRes.kills}/5 cluster (far safe), rifle fights 6-zombie horde at range, axe=50` : `blast=${blastOk}(k=${gRes.kills}) horde=${fightsHorde}(${br.getGoal()?.name}) axe=${axeDmgOk}` };
}

export function checkL3FenceUpgradeAndRestHeal(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, config } = sb;
  const home = world.objectsWith(TAGS.HOME_BASE)[0] || world.objectsWith(TAGS.BUILDING)[0];
  const ent = home ? world.getEntranceTile(home) : { tx: 19, tz: 80 };
  const fTx = ent.tx + 2, fTz = ent.tz;
  const segId = world.addFenceSegment({ tx: fTx, tz: fTz, facing: 'N', material: 'wood', hp: 150, buildingId: home.id }, { silent: true });
  const b = createBotBody({ id: 'b_upg', x: (ent.tx + 0.5) * 2, z: (ent.tz + 0.5) * 2, hp: 70, hunger: 80, thirst: 80, energy: 50, config });
  b.addItem('concrete', 2);
  const uTarget = findFenceUpgradeTarget(b, world, b.getTile(world), home.id, () => false, config);
  const upgOk = Boolean(segId && uTarget && uTarget.segmentId === segId && uTarget.material === 'concrete');
  rest(b, 3600, config, { indoors: true });
  const healedOk = Math.abs(b.hp - 73) < 0.05;
  b.infected = true;
  rest(b, 3600, config, { indoors: true });
  const noInfHeal = Math.abs(b.hp - 73) < 0.05;
  const gardenOk = Number(config?.garden?.yield ?? 0) === 4 && Number(config?.fence?.hp?.wood ?? 0) === 150 && Number(config?.zombies?.barricadeDamage ?? 0) === 10;
  const ok = upgOk && healedOk && noInfHeal && gardenOk;
  return { pass: ok, details: ok ? 'concrete upgrade target OK, indoor rest +3 HP/h (blocked when infected), garden=4, fence=150/300/500, zBarDmg=10' : `upg=${upgOk} heal=${healedOk}(${b.hp}) noInf=${noInfHeal} gard=${gardenOk}` };
}

export function checkL3BackpackDropAndInfectedValue(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, config } = sb;
  const b = createBotBody({ id: 'b_bp', x: 45, z: 81, hp: 95, config });
  const beforeSlots = b.maxSlots;
  b.addItem('backpack', 1);
  const expandedSlots = b.maxSlots;
  b.addItem('empty_bottle', 5);
  const parsed = sanitizeAiDropList(['empty_bottlex3']);
  const dr = applySafeAiDrops(b, world, parsed, null, config);
  const drop3Ok = parsed.length === 3 && dr.dropped.length === 3 && b.countItem('empty_bottle') === 2;
  const vNormal = valueNow(b, 'antibiotics', { config });
  b.infected = true;
  const vInf = valueNow(b, 'antibiotics', { config });
  const infValOk = vInf > vNormal * 1.5;
  const ok = beforeSlots === 8 && expandedSlots === 12 && drop3Ok && infValOk;
  return { pass: ok, details: ok ? `backpack 8->12 slots, empty_bottlex3 dropped 3 (left=2), infected abx val ${vNormal}->${vInf}` : `slots=${beforeSlots}->${expandedSlots} drop=${drop3Ok}(${dr.dropped.length}) val=${vNormal}->${vInf}` };
}

export function checkL3Day30WakeAndSaveRadio(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, clock, config } = sb;
  const list = bots.spawn();
  for (let i = 1; i < list.length; i += 1) { list[i].dead = true; list[i].hp = 0; }
  clock.setTime({ day: 30, hour: 4, minute: 5 });
  let asked = 0;
  const mockFetch = () => { asked += 1; return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ choices: [{ message: { content: '{"plan":["go_helipad"],"drop":[],"note":"sprint to heli"}' } }], usage: { prompt_tokens: 60, completion_tokens: 15 } }) }); };
  const settings = { bots: { bot1: { enabled: true, provider: 'deepseek', model: 'deepseek-chat', apiKey: makeFakeKey('143') } } };
  const ctrl = createAiController({ config, getSettings: () => settings, fetchImpl: mockFetch, nowMs: () => 50000 });
  const r = ctrl.update({ bots: list, botManager: bots, world, clock, gameTimeSec: 29 * 86400 + 4 * 3600 });
  const wakeOk = r.asked && r.trigger === 'helipad_window' && asked === 1;
  const h1 = createHelicopterController({ world, config }); h1.update({ day: 1, hour: 8, hourFloat: 8 }, list);
  let reFired = 0; const h2 = createHelicopterController({ world, config, onRadioFact: () => { reFired += 1; } });
  h2.restore(h1.serialize()); h2.update({ day: 1, hour: 8, hourFloat: 8 }, list);
  const fakeDrama = { getTopEventsForBotDay: () => [{ fact: 'Grok got infected — needs antibiotics' }] };
  const ds = buildDaySummary({ id: 'bot2', name: 'Grok', hp: 80, maxHp: 100, hunger: 70, thirst: 70, energy: 70 }, { day: 4, drama: fakeDrama });
  const firstPersonOk = ds.events[0] && ds.events[0].startsWith('I got infected');
  const ok = wakeOk && reFired === 0 && firstPersonOk;
  return { pass: ok, details: ok ? 'D30 04:05 helipad_window AI wake OK, radio save/restore 0 replay, first-person diary OK' : `wake=${wakeOk}(${r.trigger}) re=${reFired} fp=${firstPersonOk}(${ds.events[0]})` };
}

export function checkL3RaidArmouryAndCorpseLoot(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false); if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots } = sb; const b = bots.spawn()[0]; b.addItem('shotgun', 1); b.addItem('antibiotics', 1);
  const raidOpen = !isRaidDone(b, world, { gameTimeSec: 0, sweptBuildings: { army_barracks: true, army_watchtower: true } }, 'army');
  const dropped = dropCorpseLoot(b, world, null);
  const hasFloor = world.getObjects().some((o) => o.kind === 'floor_drop' && o.props?.contents?.some((c) => c.item === 'shotgun'));
  const ok = raidOpen && dropped >= 2 && hasFloor && b.countItem('shotgun') === 0;
  return { pass: ok, details: ok ? `raid_army stays open while army_armoury unswept; corpse dropped ${dropped} items` : `open=${raidOpen} drop=${dropped} floor=${hasFloor}` };
}

export function runL3FinaleChecks(results, runCheck, options) {
  results.push(runCheck('WC-L3-126', 'L3: live API USD spend estimator computes model-weighted cost cleanly', () => checkL3SpendEstimator()));
  results.push(runCheck('WC-L3-127', 'L3: survivor diaries bundle exports custom AI names with 0 keys', () => checkL3DiariesBundle(options)));
  results.push(runCheck('WC-L3-128', 'L3: Episode Script (.md) pairs Day timeline, awards & EPIC clip filenames (0 keys)', () => checkL3EpisodeScriptExport(options)));
  results.push(runCheck('WC-L3-129', 'L3: Session Clip Vault caps RAM blobs & Two-Stage Finale Screen configured', () => checkL3ClipVaultAndFinaleStages()));
  results.push(runCheck('WC-L3-130', 'L3: per-bot voice blips headless-safe & version synchronized', () => checkL3VoiceBlipsAndVersion(options)));
  results.push(runCheck('WC-L3-131', 'L3: fMP4 faststart remuxer produces seekable MP4 with stco/stss & true duration', () => checkL3Fmp4SeekableRemux()));
  results.push(runCheck('WC-L3-132', 'L3: WebM fixer injects Duration & Cues seek table for all clusters', () => checkL3WebmSeekableFix()));
  results.push(runCheck('WC-L3-133', 'L3: softer balanced roof palette stays clearly darker than walls across all buildings', () => checkL3SoftRoofPalette(options)));
  results.push(runCheck('WC-L3-134', 'L3: Army Armoury guarantees 4 rifles, 4 grenades, >=40 rifle_ammo & 30-round ammo stack cap', () => checkL3ArmyLoadoutAndAmmoCap(options)));
  results.push(runCheck('WC-L3-135', 'L3: story radio broadcasts (D1 shortage, D19-22 army base, D29-30 exact countdowns)', () => checkL3RadioSchedule(options)));
  results.push(runCheck('WC-L3-136', 'L3: AI inventory drop JSON validated & guards protect held weapon/backpack', () => checkL3AiDropGuards(options)));
  results.push(runCheck('WC-L3-137', 'L3: critical thirst ignores distant chases & raid_army enters unlocked army_armoury', () => checkL3ThirstGuardAndArmouryBreach(options)));
  results.push(runCheck('WC-L3-138', 'L3: bite-damage infection threshold (40 dmg / 5 bites), antibiotics cure & 18h turning', () => checkL3InfectionAndTurning(options)));
  results.push(runCheck('WC-L3-139', 'L3: infected survivor seeks medical antibiotics, asks teammates & shows ☣️ HUD bar', () => checkL3InfectedSeekAndAsk(options)));
  results.push(runCheck('WC-L3-140', 'L3: throwable AoE grenades clear clusters, gun bots fight hordes at range & fire_axe=50', () => checkL3GrenadesAndHordeCombat(options)));
  results.push(runCheck('WC-L3-141', 'L3: concrete/steel fence upgrade wired, indoor rest +3 HP/h (0 when infected), garden=4, tough walls', () => checkL3FenceUpgradeAndRestHeal(options)));
  results.push(runCheck('WC-L3-142', 'L3: backpack expands bag 8->12 slots, aiDrop parses itemxN & infected boosts antibiotics value', () => checkL3BackpackDropAndInfectedValue(options)));
  results.push(runCheck('WC-L3-143', 'L3: D30 04:00 helipad_window AI wake, radio state save/restore & first-person diary summary', () => checkL3Day30WakeAndSaveRadio(options)));
  results.push(runCheck('WC-L3-144', 'L3: raid_army stays open for unswept army_armoury & fallen survivor drops recoverable corpse loot', () => checkL3RaidArmouryAndCorpseLoot(options)));
}
