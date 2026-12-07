# Zombie Sim v2 — Layer 1 (World Only)

Current build: **v2.L1.0** (Step 5 — Rule-Driven Prop Footprints/Volumes, Doors, Windows, Interaction Points, Water Sources, Helipads & Spawn Markers).

## Included through Step 5
- **Rule-driven real-size footprints & rectangular collision volumes (`src/world/collision.js`):** Every prop's tile footprint (`w × d`) and exact collision box (`sizeX × sizeY × sizeZ`) are derived automatically from `settings.json -> scale.targets` turned by `facing` (sedans/police cars 3×1 or 1×3 tiles, 4.5 × 1.85 m; pickups 3×1; ambulance 2×3; army trucks 4×2 or 2×4, 6.75 × 2.4 m; plus walls, trees, bushes, lamps, well, water filter, doors, and windows).
- **Doors & windows (`town.json`):** 25 building entrances with distinct walkable `insideTile`/`outsideTile` and `enter`/`exit` interaction points (locked doors seal Armoury and Warehouse until unlocked), plus 174 collinear exterior windows with `outside`/`inside` IPs and broken+unboarded climbable walkability encoded in `navGrid.js`.
- **Water sources, helipads, choppable trees & spawn markers:** Park Pond (shore IP), Maple Well (beside Maple Yard, keeping 100% of Maple Yard walkable), Grocery Water Filter (inside Grocery), both clear/reachable `landing_zone` helipads, 130 reachable `choppable` trees with stand-beside `chop` IPs (385 deep-jungle backdrop trees), 17 vehicles with trunk `search` IPs, and Rex/Maya/Cole spawn markers.
- **World Check (`v2/check.html`):** Runs WC-01..05, WC-07..12, and WC-12B (every blocker's collision box & footprint matches `settings.json` within ±10%, rectangles included).

## Running
Serve the repository root via HTTP (or GitHub Pages) and open `v2/check.html` or `v2/index.html?debug=1`.

## Credits
3D assets for Layer 1 are provided under CC0 1.0 by **Kenney.nl** and **Quaternius** (see `CREDITS.md`).
