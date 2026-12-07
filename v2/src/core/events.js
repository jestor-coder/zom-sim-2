// === CORE_EVENTS ===
// Pure event bus (no three, no DOM, no window).
export function createEventBus() {
  const listeners = new Map();

  function on(type, handler) {
    let set = listeners.get(type);
    if (!set) {
      set = new Set();
      listeners.set(type, set);
    }
    set.add(handler);
    return () => off(type, handler);
  }

  function off(type, handler) {
    const set = listeners.get(type);
    if (set) set.delete(handler);
  }

  function emit(type, payload) {
    const set = listeners.get(type);
    if (!set) return;
    for (const handler of [...set]) {
      handler(payload);
    }
  }

  return { on, off, emit };
}
