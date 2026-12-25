// === HELI_MODEL (L3.20.16) ===
// Procedural rescue helicopter look: rounded fuselage (lathe) with an open right-side cabin door,
// tinted cockpit glass, cabin interior with 4 outward-facing bench seats, tapered tail boom,
// stabilizers, tail rotor, engine deck, 4-blade main rotor, skids, nav lights and door gun.
// Nose points +X, the open door faces +Z. Footprint stays ~12 m long, rotor ~11.4 m.
// Browser-only (THREE passed in). Visual only.

export function buildHeliModel(THREE, root) {
  const geos = [], mats = [];
  const mat = (color, extra = {}) => { const m = new THREE.MeshLambertMaterial({ color: new THREE.Color(color), ...extra }); mats.push(m); return m; };
  const hull = mat('#3f5439');
  const hullDark = mat('#2f4029');
  const accent = mat('#d69e2e');
  const glass = mat('#3d6f99', { transparent: true, opacity: 0.88, side: THREE.DoubleSide });
  const dark = mat('#1f2937');
  const metal = mat('#4a5568');
  const interior = mat('#232b26');
  const seatMat = mat('#4b5563');
  const red = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff3b30') }); mats.push(red);
  const green = new THREE.MeshBasicMaterial({ color: new THREE.Color('#34d058') }); mats.push(green);
  const white = new THREE.MeshBasicMaterial({ color: new THREE.Color('#f8fafc') }); mats.push(white);

  const add = (geo, m, x, y, z, rx = 0, ry = 0, rz = 0, parent = root) => {
    geos.push(geo);
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    parent.add(mesh);
    return mesh;
  };
  // Lathe profile [[radius, x], ...] revolved around the X axis (nose +X), optionally scaled.
  const latheX = (pts, seg = 28, sz = 1, sy = 1, phiStart = 0, phiLength = Math.PI * 2) => {
    const g = new THREE.LatheGeometry(pts.map(([r, x]) => new THREE.Vector2(r, x)), seg, phiStart, phiLength);
    g.rotateZ(-Math.PI / 2);
    g.scale(1, sy, sz);
    return g;
  };
  // Cylinder lying along X, centred on its middle (place it at (x0 + x1) / 2).
  const tubeX = (r0, r1, x0, x1, seg = 16) => {
    const g = new THREE.CylinderGeometry(r1, r0, Math.abs(x1 - x0), seg);
    g.rotateZ(-Math.PI / 2);
    return g;
  };
  const midX = (x0, x1) => (x0 + x1) / 2;

  const CY = 1.78; // fuselage centre height
  const SZ = 1.2, SY = 0.98; // fuselage cross-section scale (z, y)

  // --- Fuselage: rounded nose, full cabin, tapering rear into the tail boom ---
  const profile = [
    [0.001, 4.55], [0.42, 4.42], [0.78, 4.15], [1.02, 3.75], [1.16, 3.25], [1.22, 2.6],
    [1.24, 1.6], [1.24, -0.6], [1.2, -1.3], [1.08, -1.9], [0.9, -2.4], [0.68, -2.85], [0.48, -3.2], [0.36, -3.4],
  ];
  const DOOR_X0 = -1.15, DOOR_X1 = 1.35;
  const at = (x) => { // radius of the profile at x (linear between profile points)
    for (let i = 0; i < profile.length - 1; i += 1) {
      const [r0, a] = profile[i], [r1, b] = profile[i + 1];
      if (x <= a && x >= b) return r0 + (r1 - r0) * ((a - x) / (a - b || 1));
    }
    return profile[profile.length - 1][0];
  };
  const slice = (xa, xb) => {
    const pts = [[at(xa), xa]];
    for (const [r, x] of profile) if (x < xa && x > xb) pts.push([r, x]);
    pts.push([at(xb), xb]);
    return pts;
  };
  hull.side = THREE.DoubleSide;
  add(latheX(slice(profile[0][1], DOOR_X1), 32, SZ, SY), hull, 0, CY, 0);
  add(latheX(slice(DOOR_X0, profile[profile.length - 1][1]), 32, SZ, SY), hull, 0, CY, 0);
  // middle part: open sector facing +Z (lathe angle 0 is +Z)
  const GAP = 1.25;
  add(latheX(slice(DOOR_X1, DOOR_X0), 32, SZ, SY, GAP, Math.PI * 2 - GAP * 2), hull, 0, CY, 0);

  // --- Open door on the +Z side: dark cabin interior box sitting inside the hull, framed by the door rim ---
  const doorMid = (DOOR_X0 + DOOR_X1) / 2, doorLen = DOOR_X1 - DOOR_X0;
  // cabin interior: far wall, floor, ceiling, front and rear bulkheads (door side left open)
  interior.side = THREE.DoubleSide;
  add(new THREE.BoxGeometry(doorLen + 0.1, 1.7, 0.05), interior, doorMid, CY - 0.02, -1.05);
  add(new THREE.BoxGeometry(doorLen + 0.1, 0.06, 2.5), hullDark, doorMid, CY - 0.86, 0.1);
  add(new THREE.BoxGeometry(doorLen + 0.1, 0.05, 2.5), interior, doorMid, CY + 0.84, 0.1);
  add(new THREE.BoxGeometry(0.05, 1.7, 2.5), interior, DOOR_X0 - 0.02, CY - 0.02, 0.1);
  add(new THREE.BoxGeometry(0.05, 1.7, 2.5), interior, DOOR_X1 + 0.02, CY - 0.02, 0.1);
  // inner door jambs (skin thickness) so the cut edge reads as a wall
  for (const jx of [DOOR_X0, DOOR_X1]) add(new THREE.BoxGeometry(0.04, 1.5, 0.32), hullDark, jx, CY - 0.02, 1.3);
  // yellow door rim strips (top, bottom, sides)
  add(new THREE.BoxGeometry(doorLen + 0.12, 0.07, 0.06), accent, doorMid, CY + 0.78, 1.47);
  add(new THREE.BoxGeometry(doorLen + 0.12, 0.07, 0.06), accent, doorMid, CY - 0.8, 1.47);
  add(new THREE.BoxGeometry(0.07, 1.62, 0.06), accent, DOOR_X0 - 0.03, CY - 0.01, 1.47);
  add(new THREE.BoxGeometry(0.07, 1.62, 0.06), accent, DOOR_X1 + 0.03, CY - 0.01, 1.47);
  // slid-open door panel parked behind the opening
  add(new THREE.BoxGeometry(doorLen * 0.92, 1.45, 0.05), hullDark, DOOR_X0 - doorLen * 0.5 - 0.08, CY - 0.02, 1.5);
  add(new THREE.BoxGeometry(doorLen * 0.7, 0.42, 0.02), glass, DOOR_X0 - doorLen * 0.5 - 0.08, CY + 0.32, 1.53);

  // --- Bench seats facing outward (+Z toward the open door), 4 slots ---
  const seatSlots = [];
  const seatXs = [DOOR_X0 + 0.32, DOOR_X0 + 0.94, DOOR_X0 + 1.56, DOOR_X0 + 2.18];
  add(new THREE.BoxGeometry(doorLen - 0.04, 0.09, 0.5), seatMat, doorMid, CY - 0.62, -0.72);
  add(new THREE.BoxGeometry(doorLen - 0.04, 0.5, 0.08), seatMat, doorMid, CY - 0.36, -0.99);
  for (const sx of seatXs) {
    const slot = new THREE.Group();
    slot.name = 'heli_seat_' + seatSlots.length;
    slot.position.set(sx, CY - 0.575, -0.72);
    root.add(slot);
    seatSlots.push(slot);
  }

  // --- Cockpit: curved tinted glass over the nose, plus side windows and frames ---
  // curved tinted canopy: upper-front part of the nose shell, slightly outside the hull
  const canopy = latheX(slice(4.5, 2.35), 32, SZ * 1.07, SY * 1.07, -Math.PI / 2 - 1.3, 2.6);
  add(canopy, glass, 0, CY, 0);
  // canopy frame: centre pillar and rear edge
  const pillar = latheX(slice(4.5, 2.35), 2, SZ * 1.035, SY * 1.035, -0.035, 0.07);
  add(pillar, hullDark, 0, CY, 0);
  const rearEdge = new THREE.TorusGeometry(at(2.35) * 1.03, 0.035, 6, 24, 2.7);
  rearEdge.rotateY(Math.PI / 2); rearEdge.rotateX(-Math.PI / 2 - 1.3); rearEdge.scale(1, SY, SZ);
  add(rearEdge, hullDark, 2.35, CY, 0);
  // glass lower edge trim
  const trim = new THREE.TorusGeometry(1.25, 0.035, 6, 32);
  trim.rotateY(Math.PI / 2); trim.scale(1, SY, SZ);
  add(trim, hullDark, 2.3, CY, 0);
  // centre windshield pillar
  add(new THREE.BoxGeometry(2.1, 0.05, 0.06), hullDark, 3.4, CY + 0.62, 0, 0, 0, -0.42);
  // cabin side windows behind cockpit (left side and right side ahead of the door)
  for (const s of [-1, 1]) {
    add(new THREE.BoxGeometry(0.72, 0.62, 0.05), glass, 1.85, CY + 0.28, s * 1.47);
  }
  add(new THREE.BoxGeometry(0.72, 0.62, 0.05), glass, -1.75, CY + 0.28, -1.47);

  // --- Yellow stripe along both sides ---
  add(new THREE.BoxGeometry(4.6, 0.2, 0.04), accent, 0.2, CY - 0.42, -1.485);
  add(new THREE.BoxGeometry(DOOR_X1 + 0.1 - -2.1 > 0 ? 2.1 + DOOR_X0 : 1, 0.2, 0.04), accent, (-2.1 + DOOR_X0) / 2, CY - 0.42, 1.485);
  add(new THREE.BoxGeometry(2.5 - DOOR_X1, 0.2, 0.04), accent, (2.5 + DOOR_X1) / 2, CY - 0.42, 1.485);
  const chin = latheX(slice(4.25, 3.35), 24, SZ * 1.06, SY * 1.06, Math.PI / 2 - 0.75, 1.5);
  add(chin, glass, 0, CY, 0);
  // nose stripe band
  add(latheX([[1.0, 3.72], [1.1, 3.5]], 32, SZ, SY), accent, 0, CY, 0);

  // --- Engine deck on top with exhausts ---
  add(new THREE.BoxGeometry(2.3, 0.42, 1.25), hullDark, -0.35, CY + 1.22, 0);
  add(new THREE.SphereGeometry(0.62, 16, 10), hullDark, 0.8, CY + 1.2, 0).scale.set(1.0, 0.42, 1.0);
  for (const s of [-1, 1]) {
    add(tubeX(0.17, 0.2, -1.95, -1.35, 12), metal, midX(-1.95, -1.35), CY + 1.28, s * 0.42);
    add(tubeX(0.13, 0.13, -1.97, -1.9, 12), dark, midX(-1.97, -1.9), CY + 1.28, s * 0.42);
  }

  // --- Tail boom, stabilizers, tail fin ---
  add(tubeX(0.2, 0.37, -6.6, -3.15, 16), hull, midX(-6.6, -3.15), CY + 0.05, 0);
  add(tubeX(0.31, 0.325, -5.3, -5.05, 16), accent, midX(-5.3, -5.05), CY + 0.05, 0);
  add(new THREE.BoxGeometry(0.9, 1.55, 0.12), hull, -6.35, CY + 0.75, 0, 0, 0, -0.28);
  add(new THREE.BoxGeometry(0.5, 0.22, 0.13), accent, -6.55, CY + 1.35, 0, 0, 0, -0.28);
  add(new THREE.BoxGeometry(0.7, 0.08, 2.3), hull, -5.75, CY + 0.12, 0);
  add(new THREE.BoxGeometry(0.08, 0.42, 0.06), hullDark, -6.05, CY - 0.2, 0); // tail skid
  // antenna
  add(new THREE.CylinderGeometry(0.015, 0.015, 0.7, 5), dark, -3.9, CY - 0.62, 0, 0.35, 0, 0);

  // --- Main rotor: mast, hub, 4 wide flat blades ---
  add(new THREE.CylinderGeometry(0.13, 0.17, 0.62, 10), metal, 0.2, CY + 1.62, 0);
  const mainRotor = new THREE.Group();
  mainRotor.name = 'heli_main_rotor';
  mainRotor.position.set(0.2, CY + 1.95, 0);
  root.add(mainRotor);
  add(new THREE.CylinderGeometry(0.26, 0.3, 0.2, 12), dark, 0, 0, 0, 0, 0, 0, mainRotor);
  add(new THREE.SphereGeometry(0.2, 10, 8), metal, 0, 0.16, 0, 0, 0, 0, mainRotor);
  for (let i = 0; i < 4; i += 1) {
    const arm = new THREE.Group();
    arm.rotation.y = (i * Math.PI) / 2;
    mainRotor.add(arm);
    add(new THREE.BoxGeometry(0.5, 0.07, 0.12), metal, 0.42, 0, 0, 0, 0, 0, arm);
    const blade = add(new THREE.BoxGeometry(5.15, 0.045, 0.42), dark, 3.12, 0, 0, 0, 0, 0, arm);
    blade.rotation.x = 0.08;
    add(new THREE.BoxGeometry(0.35, 0.05, 0.43), accent, 5.5, 0, 0, 0, 0, 0, arm);
  }

  // --- Tail rotor on the left of the fin, with hub ---
  const tailRotor = new THREE.Group();
  tailRotor.name = 'heli_tail_rotor';
  tailRotor.position.set(-6.5, CY + 1.22, 0.2);
  root.add(tailRotor);
  add(new THREE.CylinderGeometry(0.09, 0.09, 0.16, 8), metal, 0, 0, 0, Math.PI / 2, 0, 0, tailRotor);
  for (let i = 0; i < 2; i += 1) {
    const bl = add(new THREE.BoxGeometry(0.16, 1.7, 0.035), dark, 0, 0, 0.06, 0, 0, (i * Math.PI) / 2 + 0.4, tailRotor);
    bl.rotation.y = 0.2;
  }

  // --- Skids with struts and upturned fronts ---
  for (const s of [-1, 1]) {
    add(tubeX(0.075, 0.075, -2.3, 2.7, 8), dark, midX(-2.3, 2.7), 0.1, s * 1.28);
    add(new THREE.CylinderGeometry(0.075, 0.06, 0.7, 8), dark, 2.95, 0.28, s * 1.28, 0, 0, -0.9);
    for (const sx of [-1.2, 1.6]) {
      add(new THREE.CylinderGeometry(0.055, 0.055, 0.78, 6), dark, sx, 0.46, s * 1.05, s * 0.42, 0, 0);
    }
  }

  // --- Nav lights, beacon ---
  add(new THREE.SphereGeometry(0.08, 8, 6), red, 1.2, CY - 0.1, -1.5);
  add(new THREE.SphereGeometry(0.08, 8, 6), green, 1.2, CY - 0.1, 1.5);
  add(new THREE.SphereGeometry(0.07, 8, 6), white, -6.72, CY + 0.1, 0);
  add(new THREE.SphereGeometry(0.07, 8, 6), red, -0.4, 0.62, 0);

  // --- Door gun mounted at the open door, pointing out +Z ---
  const GUN = { x: 1.2, y: 1.32, z: 1.95 };
  add(new THREE.BoxGeometry(0.34, 0.26, 0.42), dark, 1.2, 1.32, 1.62);
  const barrel = new THREE.CylinderGeometry(0.035, 0.035, 0.95, 8);
  barrel.rotateX(Math.PI / 2);
  add(barrel, dark, 1.2, 1.34, 2.25);
  add(new THREE.BoxGeometry(0.08, 0.62, 0.08), metal, 1.2, 1.72, 1.5); // mount post up to door top
  add(new THREE.BoxGeometry(0.22, 0.2, 0.3), hullDark, 1.2, 1.2, 1.5); // ammo box

  return { geos, mats, mainRotor, tailRotor, seatSlots, gunMuzzle: GUN, door: { x0: DOOR_X0, x1: DOOR_X1 } };
}
