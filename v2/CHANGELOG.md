# Changelog — Zombie Sim v2 Layer 1

## v2.L1.0 — Step 7 (Fix 2): Modular Buildings, Mesh-Based Collision, Breakables & Clipped House Roofs
- **Modular tile-by-tile buildings:** Replaced solid commercial/industrial/graveyard shells with Kenney Furniture Kit modular pieces (`wall.glb`, `wallWindow.glb`, `wallDoorway.glb` + `doorway.glb`/`doorwayOpen.glb`, `wallCorner.glb`, `floorFull.glb`) scaled to `tileSizeM` wide × `wallHeightM` (`3.0 m`) tall, keeping entrance signboards.
- **Clipped house roofs (houses only):** Maple House + Houses 1–8 keep Kenney suburban models fitted to each footprint (`WC-12D`) clipped via `THREE.Plane` above `wallHeightM` (`renderer.localClippingEnabled = true`), with procedural pitched roof fallback and flat coloured roof slabs for all other buildings; roofs hide on `Roofs` toggle or when the camera target is inside.
- **Collision = Mesh:** Synced every blocker's exact post-`autoScale` rotated mesh bounds into `collision.js` via `world.syncMeshBounds()` (trunk-only bounds for trees). Tightened `WC-12B` to `±5%` and extended `WC-12C` to verify walls, windows, and doors on the outer wall line.
- **Breakables & live debug popup:** Added `settings.json -> breakables`, `src/world/breakables.js`, mutators `breakObject(id)`, `barricade(id)`, `resetBreakable(id)`, live building/overlay updates on `world:changed`, `src/ui/breakablePopup.js` (tap any window/door/furniture with `IPs` on for Break/Barricade/Reset), and 5-seed `WC-19`.
- **Full folder asset paths:** Updated Quaternius paths in `manifest.js` to `quaternius/zombie-kit/Characters/` and `quaternius/zombie-kit/Vehicles/`.

## v2.L1.0 — Steps 1–7 (Fix 1)
- Scaffold, clock, autoScale, `town.json` (permanent Police Station ↔ Warehouse swap), navGrid, A*, collision volumes, doors/windows/interiors/loot tables, manifest, GLTF cache, beauty pass.
