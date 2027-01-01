// === MAIN ===
// Wiring only: loads settings, lootTables, map, and manifest GLBs with a loading bar,
// builds world, renders modular town + day/night lighting + camera clamp + recorder + animated bots.

import * as THREE from 'three';
import { V2_VERSION } from './version.js';
import { createConfig } from './core/config.js'; import { createRng } from './core/rng.js';
import { createEventBus } from './core/events.js'; import { createLogger } from './core/log.js';
import { initDifficulty, setLevel, tickDifficultyHours, formatStartLine, formatChangeLine } from './core/difficulty.js';
import { formatClockStamp } from './bots/botLog.js';
import { createGameClock } from './clock/gameClock.js';
import { createStartDayControl } from './ui/startDay.js'; // v2.L3.20.18
import { parseMap, createWorld, TAGS } from './world/worldIndex.js';
// World Check is not loaded at game start (L3.20.20); it runs in check.html or via the heavy button.
import { createAutoScale } from './assets/autoScale.js';
import { createGltfCache } from './assets/gltfCache.js';
import { createWorldRenderer, freezeStaticSubtree } from './render/worldRenderer.js';
import { createMapRenderer } from './render/mapRenderer.js';
import { createBeautyPass } from './render/beautyPass.js';
import { createClutterPass } from './render/clutterPass.js';
import { createGardenPass } from './render/gardenPass.js';
import { createGrassPass } from './render/grassPass.js';
import { createLampMood } from './render/lampMood.js';
import { createLighting } from './render/lighting.js';
import { createOverlays } from './render/overlays.js';
import { createDebugAgentOverlay } from './render/debugAgentOverlay.js';
import { createScaleCheck } from './render/scaleCheck.js';
import { buildL2Step1LiveProbe, computeSimDt } from './render/botAnimator.js';
import { createBotRenderer, buildL3AnimLiveProbe } from './render/botRenderer.js';
import { createFxPopups } from './render/fxPopups.js';
import { createSfxEngine } from './audio/sfx.js';
import { createZombieRenderer, buildL2Step4LiveProbe } from './render/zombieRenderer.js';
import { createCameraRig } from './camera/cameraRig.js';
import { createFollowCam } from './camera/followCam.js';
import { createStoryCam } from './camera/storyCam.js';
import { createFightCam } from './camera/fightCam.js';
import { createStoryShots } from './camera/storyShots.js';
import { createIndoorViewController } from './camera/indoorView.js';
import { buildL2Step5LiveProbe } from './debug/worldCheckL2Step5.js';
import { createRecorder } from './record/recorder.js';
import { createHighlights, setPickupHook, resolvePlaceName } from './record/highlights.js';
import { estimateApiSpendUsd, buildDiariesExportText, buildEpisodeScriptMarkdown, triggerTextDownload, createSessionClipVault } from './record/episodeExport.js';
import { createAutoClipRecorder } from './record/autoClipRecorder.js';
import { createBuildClipPicker } from './record/buildClipPicker.js';
import { createManualBroadcastRecorder } from './record/broadcastCanvas.js';
import { createRawRecordMirror } from './record/recordBubbleOverlay.js';
import { createBotManager } from './bots/botManager.js';
import { createZombieManager } from './zombies/zombieManager.js';
import { createHud } from './ui/hud.js';
import { createDebugPanel } from './ui/debugPanel.js';
import { createBreakablePopup } from './ui/breakablePopup.js';
import { createBotPanel } from './ui/botPanel.js';
import { createAiModal, getAiSettings, getBotIdentityMap, collectAllApiKeys } from './ui/aiModal.js';
import { createStrategyHud } from './ui/strategyHud.js';
import { createChatUi } from './ui/chatUi.js';
import { createDiaryModal } from './ui/diaryModal.js';
import { createHighlightsPanel, createFightCamDebugBadge } from './ui/highlightsPanel.js';
import { createStoryOverlay } from './ui/storyOverlay.js';
import { createCastStrip } from './ui/castStrip.js';
import { createRivalryModal } from './ui/rivalryModal.js';
import { createCinemaHub } from './ui/cinemaHub.js';
import { createEndScreen, buildEndScreenData, formatEndLogBlock } from './ui/endScreen.js';
import { createHelicopterController, createHelicopterVisual } from './endgame/helicopter.js';
import { applyDebugTimeJump } from './endgame/raidProjects.js';
import { createAiController } from './ai/aiController.js';
import { buildProjectPlanPrompt } from './ai/prompt.js';
import { PROJECT_IDS } from './bots/projects.js';
import { createDecisionLog } from './save/decisionLog.js'; import { createRunSaveStore } from './save/runSave.js';
import { createReplayDriver, loadReplaySource } from './save/replay.js'; import { createSaveController, showNoticeToast } from './save/saveWiring.js';

function readUrlParams() {
  const params = new URLSearchParams(window.location.search);
  const parseNum = (key) => (params.has(key) && Number.isFinite(Number(params.get(key))) ? Number(params.get(key)) : undefined);
  return { day: parseNum('day'), hour: parseNum('hour'), seed: parseNum('seed'), map: params.get('map') || null, debug: params.get('debug') === '1', scale: params.get('scale') === '1', bots: params.get('bots') === '1', brain: params.get('brain') || null, zombies: params.get('zombies') !== '0', clutter: parseNum('clutter'), replay: params.get('replay') || null, highlights: params.get('highlights') !== '0', fightcam: params.get('fightcam') || '1', diff: params.has('diff') ? params.get('diff') : null };
}

async function fetchJsonSafe(url, fallback = {}) {
  try { const res = await fetch(url, { cache: 'no-cache' }); if (!res.ok) throw new Error(`HTTP ${res.status}`); return await res.json(); }
  catch (err) { console.warn(`[v2] Fallback for ${url}:`, err); return fallback; }
}

