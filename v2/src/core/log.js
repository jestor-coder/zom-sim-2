// === CORE_LOG ===
// Pure structured ring-buffer logger (no three, no DOM, no window).
export function createLogger(maxEntries = 500) {
  const entries = [];

  function push(level, tag, message, data = null) {
    const entry = { level, tag, message, data };
    entries.push(entry);
    if (entries.length > maxEntries) entries.shift();
    return entry;
  }

  return {
    info: (tag, message, data) => push('INFO', tag, message, data),
    warn: (tag, message, data) => push('WARN', tag, message, data),
    error: (tag, message, data) => push('ERROR', tag, message, data),
    getEntries: () => entries.map((e) => ({ ...e })),
    clear: () => { entries.length = 0; },
  };
}
