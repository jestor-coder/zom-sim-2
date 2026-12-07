# Zombie Sim v2 — Layer 1 (World Only)

Current build: **v2.L1.0** (Step 2 — Settings, Auto-Scale, 1 m Grid & 1.75 m Reference Figure).

## Included through Step 2
- `v2/` vanilla ES modules with Three.js `0.170.0` import map (no bundler, no extra libraries).
- Complete `data/settings.json` with the real-world size table (`scale.targets`), perception ranges, build/inventory/22-item data, clock, render, lighting, overlay, and camera tunables.
- Pure deterministic seeded RNG (`src/core/rng.js`) and fixed-timestep clock (`src/clock/gameClock.js`).
- Real-world auto-scaler (`src/assets/autoScale.js`): computes one uniform scale from bounding box vs `settings.json`, caches per `sizeId + assetKey`, grounds objects at `minY = 0`, logs `SCALE_WARN` / `ASSET_FAIL`, and generates real-size placeholder boxes.
- Toggleable 1 m ground grid (`src/render/overlays.js`, 1 m minor / 5 m major lines).
- Scale Check proof scene (`src/render/scaleCheck.js`) and labelled debug readout (`src/ui/debugPanel.js`) verifying a 1.75 m reference figure standing beside a 4.50 m × 1.50 m sample sedan box.

## Running
Serve the repository root with a static HTTP server (or GitHub Pages) and open `v2/index.html` (or `v2/index.html?debug=1` to open with the 1 m grid and Scale Check readout active immediately).

## Credits
3D assets for Layer 1 are provided under CC0 1.0 by **Kenney.nl** and **Quaternius** (see `CREDITS.md`).
