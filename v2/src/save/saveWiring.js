// === SAVE_WIRING ===
// Browser helper connecting runSave, decisionLog, replay downloads, and toast notices to main.js.

import { buildRunSave, applyRunSave } from './runSave.js';

function downloadJsonFile(filename, obj) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* ignore */ } }, 15000);
}

export function showNoticeToast(rootElement, text, durationMs = 4000) {
  if (!rootElement || !text) return;
  const el = document.createElement('div');
  el.className = 'rec-toast';
  el.textContent = String(text);
  rootElement.appendChild(el);
  setTimeout(() => { el.remove(); }, durationMs);
}

// === CREATE_SAVE_CONTROLLER ===
export function createSaveController({
  version, seed, config, world, botManager, zombieManager, clock,
  decisionLog, runSaveStore, aiController, helicopter = null, onStateRestored,
}) {
  const everyRealSec = Math.max(5, Number(config?.save?.everyRealSec ?? 30));
  let saveAccumSec = 0;

  function snapshotNow() {
    return buildRunSave({ world, botManager, zombieManager, clock, seed, decisionLog, helicopter, version });
  }

  function triggerAutoSave() {
    if (!botManager.isSpawned() || runSaveStore.isSaving()) return;
    const snap = snapshotNow();
    if (snap) runSaveStore.save(snap);
  }

  function tick(rawDt, replayActive) {
    if (replayActive || !botManager.isSpawned() || clock.getSpeed() <= 0) return;
    saveAccumSec += Math.max(0, Number(rawDt) || 0);
    if (saveAccumSec >= everyRealSec) {
      saveAccumSec = 0;
      triggerAutoSave();
    }
  }

  function downloadSave() {
    const snap = snapshotNow();
    if (!snap) return { ok: false, message: 'Nothing to save yet.' };
    downloadJsonFile(`zombie-sim-save-${version}-seed${seed}.json`, snap);
    return { ok: true, message: 'Save JSON downloaded.' };
  }

  function downloadReplay() {
    const data = decisionLog.toJSON();
    downloadJsonFile(`zombie-sim-replay-${version}-seed${seed}.json`, data);
    return { ok: true, message: `Replay log downloaded (${data.entries.length} entries).` };
  }

  function loadSaveObject(parsed) {
    const res = applyRunSave(parsed, { world, botManager, zombieManager, clock, decisionLog, helicopter });
    if (res.ok) {
      aiController.resetAfterLoad({ bots: botManager.getBots(), botManager, clock });
      if (typeof onStateRestored === 'function') onStateRestored();
    }
    return res;
  }

  async function resumeLastSave() {
    const saved = await runSaveStore.load();
    if (!saved) return { ok: false, reason: 'no_save' };
    return loadSaveObject(saved);
  }

  return { triggerAutoSave, tick, downloadSave, downloadReplay, loadSaveObject, resumeLastSave };
}
