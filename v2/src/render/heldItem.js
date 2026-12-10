// === HELD_ITEM ===
// Controls visibility of attached weapon/prop nodes on Quaternius survivor rigs.
// Weapon node names and item/action mappings come strictly from settings.json -> heldItems.

import { DEFAULT_SETTINGS } from '../core/config.js';

let activeHeldConfig = DEFAULT_SETTINGS.heldItems;

export function configureHeldItems(config) {
  if (config && config.heldItems) {
    activeHeldConfig = config.heldItems;
  }
}

export function getWeaponNodeList(config = null) {
  const list = config?.heldItems?.weaponNodes || activeHeldConfig?.weaponNodes || DEFAULT_SETTINGS.heldItems.weaponNodes;
  return Array.isArray(list) ? list : [];
}

export function itemIdToWeaponNode(itemId, config = null) {
  if (!itemId) return null;
  const map = config?.heldItems?.itemToNode || activeHeldConfig?.itemToNode || DEFAULT_SETTINGS.heldItems.itemToNode;
  return (map && map[itemId]) || null;
}

export function actionToWeaponNode(actionName, config = null) {
  if (!actionName) return null;
  const map = config?.heldItems?.actionNode || activeHeldConfig?.actionNode || DEFAULT_SETTINGS.heldItems.actionNode;
  return (map && map[actionName]) || null;
}

// === SET_HELD_ITEM ===
// Hides every weapon node listed in settings.heldItems.weaponNodes and shows only `name` (or none if null).
export function setHeldItem(object, name = null, config = null) {
  if (!object || typeof object.traverse !== 'function') return { found: [], shown: [] };
  const weaponSet = new Set(getWeaponNodeList(config));
  const target = name ? String(name) : null;
  const found = [];
  const shown = [];

  object.traverse((node) => {
    if (!node || !node.name || !weaponSet.has(node.name)) return;
    found.push(node.name);
    const shouldShow = target !== null && node.name === target;
    node.visible = shouldShow;
    if (shouldShow) shown.push(node.name);
  });

  return { found, shown };
}

export function inspectWeaponNodes(object, config = null) {
  if (!object || typeof object.traverse !== 'function') return { found: [], visible: [] };
  const weaponSet = new Set(getWeaponNodeList(config));
  const found = [];
  const visible = [];

  object.traverse((node) => {
    if (!node || !node.name || !weaponSet.has(node.name)) return;
    found.push(node.name);
    if (node.visible) visible.push(node.name);
  });

  return { found, visible };
}

// === LIVE PROBE FOR WC-L2-06 & WC-L2-07 ===
export function probeSurvivorHeldItems(sampleClones, config = null) {
  configureHeldItems(config);
  const hiddenFails = [];
  const axeFails = [];

  for (const sample of sampleClones) {
    if (!sample?.object) {
      hiddenFails.push(`missing:${sample?.key}`);
      axeFails.push(`missing:${sample?.key}`);
      continue;
    }

    // WC-L2-06: spawn state hides all weapon nodes
    setHeldItem(sample.object, null, config);
    const afterSpawn = inspectWeaponNodes(sample.object, config);
    if (afterSpawn.found.length === 0) {
      hiddenFails.push(`${sample.key}:noWeaponNodesFound`);
    } else if (afterSpawn.visible.length > 0) {
      hiddenFails.push(`${sample.key}:visible[${afterSpawn.visible.join(',')}]`);
    }

    // WC-L2-07: setHeldItem(obj, 'Axe') shows ONLY Axe
    setHeldItem(sample.object, 'Axe');
    const withAxe = inspectWeaponNodes(sample.object, config);
    const uniqueVisible = [...new Set(withAxe.visible)];
    if (uniqueVisible.length !== 1 || uniqueVisible[0] !== 'Axe') {
      axeFails.push(`${sample.key}:visible[${uniqueVisible.join(',')}]`);
    }

    // Reset hidden again and confirm cleared
    setHeldItem(sample.object, null);
    const afterClear = inspectWeaponNodes(sample.object, config);
    if (afterClear.visible.length > 0) {
      axeFails.push(`${sample.key}:notCleared[${afterClear.visible.join(',')}]`);
    }
  }

  return {
    weaponsHidden: {
      pass: sampleClones.length === 4 && hiddenFails.length === 0,
      details: hiddenFails.length
        ? hiddenFails.join('; ')
        : `all weapon nodes hidden on 4/4 survivors after spawn`,
    },
    axeOnly: {
      pass: sampleClones.length === 4 && axeFails.length === 0,
      details: axeFails.length
        ? axeFails.join('; ')
        : `setHeldItem(obj, 'Axe') showed only Axe (and cleared cleanly) on 4/4 survivors`,
    },
  };
}
