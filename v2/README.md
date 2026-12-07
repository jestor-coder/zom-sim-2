# Zombie Sim v2 — Layer 1 (World Only)

Current build: **v2.L1.0** (Step 4 — Tags, Nav Grid, Pathfinding, Collision Volumes & World Check).

## Included through Step 4
- **Permanent `town.json` layout update:** Police Station (`(54, 78) 10×9`, door N onto Elm Street) and Police Parking (`(54, 87) 10×5` + 3 police cars) swapped permanently with Warehouse (`(54, 43) 10×8`, door N onto North Road) and Junkyard (`(54, 53) 10×5` + 3 civilian cars). `v2/data/maps/town.json` is now the single source of truth; `v2/data/lootTables.json` matches by place ID.
- **Pure World Navigation & Collision (`src/world/`):**
  - `tags.js` — canonical tag predicates and blocker rules (broken/unboarded windows, locked doors, stumps, breakable walls).
  - `navGrid.js` — generated dynamically from loaded terrain + `blocksMove` objects (`survivor` / `zombie` modes).
  - `pathfinding.js` — A* with 4-cardinal + non-corner-cutting diagonals, `adjacent: true`, and `floodFill`.
  - `collision.js` — single rule-volume collision world (footprints + persistent roofs + walls + props), `sweepMove` (≤ 0.25-tile sub-steps + axis slide), and `isSegmentClear`.
  - `mutators.js` — single writer for world mutations (`setTag`, `setLocked`, `setGlass`, `setBoarded`, `setTreeAlive`, `setSegmentState`).
- **World Check (`v2/check.html` + pure `src/debug/worldCheck.js`):** WebGL-free verification page running WC-01, WC-02, WC-09, WC-10, WC-11, and WC-12 on any loaded map, with Run / Copy / Download report / Open game buttons.
- **Debug overlays:** `1m Grid`, `Scale`, `Nav` (walkable grid + sample paths), and `Volumes` (rule footprints & roofs).

## Running
Serve the repository root via HTTP (or GitHub Pages) and open `v2/check.html` or `v2/index.html?debug=1`.

## Credits
3D assets for Layer 1 are provided under CC0 1.0 by **Kenney.nl** and **Quaternius** (see `CREDITS.md`).
