# Zombie Sim v2 — Layer 1 (World Only)

Current build: **v2.L1.0** (Step 7 — Asset Manifest, GLTF Auto-Scale, Exact Building Footprint Fit, Furniture Box Auto-Scale, Beauty Pass & Alignment Checks).

## Included through Step 7
- **Exact building footprint fit + `WC-12D`:** Every building exterior (Maple House, Houses 1–8, commercial, civic, industrial, army) fits its `town.json` footprint width and depth (`<= 0.3 m`, verified by `WC-12D`), keeping height proportional and doors aligned with `facing` and hollow walls.
- **Exact furniture `autoScale` + extended `WC-12B`:** Every Kenney Furniture Kit model goes through `autoScale.js` to its `settings.json` dimensions on all 3 axes; `WC-12B` verifies both collision boxes and live rendered mesh bounds (`±10%`).
- **Wall & window alignment + `WC-12C`:** Watertight `0.34 m` walls and windows sit directly on the rendered wall line (`<= 0.2 m`).
- **Manifest, GLTF cache & beauty pass:** `73` explicit case-sensitive paths from `ASSETS.md`, startup loading bar, GPU instancing, 30 m furniture culling, `Roofs` cutaway toggle, readable building signboards, and non-blocking clutter.

## Running
Serve the repository root via HTTP (or GitHub Pages) and open `v2/check.html` or `v2/index.html?debug=1`.

## Credits
3D assets are provided under CC0 1.0 by **Kenney.nl** and **Quaternius** (see `CREDITS.md`).
