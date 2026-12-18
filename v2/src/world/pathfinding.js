// === PATHFINDING ===
// Pure A* pathfinding + flood fill on navGrid (no Three.js, no DOM, no window).
// 4 cardinal neighbors + 4 diagonals ONLY when both adjacent cardinals are walkable (no corner cutting).

const SQRT2 = Math.SQRT2;
const CARDINAL_DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
const ALL_DIRS = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, SQRT2],
  [1, -1, SQRT2],
  [-1, 1, SQRT2],
  [-1, -1, SQRT2],
];

function parseTile(pt) {
  if (!pt) return null;
  if (Array.isArray(pt) && pt.length >= 2) {
    return { tx: Math.floor(pt[0]), tz: Math.floor(pt[1]) };
  }
  if (Number.isFinite(pt.tx) && Number.isFinite(pt.tz)) {
    return { tx: Math.floor(pt.tx), tz: Math.floor(pt.tz) };
  }
  return null;
}

function octileHeuristic(ax, az, bx, bz) {
  const dx = Math.abs(ax - bx);
  const dz = Math.abs(az - bz);
  return Math.max(dx, dz) + (SQRT2 - 1) * Math.min(dx, dz);
}

// === MIN_HEAP ===
function createMinHeap() {
  const nodes = [];

  function push(key, f) {
    nodes.push({ key, f });
    let i = nodes.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (nodes[parent].f <= nodes[i].f) break;
      const tmp = nodes[parent];
      nodes[parent] = nodes[i];
      nodes[i] = tmp;
      i = parent;
    }
  }

  function pop() {
    if (nodes.length === 0) return null;
    const top = nodes[0];
    const last = nodes.pop();
    if (nodes.length > 0) {
      nodes[0] = last;
      let i = 0;
      const n = nodes.length;
      while (true) {
        let smallest = i;
        const left = i * 2 + 1;
        const right = left + 1;
        if (left < n && nodes[left].f < nodes[smallest].f) smallest = left;
        if (right < n && nodes[right].f < nodes[smallest].f) smallest = right;
        if (smallest === i) break;
        const tmp = nodes[i];
        nodes[i] = nodes[smallest];
        nodes[smallest] = tmp;
        i = smallest;
      }
    }
    return top;
  }

  return {
    push,
    pop,
    get size() {
      return nodes.length;
    },
  };
}

