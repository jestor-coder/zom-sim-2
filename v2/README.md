# Zombie Sim v2 — Layer 1 (World Only) — `v2.L1.0`

Complete, data-driven, real-scale Layer 1 world ready for phone testing and Layer 1 Lock.

## Architecture & Features
- **Pure World Layer (`src/world/`, `src/core/`, `src/clock/`, `src/camera/cameraClamp.js`, `src/debug/`):** Zero Three.js, DOM, or `window` imports. Public contract exported exclusively via `src/world/worldIndex.js`:
  - Data-driven map loading (`loadMap`, `parseMap`) — `v2/data/maps/town.json` (96×96, 2 m tiles = 192 m × 192 m, permanent Police Station ↔ Warehouse swap).
  - Queries (`objectsWith`, `getObject`, `objectAt`, `interactionPoint`, `getTileType`, `isWalkable`, `findPath`, `sweepMove`, `isSegmentClear`, `hasLineOfSight`, `inViewCone`, `whoHears`, `getRuleVolumes`, `getPlaces`, `resolvePlace`, `getTime`, `getSeed`, `getSnapshot`).
  - Single-writer mutators (`setTag`, `setLocked`, `setGlass`, `setBoarded`, `setTreeAlive`, `setSegmentState`, `breakObject`, `barricade`, `resetBreakable`, `putInContainer`, `takeFromContainer`, `syncMeshBounds`, `loadSnapshot`, `resetWorld`, `emitNoise`).
- **Modular Buildings, Interiors & Scale (`src/render/`, `src/assets/`):** Tile-by-tile Kenney Furniture Kit buildings, procedural gable & flat-parapet code roofs, per-building palette tinting, visual-only multi-storey upper floors, seeded furnishings & strict 22-item v2 loot chart (7 guaranteed antibiotics), real-world `autoScale.js` with `Collision = Mesh` (`±5%`), GPU instancing, and 30 m furniture culling.
- **Lighting, Camera & Seekable Recorder (`src/render/lighting.js`, `src/camera/`, `src/record/`):** Smooth 24-hour day/night cycle, critically damped non-wobbling camera clamped against walls and hidden roofs, and 30 fps canvas recorder preferring MP4 (avc1) with EBML WebM duration patching (`webmDuration.js`) for seekable playback + in-game `WC-17` self-test.
- **World Check (`v2/check.html` + `?debug=1`):** Runs `WC-01`–`WC-20` with Run, Copy report, Download report, Open game, and Run scale check buttons.

## Running
Serve the repository root via HTTP (or GitHub Pages) and open `v2/check.html` or `v2/index.html?debug=1`.

## Credits
3D assets are provided under CC0 1.0 by **Kenney.nl** and **Quaternius** (see `CREDITS.md`).
