# Zombie Sim v2 — Layer 1 (World Only)

Current build: **v2.L1.0** (Step 6 — Enterable Hollow Interiors, Seeded Furnishings, Loot Containers & Collapsible Debug Panel).

## Included through Step 6
- **Hollow enterable interiors (`src/render/mapRenderer.js`):** Every building renders with an interior floor slab, thin exterior walls (`0.34 m`), true open doorway gaps (`0..2.15 m`), framed translucent windows, and a separate roof mesh that hides automatically whenever the camera target enters the building footprint (visual only; roofs remain in `getRuleVolumes()`).
- **Map-agnostic seeded furnishing & loot (`src/world/furnishing.js` + `data/settings.json` + `data/lootTables.json`):** Every building type is furnished from `settings.json -> furnishing` using seeded connectivity-guarded wall placement so doorways, windows, and interior corridors stay walkable. Visible furniture (`fridge`, `cupboard`, `medical_cabinet`, `locker`, `weapon_locker`, `weapon_rack`, `ammo_crate`, `shelf`, `crate`, `team_stash`) acts as real `lootable`/`container` objects (plus vehicle trunks) with seeded loot rolls and guaranteed antibiotics (`7` total: Hospital `4`, Pharmacy `2`, Police `1`, Maple House `0`).
- **Furniture culling:** Furniture meshes visually cull beyond `30 m` from the camera target (always visible for the building the camera is inside), while nav blockers and collision volumes remain loaded.
- **Collapsible Debug Panel (`src/ui/debugPanel.js`):** Added a `Hide` button that collapses the panel down to just the `ALL PASS`/`FAIL` badge; tap the badge to re-open.
- **World Check (`v2/check.html`):** Runs `WC-01`–`WC-12B` and `WC-18` (interiors, doorway clearance, floor reachability, container reachability, loot/antibiotics, and ±10% real-size blocker verification).

## Running
Serve the repository root via HTTP (or GitHub Pages) and open `v2/check.html` or `v2/index.html?debug=1`.

## Credits
3D assets for Layer 1 are provided under CC0 1.0 by **Kenney.nl** and **Quaternius** (see `CREDITS.md`).
