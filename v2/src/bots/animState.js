// === ANIM_STATE ===
// Pure per-bot animation selection shared by botRenderer.js and headless World Check WC-L3-32.
// Ensures a moving bot never gets stuck gliding after a vault/Jump or attack one-shot.
// Zero Three.js, zero DOM, zero window.

const ONE_SHOT_LOOP_ACTIONS = new Set([
  'chop', 'chopTree', 'breakWindow', 'breakDoor',
  'barricade', 'barricadeDoor', 'barricadeWindow',
]);
const NON_CLIP_ACTIONS = new Set(['moveTo', 'fight', 'idle']);

export function createAnimTrackState(bot, latestSeq = 0) {
  return {
    activeVaultRef: null,
    playedDeath: false,
    lastAttackSeq: bot?.lastAttackSeq || 0,
    lastHp: bot?.hp ?? 100,
    prevX: bot?.x ?? 0,
    prevZ: bot?.z ?? 0,
    lastLogSeq: latestSeq || 0,
    oneShotElapsedSec: 0,
  };
}

// === DECIDE_BOT_ANIM ===
export function decideBotAnim(bot, track, simDt, animStatus, opts = {}) {
  if (!bot || !track || simDt <= 0) return { cmd: 'none' };
  const fadeSec = Math.max(0, Number(opts.fadeSec ?? 0.2));
  const walkRefSpeed = Math.max(0.1, Number(opts.walkRefSpeed ?? 1.4));
  const runRefSpeed = Math.max(0.1, Number(opts.runRefSpeed ?? 3.5));
  const vaultDuration = Math.max(0.1, Number(opts.vaultDuration ?? 0.9));
  const runSpeedThreshold = Math.max(0.1, Number(opts.runSpeedThreshold ?? 2.5));
  const movingOneShotMaxSec = Math.max(0.1, Number(opts.movingOneShotMaxSec ?? 0.5));
  const latest = opts.latestLog || null;
  const jumpDur = Number(opts.jumpClipDuration ?? 0);

  if (bot.dead) {
    if (!track.playedDeath) {
      track.playedDeath = true;
      return { cmd: 'play', name: 'death', opts: { loop: false, fade: fadeSec, clampWhenFinished: true, returnToIdle: false } };
    }
    return { cmd: 'none' };
  }

  const dx = bot.x - track.prevX;
  const dz = bot.z - track.prevZ;
  track.prevX = bot.x;
  track.prevZ = bot.z;
  const dist = Math.hypot(dx, dz);
  const moveSpeed = dist / simDt;
  const isMoving = moveSpeed > 0.05 || (Array.isArray(bot.path) && bot.pathIndex < bot.path.length && dist > 0.002);

  const inOneShot = Boolean(animStatus?.isPlayingOneShot);
  track.oneShotElapsedSec = inOneShot ? (track.oneShotElapsedSec + simDt) : 0;

  if (bot.vault) {
    if (latest && latest.seq !== track.lastLogSeq) track.lastLogSeq = latest.seq;
    if (track.activeVaultRef !== bot.vault) {
      track.activeVaultRef = bot.vault;
      track.oneShotElapsedSec = 0;
      const dur = Math.max(0.05, Number(bot.vault.dur) || vaultDuration);
      const timeScale = jumpDur > 0 ? (jumpDur / dur) : 1;
      return {
        cmd: 'play', name: 'Jump',
        opts: { loop: false, fade: Math.min(fadeSec, 0.08), timeScale, clampWhenFinished: false, returnToIdle: false },
      };
    }
    return { cmd: 'none' };
  }

  const justFinishedVault = track.activeVaultRef !== null;
  track.activeVaultRef = null;

  let triggeredOneShot = null;
  if ((bot.lastAttackSeq || 0) !== track.lastAttackSeq) {
    track.lastAttackSeq = bot.lastAttackSeq || 0;
    const w = bot.lastAttackWeapon || bot.heldItem || 'fists';
    const clipKey = (w === 'pistol' || w === 'shotgun' || w === 'rifle') ? 'attack_gun' : (w === 'fists' ? 'attack_fists' : 'attack_melee');
    triggeredOneShot = { name: clipKey, opts: { loop: false, fade: Math.min(fadeSec, 0.1), timeScale: 1, clampWhenFinished: false } };
  } else if ((track.lastHp - bot.hp) >= 0.5) {
    triggeredOneShot = { name: 'hit', opts: { loop: false, fade: Math.min(fadeSec, 0.1), timeScale: 1, clampWhenFinished: false } };
  }
  track.lastHp = bot.hp;

  if (latest && latest.seq !== track.lastLogSeq) {
    track.lastLogSeq = latest.seq;
    if (!triggeredOneShot && latest.action && latest.action !== 'moveTo' && latest.action !== 'vault' && latest.action !== 'unpin' && latest.action !== 'pinDiag') {
      if (!(latest.action === 'climbWindow' && latest.ok)) {
        const animName = latest.ok ? latest.action : 'fail';
        const isOneShotScriptAction = !bot.currentAction && ONE_SHOT_LOOP_ACTIONS.has(animName);
        triggeredOneShot = {
          name: animName,
          opts: { loop: isOneShotScriptAction ? false : undefined, fade: fadeSec, timeScale: 1, clampWhenFinished: false },
        };
      }
    }
  }

  if (triggeredOneShot) {
    track.oneShotElapsedSec = 0;
    return { cmd: 'play', name: triggeredOneShot.name, opts: triggeredOneShot.opts };
  }

  if (isMoving) {
    const holdBriefOneShot = !justFinishedVault && inOneShot && animStatus?.current !== 'Jump' && track.oneShotElapsedSec < movingOneShotMaxSec;
    if (!holdBriefOneShot) {
      const isRun = moveSpeed > runSpeedThreshold || Boolean(bot.running);
      const refSpeed = isRun ? runRefSpeed : walkRefSpeed;
      const effSpeed = Math.max(moveSpeed, isRun ? runRefSpeed * 0.7 : walkRefSpeed * 0.7);
      const timeScale = Math.min(3.5, Math.max(0.2, effSpeed / refSpeed));
      return { cmd: 'play', name: isRun ? 'run' : 'walk', opts: { loop: true, fade: fadeSec, timeScale } };
    }
    return { cmd: 'none' };
  }

  if (bot.currentAction && bot.currentAction.type && !NON_CLIP_ACTIONS.has(bot.currentAction.type)) {
    return { cmd: 'play', name: bot.currentAction.type, opts: { fade: fadeSec, timeScale: 1 } };
  }
  if (!inOneShot || animStatus?.current === 'Jump') {
    return { cmd: 'play', name: 'idle', opts: { loop: true, fade: fadeSec, timeScale: 1 } };
  }
  return { cmd: 'none' };
}

