// === REST_ACTION ===
// Pure survivor rest verb: recovers energy at settings.needs.restPerGameHour up to 100.
// Zero Three.js, zero DOM, zero window.

export function rest(body, gameSec, config = null, opts = null) {
  if (!body || typeof body !== 'object') {
    return { ok: false, reason: 'invalid_body' };
  }
  const sec = Number(gameSec);
  if (!Number.isFinite(sec) || sec < 0) {
    return { ok: false, reason: 'invalid_duration' };
  }
  const ratePerHour = Number(config?.needs?.restPerGameHour ?? 20);
  const restUntil = Number(config?.brain?.restUntil ?? 90);
  const prev = Math.max(0, Math.min(100, Number(body.energy ?? 100)));
  const gain = (ratePerHour * sec) / 3600;
  body.energy = Math.max(0, Math.min(100, prev + gain));
  const healRate = Math.max(0, Number(config?.needs?.restHealHpPerGameHour ?? 3));
  const indoorsOk = opts?.indoors !== false;
  if (indoorsOk && healRate > 0 && !body.dead && !body.infected && Number(body.hunger ?? 0) > 40 && Number(body.thirst ?? 0) > 40) {
    const maxHp = Math.max(1, Number(body.maxHp ?? 100));
    body.hp = Math.min(maxHp, Math.max(0, Number(body.hp ?? maxHp)) + (healRate * sec) / 3600);
  }
  const recTarget = Math.min(Number(body.maxHp ?? 100), Number(opts?.recoverHpUntil ?? 45));
  const done = opts?.recoverHp ? (body.hp >= recTarget || Boolean(body.infected) || Number(body.hunger ?? 0) <= 40 || Number(body.thirst ?? 0) <= 40) : (body.energy >= restUntil || body.energy >= 100);
  return {
    ok: true,
    reason: done ? 'rested' : 'resting',
    energy: body.energy,
    hp: body.hp,
    done,
  };
}

