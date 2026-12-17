// === WORLD_CHECK_L3_FINALE ===
// Pure Layer 3.19.6 light startup checks (WC-L3-126..130), seed 1337, node-runnable.
// Verifies USD spend estimator, survivor diaries bundle, Episode Script (.md) with matched clips,
// Session Clip Vault blob capping, Two-Stage End Screen constants, and voice blips.

import { estimateApiSpendUsd, buildDiariesExportText, buildEpisodeScriptMarkdown, createSessionClipVault } from '../record/episodeExport.js';
import { buildEndScreenData, END_SCREEN_STAGES } from '../ui/endScreen.js';
import { createSfxEngine } from '../audio/sfx.js';
import { V2_VERSION } from '../version.js';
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
    vault.recordSavedClip({ filename: `CLIP-D0${i}-1000-fight.mp4`, day: i, durationSec: 8, blob: { size: 512000 } });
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
  const ok = V2_VERSION === 'v2.L3.19.6' && options.config?.version === 'v2.L3.19.6';
  return { pass: ok, details: ok ? `4 voice blips headless-safe & version synced (${V2_VERSION})` : `v=${V2_VERSION} cfg=${options.config?.version}` };
}

export function runL3FinaleChecks(results, runCheck, options) {
  results.push(runCheck('WC-L3-126', 'L3: live API USD spend estimator computes model-weighted cost cleanly', () => checkL3SpendEstimator()));
  results.push(runCheck('WC-L3-127', 'L3: survivor diaries bundle exports custom AI names with 0 keys', () => checkL3DiariesBundle(options)));
  results.push(runCheck('WC-L3-128', 'L3: Episode Script (.md) pairs Day timeline, awards & EPIC clip filenames (0 keys)', () => checkL3EpisodeScriptExport(options)));
  results.push(runCheck('WC-L3-129', 'L3: Session Clip Vault caps RAM blobs & Two-Stage Finale Screen configured', () => checkL3ClipVaultAndFinaleStages()));
  results.push(runCheck('WC-L3-130', 'L3: per-bot voice blips headless-safe & v2.L3.19.6 version synchronized', () => checkL3VoiceBlipsAndVersion(options)));
}
