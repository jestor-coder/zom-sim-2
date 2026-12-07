# Changelog — Zombie Sim v2 Layer 1

## v2.L1.0 — Step 3: Map Loader, `town.json` & Coloured Map Renderer
- Added `data/maps/town.json` transformed directly from the approved 96×96 layout (`v2-map-layout.png`, 0 terrain mismatches across 9,216 tiles, 25 buildings, Army Road, Army Base, helipads, pond, props, and places).
- Added pure world modules: `src/world/mapLoader.js`, `src/world/query.js`, and `src/world/worldIndex.js`.
- Added data-driven `src/render/mapRenderer.js` (terrain canvas texture, road dashes, helipad H pads, labelled real-metre building boxes, instanced walls/trees/bushes/lamps/vehicles).
- Updated `cameraRig.js`, `overlays.js`, `scaleCheck.js`, `debugPanel.js`, `settings.json`, `config.js`, and `main.js` to size bounds, grid, and home focus dynamically from the loaded map.

## v2.L1.0 — Step 2: Settings, Auto-Scale, 1 m Grid & 1.75 m Reference Figure
- Expanded `data/settings.json` with full `scale.targets`, perception, build/inventory/22-item data.
- Added `src/core/rng.js`, `src/assets/autoScale.js`, `src/render/overlays.js`, `src/render/scaleCheck.js`, and `src/ui/debugPanel.js`.

## v2.L1.0 — Step 1: Scaffold
- Created `v2/` folder structure, `index.html`, `src/version.js`, pure core/clock modules, renderer, lighting, camera rig, and HUD.
