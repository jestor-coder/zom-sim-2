// === WORLD_CHECK_L3_FINALE ===
// Pure Layer 3.19.6 + 19.7 light startup checks (WC-L3-126..133), seed 1337, node-runnable.
// Verifies USD spend estimator, survivor diaries bundle, Episode Script (.md), Session Clip Vault,
// Two-Stage End Screen, voice blips, bubble de-overlap solver, fMP4 faststart remuxer & WebM Cues fixer.

import { estimateApiSpendUsd, buildDiariesExportText, buildEpisodeScriptMarkdown, createSessionClipVault } from '../record/episodeExport.js';
import { remuxFragmentedMp4, fixWebmSeekable } from '../record/videoFixer.js';
import { buildEndScreenData, END_SCREEN_STAGES } from '../ui/endScreen.js';
import { createSfxEngine } from '../audio/sfx.js';
import { V2_VERSION } from '../version.js';
import { createBotBody } from '../bots/botBody.js';
import { createRadioScheduleState, pollRadioBroadcasts, getRadioPromptLine } from '../endgame/radioBroadcasts.js';
import { buildBagLine, sanitizeAiDropList, applySafeAiDrops } from '../ai/aiDrop.js';
import { validateProjectPlanReply } from '../ai/goals.js';
import { isRealThreat } from '../bots/needCommit.js';
import { buildRaidStep } from '../endgame/raidProjects.js';
import { createZombieBody } from '../zombies/zombieBody.js';
import { recordBiteDamage, tickInfection, useAntibiotics, findAntibioticsTarget } from '../bots/infection.js';
import { templateChatTurn1 } from '../ai/chatAi.js';
import { buildSingleBotMonitorData, buildCastStripRows } from '../ui/castStrip.js';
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
  const ok = v.ok && r.dropped.includes('wood') && b.hasItem('pistol', 1) && b.hasItem('water_bottle', 1) && b.hasItem('backpack', 1) && bag.startsWith('BAG (');
  return { pass: ok, details: ok ? `dropped=[${r.dropped.join(',')}] protected weapon/water/backpack; ${bag}` : `ok=${v.ok} drop=${JSON.stringify(r)}` };
}

export function checkL3ThirstGuardAndArmouryBreach(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, false);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, config } = sb;
  const b = createBotBody({ id: 'b_th', x: 30, z: 30, thirst: 3, hunger: 60, config });
  const zFar = createZombieBody({ id: 'zf', x: 38, z: 30, state: 'CHASE', targetId: 'b_th', config });
  const zNear = createZombieBody({ id: 'zn', x: 31.8, z: 30, state: 'CHASE', targetId: 'b_th', config });
  const farIgnored = !isRealThreat(b, { zombies: [zFar] }, config).hit;
  const nearBreaks = isRealThreat(b, { zombies: [zNear] }, config).hit;
  const arm = world.getObject('army_armoury');
  const outT = arm?.props?.doors?.[0]?.outsideTile;
  const curT = outT ? { tx: outT.tx + 1, tz: outT.tz } : { tx: 84, tz: 12 };
  const st = { gameTimeSec: 0, sweptBuildings: { army_barracks: true, army_watchtower: true } };
  const step = buildRaidStep(b, world, curT, st, config, () => false, null, 'army', { ignoreGuarded: true });
  const breachOk = Boolean(step && step.doorId === 'door_army_armoury' && step.plan === 'break_out');
  const ok = farIgnored && nearBreaks && breachOk;
  return { pass: ok, details: ok ? 'thirst<=5 ignores 8m chase, breaks <=2.5m; raid_army breaches locked door_army_armoury' : `far=${farIgnored} near=${nearBreaks} breach=${breachOk} step=${step?.plan}/${step?.doorId}` };
}

export function checkL3InfectionAndTurning(options = {}) {
  const sb = makeL3Sandbox({ ...options, seed: 1337 }, 0, true);
  if (!sb) return { pass: false, details: 'rawMap missing' };
  const { world, bots, zombies, config } = sb;
  const list = bots.spawn(); zombies.spawn(list);
  const b = list[0]; b.hp = 100;
  recordBiteDamage(b, 8, { world, config });
  const notAfter1 = !b.infected;
  recordBiteDamage(b, 8, { world, config });
  const notAfter2 = !b.infected;
  const r3 = recordBiteDamage(b, 8, { world, config });
  const infAfter3 = r3.infectedNow && b.infected;
  b.hp = 60; b.addItem('antibiotics', 1);
  const cRes = useAntibiotics(b, world, config);
  const curedOk = cRes.ok && !b.infected && b.hp > 60 && b.countItem('antibiotics') === 0;
  const zBefore = zombies.getZombies().length;
  recordBiteDamage(b, 24, { world, config });
  const tRes = tickInfection(b, 19 * 3600, { world, config });
  const zAfter = zombies.getZombies();
  const turnedZ = zAfter.find((z) => z.turnedFromBotId === b.id);
  const turnedOk = tRes.turned && b.dead && b.turned && zAfter.length === zBefore + 1 && Boolean(turnedZ);
  const ok = notAfter1 && notAfter2 && infAfter3 && curedOk && turnedOk;
  return { pass: ok, details: ok ? `1-2 bites safe, 24 dmg->infected, antibiotics cured, 18h->turned into ${turnedZ.id}` : `1=${notAfter1} 2=${notAfter2} 3=${infAfter3} cure=${curedOk} turn=${turnedOk}` };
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
  results.push(runCheck('WC-L3-136', 'L3: AI inventory drop JSON validated & safe guards protect weapon/water/backpack', () => checkL3AiDropGuards(options)));
  results.push(runCheck('WC-L3-137', 'L3: critical thirst ignores distant chases & raid_army breaches locked door_army_armoury', () => checkL3ThirstGuardAndArmouryBreach(options)));
  results.push(runCheck('WC-L3-138', 'L3: bite-damage infection threshold (24 dmg), antibiotics cure & 18h zombie turning', () => checkL3InfectionAndTurning(options)));
  results.push(runCheck('WC-L3-139', 'L3: infected survivor seeks medical antibiotics, asks teammates & shows ☣️ HUD bar', () => checkL3InfectedSeekAndAsk(options)));
}
