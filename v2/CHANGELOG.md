# Changelog — Zombie Sim v2 Layer 1

## v2.L1.0 — Step 6: Enterable Interiors, Furnishings, Loot Containers & Collapsible Debug Panel
- Added pure map-agnostic `src/world/furnishing.js` and `settings.json -> furnishing` table placing real-sized furniture along walls with connectivity guarantees, non-blocking rugs, and seeded loot rolling from `data/lootTables.json` (7 guaranteed antibiotics: Hospital 4, Pharmacy 2, Police 1, Maple House 0; Maple House fridge + cupboard + team_stash starting supplies; locked Armoury ammo crates).
- Implemented `putInContainer` and `takeFromContainer` mutators in `src/world/mutators.js`.
- Upgraded `src/render/mapRenderer.js` to draw hollow buildings (interior floors, thin exterior walls, open doorway gaps, translucent window frames, separate camera-inside hideable roofs) and per-building real-size furniture groups with 30 m visual culling.
- Added **WC-06** (containers, search IPs, 7 antibiotics, item exclusivity, mutator round-trip) and **WC-18** (hollow furnished interiors, doorway clearance, floor & container reachability) via `src/debug/worldCheck.js` + `src/debug/worldCheckHelpers.js`.
- Added **Hide** button on `src/ui/debugPanel.js` collapsing the panel to just the tappable `ALL PASS`/`FAIL` badge.

## v2.L1.0 — Step 5: Rule-Driven Prop Footprints, Doors, Windows, IPs, Water Sources, Helipads & Spawns
- Rule-driven real-size rotated footprints & collision volumes from `settings.json -> scale.targets`, WC-03–05, WC-07–08, WC-12B, doors, windows, water sources, helipads, spawn markers.

## v2.L1.0 — Steps 1–4
- Scaffold, clock, autoScale, `town.json` (with permanent Police Station ↔ Warehouse swap), navGrid, A*, collision volumes, and `check.html`.
