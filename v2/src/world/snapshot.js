// === SNAPSHOT ===
// Pure world state serialization, restoration, and reset (NO Three.js, NO DOM, NO window).

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

export function createSnapshotManager(state, { rebuildIndexes, navGrid, collision }) {
  let baselineSnapshot = null;

  function getSnapshot() {
    return cloneJson({
      version: state.config?.version || 'v2.L1.0',
      mapId: state.map.id,
      seed: state.rng ? state.rng.getSeed() : state.map.seedDefault,
      clock: state.clock ? state.clock.getState() : null,
      objects: state.objects,
    });
  }

  function loadSnapshot(snap, options = {}) {
    if (!snap || typeof snap !== 'object' || !Array.isArray(snap.objects)) {
      return false;
    }
    if (snap.mapId && snap.mapId !== state.map.id) {
      return false;
    }

    const restoredObjects = cloneJson(snap.objects);
    state.objects.length = 0;
    for (const obj of restoredObjects) {
      state.objects.push(obj);
    }

    rebuildIndexes();
    if (state.clock && snap.clock) {
      state.clock.loadState(snap.clock);
    }
    navGrid.rebuild();
    collision.rebuildVolumes();

    const eventType = options.eventType || 'loadSnapshot';
    if (!options.silent) {
      if (state.log) {
        state.log.info('SNAPSHOT', `${eventType} (${state.objects.length} objects)`);
      }
      if (state.events) {
        state.events.emit('world:changed', { type: eventType, rebuildAll: true });
      }
    }
    return true;
  }

  function captureBaseline() {
    baselineSnapshot = getSnapshot();
    return baselineSnapshot;
  }

  function resetWorld(options = {}) {
    if (!baselineSnapshot) return false;
    return loadSnapshot(baselineSnapshot, { ...options, eventType: 'resetWorld' });
  }

  captureBaseline();

  return { getSnapshot, loadSnapshot, resetWorld, captureBaseline };
}
