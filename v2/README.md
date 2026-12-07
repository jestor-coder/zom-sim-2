# Zombie Sim v2 — Layer 1 (World Only)

Current build: **v2.L1.0** (Step 7 Fix 2 — Modular Buildings, Mesh-Based Collision, Breakables & Clipped House Roofs).

## Included through Step 7 Fix 2
- **Modular Buildings (`src/render/buildingRenderer.js`, `buildingOpenings.js`):** Every building is built tile-by-tile from Kenney Furniture Kit pieces (`wall.glb`, `wallWindow.glb`, `wallDoorway.glb` + `doorway.glb`/`doorwayOpen.glb`, `wallCorner.glb`, `floorFull.glb`) scaled to `tileSizeM` × `wallHeightM`. Houses use Kenney suburban GLB roofs clipped above `wallHeightM` (`localClippingEnabled = true`, pitched fallback); all other buildings use flat category-coloured roof slabs.
- **Collision = Mesh:** Every blocker's collision box is synced directly from its post-`autoScale` rendered mesh bounds (trunk-only for trees), verified to `±5%` by `WC-12B`.
- **Breakables & Debug Tap Popup (`src/world/breakables.js`, `mutators.js`, `src/ui/breakablePopup.js`):** Windows, doors, and furniture carry `hp` and `state` (`intact`/`broken`/`barricaded`) from `settings.json -> breakables`; breaking updates collision, nav grid, floor wood/loot drops, and meshes live (`breakObject`, `barricade`, `resetBreakable`). Turn on `IPs` and tap any window, door, or furniture piece for Break / Barricade / Reset.
- **World Checks (`v2/check.html`):** Runs `WC-01`–`WC-12D`, `WC-18`, and 5-seed `WC-19`.

## Running
Serve the repository root via HTTP (or GitHub Pages) and open `v2/check.html` or `v2/index.html?debug=1`.

## Credits
3D assets are provided under CC0 1.0 by **Kenney.nl** and **Quaternius** (see `CREDITS.md`).
