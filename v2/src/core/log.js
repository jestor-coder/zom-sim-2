// === LOG ===
// Pure ring-buffer logger (no DOM, no Three.js).

export function createLogger(maxEntries = 500) {
  const entries = [];
  let nextSeq = 1;

  function push(level, tag, message, data = null) {
    const entry = {
      seq: nextSeq,
      level,
      tag,
      message,
      data,
    };
    nextSeq += 1;
    entries.push(entry);
    if (entries.length > maxEntries) {
      entries.shift();
    }
    return entry;
  }

  return {
    info: (tag, message, data) => push('INFO', tag, message, data),
    warn: (tag, message, data) => push('WARN', tag, message, data),
    error: (tag, message, data) => push('ERROR', tag, message, data),
    getEntries: () => entries.map((e) => ({ ...e })),
    clear: () => {
      entries.length = 0;
    },
  };
}
