// === MUTATORS ===
// Single writer for all world state mutations (PURE: no Three.js, no DOM, no window).
// Every mutator validates, logs one line, refreshes nav/collision caches, and emits world:changed.

export function createWorldMutators(state, { navGrid, collision }) {
  function commitChange(type, id, details = {}) {
    navGrid.rebuild();
    collision.rebuildVolumes();
    if (state.log) {
      state.log.info('MUTATE', `${type} ${id}`, details);
    }
    if (state.events) {
      state.events.emit('world:changed', { type, id, ...details });
    }
  }

  function getMutable(id) {
    return state.objectsById.get(id) || null;
  }

  function setTag(id, tag, enabled = true) {
    const obj = getMutable(id);
    if (!obj || typeof tag !== 'string' || !tag) return false;
    const has = obj.tags.includes(tag);
    if (enabled && !has) {
      obj.tags.push(tag);
      commitChange('setTag', id, { tag, enabled: true });
      return true;
    }
    if (!enabled && has) {
      obj.tags = obj.tags.filter((t) => t !== tag);
      commitChange('setTag', id, { tag, enabled: false });
      return true;
    }
    return false;
  }

  function setLocked(id, locked) {
    const obj = getMutable(id);
    if (!obj) return false;
    const next = Boolean(locked);
    if (obj.props.locked === next) return true;
    obj.props.locked = next;
    commitChange('setLocked', id, { locked: next });
    return true;
  }

  function setGlass(id, glassState) {
    const obj = getMutable(id);
    if (!obj) return false;
    if (glassState !== 'intact' && glassState !== 'broken') return false;
    if (obj.props.glass === glassState) return true;
    obj.props.glass = glassState;
    commitChange('setGlass', id, { glass: glassState });
    return true;
  }

  function setBoarded(id, boarded) {
    const obj = getMutable(id);
    if (!obj) return false;
    const next = Boolean(boarded);
    if (obj.props.boarded === next) return true;
    obj.props.boarded = next;
    commitChange('setBoarded', id, { boarded: next });
    return true;
  }

  function setTreeAlive(id, alive) {
    const obj = getMutable(id);
    if (!obj || obj.kind !== 'tree') return false;
    const next = Boolean(alive);
    if (obj.props.alive === next) return true;
    obj.props.alive = next;
    commitChange('setTreeAlive', id, { alive: next });
    return true;
  }

  function setSegmentState(id, segmentState) {
    const obj = getMutable(id);
    if (!obj) return false;
    const broken = segmentState === 'broken' || segmentState === 'destroyed';
    obj.props.state = String(segmentState);
    obj.props.broken = broken;
    commitChange('setSegmentState', id, { state: obj.props.state, broken });
    return true;
  }

  return {
    setTag,
    setLocked,
    setGlass,
    setBoarded,
    setTreeAlive,
    setSegmentState,
  };
}
