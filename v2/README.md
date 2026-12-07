# Zombie Sim v2 — Layer 1 (World Only)

Current build: **v2.L1.0** (Step 7 — Asset Manifest, GLTF Auto-Scale, Instanced Town, Beauty Pass & Exact Wall/Window Alignment).

## Included through Step 7
- **Wall & window collision alignment fix + `WC-12C`:** `collision.js` places every `building_wall` and `window`/`door` volume directly on the outer rendered wall line (`wallThicknessM = 0.34 m`, watertight corners) matching the drawn meshes to `0.000 m`. `WC-12C` fails if any wall or window collision box drifts more than `0.2 m` from its drawn mesh (verified against live Three.js mesh bounds in `index.html` and canonical outer wall geometry in `check.html`).
- **Explicit Asset Manifest & GLTF Cache (`src/assets/manifest.js`, `src/assets/gltfCache.js`):** Case-sensitive relative paths copied verbatim from `ASSETS.md` (zero folder scanning), loading bar on startup, one-time GLB load + `autoScale.js` normalization + GPU `InstancedMesh` baking, `SkeletonUtils.clone` for rigged reference figures, and graceful `ASSET_FAIL` logging with real-size placeholders if any pack is missing.
- **Full Low-Poly Kenney & Quaternius Town + Beauty Pass (`src/render/mapRenderer.js`, `src/render/beautyPass.js`):** Varied suburban houses (9 distinct models for Maple House + H1–H8), commercial shops/hospital/police/town hall, industrial warehouse & army base, graveyard church, real-scale cars/ambulance/police/armored army trucks, dense instanced trees/bushes/lamps/army walls/gates, Kenney Furniture Kit interiors with 30 m culling, hideable exterior roofs (plus `Roofs` cutaway toggle), readable CanvasTexture building signboards, and non-blocking decorative town clutter (gravestones, benches, planters, barrels, crates, dumpsters, stop signs, cones, army camp tent).

## Running
Serve the repository root via HTTP (or GitHub Pages) and open `v2/check.html` or `v2/index.html?debug=1`.

## Credits
3D assets are provided under CC0 1.0 by **Kenney.nl** and **Quaternius** (see `CREDITS.md`).