async function boot() {
  let crashEl = null;
  const showCrash = (tag, err) => {
    const msg = err?.stack || err?.message || String(err || 'Unknown error');
    console.error(`[${tag}]`, err);
    if (!crashEl) {
      crashEl = document.createElement('pre');
      crashEl.style.cssText = 'position:fixed;inset:8px 8px auto 8px;z-index:9999;max-height:60vh;overflow:auto;margin:0;padding:10px;border-radius:8px;background:rgba(120,18,18,0.96);color:#fff;font:11px/1.35 monospace;white-space:pre-wrap;word-break:break-word;border:1px solid #feb2b2;pointer-events:auto;';
      document.body.appendChild(crashEl);
    }
    crashEl.textContent = `[CRASH ${tag}] ${msg}`;
  };
  window.addEventListener('error', (e) => showCrash('error', e.error || `${e.message} (${e.filename}:${e.lineno})`));
  window.addEventListener('unhandledrejection', (e) => showCrash('promise', e.reason));
  const loadEl = document.getElementById('loading-bar'), loadFill = document.getElementById('load-fill'), loadStatus = document.getElementById('load-status');
  const setProgress = (pct, text) => { if (loadFill) loadFill.style.width = `${Math.round(pct)}%`; if (loadStatus) loadStatus.textContent = text; };

  setProgress(5, 'Loading settings & map…');
  const urlParams = readUrlParams();
  const [rawSettings, lootTables] = await Promise.all([fetchJsonSafe('./data/settings.json', {}), fetchJsonSafe('./data/lootTables.json', {})]);
  const config = createConfig(rawSettings); initDifficulty(config, { urlParam: urlParams.diff });
  const runSaveStore = createRunSaveStore(config);
  let replayDriver = null; let replayNotice = null;
  if (urlParams.replay) {
    const rLoad = await loadReplaySource(urlParams.replay, { runSaveStore });
    if (rLoad.ok) replayDriver = createReplayDriver(rLoad.log, { config });
    else replayNotice = `Replay unavailable (${rLoad.reason}) — running normally.`;
  }
  const rp = replayDriver ? replayDriver.getBootParams() : null;
  const useMap = rp?.mapId || urlParams.map;
  const mapUrl = useMap ? `./data/maps/${useMap}.json` : config.defaultMapUrl;
  const mapRes = await fetch(mapUrl, { cache: 'no-cache' });
  if (!mapRes.ok) throw new Error(`Failed to load map "${mapUrl}": HTTP ${mapRes.status}`);
  const rawMap = await mapRes.json();
  const mapData = parseMap(rawMap);
  const seed = rp?.seed ?? urlParams.seed ?? mapData.seedDefault ?? config.seedDefault;
  const rng = createRng(seed);
  const events = createEventBus();
  const log = createLogger();
  log.info('BOOT', `Starting Zombie Sim ${V2_VERSION} (seed=${rng.getSeed()})`);
  const startDay = rp?.startDay ?? urlParams.day; const startHour = rp?.startHour ?? urlParams.hour;
  const clock = createGameClock(config.time, { events, startDay, startHour });
  const world = createWorld(mapData, { config, lootTables, clock, rng, events, log });
  const mapInfo = world.getMapInfo();
  const stage = document.getElementById('stage');
  const hudRoot = document.getElementById('hud-root');
  const autoScale = createAutoScale(config, log);
  const gltfCache = createGltfCache(autoScale, config, log);
  const clutterMax = Math.max(1, Number(config.clutter?.maxDensity ?? 3));
  const clutterDensity = Math.max(0, Math.min(clutterMax, urlParams.clutter ?? Number(config.clutter?.density ?? 1.0)));
  await gltfCache.loadAll((done, total, path) => {
    const pct = 10 + (done / Math.max(1, total)) * 85;
    setProgress(pct, `Assets ${done}/${total}: ${path.split('/').slice(-2).join('/')}`);
  }, { skipClutter: clutterDensity <= 0 });

  setProgress(98, 'Building town…');
  const worldRenderer = createWorldRenderer(stage, config);
  worldRenderer.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); showCrash('webgl', 'WebGL context lost (mobile GPU memory limit)'); });
  const lighting = createLighting(worldRenderer.scene, config, { worldSizeM: mapInfo.worldSizeM });
  const mapRenderer = createMapRenderer(worldRenderer.scene, world, config, rng, gltfCache, events);
  const beautyPass = createBeautyPass(worldRenderer.scene, world, gltfCache, rng);
  const lampMood = createLampMood(worldRenderer.scene, world, config, rng, gltfCache);
  const clutterPass = createClutterPass(worldRenderer.scene, world, config, gltfCache, { seed: rng.getSeed(), density: clutterDensity, mapRenderer });
  const gardenPass = createGardenPass(worldRenderer.scene, world, config, events);
  const grassPass = createGrassPass(worldRenderer.scene, world, config, rng);
  freezeStaticSubtree(beautyPass.root);
  freezeStaticSubtree(lampMood.root);
  freezeStaticSubtree(clutterPass.root);
  freezeStaticSubtree(gardenPass.root);
  freezeStaticSubtree(grassPass.root);
  const renderedBounds = mapRenderer.getRenderedBounds();
  const initialDebugOn = urlParams.debug || urlParams.scale;
  const scaleCheck = createScaleCheck(worldRenderer.scene, config, autoScale, { world, gltfCache, renderedBounds, debugVisible: urlParams.scale });
  const l2Step1Probe = buildL2Step1LiveProbe(gltfCache, config);
  const l2Step4Probe = buildL2Step4LiveProbe(gltfCache);
  const l2Step5Probe = buildL2Step5LiveProbe(gltfCache, world, config);
  const l3ValueAnimProbe = buildL3AnimLiveProbe(gltfCache, config);
  const worldCheckOptions = {
    version: V2_VERSION, seed: rng.getSeed(), config, rawMap, lootTables,
    renderedBounds, scaleReport: scaleCheck.getReport(), l2Step1Probe, l2Step4Probe, l2Step5Probe, l3ValueAnimProbe, groundInfo: mapRenderer.getGroundInfo(), lampMoodProbe: lampMood.getProbe(), clutterProbe: clutterPass.getProbe(), perfProbe: mapRenderer.getPerfProbe(),
  };
  let worldCheckReport = null; // no World Check at game start (L3.20.20)
  let cachedBuildings = world.objectsWith(TAGS.BUILDING);
  const cameraRig = createCameraRig(worldRenderer.domElement, config, { worldBoundsM: mapInfo.worldSizeM, homeTarget: world.getHomeFocus(), getRuleVolumes: () => world.getRuleVolumesRaw() });
  const overlays = createOverlays(worldRenderer.scene, config, { world, events, worldSizeM: mapInfo.worldSizeM, debugMode: urlParams.debug, gridVisible: false, navVisible: false, volumesVisible: false, ipVisible: false });
  const debugAgentOverlay = createDebugAgentOverlay(worldRenderer.scene, hudRoot, world, config, { enabled: urlParams.debug });
  const breakablePopup = createBreakablePopup(hudRoot, worldRenderer.domElement, { world, getCamera: () => activeCam(), isEnabled: () => overlays.isIpVisible() });

  // === LAYER 2 STEP 1 ANIMATED SURVIVOR TEST BOTS ===
  const botManager = createBotManager(world, { config, clock, rng, events, log, brain: urlParams.brain }); const botRenderer = createBotRenderer(worldRenderer.scene, world, gltfCache, events, { config, botLog: botManager.botLog, log }); const zombieManager = createZombieManager(world, { config, clock, rng, events, botLog: botManager.botLog, log, enabled: urlParams.zombies });
  botManager.setFirstThreatHandler((bId, zId, st, d) => zombieManager.recordFirstThreat(bId, zId, st, d)); botManager.botLog.record(clock.getTime(), 'sys', 'difficulty', formatStartLine(), { ok: true, reason: 'start' });
  const zombieRenderer = createZombieRenderer(worldRenderer.scene, gltfCache, { config, log }); let followCam = null, storyCam = null; const indoorView = createIndoorViewController(config);
  const decisionLog = createDecisionLog({ version: V2_VERSION, seed: rng.getSeed(), mapId: mapInfo.id, startDay: startDay ?? config.time.startDay, startHour: startHour ?? config.time.startHour, aiBotId: config.ai?.defaultBotId || 'bot1', maxEntries: config.ai?.decisionLogMax });
  let saveCtrl = null;
  let cinemaHub = null; const sfx = createSfxEngine(config), fxPopups = createFxPopups(worldRenderer.scene);
  window.addEventListener('pointerdown', () => sfx.unlock(), { once: true });
  const aiController = createAiController({ config, getSettings: () => getAiSettings(config), fetchImpl: replayDriver ? null : (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null), onDecision: (rec) => { const ks = collectAllApiKeys(getAiSettings(config)); decisionLog.record(rec, ks); if (cinemaHub) cinemaHub.onAiDecision(rec, ks); if (!replayDriver && saveCtrl) saveCtrl.triggerAutoSave(); } });
  botManager.applyBotIdentities(getBotIdentityMap(getAiSettings(config), config)); const socialSys = botManager.getSocialSystem?.() || null; if (socialSys) { socialSys.setAiController(aiController); socialSys.setDecisionLog(decisionLog); }
  events.on('wave:spawned', (ev) => { aiController.notifyBigEvent('wave_arrived'); const k = ev?.kind || 'wave'; if (storyCam) storyCam.notifyBigEvent({ kind: 'wave', reason: `${k}_started`, captionTitle: `🌊 ${k.toUpperCase()} ARRIVED`, captionSub: `Night ${clock.getTime().day}` }, performance.now()); if (autoClip) autoClip.noteEvent('wave', { nowMs: performance.now(), timeInfo: clock.getTime(), tag: k, label: `🌊 ${k.toUpperCase()} Night ${clock.getTime().day}` }); });
  let helicopter = null;
  const isHomeOrOccupied = (ev) => { const bid = ev?.buildingId || world.getObject?.(ev?.id)?.props?.buildingId; if (!bid) return ev?.kind === 'fence_segment'; const b = world.getObject?.(bid); if (b?.tags?.includes(TAGS.HOME_BASE)) return true; const fp = b?.footprint; return Boolean(fp && botManager.getBots().some((o) => o && !o.dead && !o.escaped && o.x >= fp.tx * mapInfo.tileSizeM && o.x <= (fp.tx + fp.w) * mapInfo.tileSizeM && o.z >= fp.tz * mapInfo.tileSizeM && o.z <= (fp.tz + fp.d) * mapInfo.tileSizeM)); };
  events.on('world:changed', (ev) => { if (ev?.rebuildAll) cachedBuildings = world.objectsWith(TAGS.BUILDING); const isBarKind = ev?.kind === 'door' || ev?.kind === 'window' || ev?.kind === 'fence_segment'; if (((ev?.type === 'breakObject' && isBarKind) || (ev?.type === 'setBoarded' && ev?.boarded === false)) && isHomeOrOccupied(ev)) { aiController.notifyBigEvent('barricade_broken', null, `${ev.kind || 'barricade'} broken (${ev.id || ''})`); if (storyCam) storyCam.notifyBigEvent({ kind: 'base_break', reason: `breach:${ev.kind || 'wall'}`, captionTitle: '⚠️ BASE BREACHED', captionSub: `${ev.kind || 'barricade'} broken` }, performance.now()); if (autoClip) autoClip.noteEvent('breach', { nowMs: performance.now(), timeInfo: clock.getTime(), tag: ev.kind || 'wall', label: `⚠️ ${ev.kind || 'barricade'} broken` }); if (socialSys) socialSys.onBaseBreached(ev, botManager.getBots(), botManager.getElapsedGameSec()); } });
  let endScreen = null, lastEndData = null, botPanel = null, autoClip = null, broadcastRec = null, storyOverlay = null, activeRadioBanner = null, radioBannerTimer = 0; const clipVault = createSessionClipVault({ maxKeepBlobs: 25, maxKeepManualBlobs: 2, onChange: () => { if (endScreen) endScreen.refreshClips(); if (hlPanel) hlPanel.refresh(); } }); const nameTag = (bid) => { const b = botManager.getBot?.(bid); return b?.name || bid || ''; };
  const highlights = createHighlights({ config, world, botManager, clock, enabled: urlParams.highlights, onNewEntry: (e) => { if (!autoClip) return; if (e.kind === 'kill' || e.kind === 'death' || e.subKind === 'escape') autoClip.noteEvent(e.subKind === 'escape' ? 'escape' : e.kind, { nowMs: performance.now(), timeInfo: clock.getTime(), tag: nameTag(e.botIds?.[0]), label: e.label }); } });
  setPickupHook(urlParams.highlights ? (botId, itemId, fromId, w) => { const rec = highlights.notePickup(botId, itemId, fromId, w); if (rec && autoClip) autoClip.noteEvent('loot', { nowMs: performance.now(), timeInfo: clock.getTime(), tag: `${nameTag(botId)}-${itemId}`, label: rec.label }); } : null);
  const buildClipPicker = createBuildClipPicker(config);
  // v2.L3.20.9: one build clip (chop wood / board door-window / fence) per game day, bots rotate round-robin.
  const buildClipTick = () => { if (!botManager.isSpawned()) return; const pick = buildClipPicker.poll({ bots: botManager.getBots(), botLog: botManager.botLog, day: clock.getTime().day, claim: Boolean(autoClip?.isEnabled()) && !recorder.isRecording() }); if (pick) autoClip.noteEvent('build', { nowMs: performance.now(), timeInfo: clock.getTime(), tag: `${pick.name}-${pick.what}`, label: pick.label }); };
  const pollHighlightsNow = () => highlights.poll({ botLog: botManager.botLog, bots: botManager.getBots(), drama: socialSys?.getSubsystems?.()?.drama || null, world });
  const buildEndData = (reason) => buildEndScreenData({ bots: botManager.getBots(), world, botManager, zombieManager, aiController, socialSystem: socialSys, clock, endReason: reason, apiKeys: collectAllApiKeys(getAiSettings(config)) });
  helicopter = createHelicopterController({
    world, config, botLog: botManager.botLog, events,
    onRadioFact: (msg, t, meta) => { const tk = socialSys?.getSubsystems?.()?.talk; if (tk) tk.addChatLine({ timeInfo: t, gameTimeSec: botManager.getElapsedGameSec(), speaker: 'radio', listener: 'all', kind: 'shout', text: msg }); const ttl = meta?.title || 'EMERGENCY RADIO', hold = meta?.holdSec || 9.0; activeRadioBanner = { title: ttl, text: msg }; radioBannerTimer = hold; if (storyOverlay) storyOverlay.showRadioBanner(ttl, msg, hold); },
    onRunEnded: ({ reason }) => { pollHighlightsNow(); if (autoClip) autoClip.finalizeOnRunEnd(performance.now()); if (broadcastRec?.isRecording()) broadcastRec.stop(); lastEndData = buildEndData(reason); clock.setSpeed(0); if (endScreen) endScreen.show(lastEndData); },
  });
  saveCtrl = createSaveController({ version: V2_VERSION, seed: rng.getSeed(), config, world, botManager, zombieManager, clock, decisionLog, runSaveStore, aiController, helicopter, onStateRestored: () => { lastClockGameSec = clock.getState().totalGameSeconds; if (hud) { hud.setResumeAvailable(false); hud.syncDifficulty?.(); } if (diaryModal) diaryModal.refresh(); syncDebugUi(); syncAiHud(); } });
  events.on('endgame:helicopter_landed', (ev) => { const pad = helicopter.getState().helipad; highlights.noteHelicopterLanded(ev?.time, pad); if (storyCam) storyCam.notifyBigEvent({ kind: 'helicopter', reason: 'heli_landed', holdMs: 12000, captionTitle: '🚁 RESCUE HELICOPTER', captionSub: `Landed at ${pad?.label || 'helipad'}` }, performance.now()); if (autoClip) autoClip.noteEvent('helicopter', { nowMs: performance.now(), timeInfo: ev?.time || clock.getTime(), tag: 'landed', label: '🚁 Helicopter landed' }); });
  events.on('bot:turned', (ev) => { const nm = nameTag(ev?.botId); if (storyCam) storyCam.notifyBigEvent({ kind: 'death', subjectId: ev?.botId || null, isDeath: true, reason: 'turned', holdMs: 9000, captionTitle: `🧟 ${nm.toUpperCase()} TURNED!`, captionSub: 'Infected survivor rose as a zombie' }, performance.now()); if (autoClip) autoClip.noteEvent('death', { nowMs: performance.now(), timeInfo: ev?.time || clock.getTime(), tag: `${nm}-turned`, label: `🧟 ${nm} turned into a zombie!` }); if (fxPopups && ev?.bot) fxPopups.spawnPopup({ x: ev.bot.x, z: ev.bot.z, text: '🧟 TURNED!', color: '#68d391', life: 2.4 }); });
  const heliVisual = createHelicopterVisual(THREE, worldRenderer.scene, helicopter, config, { gltfCache }); botPanel = createBotPanel(hudRoot, {
    botManager, zombieManager, world, version: V2_VERSION, seed: rng.getSeed(), clutterStats: clutterPass.stats, config,
    getWorldCheckReport: () => worldCheckReport, getAiDebugText: () => aiController.formatDebugText(), getSocialLogText: () => socialSys ? socialSys.formatDownloadLogSections(botManager.getBots().map((b) => b.id), collectAllApiKeys(getAiSettings(config))) : '',
    getStoryCamText: () => { pollHighlightsNow(); const parts = [storyCam ? storyCam.formatStoryCamSection() : '', urlParams.highlights ? highlights.formatLogSection(collectAllApiKeys(getAiSettings(config))) : ''].filter(Boolean); return parts.join('\n\n'); },
    getEndLogText: () => lastEndData ? formatEndLogBlock(lastEndData, collectAllApiKeys(getAiSettings(config))) : '',
    onFollowTarget: (kind, id) => { if (storyCam) storyCam.setEnabled(false); if (followCam) followCam.follow(kind, id); },
  });
  const dlScript = () => { pollHighlightsNow(); const ks = collectAllApiKeys(getAiSettings(config)); const d = lastEndData || buildEndData('in_progress'); triggerTextDownload(`episode-script-D${d.totals.daysSurvived}.md`, buildEpisodeScriptMarkdown({ endData: d, highlights, bots: botManager.getBots(), socialSystem: socialSys, clipHistory: clipVault.getClips(), aiStats: aiController.getStats(), aiSettings: getAiSettings(config), apiKeys: ks })); };
  const dlDiaries = () => triggerTextDownload(`survivor-diaries-D${clock.getTime().day}.md`, buildDiariesExportText({ bots: botManager.getBots(), socialSystem: socialSys, apiKeys: collectAllApiKeys(getAiSettings(config)) }));
  endScreen = createEndScreen(hudRoot, { clipVault, onDownloadLog: () => botPanel.downloadLog(), onDownloadScript: dlScript, onDownloadDiaries: dlDiaries, onDownloadReplay: () => saveCtrl.downloadReplay(), onDownloadSave: () => saveCtrl.downloadSave() });

  followCam = createFollowCam(worldRenderer.domElement, config, {
    world,
    getRuleVolumes: () => world.getRuleVolumesRaw(),
    getSurvivors: () => botManager.getBots(),
    getZombies: () => zombieManager.getZombies(),
    isStoryOwned: () => Boolean(storyCam && storyCam.isEnabled()),
    onModeChange: ({ active, id }) => {
      cameraRig.setEnabled(!active);
      if (!active) { if (storyCam) storyCam.setEnabled(false); indoorView.reset(); mapRenderer.setDollhouseState({ buildingId: null, fadedSides: [] }); }
      botManager.botLog.record(clock.getTime(), 'cam', 'cam', active ? `follow ${id}` : 'overview', { ok: true, reason: active ? 'follow' : 'overview' });
      syncCamButton();
    },
  });

  if (urlParams.bots || replayDriver) { botManager.spawn(); zombieManager.spawn(botManager.getBots()); }

  function activeCam() { return followCam.isActive() ? followCam.camera : cameraRig.camera; }

  overlays.attachTapHandler(worldRenderer.domElement, () => activeCam(), {
    longPressMs: config.bots?.longPressMs ?? 450,
    pickBotAt: (x, y, el) => botRenderer.pickBotAt(x, y, el, activeCam()),
    onTapIp: (ip) => { if (botManager.isSpawned()) { botManager.sendNearestBotToIp(ip); botPanel.update(); } },
    pickZombieAt: (x, y, el) => zombieRenderer.pickZombieAt(x, y, el, activeCam()),
    onTapZombie: (z, cx, cy) => { breakablePopup.hide(); botPanel.showZombieInspector(z, cx, cy); },
    onLongPressBot: (bot, cx, cy) => { breakablePopup.hide(); botPanel.hideZombieInspector(); botPanel.showBotInspector(bot, cx, cy); },
  });
  const aiModal = createAiModal(hudRoot, {
    config, getBots: () => botManager.getBots(), getStats: () => aiController.getStats(),
    onTestConnection: (s) => aiController.runTestConnection(s),
    onSettingsChanged: (s) => { botManager.applyBotIdentities(getBotIdentityMap(s, config)); aiController.notifySettingsChanged(); syncAiHud(); if (castStrip) castStrip.update(true); if (chatUi) chatUi.refreshFeed(); },
    onDownloadSave: () => saveCtrl.downloadSave(), onLoadSaveFile: (obj) => saveCtrl.loadSaveObject(obj),
    onResumeLastSave: () => saveCtrl.resumeLastSave(), onDownloadReplay: () => saveCtrl.downloadReplay(), checkHasSave: () => runSaveStore.hasSave(),
    onStatsSubscribe: (fn) => aiController.onChange(() => { syncAiHud(); fn(); }),
    onShowPrompt: (s) => {
      const list = botManager.getBots();
      if (!list.length) return 'Spawn bots first (tap Bots) to preview the dawn prompt.';
      const bot = list.find((b) => b.id === (s?.botId || s?.aiBotId)) || list[0];
      const br = botManager.getBotBrain(bot.id);
      const brainState = typeof br?.serialize === 'function' ? br.serialize() : null;
      return buildProjectPlanPrompt({ body: bot, world, clock, brainState, config, bots: list, ...(socialSys ? socialSys.getPromptExtras(bot.id, clock.getTime().day) : {}) }, PROJECT_IDS);
    },
  });
  let hud = null;
  const rawMirror = createRawRecordMirror(worldRenderer.domElement);
  const recorder = createRecorder(rawMirror.canvas, hudRoot, { fps: 30, version: V2_VERSION, onStateChange: ({ recording }) => { if (hud) hud.setRecordingState(recording, recorder.getElapsedLabel()); } });

  function syncAiHud() {
    if (!hud) return;
    if (replayDriver) { const rs = replayDriver.getStatus(); hud.setAiStatus({ visible: true, text: `REPLAY ${rs.applied}/${rs.total}` }); return; }
    const s = getAiSettings(config), st = aiController.getStats(), est = estimateApiSpendUsd({ stats: st, aiSettings: s });
    hud.setAiStatus({ visible: Boolean(s.enabled), status: st.status, calls: st.calls, tokens: st.totalTokens, costLabel: est.label });
  }
  function syncCamButton() {
    if (!hud) return;
    if (!botManager.isSpawned()) { hud.setCameraButton({ following: false, story: false, botId: null }); return; }
    if (storyCam && storyCam.isEnabled()) { hud.setCameraButton({ following: true, story: true, botId: followCam.getFollowed()?.id || null }); return; }
    const fol = followCam.getFollowed();
    hud.setCameraButton({ following: Boolean(fol?.body), story: false, botId: fol?.kind === 'bot' ? fol.id : null });
  }
  const debugPanel = createDebugPanel(hudRoot, {
    version: V2_VERSION, seed: rng.getSeed(), mapInfo,
    counts: { buildings: world.objectsWith(TAGS.BUILDING).length, furnishings: world.objectsWith(TAGS.FURNITURE).length, volumes: world.getRuleVolumes().length, litLamps: lampMood.getLitCount() },
    onRunWc17: () => recorder.runSelfTest(3000),
    onRunHeavyChecks: async () => { const { runWorldCheck } = await import('./debug/worldCheck.js'); const { runHeavyChecksMerged } = await import('./debug/heavyChecks.js'); if (!worldCheckReport) worldCheckReport = runWorldCheck(world, { ...worldCheckOptions, skipHeavy: true }); worldCheckReport = await runHeavyChecksMerged(worldCheckReport, world, worldCheckOptions); return worldCheckReport; },
    onTimeJump: urlParams.debug ? (j) => { lastEndData = null; if (endScreen) endScreen.hide(); applyDebugTimeJump(j, { clock, world, botManager, zombieManager, helicopter, config }); lastClockGameSec = clock.getState().totalGameSeconds; lighting.update(clock.getTime()); lampMood.update(clock.getTime()); hud.update(clock.getTime()); syncDebugUi(); } : null,
    onToggleAgentLines: () => { const on = debugAgentOverlay.setVisible(!debugAgentOverlay.isVisible()); syncDebugUi(); return on; },
  });

  let strategyHud = null, diaryModal = null, hlPanel = null, castStrip = null, rivModal = null;
  function syncDebugUi() {
    const botsOn = botManager.isSpawned(), cutawayOn = mapRenderer.isCutawayRoofs();
    if (!overlays.isIpVisible()) breakablePopup.hide();
    if (hud) hud.setToggleStates({ botsOn, cutawayOn, diariesOpen: Boolean(diaryModal?.isOpen()), rivalriesOpen: Boolean(rivModal?.isOpen()), highlightsOpen: Boolean(hlPanel?.isOpen()), autoClipOn: Boolean(autoClip?.isEnabled()), overlayMode: autoClip?.getStatus?.()?.overlayMode || 'broadcast', slowMoOn: Boolean(cinemaHub?.slowMo?.isEnabled()), cleanViewOn: Boolean(storyOverlay?.isCleanView()), sfxMuted: sfx.isMuted(), gfxQuality: worldRenderer.getQuality(), devDebugOn: Boolean(botPanel?.isDevVisible?.()), bots: botManager.getBots() });
    debugPanel.setVisible(initialDebugOn);
    debugPanel.renderReport({ scaleReport: scaleCheck.getReport(), worldCheckReport, gridVisible: overlays.isGridVisible(), navVisible: overlays.isNavVisible(), volumesVisible: overlays.isVolumesVisible(), ipVisible: overlays.isIpVisible(), agentLinesVisible: debugAgentOverlay.isVisible() });
    botRenderer.sync(botManager.getBots(), 0); zombieRenderer.sync(zombieManager.getZombies(), 0); overlays.syncZombiePaths(zombieManager.getZombies());
    syncCamButton();
    if (strategyHud) strategyHud.update(clock.getTime(), true); if (castStrip) castStrip.update(true);
    botPanel.update();
  }

  const applyGfxQuality = (q) => { const next = worldRenderer.setQuality(q); lighting.setQuality(next); mapRenderer.setQuality(next); grassPass.setEnabled(next === 'high'); showNoticeToast(hudRoot, `✨ Graphics: ${next.toUpperCase()}`); syncDebugUi(); };
  let startDayCtl = null; // v2.L3.20.18
  hud = createHud(hudRoot, {
    version: V2_VERSION, config,
    speeds: config.time.speeds,
    onSpeedChange: (spd) => { clock.setSpeed(spd); startDayCtl?.holdClock(); hud.update(clock.getTime()); }, // L3.20.18: speed taps do not start a waiting day
    onHome: () => { if (storyCam) storyCam.setEnabled(false); followCam.setOverview(); cameraRig.home(); },
    onRecordToggle: () => recorder.toggle(),
    onBroadcastRecToggle: () => { if (broadcastRec) { broadcastRec.toggle(clock.getTime()); syncDebugUi(); } },
    onToggleBots: () => { try { const on = botManager.toggle(); if (on) zombieManager.spawn(botManager.getBots()); else { if (storyCam) storyCam.setEnabled(false); followCam.setOverview(); zombieManager.despawn(); } syncDebugUi(); } catch (err) { showCrash('toggleBots', err); } },
    onCycleCamera: () => { if (!botManager.isSpawned()) return; const wasStory = storyCam?.isEnabled(); followCam.cycleSurvivorOrFree(storyCam); if (!wasStory && storyCam?.isEnabled() && storyOverlay) storyOverlay.showDayCard(`DAY ${clock.getTime().day}`, 'STORY MODE'); syncCamButton(); },
    onSelectCamera: (mode, id) => { if (!botManager.isSpawned()) return; if (mode === 'free') { if (storyCam) storyCam.setEnabled(false); followCam.setOverview(); } else if (mode === 'story') { storyCam.setEnabled(true); if (storyOverlay) storyOverlay.showDayCard(`DAY ${clock.getTime().day}`, 'STORY MODE'); } else if (mode === 'bot' && id) { if (storyCam) storyCam.setEnabled(false); followCam.follow('bot', id); } syncCamButton(); if (castStrip) castStrip.update(true, clock.getTime().day); },
    onOpenAi: () => aiModal.open(),
    onToggleChat: () => chatUi.togglePanel(),
    onToggleDiaries: () => { if (diaryModal) diaryModal.toggle(); },
    onToggleHighlights: urlParams.highlights ? () => { pollHighlightsNow(); if (hlPanel) hlPanel.toggle(); } : null,
    onToggleAutoClip: () => { if (autoClip) { autoClip.toggle(); syncDebugUi(); } },
    onToggleOverlayMode: () => { if (autoClip) { const m = autoClip.toggleOverlayMode(); if (broadcastRec) broadcastRec.setOverlayMode(m); syncDebugUi(); } },
    onToggleSlowMo: () => { if (cinemaHub) { cinemaHub.slowMo.toggle(); syncDebugUi(); } },
    onToggleCleanView: () => { if (storyOverlay) { storyOverlay.toggleCleanView(); syncDebugUi(); } },
    onToggleRivalries: () => { if (rivModal) rivModal.toggle(); },
    onToggleMute: () => { sfx.toggleMute(); syncDebugUi(); },
    onToggleCutaway: () => { mapRenderer.setCutawayRoofs(!mapRenderer.isCutawayRoofs()); syncDebugUi(); },
    onToggleGraphics: () => applyGfxQuality(worldRenderer.getQuality() === 'high' ? 'low' : 'high'),
    onToggleDevDebug: () => { const nxt = !botPanel.isDevVisible(); botPanel.setDevVisible(nxt); if (strategyHud) strategyHud.setDevVisible(nxt); syncDebugUi(); },
    onDownloadLog: () => botPanel.downloadLog(),
    onOpenFinale: () => { pollHighlightsNow(); const d = lastEndData || buildEndData('in_progress'); if (endScreen) endScreen.show(d, lastEndData ? 'viewer' : 'creator'); },
    onFullscreenChange: () => { worldRenderer.resize(); cameraRig.resize(); followCam.resize(); },
    onFullscreenUnsupported: () => showNoticeToast(hudRoot, 'Full screen not supported by this browser.'),
    onResumeSave: () => { saveCtrl.resumeLastSave(); },
    isRecording: () => recorder.isRecording() || Boolean(broadcastRec?.isRecording?.()) || Boolean(autoClip?.getStatus?.()?.recording),
    onDifficultyChange: (lv) => { const stamp = formatClockStamp(clock.getTime()); const ev = setLevel(lv, { stamp }); if (ev.changed) botManager.botLog.record(clock.getTime(), 'sys', 'difficulty', formatChangeLine(stamp, ev.prev, ev.level), { ok: true, reason: 'change' }); return ev; },
  });

  window.addEventListener('keydown', (e) => { if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if ((e.key === 'h' || e.key === 'H') && storyOverlay) { storyOverlay.toggleCleanView(); syncDebugUi(); return; }
    if (e.key === 'Escape') { if (hud?.isDrawerOpen()) { hud.closeDrawers(); return; } if (storyOverlay?.isCleanView()) { storyOverlay.setCleanView(false); syncDebugUi(); return; } if (rivModal?.isOpen()) { rivModal.close(); return; } if (hlPanel?.isOpen()) { hlPanel.close(); return; } if (diaryModal?.isOpen()) { diaryModal.close(); return; } }
    if (e.key === 'Escape' && (followCam.isActive() || storyCam?.isEnabled())) { if (storyCam) storyCam.setEnabled(false); followCam.setOverview(); }
    else if (e.key === '[') { if (botManager.isSpawned()) followCam.cycle(-1); }
    else if (e.key === ']') { if (botManager.isSpawned()) followCam.cycle(1); }
    else if (e.key === 'f' || e.key === 'F') {
      if (!botManager.isSpawned()) return;
      const sel = botPanel.getSelectedTarget();
      if (sel) followCam.follow(sel.kind, sel.id);
      else followCam.cycle(1);
    }
  });

  const isAnyCleanRec = () => recorder.isRecording() || Boolean(broadcastRec?.isRecordingRaw?.());
  strategyHud = createStrategyHud(hudRoot, { botManager, isRecording: isAnyCleanRec });
  castStrip = createCastStrip(hudRoot, { botManager, socialSystem: socialSys, getAiSettings: () => getAiSettings(config), getFollowedBot: () => { const f = followCam.getFollowed(); return f?.kind === 'bot' ? f.body : null; }, onSelectBot: (id) => { if (storyCam) storyCam.setEnabled(false); followCam.follow('bot', id); syncCamButton(); }, isRecording: isAnyCleanRec, config });
  const chatUi = createChatUi(hudRoot, { scene: worldRenderer.scene, socialSystem: socialSys, isRecording: isAnyCleanRec, getBots: () => botManager.getBots() }); diaryModal = createDiaryModal(hudRoot, { socialSystem: socialSys, getBots: () => botManager.getBots(), onToggleChange: (open) => { if (hud) hud.setToggleStates({ diariesOpen: open }); } }); storyOverlay = createStoryOverlay(hudRoot, { onCleanChange: (on) => { if (hud) hud.setToggleStates({ cleanViewOn: on }); } });
  broadcastRec = createManualBroadcastRecorder(worldRenderer.domElement, { config, getAudioTrack: () => sfx.getAudioTrack(), onClipSaved: (c) => clipVault.recordSavedClip(c), onFinalizingChange: (d) => clipVault.markFinalizing(d), onStateChange: () => syncDebugUi(), onToast: (msg) => showNoticeToast(hudRoot, msg), getTimeInfo: () => clock.getTime() });
  autoClip = createAutoClipRecorder(worldRenderer.domElement, { config, isManualRecording: () => recorder.isRecording(), getAudioTrack: () => sfx.getAudioTrack(), onClipSaved: (c) => clipVault.recordSavedClip(c), onFinalizingChange: (d) => clipVault.markFinalizing(d), onStatusChange: () => { if (hud) hud.setToggleStates({ autoClipOn: autoClip.isEnabled() }); if (hlPanel) hlPanel.refresh(); }, onToast: (msg) => showNoticeToast(hudRoot, msg) });
  const fightCam = urlParams.fightcam !== '0' ? createFightCam(config) : null, storyShots = urlParams.fightcam !== '0' ? createStoryShots(config) : null;
  const fightCamDbg = urlParams.fightcam === 'debug' ? createFightCamDebugBadge(hudRoot) : null;
  storyCam = createStoryCam({ config, followCam, clock, fightCam, storyShots });
  cinemaHub = createCinemaHub(hudRoot, { config, botManager, socialSys, sfx, fxPopups, autoClip, storyCam, helicopter, events, isHomeOrOccupied });
  rivModal = createRivalryModal(hudRoot, { getBots: () => botManager.getBots(), socialSystem: socialSys, clock, onToggleChange: (open) => { if (hud) hud.setToggleStates({ rivalriesOpen: open }); } });
  hlPanel = urlParams.highlights ? createHighlightsPanel(hudRoot, { highlights, autoClip, clipVault, slowMo: cinemaHub.slowMo, onToggleOverlayMode: () => { const m = autoClip?.toggleOverlayMode?.(); if (broadcastRec && m) broadcastRec.setOverlayMode(m); if (hud && m) hud.setToggleStates({ overlayMode: m }); }, onOpen: () => { pollHighlightsNow(); }, onToggleChange: (open) => { if (hud) hud.setToggleStates({ highlightsOpen: open }); } }) : null;
  if (socialSys) socialSys.onSpotlight((m) => { const now = performance.now(); if (storyCam.isEnabled()) { storyCam.notifySpotlight(m, now); return; } const dr = socialSys.getSubsystems().drama; if (m.botIds?.[0] && dr.shouldAutoFollow({ lastUserInputMs: followCam.getLastUserInputMs(), nowMs: now, isRecording: recorder.isRecording() })) { dr.triggerLiveSpotlight(m, now); followCam.follow('bot', m.botIds[0]); } });
  startDayCtl = createStartDayControl({ hud, clock, hudRoot, urlParams, search: window.location.search, replay: Boolean(replayDriver), onStart: () => { if (!botManager.isSpawned()) { botManager.spawn(); zombieManager.spawn(botManager.getBots()); } hud.update(clock.getTime()); syncDebugUi(); } }); // v2.L3.20.18
  lighting.update(clock.getTime()); lampMood.update(clock.getTime()); mapRenderer.prewarmFadedMaterials(worldRenderer.renderer, cameraRig.camera); hud.update(clock.getTime()); strategyHud.update(clock.getTime(), true); syncAiHud(); syncDebugUi(); if (replayNotice) showNoticeToast(hudRoot, replayNotice); if (!replayDriver) runSaveStore.hasSave().then((has) => { if (has && !botManager.isSpawned()) hud.setResumeAvailable(true); });
  setProgress(100, 'Ready'); if (loadEl) loadEl.classList.add('is-done');
  window.addEventListener('resize', () => { worldRenderer.resize(); cameraRig.resize(); followCam.resize(); });
  let lastTs = performance.now(), lastClockGameSec = clock.getState().totalGameSeconds, fpsFrames = 0, fpsAccum = 0, hlPollAccum = 0, lastStoryDay = clock.getTime().day, frameCrashed = false; const assetStats = gltfCache.getStats(), maxDt = Number(config.time?.maxDt ?? 0.05);
  function frame(nowTs) { if (frameCrashed) return; try {
    const rawDt = Math.max(0, (nowTs - lastTs) / 1000); lastTs = nowTs; const pacedDt = Math.min(0.1, rawDt * (cinemaHub ? cinemaHub.slowMo.getScale() : 1));
    const simDt = computeSimDt(pacedDt, clock.getSpeed(), maxDt);
    clock.advance(pacedDt); const curGSec = clock.getState().totalGameSeconds; const dGSec = Math.max(0, curGSec - lastClockGameSec); lastClockGameSec = curGSec; if (botManager.isSpawned() && dGSec > 0) tickDifficultyHours(dGSec);
    const timeInfo = clock.getTime(), subSteps = Math.max(1, clock.getSpeed());
    for (let s = 0; s < subSteps && clock.getSpeed() > 0; s += 1) { botManager.update(pacedDt, zombieManager.getZombies(), { steps: 1 }); zombieManager.update(pacedDt, botManager.getBots(), { steps: 1 }); }
    const liveZombies = zombieManager.getZombies();
    if (botManager.isSpawned() && clock.getSpeed() > 0) { if (replayDriver) { if (replayDriver.step({ bots: botManager.getBots(), botManager, world, config, gameTimeSec: botManager.getElapsedGameSec() }) > 0) syncAiHud(); } else { aiController.update({ bots: botManager.getBots(), botManager, world, clock, zombies: liveZombies }); saveCtrl.tick(rawDt, false); } }
    if (botManager.isSpawned() && !startDayCtl?.isWaiting()) helicopter.update(timeInfo, botManager.getBots()); // L3.20.18: radio waits for Start Day heliVisual.update(simDt || rawDt, botManager.isSpawned() ? botManager.getBots() : null);
    botRenderer.sync(botManager.getBots(), simDt, timeInfo); fxPopups.update(rawDt); if (cinemaHub) cinemaHub.update(rawDt, { bots: botManager.getBots(), zombies: liveZombies });
    zombieRenderer.sync(zombieManager.getZombies(), simDt); overlays.syncZombiePaths(zombieManager.getZombies());
    const selT = botPanel.getSelectedTarget(), folT = followCam.getFollowed();
    debugAgentOverlay.sync(rawDt, { bots: botManager.getBots(), getBotGoal: botManager.getBotGoal, selectedBotId: (selT?.kind === 'bot' ? selT.id : null) || (folT?.kind === 'bot' ? folT.id : null), timeInfo });
    botPanel.update();

    lighting.update(timeInfo); lampMood.update(timeInfo);
    const needFrameGeo = storyCam.isEnabled() || followCam.isActive();
    const frameVols = needFrameGeo ? world.getRuleVolumesRaw() : null, frameBldgs = needFrameGeo ? cachedBuildings : null;
    if (storyCam.isEnabled()) {
      if (timeInfo.day !== lastStoryDay) { lastStoryDay = timeInfo.day; const sub = timeInfo.day === 30 ? 'EXTRACTION DAY' : ([7, 14, 21].includes(timeInfo.day) ? 'HORDE NIGHT AHEAD' : (timeInfo.day >= 26 ? 'SIEGE NIGHT AHEAD' : 'DAWN')); storyOverlay.showDayCard(`DAY ${timeInfo.day}`, sub); }
      storyCam.update({ nowMs: nowTs, bots: botManager.getBots(), zombies: liveZombies, botManager, socialSystem: socialSys, isDialogueSpeaking: chatUi.hasActiveBubble(), timeInfo, volumes: frameVols, buildings: frameBldgs, tileSizeM: mapInfo.tileSizeM, world, helicopter });
    } else lastStoryDay = timeInfo.day;
    if (followCam.isActive()) {
      followCam.update(rawDt, frameVols);
      mapRenderer.setDollhouseState(indoorView.update(rawDt, { followCam, volumes: frameVols, buildings: frameBldgs, tileSizeM: mapInfo.tileSizeM }));
      const ft = followCam.getTarget(); lighting.focusShadowOn(ft.x, ft.z); mapRenderer.update(ft);
      clutterPass.update(followCam.camera);
      worldRenderer.render(followCam.camera);
    } else {
      mapRenderer.setDollhouseState(indoorView.update(rawDt, {})); cameraRig.update(rawDt);
      const rt = cameraRig.getTarget(); lighting.focusShadowOn(rt.x, rt.z); mapRenderer.update(rt);
      clutterPass.update(cameraRig.camera);
      worldRenderer.render(cameraRig.camera);
    }
    const folBot = followCam.getFollowed()?.kind === 'bot' ? followCam.getFollowed().body : null;
    const activePlace = folBot ? resolvePlaceName(world, folBot.x, folBot.z) : '';
    syncCamButton(); hud.update(timeInfo, activePlace); if (strategyHud) strategyHud.update(timeInfo);
    const rawRecNow = recorder.isRecording() || Boolean(autoClip?.isRecordingRaw()) || Boolean(broadcastRec?.isRecordingRaw());
    chatUi.update(rawDt, { bots: botManager.getBots(), camera: activeCam(), domElement: worldRenderer.domElement, show3dBubbles: false }); // v2.L3.20.6: keep DOM bubbles on screen while recording; recordings get them from recordBubbleOverlay.js
    if (castStrip) castStrip.update(false, timeInfo.day);
    hud.updateOffscreenCast({ bots: botManager.getBots(), botLog: botManager.botLog, followedBotId: folBot?.id || null, visible: Boolean(folBot && botManager.isSpawned() && !isAnyCleanRec()) });
    if (socialSys && !storyCam.isEnabled()) socialSys.getSubsystems().drama.tickSpotlight({ nowMs: nowTs, followCam, isRecording: recorder.isRecording() });
    hud.setRecordingState(recorder.isRecording(), recorder.getElapsedLabel(), { isBroadcastRec: Boolean(broadcastRec?.isRecording()), bcElapsed: broadcastRec?.getElapsedLabel?.() || '00:00', isAutoRec: Boolean(autoClip?.getStatus?.()?.recording) });
    const sceneInfo = storyCam.getActiveSceneInfo(); if (storyOverlay) storyOverlay.update(rawDt, { storyOn: storyCam.isEnabled(), caption: storyCam.getCaptionState(), autoClipStatus: autoClip?.getStatus() });
    if (radioBannerTimer > 0) { radioBannerTimer -= Math.min(rawDt, 0.1); if (radioBannerTimer <= 0) activeRadioBanner = null; }
    const bubbleOpts = { bubbles: chatUi.getActiveBubbles(), bots: botManager.getBots(), camera: activeCam(), viewW: worldRenderer.domElement.clientWidth, viewH: worldRenderer.domElement.clientHeight };
    if (recorder.isRecording()) rawMirror.draw(bubbleOpts);
    const bcFrameOpts = { ...bubbleOpts, config, timeInfo, bots: botManager.getBots(), botManager, socialSystem: socialSys, aiSettings: getAiSettings(config), followedBot: folBot, placeName: activePlace, activeSubtitle: chatUi.getActiveSubtitle(), radioBanner: activeRadioBanner, eventToast: cinemaHub?.getEventToast?.() || '' };
    if (broadcastRec?.isRecording()) broadcastRec.drawFrame(bcFrameOpts);
    if (autoClip && botManager.isSpawned()) autoClip.update(rawDt, { nowMs: nowTs, ...bcFrameOpts, isDialogueSpeaking: chatUi.hasActiveBubble(), ...sceneInfo, subjectTag: nameTag(sceneInfo.subjectTag) });
    if (fightCamDbg) fightCamDbg.update(storyCam.isEnabled() && fightCam ? fightCam.formatDebugText() : '');
    hlPollAccum += rawDt; if (hlPollAccum >= 0.5) { hlPollAccum = 0; pollHighlightsNow(); buildClipTick(); }
    fpsFrames += 1; fpsAccum += rawDt; if (fpsAccum >= 0.5) { debugPanel.setPerfStats({ fps: fpsFrames / fpsAccum, calls: worldRenderer.renderer.info.render.calls, assetStats }); fpsFrames = 0; fpsAccum = 0; }
    } catch (err) { frameCrashed = true; showCrash('frame', err); return; }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
boot().catch((err) => console.error('[v2] Boot failed:', err));