export function createPathfinder(navGrid, size) {
  const total = size * size;
  const gScorePool = new Float64Array(total), cameFromPool = new Int32Array(total), seenStampPool = new Uint32Array(total), closedStampPool = new Uint32Array(total);
  let astarStamp = 0;

  function toIndex(tx, tz) {
    return tz * size + tx;
  }

  function canStep(cx, cz, dx, dz, opts) {
    const nx = cx + dx;
    const nz = cz + dz;
    if (!navGrid.isWalkable(nx, nz, opts)) return false;
    // Prevent diagonal corner cutting: both flanking cardinal tiles must be walkable
    if (dx !== 0 && dz !== 0) {
      if (!navGrid.isWalkable(cx + dx, cz, opts)) return false;
      if (!navGrid.isWalkable(cx, cz + dz, opts)) return false;
    }
    return true;
  }

  function reconstructPath(cameFrom, endIdx) {
    const path = [];
    let cur = endIdx;
    while (cur !== -1) {
      const tx = cur % size;
      const tz = Math.floor(cur / size);
      path.push({ tx, tz });
      cur = cameFrom[cur];
    }
    path.reverse();
    return path;
  }

  // === FIND_PATH ===
  function findPath(rawFrom, rawTo, options = {}) {
    const from = parseTile(rawFrom);
    const to = parseTile(rawTo);
    if (!from || !to) return null;

    const mode = options.mode === 'zombie' ? 'zombie' : 'survivor';
    const adjacent = Boolean(options.adjacent);
    const maxExpanded = Number.isFinite(options.maxExpanded) ? options.maxExpanded : total * 2;
    const opts = { mode };

    if (!navGrid.isWalkable(from.tx, from.tz, opts)) return null;
    if (!navGrid.inBounds(to.tx, to.tz)) return null;

    const goalIndices = new Set();
    if (adjacent) {
      if (navGrid.isWalkable(to.tx, to.tz, opts)) {
        goalIndices.add(toIndex(to.tx, to.tz));
      }
      for (const [dx, dz] of CARDINAL_DIRS) {
        const ax = to.tx + dx;
        const az = to.tz + dz;
        if (navGrid.isWalkable(ax, az, opts)) {
          goalIndices.add(toIndex(ax, az));
        }
      }
    } else {
      if (!navGrid.isWalkable(to.tx, to.tz, opts)) return null;
      goalIndices.add(toIndex(to.tx, to.tz));
    }

    if (goalIndices.size === 0) return null;

    const startIdx = toIndex(from.tx, from.tz);
    if (goalIndices.has(startIdx)) {
      return [{ tx: from.tx, tz: from.tz }];
    }

    astarStamp += 1;
    if (astarStamp >= 0xFFFFFFFE) { seenStampPool.fill(0); closedStampPool.fill(0); astarStamp = 1; }
    const st = astarStamp;
    const gScore = gScorePool, cameFrom = cameFromPool;
    seenStampPool[startIdx] = st; gScore[startIdx] = 0; cameFrom[startIdx] = -1;
    const open = createMinHeap();
    open.push(startIdx, octileHeuristic(from.tx, from.tz, to.tx, to.tz));

    let expanded = 0;
    while (open.size > 0 && expanded < maxExpanded) {
      const current = open.pop();
      const curIdx = current.key;
      if (closedStampPool[curIdx] === st) continue;
      closedStampPool[curIdx] = st;
      expanded += 1;

      if (goalIndices.has(curIdx)) {
        return reconstructPath(cameFrom, curIdx);
      }

      const cx = curIdx % size;
      const cz = Math.floor(curIdx / size);
      const baseG = gScore[curIdx];

      for (const [dx, dz, stepCost] of ALL_DIRS) {
        if (!canStep(cx, cz, dx, dz, opts)) continue;
        const nx = cx + dx;
        const nz = cz + dz;
        const nIdx = toIndex(nx, nz);
        if (closedStampPool[nIdx] === st) continue;

        const extraCost = typeof navGrid.getStepExtraCost === 'function' ? navGrid.getStepExtraCost(nx, nz, opts) : 0;
        const tentativeG = baseG + stepCost + extraCost;
        const prevG = seenStampPool[nIdx] === st ? gScore[nIdx] : Infinity;
        if (tentativeG < prevG) {
          seenStampPool[nIdx] = st;
          gScore[nIdx] = tentativeG;
          cameFrom[nIdx] = curIdx;
          const h = octileHeuristic(nx, nz, to.tx, to.tz);
          open.push(nIdx, tentativeG + h);
        }
      }
    }

    return null;
  }

  // === FLOOD_FILL ===
  function floodFill(rawStart, options = {}) {
    const start = parseTile(rawStart);
    if (!start) return new Set();

    const mode = options.mode === 'zombie' ? 'zombie' : 'survivor';
    const opts = { mode };
    const extraBlocked = options.extraBlocked instanceof Set ? options.extraBlocked : null;

    const startKey = `${start.tx},${start.tz}`;
    if (!navGrid.isWalkable(start.tx, start.tz, opts)) return new Set();
    if (extraBlocked && extraBlocked.has(startKey)) return new Set();

    const visited = new Set([startKey]);
    const queue = [start.tx, start.tz];
    let head = 0;

    while (head < queue.length) {
      const cx = queue[head];
      const cz = queue[head + 1];
      head += 2;

      for (const [dx, dz] of CARDINAL_DIRS) {
        const nx = cx + dx;
        const nz = cz + dz;
        if (!navGrid.isWalkable(nx, nz, opts)) continue;
        const key = `${nx},${nz}`;
        if (visited.has(key)) continue;
        if (extraBlocked && extraBlocked.has(key)) continue;
        visited.add(key);
        queue.push(nx, nz);
      }
    }

    return visited;
  }

  return {
    findPath,
    floodFill,
  };
}
