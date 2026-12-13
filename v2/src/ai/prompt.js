// === AI_PROMPT ===
// Builds the compact LLM prompt text from a survivor's observation and valid-goal menu.
// Contains NO API key and NO saved browser storage data. Zero Three.js, zero DOM, zero window.

// === BUILD_PROMPT ===
export function buildPrompt(observation, menu) {
  const obs = observation || {};
  const list = Array.isArray(menu) ? menu : [];
  const clk = obs.clock || { day: 1, time: '08:00', phase: 'day' };
  const n = obs.needs || {};
  const invStr = Array.isArray(obs.inventory) && obs.inventory.length
    ? obs.inventory.map((s) => `${s.item}x${s.qty}`).join(', ')
    : 'empty';
  const goalStr = obs.currentGoal
    ? `${obs.currentGoal.name}${obs.currentGoal.targetId ? `(${obs.currentGoal.targetId})` : ''}`
    : 'none';

  const lines = [
    'RULES:',
    '- Pick ONE high-level goal from MENU below.',
    '- Reply with JSON only: {"goal":"<goal>","targetId":"<id or null>"}',
    '- Use only facts from OBSERVATION and exact entries from MENU.',
    '',
    'OBSERVATION:',
    `survivor: ${obs.name || obs.botId || 'bot1'} (${obs.botId || 'bot1'}) | Day ${clk.day} ${clk.time} (${clk.phase})`,
    `pos: tile(${obs.tile?.tx ?? 0},${obs.tile?.tz ?? 0}) | indoors: ${obs.indoors ? 'yes' : 'no'} | goal: ${goalStr}`,
    `hp: ${obs.hp ?? 100}/${obs.maxHp ?? 100} | hunger:${n.hunger ?? 0} thirst:${n.thirst ?? 0} energy:${n.energy ?? 0} fear:${n.fear ?? 0} injury:${n.injury ?? 0}`,
    `held: ${obs.heldItem || 'none'} | inv: ${invStr}`,
    ...(obs.valuesSummary ? [String(obs.valuesSummary)] : []),
    ...(obs.projectsSummary ? [String(obs.projectsSummary)] : []),
  ];

  const rem = Array.isArray(obs.remembered) ? obs.remembered : [];
  lines.push(`remembered (${rem.length}):`);
  if (!rem.length) {
    lines.push('  (none)');
  } else {
    for (const r of rem) {
      lines.push(`  - ${r.id} [${r.kind}:${r.state}] ${r.distM}m`);
    }
  }

  const noises = Array.isArray(obs.noises) ? obs.noises : [];
  if (noises.length) {
    lines.push(`noises (${noises.length}):`);
    for (const ns of noises) {
      lines.push(`  - ${ns.source} ${ns.distM}m`);
    }
  }

  lines.push('', `MENU (${list.length}):`);
  for (const m of list) {
    lines.push(`  ${JSON.stringify({ goal: m.goal, targetId: m.targetId ?? null })}`);
  }

  return lines.join('\n');
}

// === BUILD_PROJECT_PLAN_PROMPT ===
export function buildProjectPlanPrompt(observation, validProjectIds = null) {
  const obs = observation || {};
  const clk = obs.clock || { day: 1, time: '06:00', phase: 'dawn' };
  const n = obs.needs || {};
  const ids = Array.isArray(validProjectIds) && validProjectIds.length
    ? validProjectIds
    : ['secureHome', 'weapon', 'foodStock', 'waterStock', 'gardenUpkeep', 'gearUpgrade', 'explore'];
  const lines = [
    'RULES:',
    '- Pick an ordered daily plan of 2-3 projects from PROJECTS.',
    '- Reply with JSON only: {"plan":["<id1>","<id2>","<id3>"]}',
    '- Use only project IDs from PROJECTS.',
    '',
    'SUMMARY:',
    `survivor: ${obs.name || obs.botId || 'bot1'} (${obs.botId || 'bot1'}) | Day ${clk.day} ${clk.time} (${clk.phase}) | hp:${obs.hp ?? 100}`,
    `needs: hunger:${n.hunger ?? 0} thirst:${n.thirst ?? 0} energy:${n.energy ?? 0} fear:${n.fear ?? 0}`,
    ...(obs.valuesSummary ? [String(obs.valuesSummary)] : []),
    ...(obs.projectsSummary ? [String(obs.projectsSummary)] : []),
    '',
    `PROJECTS: ${JSON.stringify(ids)}`,
  ];
  return lines.join('\n');
}
