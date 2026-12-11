// === ASSET_MANIFEST ===
// Explicit case-sensitive relative asset paths with full folders from ASSETS.md.
// NEVER scans folders (GitHub Pages cannot list directories).
// All buildings use Kenney Furniture Kit modular pieces + procedural code roofs (zero solid building shells).

export const SURVIVOR_MODEL_KEYS = Object.freeze([
  'surv_matt',
  'surv_lis',
  'surv_sam',
  'surv_shaun',
]);

export const SURVIVOR_WEAPON_MODEL_KEYS = Object.freeze([
  'surv_matt_SingleWeapon',
  'surv_lis_SingleWeapon',
  'surv_sam_SingleWeapon',
  'surv_shaun_SingleWeapon',
]);

export const ZOMBIE_MODEL_KEYS = Object.freeze([
  'zomb_basic',
  'zomb_chubby',
  'zomb_ribcage',
  'zomb_arm',
]);

export const ASSET_MANIFEST = Object.freeze({
  // Reference figure (Quaternius rigged glTF in Characters/ subfolder)
  refFigure: { path: './assets/quaternius/zombie-kit/Characters/Characters_Matt.gltf', sizeId: 'refFigure', skinned: true },

  // Animated human survivors (Quaternius zombie kit, 1.75 m via refFigure sizeId)
  surv_matt: { path: './assets/quaternius/zombie-kit/Characters/Characters_Matt.gltf', sizeId: 'refFigure', skinned: true },
  surv_lis: { path: './assets/quaternius/zombie-kit/Characters/Characters_Lis.gltf', sizeId: 'refFigure', skinned: true },
  surv_sam: { path: './assets/quaternius/zombie-kit/Characters/Characters_Sam.gltf', sizeId: 'refFigure', skinned: true },
  surv_shaun: { path: './assets/quaternius/zombie-kit/Characters/Characters_Shaun.gltf', sizeId: 'refFigure', skinned: true },

  // SingleWeapon survivor variants (loaded & cached now, equipped in later Layer 2 steps)
  surv_matt_SingleWeapon: { path: './assets/quaternius/zombie-kit/Characters/Characters_Matt_SingleWeapon.gltf', sizeId: 'refFigure', skinned: true },
  surv_lis_SingleWeapon: { path: './assets/quaternius/zombie-kit/Characters/Characters_Lis_SingleWeapon.gltf', sizeId: 'refFigure', skinned: true },
  surv_sam_SingleWeapon: { path: './assets/quaternius/zombie-kit/Characters/Characters_Sam_SingleWeapon.gltf', sizeId: 'refFigure', skinned: true },
  surv_shaun_SingleWeapon: { path: './assets/quaternius/zombie-kit/Characters/Characters_Shaun_SingleWeapon.gltf', sizeId: 'refFigure', skinned: true },

  // Animated zombies (Quaternius zombie kit, 1.75 m via zombie sizeId)
  zomb_basic: { path: './assets/quaternius/zombie-kit/Characters/Zombie_Basic.gltf', sizeId: 'zombie', skinned: true },
  zomb_chubby: { path: './assets/quaternius/zombie-kit/Characters/Zombie_Chubby.gltf', sizeId: 'zombie', skinned: true },
  zomb_ribcage: { path: './assets/quaternius/zombie-kit/Characters/Zombie_Ribcage.gltf', sizeId: 'zombie', skinned: true },
  zomb_arm: { path: './assets/quaternius/zombie-kit/Characters/Zombie_Arm.gltf', sizeId: 'zombie', skinned: true },

  // Modular building pieces (Kenney Furniture Kit — used for ALL buildings & upper storeys)
  mod_wall: { path: './assets/kenney/furniture/wall.glb', kind: 'modular_wall' },
  mod_wallDoorway: { path: './assets/kenney/furniture/wallDoorway.glb', kind: 'modular_doorway' },
  mod_doorway: { path: './assets/kenney/furniture/doorway.glb', kind: 'modular_door' },
  mod_doorwayOpen: { path: './assets/kenney/furniture/doorwayOpen.glb', kind: 'modular_door' },
  mod_wallCorner: { path: './assets/kenney/furniture/wallCorner.glb', kind: 'modular_corner' },
  mod_floorFull: { path: './assets/kenney/furniture/floorFull.glb', kind: 'modular_floor' },

  // Vehicles (Kenney Car Kit + Quaternius Vehicles/ subfolder)
  veh_sedan: { path: './assets/kenney/cars/sedan.glb', sizeId: 'sedan' },
  veh_suv: { path: './assets/kenney/cars/suv.glb', sizeId: 'sedan' },
  veh_taxi: { path: './assets/kenney/cars/taxi.glb', sizeId: 'taxi' },
  veh_police_car: { path: './assets/kenney/cars/police.glb', sizeId: 'police_car' },
  veh_ambulance: { path: './assets/kenney/cars/ambulance.glb', sizeId: 'ambulance' },
  veh_pickup: { path: './assets/quaternius/zombie-kit/Vehicles/Vehicle_Pickup.gltf', sizeId: 'pickup' },
  veh_army_truck: { path: './assets/quaternius/zombie-kit/Vehicles/Vehicle_Truck_Armored.gltf', sizeId: 'army_truck' },

  // Nature (Kenney Nature Kit — embedded textures)
  tree_small: { path: './assets/kenney/nature/tree_oak.glb', sizeId: 'tree_small', kind: 'tree' },
  tree_medium: { path: './assets/kenney/nature/tree_pineDefaultA.glb', sizeId: 'tree_medium', kind: 'tree' },
  tree_large: { path: './assets/kenney/nature/tree_pineTallA.glb', sizeId: 'tree_large', kind: 'tree' },
  tree_jungle: { path: './assets/kenney/nature/tree_oak_dark.glb', sizeId: 'tree_large', kind: 'tree' },
  bush: { path: './assets/kenney/nature/plant_bush.glb', sizeId: 'bush' },
  bush_large: { path: './assets/kenney/nature/plant_bushLarge.glb', sizeId: 'bush' },

  // Roads, lamps, walls & survival clutter
  streetlamp: { path: './assets/kenney/roads/light-curved.glb', sizeId: 'streetlamp' },
  sign_stop: { path: './assets/kenney/roads/road-sign-stop.glb', sizeId: 'sign_stop' },
  cone: { path: './assets/kenney/roads/construction-cone.glb', sizeId: 'cone' },
  dumpster: { path: './assets/kenney/roads/dumpster.glb', sizeId: 'dumpster' },
  planter: { path: './assets/kenney/suburban/planter.glb', sizeId: 'planter' },
  army_wall: { path: './assets/kenney/survival/fence-fortified.glb', sizeId: 'army_wall' },
  fence_segment: { path: './assets/kenney/survival/fence-fortified.glb', sizeId: 'fence' },
  army_gate: { path: './assets/kenney/survival/fence-doorway.glb', sizeId: 'door' },
  well: { path: './assets/kenney/survival/structure.glb', sizeId: 'well', fitBox: true },
  water_filter: { path: './assets/kenney/survival/workbench.glb', sizeId: 'water_filter', fitBox: true },
  barrel: { path: './assets/kenney/survival/barrel.glb', sizeId: 'barrel' },
  box: { path: './assets/kenney/survival/box.glb', sizeId: 'crate' },
  tent: { path: './assets/kenney/survival/tent.glb', sizeId: 'tent' },
  gravestone_cross: { path: './assets/kenney/graveyard/gravestone-cross.glb', sizeId: 'gravestone' },
  gravestone_round: { path: './assets/kenney/graveyard/gravestone-round.glb', sizeId: 'gravestone' },

  // Apocalypse clutter (clutterOnly: skipped when clutter.density === 0)
  clut_trashbag_1: { path: './assets/quaternius/zombie-kit/Environment/TrashBag_1.gltf', sizeId: 'clut_trashbag_1', clutterOnly: true },
  clut_trashbag_2: { path: './assets/quaternius/zombie-kit/Environment/TrashBag_2.gltf', sizeId: 'clut_trashbag_2', clutterOnly: true },
  clut_barrel: { path: './assets/quaternius/zombie-kit/Environment/Barrel.gltf', sizeId: 'barrel', clutterOnly: true },
  clut_trashcan: { path: './assets/kenney/furniture/trashcan.glb', sizeId: 'clut_trashcan', clutterOnly: true },
  clut_pallet_broken: { path: './assets/quaternius/zombie-kit/Environment/Pallet_Broken.gltf', sizeId: 'clut_pallet_broken', clutterOnly: true },
  clut_box_open: { path: './assets/kenney/survival/box-open.glb', sizeId: 'crate', clutterOnly: true },
  clut_rubble: { path: './assets/kenney/graveyard/debris.glb', sizeId: 'clut_rubble', clutterOnly: true },
  clut_cinderblock: { path: './assets/quaternius/zombie-kit/Environment/CinderBlock.gltf', sizeId: 'clut_cinderblock', clutterOnly: true },
  clut_wheel: { path: './assets/quaternius/zombie-kit/Environment/Wheel.gltf', sizeId: 'clut_wheel', clutterOnly: true },
  clut_wheels_stack: { path: './assets/quaternius/zombie-kit/Environment/Wheels_Stack.gltf', sizeId: 'clut_wheels_stack', clutterOnly: true },
  clut_car_bumper: { path: './assets/kenney/cars/debris-bumper.glb', sizeId: 'clut_car_bumper', clutterOnly: true },
  clut_car_door: { path: './assets/kenney/cars/debris-door.glb', sizeId: 'clut_car_door', clutterOnly: true },
  clut_barrier_plastic: { path: './assets/quaternius/zombie-kit/Environment/PlasticBarrier.gltf', sizeId: 'clut_barrier_plastic', clutterOnly: true },
  clut_blood_1: { path: './assets/quaternius/zombie-kit/Environment/Blood_1.gltf', sizeId: 'clut_blood_1', clutterOnly: true },
  clut_blood_2: { path: './assets/quaternius/zombie-kit/Environment/Blood_2.gltf', sizeId: 'clut_blood_2', clutterOnly: true },
  clut_blood_3: { path: './assets/quaternius/zombie-kit/Environment/Blood_3.gltf', sizeId: 'clut_blood_3', clutterOnly: true },

  // Kenney Furniture Kit (embedded textures — exact settings.json autoScale fit)
  furn_bed: { path: './assets/kenney/furniture/bedSingle.glb', sizeId: 'bed', kind: 'furniture', fitBox: true },
  furn_hospital_bed: { path: './assets/kenney/furniture/bedSingle.glb', sizeId: 'hospital_bed', kind: 'furniture', fitBox: true },
  furn_sofa: { path: './assets/kenney/furniture/loungeSofa.glb', sizeId: 'sofa', kind: 'furniture', fitBox: true },
  furn_bench: { path: './assets/kenney/furniture/loungeSofaLong.glb', sizeId: 'bench', kind: 'furniture', fitBox: true },
  furn_fridge: { path: './assets/kenney/furniture/kitchenFridge.glb', sizeId: 'fridge', kind: 'furniture', fitBox: true },
  furn_shelf: { path: './assets/kenney/furniture/bookcaseOpen.glb', sizeId: 'shelf', kind: 'furniture', fitBox: true },
  furn_cupboard: { path: './assets/kenney/furniture/bookcaseClosedDoors.glb', sizeId: 'cupboard', kind: 'furniture', fitBox: true },
  furn_medical_cabinet: { path: './assets/kenney/furniture/bookcaseClosedDoors.glb', sizeId: 'cupboard', kind: 'furniture', fitBox: true },
  furn_wardrobe: { path: './assets/kenney/furniture/bookcaseClosed.glb', sizeId: 'wardrobe', kind: 'furniture', fitBox: true },
  furn_locker: { path: './assets/kenney/furniture/bookcaseClosedDoors.glb', sizeId: 'locker', kind: 'furniture', fitBox: true },
  furn_weapon_locker: { path: './assets/kenney/furniture/bookcaseClosed.glb', sizeId: 'locker', kind: 'furniture', fitBox: true },
  furn_weapon_rack: { path: './assets/kenney/furniture/bookcaseOpen.glb', sizeId: 'weapon_rack', kind: 'furniture', fitBox: true },
  furn_desk: { path: './assets/kenney/furniture/desk.glb', sizeId: 'desk', kind: 'furniture', fitBox: true },
  furn_table: { path: './assets/kenney/furniture/table.glb', sizeId: 'table', kind: 'furniture', fitBox: true },
  furn_chair: { path: './assets/kenney/furniture/chair.glb', sizeId: 'chair', kind: 'furniture', fitBox: true },
  furn_kitchen_counter: { path: './assets/kenney/furniture/kitchenCabinet.glb', sizeId: 'kitchen_counter', kind: 'furniture', fitBox: true },
  furn_shop_counter: { path: './assets/kenney/furniture/kitchenCabinet.glb', sizeId: 'kitchen_counter', kind: 'furniture', fitBox: true },
  furn_crate: { path: './assets/kenney/furniture/cardboardBoxClosed.glb', sizeId: 'crate', kind: 'furniture', fitBox: true },
  furn_ammo_crate: { path: './assets/kenney/survival/chest.glb', sizeId: 'ammo_crate', kind: 'furniture', fitBox: true },
  furn_team_stash: { path: './assets/kenney/survival/chest.glb', sizeId: 'crate', kind: 'furniture', fitBox: true },
});

export function isHouseBuilding(bldg) {
  if (!bldg) return false;
  const tags = Array.isArray(bldg.tags) ? bldg.tags : [];
  return tags.includes('house') || tags.includes('home_base') ||
    bldg.props?.category === 'maple_house' || bldg.sizeId === 'house';
}

export function pickVehicleAssetKey(obj, index = 0) {
  if (obj.sizeId === 'police_car') return 'veh_police_car';
  if (obj.sizeId === 'ambulance') return 'veh_ambulance';
  if (obj.sizeId === 'pickup') return 'veh_pickup';
  if (obj.sizeId === 'army_truck') return 'veh_army_truck';
  if (obj.sizeId === 'taxi') return 'veh_taxi';
  return index % 3 === 1 ? 'veh_suv' : 'veh_sedan';
}

export function pickFurnitureAssetKey(fType) {
  const key = `furn_${fType}`;
  return ASSET_MANIFEST[key] ? key : null;
}
