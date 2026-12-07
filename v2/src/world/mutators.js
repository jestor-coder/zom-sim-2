// === MUTATORS ===
// Single writer for all world state mutations (PURE: no Three.js, no DOM, no window).
// Every mutator validates, logs one line, refreshes nav/collision caches, and emits world:changed.

export function createWorldMutators(state, { navGrid, collision }) {
  function commitChange(type, id, details = {}, options = {}) {
    navGrid.rebuild();
    collision.rebuildVolumes();
    if (!options.silent) {
      if (state.log) state.log.info('MUTATE', `${type} ${id}`, details);
      if (state.events) state.events.emit('world:changed', { type, id, ...details });
    }
  }

  function getMutable(id) {
    return state.objectsById.get(id) || null;
  }

  function setTag(id, tag, enabled = true, options = {}) {
    const obj = getMutable(id);
    if (!obj || typeof tag !== 'string' || !tag) return false;
    const has = obj.tags.includes(tag);
    if (enabled && !has) {
      obj.tags.push(tag);
      commitChange('setTag', id, { tag, enabled: true }, options);
      return true;
    }
    if (!enabled && has) {
      obj.tags = obj.tags.filter((t) => t !== tag);
      commitChange('setTag', id, { tag, enabled: false }, options);
      return true;
    }
    return false;
  }

  function setLocked(id, locked, options = {}) {
    const obj = getMutable(id);
    if (!obj) return false;
    const next = Boolean(locked);
    if (obj.props.locked === next) return true;
    obj.props.locked = next;

    if (obj.kind === 'door' && obj.props.buildingId) {
      const bldg = getMutable(obj.props.buildingId);
      if (bldg && Array.isArray(bldg.props.doors)) {
        for (const d of bldg.props.doors) {
          if (d.id === obj.id) d.locked = next;
        }
        bldg.props.locked = bldg.props.doors.every((d) => Boolean(d.locked));
      }
    } else if (obj.kind === 'building' && Array.isArray(obj.props.doorIds)) {
      for (const doorId of obj.props.doorIds) {
        const doorObj = getMutable(doorId);
        if (doorObj) doorObj.props.locked = next;
      }
      if (Array.isArray(obj.props.doors)) {
        for (const d of obj.props.doors) d.locked = next;
      }
    }

    commitChange('setLocked', id, { locked: next }, options);
    return true;
  }

  function setGlass(id, glassState, options = {}) {
    const obj = getMutable(id);
    if (!obj || (glassState !== 'intact' && glassState !== 'broken')) return false;
    if (obj.props.glass === glassState) return true;
    obj.props.glass = glassState;
    commitChange('setGlass', id, { glass: glassState }, options);
    return true;
  }

  function setBoarded(id, boarded, options = {}) {
    const obj = getMutable(id);
    if (!obj) return false;
    const next = Boolean(boarded);
    if (obj.props.boarded === next) return true;
    obj.props.boarded = next;
    commitChange('setBoarded', id, { boarded: next }, options);
    return true;
  }

  function setTreeAlive(id, alive, options = {}) {
    const obj = getMutable(id);
    if (!obj || obj.kind !== 'tree') return false;
    const next = Boolean(alive);
    if (obj.props.alive === next) return true;
    obj.props.alive = next;
    commitChange('setTreeAlive', id, { alive: next }, options);
    return true;
  }

  function setSegmentState(id, segmentState, options = {}) {
    const obj = getMutable(id);
    if (!obj) return false;
    const broken = segmentState === 'broken' || segmentState === 'destroyed';
    obj.props.state = String(segmentState);
    obj.props.broken = broken;
    commitChange('setSegmentState', id, { state: obj.props.state, broken }, options);
    return true;
  }

  return { setTag, setLocked, setGlass, setBoarded, setTreeAlive, setSegmentState };
}
