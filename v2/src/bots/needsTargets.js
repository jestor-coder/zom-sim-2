// === NEEDS_TARGETS (COMPATIBILITY BARREL) ===
// Re-exports pure target pickers from targetFinders.js and the 5-tier priority ladder
// from goalLadder.js so existing import paths stay intact. Zero Three.js/DOM/window.

export {
  getBotIndex, pickForBot, getTargetIp, isReachable, isTargetGuarded,
  findWaterTarget, findFoodContainerTarget, findWaterContainerTarget,
  findGardenTarget, findTendGardenTarget, findBandageContainerTarget,
  findGearContainerTarget, findTreeTarget, findIndoorsBuilding,
  getBuildingDoors, getNearbyRememberedZombies, getRecentZombieDanger, isHideSafeToBreak,
  findNearestThreatZombie, isSecuredSafeRoom, canCloseDoor, findRestTarget, isFleeSpotOk, findFleeShelterTarget,
  pickFleeAwayTile, pickFarthestTile, pickExploreTile, breakOutGoal,
} from './targetFinders.js';

export {
  resolveLadderConfig, isInShelterWindow, pickTier1Danger, pickTier2Critical,
  pickTier3Safety, pickTier4Needs, pickTier5Progress, pickGoalFromLadder,
  pickGoalFromLadder as scoreAndPickGoal,
} from './goalLadder.js';
