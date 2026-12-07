# Changelog — Zombie Sim v2 Layer 1

## v2.L1.0 — Step 8: Day/Night Lighting, Pure Camera Clamp, Expanded Scale Check & WC-13/14/16
- **Day/night lighting (`src/render/lighting.js` + `settings.json -> lighting.keyframes`):** Single-writer smooth 24-hour interpolation across dawn (warm), day (bright), dusk (orange), and night (dark blue, readable on phones via `nightMinAmbient: 0.34`), with continuous sun/moon orbital arc and zero flicker. Exposed `hourFloat` in `src/clock/gameClock.js`.
- **Pure camera clamp (`src/camera/cameraClamp.js` + `src/camera/cameraRig.js`):** Keeps the camera outside all wall and roof rule volumes (including visually hidden roofs) using goal clamping first + output safety clamping. Upgraded `cameraRig.js` to critically damped spring smoothing (zero overshoot, zero wobble after settling) with `Home` framing Maple House.
- **Full scale-check view (`src/render/scaleCheck.js`):** Places a `1.75 m` reference figure beside ONE example of every vehicle type (`sedan`, `police_car`, `ambulance`, `pickup`, `army_truck`) AND next to the door of one house, one shop, the hospital, the police station, and an army building, with 3D labels and live `±10%` readout.
- **World Checks (`src/debug/worldCheckStep8.js`, `worldCheck.js`, `check.html`):** Added **WC-13** (clock), **WC-14** (cameraClamp + hidden roofs + settle wobble), **WC-16** (scale), and the `Run scale check` button on `v2/check.html`.

## v2.L1.0 — Steps 1–7 (Fix 3)
- Scaffold, clock, autoScale, `town.json` (permanent Police Station ↔ Warehouse swap), navGrid, A*, mesh-based collision (`WC-12B`/`12C`/`12D`), breakables (`WC-19`), modular Furniture Kit buildings, code roofs, colour variety, multi-storey upper floors, strict 22-item loot chart (`WC-06B`), beauty pass.
