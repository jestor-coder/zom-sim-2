// === REST_ACTION ===
// Pure survivor rest verb: recovers energy at settings.needs.restPerGameHour up to 100.
// Zero Three.js, zero DOM, zero window.

export function rest(body, gameSec, config = null) {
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
  const done = body.energy >= restUntil || body.energy >= 100;
  return {
    ok: true,
    reason: done ? 'rested' : 'resting',
    energy: body.energy,
    done,
  };
}
