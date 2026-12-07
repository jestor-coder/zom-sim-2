// === RNG ===
// Pure deterministic seeded PRNG (mulberry32). No Three.js, no DOM, no window.

export function hashSeed(input) {
  if (typeof input === 'number' && Number.isFinite(input)) {
    return (Math.floor(input) >>> 0) || 1;
  }
  const str = String(input ?? '1337');
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) || 1;
}

export function createRng(seed = 1337) {
  const initialSeed = hashSeed(seed);
  let state = initialSeed;

  function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function range(min, max) {
    return min + next() * (max - min);
  }

  function int(min, maxInclusive) {
    const lo = Math.ceil(min);
    const hi = Math.floor(maxInclusive);
    return lo + Math.floor(next() * (hi - lo + 1));
  }

  function pick(items) {
    if (!Array.isArray(items) || items.length === 0) return undefined;
    return items[Math.floor(next() * items.length)];
  }

  function fork(salt) {
    const combined = (initialSeed ^ hashSeed(salt)) >>> 0;
    return createRng(combined || 1);
  }

  return {
    next,
    range,
    int,
    pick,
    fork,
    getSeed: () => initialSeed,
  };
}
