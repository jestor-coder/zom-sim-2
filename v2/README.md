# Zombie Sim v2 — Layer 1 (World Only)

Current build: **v2.L1.0** (Step 8 — Day/Night Lighting, Camera Clamp, Full Scale Check & WC-13/14/16).

## Included through Step 8
- **Day/night lighting (`src/render/lighting.js`):** Single writer interpolating sky, ambient (`>= nightMinAmbient`), directional sun/moon colour, intensity, and orbital arc smoothly across dawn, day, dusk, and phone-readable night without flicker.
- **Pure camera clamp & critically damped rig (`src/camera/cameraClamp.js`, `cameraRig.js`):** Goal-clamped + output-clamped against all wall and roof rule volumes (including hidden roofs), zero wobble after settling, `Home` framing Maple House.
- **Scale Check view (`src/render/scaleCheck.js`, `?debug=1&scale=1`):** `1.75 m` reference figure standing beside one example of each vehicle type and next to the door of a house, shop, hospital, police station, and army building, with live `±10%` pass/fail readouts.
- **World Checks (`v2/check.html`):** Runs `WC-01`–`WC-14`, `WC-16`, `WC-18`, and 5-seed `WC-19`, with `Run`, `Copy report`, `Download report`, `Open game`, and `Run scale check` buttons.

## Running
Serve the repository root via HTTP (or GitHub Pages) and open `v2/check.html` or `v2/index.html?debug=1`.

## Credits
3D assets are provided under CC0 1.0 by **Kenney.nl** and **Quaternius** (see `CREDITS.md`).
