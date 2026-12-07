# Changelog — Zombie Sim v2 Layer 1

## v2.L1.0 — Step 2: Settings, Auto-Scale, 1 m Grid & 1.75 m Reference Figure
- Expanded `data/settings.json` with the full real-world `scale.targets` table, perception ranges, build/inventory/22-item data, overlay styling, and scale-check tunables.
- Added pure seeded PRNG (`src/core/rng.js`).
- Added `src/assets/autoScale.js` with uniform height/length/building normalization, caching, `minY = 0` grounding, `SCALE_WARN`/`ASSET_FAIL` logging, and real-size placeholder boxes.
- Added `src/render/overlays.js` (1 m ground grid toggle) and `src/render/scaleCheck.js` (auto-scaled 1.75 m reference figure + 4.5 m sample sedan box with 3D labels and bounding wireframes).
- Added `src/ui/debugPanel.js` (labelled PASS/FAIL scale readout) and HUD toggle buttons (`1m Grid`, `Scale`).

## v2.L1.0 — Step 1: Scaffold
- Created `v2/` folder structure, `index.html`, `src/version.js`, pure core/clock modules, empty ground renderer, lighting, camera rig, and HUD.
