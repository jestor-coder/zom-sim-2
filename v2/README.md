# Zombie Sim v2 — Layer 1 (World Only)

Current build: **v2.L1.0** (Step 7 Fix 3 — Code Roofs, Colour Variety, Multi-Storey & Strict 22-Item Loot Chart).

## Included through Step 7 Fix 3
- **Code-only roofs (`src/render/roofBuilder.js`):** Houses get procedural gable roofs (`0.3 m` overhang, `30°` pitch, triangle gable ends, seeded chimneys); all other buildings get flat roof slabs with `0.3 m` parapet lips plus rooftop vents/AC boxes on army and industrial buildings. Roofs carry no collision/nav and hide via `Roofs` or when the camera target enters the building.
- **Colour variety & multi-storey (`settings.json -> buildingColors`, `storeys`):** Deterministic per-building wall tint, roof colour, and darker door/window trim; hospital white facade with red stripe & `+ St. Jude Hospital` sign; look-only upper storeys (`hospital 3`, `town_hall 2`, `police 2`, `motel 2`, `office 2`, `apartment 3`) with aligned windows and inter-floor trim bands.
- **Strict 22-item v2 loot chart + `WC-06B`:** Only the 22 approved v2 item IDs exist across `settings.json`, `lootTables.json`, breakable wood/steel furniture drops, and live containers; ammo matches gun locations; antibiotics total 7; `WC-06B` enforces zero unapproved item IDs.
- **World Checks (`v2/check.html`):** Runs `WC-01`–`WC-06B`, `WC-07`–`WC-12D`, `WC-18`, and 5-seed `WC-19`.

## Running
Serve the repository root via HTTP (or GitHub Pages) and open `v2/check.html` or `v2/index.html?debug=1`.

## Credits
3D assets are provided under CC0 1.0 by **Kenney.nl** and **Quaternius** (see `CREDITS.md`).
