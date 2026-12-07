# Changelog — Zombie Sim v2 Layer 1

## v2.L1.0 — Step 4: Tags, Nav Grid, Pathfinding, Collision Volumes & World Check
- **Map data (permanent layout change):** Swapped `police_station` and `warehouse` in `data/maps/town.json`; moved `police_parking` and its 3 `police_car` vehicles to SE `(54, 87) 10×5` behind Police Station `(54, 78) 10×9` (facing N onto Elm Street); placed `warehouse` at NE `(54, 43) 10×8` (facing N onto North Road) with `junkyard` + 3 civilian cars at `(54, 53) 10×5`; updated `places` and added `data/lootTables.json` matching by place ID. Zero code hardcoding.
- Added pure world modules: `src/world/tags.js`, `src/world/navGrid.js`, `src/world/pathfinding.js`, `src/world/collision.js`, `src/world/mutators.js`.
- Added pure `src/debug/worldCheck.js` and WebGL-free `v2/check.html` (WC-01, WC-02, WC-09, WC-10, WC-11, WC-12).
- Added `Nav` and `Volumes` debug overlays to `src/render/overlays.js`, HUD toggles, and `debugPanel.js` World Check readout.

## v2.L1.0 — Step 3: Map Loader, `town.json` & Coloured Map Renderer
- Added `data/maps/town.json`, pure `mapLoader.js`/`query.js`/`worldIndex.js`, and data-driven `mapRenderer.js`.

## v2.L1.0 — Step 2: Settings, Auto-Scale, 1 m Grid & 1.75 m Reference Figure
- Expanded `data/settings.json` with full `scale.targets`, perception, build/inventory/22-item data; added `rng.js`, `autoScale.js`, `overlays.js`, `scaleCheck.js`, `debugPanel.js`.

## v2.L1.0 — Step 1: Scaffold
- Created `v2/` folder structure, `index.html`, `src/version.js`, pure core/clock modules, renderer, lighting, camera rig, and HUD.
