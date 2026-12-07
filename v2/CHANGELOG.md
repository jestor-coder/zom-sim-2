# Changelog — Zombie Sim v2 Layer 1

## v2.L1.0 — Step 7 (Fix Pass): Building Footprint Fit, Furniture Exact Auto-Scale & JS String Safety
- **Building footprint fit + `WC-12D`:** Updated `autoScale.js` and `gltfCache.js` so every building exterior (including Maple House and Houses 1–8) scales to its exact `town.json` footprint width and depth while keeping height proportional (`scaleY = min(scaleX, scaleZ)` with a `2.6 m` minimum clearance), aligned to `facing` and grounded at `y = 0`. Added `WC-12D` failing if any building's rendered model bounds are more than `0.3 m` off its footprint.
- **Furniture exact `autoScale` + extended `WC-12B`:** Marked all furniture models (and `water_filter`) with `fitBox: true` in `manifest.js` so `autoScale.js` fits all 3 axes to `settings.json` (fixing oversized white/grey shop/house counters, cabinets, and fridges). Extended `WC-12B` to compare live rendered mesh bounds against each blocker's collision box (`±10%`).
- **JS string literal fix:** Replaced accidental raw line breaks inside `worldCheck.js -> formatWorldCheckReport` with `\n` and enforced an automated JS string-literal newline scanner across all `.js` and `.html` files.

## v2.L1.0 — Step 7: Asset Manifest, GLTF Load, Auto-Scale, Instancing, Beauty Pass & Wall/Window Alignment
- Added `manifest.js`, `gltfCache.js`, `buildingRenderer.js`, `beautyPass.js`, `WC-12C`, loading bar, and expanded `CREDITS.md`.

## v2.L1.0 — Steps 1–6
- Scaffold, clock, autoScale, `town.json` (permanent Police Station ↔ Warehouse swap), rule-driven footprints (`WC-12B`), doors, windows, hollow furnished interiors, loot tables (`WC-06`, `WC-18`), collapsible debug panel.
