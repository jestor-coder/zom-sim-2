// === ASSET_MANIFEST ===
// Explicit case-sensitive relative asset paths copied verbatim from ASSETS.md.
// NEVER scans folders (GitHub Pages cannot list directories).

export const ASSET_MANIFEST = Object.freeze({
  // Reference figure (Quaternius rigged glTF — Kenney characters pack has 0 GLB)
  refFigure: { path: './assets/quaternius/zombie-kit/Characters/Characters_Matt.gltf', sizeId: 'refFigure', skinned: true },

  // Suburban houses (9 distinct variants for Maple House + Houses 1–8)
  house_maple: { path: './assets/kenney/suburban/building-type-a.glb', sizeId: 'house', kind: 'building' },
  house_1: { path: './assets/kenney/suburban/building-type-b.glb', sizeId: 'house', kind: 'building' },
  house_2: { path: './assets/kenney/suburban/building-type-c.glb', sizeId: 'house', kind: 'building' },
  house_3: { path: './assets/kenney/suburban/building-type-d.glb', sizeId: 'house', kind: 'building' },
  house_4: { path: './assets/kenney/suburban/building-type-e.glb', sizeId: 'house', kind: 'building' },
  house_5: { path: './assets/kenney/suburban/building-type-f.glb', sizeId: 'house', kind: 'building' },
  house_6: { path: './assets/kenney/suburban/building-type-g.glb', sizeId: 'house', kind: 'building' },
  house_7: { path: './assets/kenney/suburban/building-type-h.glb', sizeId: 'house', kind: 'building' },
  house_8: { path: './assets/kenney/suburban/building-type-i.glb', sizeId: 'house', kind: 'building' },

  // Commercial & civic buildings
  bldg_hospital: { path: './assets/kenney/commercial/building-a.glb', sizeId: 'hospital', kind: 'building' },
  bldg_police: { path: './assets/kenney/commercial/building-b.glb', sizeId: 'police', kind: 'building' },
  bldg_grocery: { path: './assets/kenney/commercial/building-c.glb', sizeId: 'shop', kind: 'building' },
  bldg_pharmacy: { path: './assets/kenney/commercial/building-d.glb', sizeId: 'shop', kind: 'building' },
  bldg_diner: { path: './assets/kenney/commercial/building-e.glb', sizeId: 'shop', kind: 'building' },
  bldg_cafe: { path: './assets/kenney/commercial/building-f.glb', sizeId: 'shop', kind: 'building' },
  bldg_motel: { path: './assets/kenney/commercial/building-g.glb', sizeId: 'shop', kind: 'building' },
  bldg_hardware: { path: './assets/kenney/commercial/building-h.glb', sizeId: 'shop', kind: 'building' },
  bldg_garage: { path: './assets/kenney/commercial/building-i.glb', sizeId: 'shop', kind: 'building' },
  bldg_gas: { path: './assets/kenney/commercial/building-j.glb', sizeId: 'shop', kind: 'building' },
  bldg_townhall: { path: './assets/kenney/commercial/building-k.glb', sizeId: 'civic', kind: 'building' },

  // Industrial, military & churchyard buildings
  bldg_warehouse: { path: './assets/kenney/industrial/building-a.glb', sizeId: 'warehouse', kind: 'building' },
  bldg_barracks: { path: './assets/kenney/industrial/building-b.glb', sizeId: 'barracks', kind: 'building' },
  bldg_armoury: { path: './assets/kenney/industrial/building-c.glb', sizeId: 'armoury', kind: 'building' },
  bldg_watchtower: { path: './assets/kenney/industrial/building-d.glb', sizeId: 'watchtower', kind: 'building' },
  bldg_church: { path: './assets/kenney/graveyard/crypt-large.glb', sizeId: 'civic', kind: 'building' },

  // Vehicles (Kenney Car Kit + Quaternius military/pickup)
  veh_sedan: { path: './assets/kenney/cars/sedan.glb', sizeId: 'sedan' },
  veh_suv: { path: './assets/kenney/cars/suv.glb', sizeId: 'sedan' },
  veh_taxi: { path: './assets/kenney/cars/taxi.glb', sizeId: 'taxi' },
  veh_police_car: { path: './assets/kenney/cars/police.glb', sizeId: 'police_car' },
  veh_ambulance: { path: './assets/kenney/cars/ambulance.glb', sizeId: 'ambulance' },
  veh_pickup: { path: './assets/quaternius/zombie-kit/Vehicles/Vehicle_Pickup.gltf', sizeId: 'pickup' },
  veh_army_truck: { path: './assets/quaternius/zombie-kit/Vehicles/Vehicle_Truck_Armored.gltf', sizeId: 'army_truck' },

  // Nature (Kenney Nature Kit — embedded textures)
  tree_small: { path: './assets/kenney/nature/tree_oak.glb', sizeId: 'tree_small' },
  tree_medium: { path: './assets/kenney/nature/tree_pineDefaultA.glb', sizeId: 'tree_medium' },
  tree_large: { path: './assets/kenney/nature/tree_pineTallA.glb', sizeId: 'tree_large' },
  tree_jungle: { path: './assets/kenney/nature/tree_oak_dark.glb', sizeId: 'tree_large' },
  bush: { path: './assets/kenney/nature/plant_bush.glb', sizeId: 'bush' },
  bush_large: { path: './assets/kenney/nature/plant_bushLarge.glb', sizeId: 'bush' },

  // Roads, lamps, walls & survival clutter
  streetlamp: { path: './assets/kenney/roads/light-curved.glb', sizeId: 'streetlamp' },
  sign_stop: { path: './assets/kenney/roads/road-sign-stop.glb', sizeId: 'sign_stop' },
  cone: { path: './assets/kenney/roads/construction-cone.glb', sizeId: 'cone' },
  dumpster: { path: './assets/kenney/roads/dumpster.glb', sizeId: 'dumpster' },
  planter: { path: './assets/kenney/suburban/planter.glb', sizeId: 'planter' },
  army_wall: { path: './assets/kenney/survival/fence-fortified.glb', sizeId: 'army_wall' },
  army_gate: { path: './assets/kenney/survival/fence-doorway.glb', sizeId: 'door' },
  well: { path: './assets/kenney/survival/structure.glb', sizeId: 'well' },
  water_filter: { path: './assets/kenney/survival/workbench.glb', sizeId: 'water_filter', fitBox: true },
  barrel: { path: './assets/kenney/survival/barrel.glb', sizeId: 'barrel' },
  box: { path: './assets/kenney/survival/box.glb', sizeId: 'crate' },
  tent: { path: './assets/kenney/survival/tent.glb', sizeId: 'tent' },
  gravestone_cross: { path: './assets/kenney/graveyard/gravestone-cross.glb', sizeId: 'gravestone' },
  gravestone_round: { path: './assets/kenney/graveyard/gravestone-round.glb', sizeId: 'gravestone' },

  // Kenney Furniture Kit (embedded textures — exact settings.json box fit via autoScale)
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

const SUBURBAN_POOL = [
  'house_1', 'house_2', 'house_3', 'house_4', 'house_5', 'house_6', 'house_7', 'house_8',
];

export function pickBuildingAssetKey(bldg, index = 0) {
  const tags = Array.isArray(bldg.tags) ? bldg.tags : [];
  if (tags.includes('home_base') || bldg.props?.category === 'maple_house') return 'house_maple';
  if (tags.includes('hospital') || bldg.sizeId === 'hospital') return 'bldg_hospital';
  if (tags.includes('police') || bldg.sizeId === 'police') return 'bldg_police';
  if (tags.includes('pharmacy')) return 'bldg_pharmacy';
  if (tags.includes('grocery')) return 'bldg_grocery';
  if (tags.includes('diner')) return 'bldg_diner';
  if (tags.includes('cafe')) return 'bldg_cafe';
  if (tags.includes('motel')) return 'bldg_motel';
  if (tags.includes('hardware')) return 'bldg_hardware';
  if (tags.includes('garage')) return 'bldg_garage';
  if (tags.includes('gas_station')) return 'bldg_gas';
  if (tags.includes('town_hall')) return 'bldg_townhall';
  if (tags.includes('church')) return 'bldg_church';
  if (tags.includes('warehouse') || bldg.sizeId === 'warehouse') return 'bldg_warehouse';
  if (bldg.sizeId === 'barracks') return 'bldg_barracks';
  if (bldg.sizeId === 'armoury' || tags.includes('loot_hub')) return 'bldg_armoury';
  if (bldg.sizeId === 'watchtower') return 'bldg_watchtower';
  if (tags.includes('house') || bldg.sizeId === 'house') return SUBURBAN_POOL[index % SUBURBAN_POOL.length];
  return 'bldg_grocery';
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
