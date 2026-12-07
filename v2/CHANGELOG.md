# Changelog — Zombie Sim v2 Layer 1

## v2.L1.0 — Step 7: Asset Manifest, GLTF Load, Auto-Scale, Instancing, Beauty Pass & Wall/Window Alignment Fix
- **Bug fix (wall & window collision alignment):** Moved `building_wall`, `door`, and `window` rule volumes onto the exact outer rendered wall line (`wallThicknessM = 0.34 m`, watertight corners) in `src/world/collision.js`, and wired `mapRenderer.js` to draw building walls directly from those rule volumes (`0.000 m` offset).
- Added **WC-12C** (`src/debug/worldCheck.js` + `src/debug/worldCheckHelpers.js`) failing if any wall or window collision volume is more than `0.2 m` from its drawn mesh (live Three.js bounds in `index.html`, canonical wall-line bounds in `check.html`).
- Added `src/assets/manifest.js` (exact case-sensitive paths from `ASSETS.md`, zero folder scanning) and `src/assets/gltfCache.js` (`GLTFLoader`, `SkeletonUtils.clone`, `autoScale`, instanced sub-mesh baking, `ASSET_FAIL` fallback).
- Upgraded `src/render/mapRenderer.js` & `src/render/scaleCheck.js` for instanced Kenney/Quaternius GLBs (buildings, cars, trees, bushes, lamps, army wall/gate, well, water filter, Furniture Kit interiors with 30 m culling, `Roofs` cutaway toggle).
- Added `src/render/beautyPass.js` (readable entrance signboards + dense non-blocking instanced clutter), startup loading bar in `index.html`, live FPS/draw-call/asset-fail readout in `debugPanel.js`, and expanded `CREDITS.md`.

## v2.L1.0 — Steps 1–6
- Scaffold, clock, autoScale, `town.json` (permanent Police Station ↔ Warehouse swap), rule-driven footprints (`WC-12B`), doors, windows, hollow furnished interiors, loot tables (`WC-06`, `WC-18`), collapsible debug panel.
