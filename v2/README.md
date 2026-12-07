# Zombie Sim v2 — Layer 1 (World Only)

Current build: **v2.L1.0** (Step 3 — Map Loader, `town.json` & Coloured Map Renderer).

## Included through Step 3
- `v2/data/maps/town.json`: approved 96×96 town layout (192 m × 192 m, 2 m tiles) with 64×64 SW town core, dense jungle rim, North Road, Main Street, Elm Street, Maple Avenue, East Road, Army Road, 25 building footprints, Maple open yard, Park + Pond, Hospital Helipad, Army Base perimeter wall + South Gate + Army LZ, 13 parked cars, 4 military vehicles, 55 street lamps, 515 trees, 280 bushes, and 45 named places.
- Pure map loader & query API (`src/world/mapLoader.js`, `src/world/query.js`, `src/world/worldIndex.js`) with zero Three.js/DOM dependencies and zero hardcoded map coordinates — swap maps with `?map=<name>` without code changes.
- Data-driven `src/render/mapRenderer.js` painting the terrain grid, road dashes, helipad markings, labelled real-height building footprints, and instanced walls/trees/bushes/lamps/vehicles.
- Full 192 m × 192 m camera panning (touch drag/pinch/twist, desktop drag/wheel/WASD/arrows) with `Home` framing `home_base` (Maple House).
- Step 1–2 clock, `autoScale.js`, 1 m ground grid toggle, and 1.75 m / 4.5 m Scale Check panel preserved.

## Running
Serve the repository root via HTTP (or GitHub Pages) and open `v2/index.html` (or `v2/index.html?debug=1`).

## Credits
3D assets for Layer 1 are provided under CC0 1.0 by **Kenney.nl** and **Quaternius** (see `CREDITS.md`).
