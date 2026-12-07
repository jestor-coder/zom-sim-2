# Changelog — Zombie Sim v2 Layer 1

## v2.L1.0 — Step 5: Rule-Driven Prop Footprints, Doors, Windows, IPs, Water Sources, Helipads & Spawns
- **Step 4 bug fix (rule-driven, zero hand-sizing):** `resolveObjectBounds` / `applyScaleFootprints` in `src/world/collision.js` computes every prop's rotated `(sizeX, sizeY, sizeZ)` collision box and `ceil(size/tileSizeM)` nav footprint directly from `settings.json -> scale.targets` turned by `facing` (sedans/police cars 3×1 or 1×3, pickups 3×1, ambulance 2×3, army trucks 4×2 or 2×4, plus walls, trees, well, water filter, doors, windows).
- Added **WC-12B** verifying every blocker's collision box and tile footprint matches its real size in `settings.json` within ±10% (rectangles included).
- Upgraded `data/maps/town.json` (preserving the permanent Police Station ↔ Warehouse swap): 25 doors, 174 collinear windows, hollow building perimeter walls with walkable interiors, 130 reachable choppable trees + IPs, 3 water sources (pond, well, grocery water filter), helipad IPs, 3 spawn markers (Rex, Maya, Cole), and real-sized parking bays.
- Enabled **WC-03, WC-04, WC-05, WC-07, WC-08, WC-12B** in `src/debug/worldCheck.js` and `v2/check.html`; added `IPs` debug overlay toggle and door/window/water-source/spawn visuals.

## v2.L1.0 — Step 4: Tags, Nav Grid, Pathfinding, Collision Volumes & World Check
- Permanent Police Station ↔ Warehouse swap in `town.json`; added `lootTables.json`, `tags.js`, `navGrid.js`, `pathfinding.js`, `collision.js`, `mutators.js`, `worldCheck.js`, `check.html`.

## v2.L1.0 — Step 3: Map Loader, `town.json` & Coloured Map Renderer
- Added `town.json`, pure `mapLoader.js`/`query.js`/`worldIndex.js`, and `mapRenderer.js`.

## v2.L1.0 — Step 2 & Step 1
- Scaffold, clock, settings, `autoScale.js`, 1 m grid, 1.75 m reference figure, camera rig, HUD.
