# Changelog — Zombie Sim v2 Layer 1 (`v2.L1.0`)

## v2.L1.0 — Step 9: Snapshot, Seekable Recorder, LOS/Perception, Final WC Suite & Lock Package
- **User WC-14 fix merged:** Preserved the user-supplied `src/debug/worldCheckStep8.js` (always includes `home_base` roof in `WC-14` hidden-roof clamp check).
- **Pure World API completed (`src/world/los.js`, `perception.js`, `snapshot.js`, `worldIndex.js`):** Added `hasLineOfSight(a, b)`, `inViewCone(...)`, `whoHears(...)`, `emitNoise(...)`, `getSnapshot()`, `loadSnapshot(snap)`, and `resetWorld()`, with live full-town visual rebuild on `loadSnapshot`/`resetWorld`.
- **Seekable 30 fps Recorder (`src/record/recorder.js`, `webmDuration.js`):** Captures WebGL canvas at 30 fps preferring MP4 (`avc1`) and falling back to EBML duration-patched WebM (`patchWebmDuration`) so clips have finite seekable duration in phone galleries; added HUD `Record` button, in-page preview modal with seek bar + download, graceful no-MediaRecorder notice, and in-game `Run WC-17 (3s)` self-test button.
- **Remaining World Checks (`src/debug/worldCheckStep9.js`, `worldCheck.js`):** Added `WC-15` (snapshot round-trip deep-equal + same-seed determinism), `WC-20` (LOS + perception helpers), and Copy/Download report controls + live FPS/draw-call/asset-load readout in `debugPanel.js`.
- **Final deliverable:** Packaged `zsim-v2.L1.0.zip` (without `v2/assets/`).

## v2.L1.0 — Steps 1–8
- Scaffold, clock, `autoScale.js`, `town.json` (permanent Police Station ↔ Warehouse swap), navGrid, A*, mesh-based collision (`WC-12B`/`12C`/`12D`), breakables (`WC-19`), modular Furniture Kit buildings, code roofs, colour variety, multi-storey upper floors, strict 22-item loot chart (`WC-06B`), day/night lighting, pure `cameraClamp.js`, full scale-check view (`WC-13`/`14`/`16`).

## Layer 1 Lock File Hashes (SHA-256 prefix)
| File | SHA-256 (16 hex) |
|---|---|
| `v2/CREDITS.md` | `e28b8411e7090be9` |
| `v2/README.md` | `f6bcb04c0eda4b54` |
| `v2/check.html` | `5afd299a017de656` |
| `v2/data/lootTables.json` | `600680a44d61e729` |
| `v2/data/maps/town.json` | `5243f6a0a912cdeb` |
| `v2/data/settings.json` | `26fbc4a08b96b4e4` |
| `v2/index.html` | `0b285e19bbd9c23b` |
| `v2/src/assets/autoScale.js` | `488f63438ec952f8` |
| `v2/src/assets/gltfCache.js` | `ccbcfb029df68540` |
| `v2/src/assets/manifest.js` | `34b98641e7e04617` |
| `v2/src/camera/cameraClamp.js` | `834b8b35928dd861` |
| `v2/src/camera/cameraRig.js` | `e5529c5ea90f051d` |
| `v2/src/clock/gameClock.js` | `d7fa55f9e04c5cbf` |
| `v2/src/core/config.js` | `f9e4a261e7428c9e` |
| `v2/src/core/events.js` | `795a9b26e30c64b4` |
| `v2/src/core/log.js` | `e1b2ddb3eb3c749e` |
| `v2/src/core/rng.js` | `2949dce7f7df2fc4` |
| `v2/src/debug/worldCheck.js` | `fdfbd05664de06c4` |
| `v2/src/debug/worldCheckBreakables.js` | `cc5d8c1491399532` |
| `v2/src/debug/worldCheckHelpers.js` | `ed1d98eedb1b4a82` |
| `v2/src/debug/worldCheckStep8.js` | `4e31698efe29cb8f` |
| `v2/src/debug/worldCheckStep9.js` | `6c43adb97fc1a4f5` |
| `v2/src/main.js` | `ee55a9380178a2a4` |
| `v2/src/record/recorder.js` | `dd76a377433617b8` |
| `v2/src/record/webmDuration.js` | `dbb9bee928afe4ef` |
| `v2/src/render/beautyPass.js` | `7b5884756a16de59` |
| `v2/src/render/buildingOpenings.js` | `9b0698cdc0cf3fae` |
| `v2/src/render/buildingRenderer.js` | `bb06f6b9b2da2fd5` |
| `v2/src/render/lighting.js` | `bed9488273650552` |
| `v2/src/render/mapRenderer.js` | `62c7b6de7dfd2c06` |
| `v2/src/render/overlays.js` | `837c8afc7e1f395f` |
| `v2/src/render/roofBuilder.js` | `4855edc9e23d1a63` |
| `v2/src/render/scaleCheck.js` | `bc6f9516db9c28b0` |
| `v2/src/render/worldRenderer.js` | `c06913c3316d01c0` |
| `v2/src/ui/breakablePopup.js` | `ab33ae16b41c5b0d` |
| `v2/src/ui/debugPanel.js` | `c367d2b5e7d63c00` |
| `v2/src/ui/hud.js` | `0912b02766b6ff25` |
| `v2/src/version.js` | `24027cce040bdd32` |
| `v2/src/world/breakables.js` | `f766a3541a8f43de` |
| `v2/src/world/collision.js` | `db40e4c27006b9fe` |
| `v2/src/world/furnishing.js` | `23e0dd7b0309f558` |
| `v2/src/world/los.js` | `359a03fc55ab86a7` |
| `v2/src/world/mapLoader.js` | `feb418ea6d872c01` |
| `v2/src/world/mutators.js` | `b2f732f00bbe0431` |
| `v2/src/world/navGrid.js` | `1f1962d687a5c467` |
| `v2/src/world/pathfinding.js` | `c04a13321a15c86e` |
| `v2/src/world/perception.js` | `e5c637e292872d6e` |
| `v2/src/world/query.js` | `f3d7040922985bbc` |
| `v2/src/world/snapshot.js` | `5c7387ea8ad55c45` |
| `v2/src/world/tags.js` | `ece5f5aa77e801ce` |
| `v2/src/world/worldIndex.js` | `52c4a3149bcebf46` |
