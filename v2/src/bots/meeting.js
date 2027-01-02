// === MEETING_SYSTEM ===
// Event-driven meetings for big decisions: hurt+antibiotics, raid, base_breached, pre_horde.
// Cap: 3/day for team. Attendees: within 15m or same building. Shares talk.js 1-at-a-time lock.
// Each attendee uses ITS OWN AI call (kind='meeting'|'vote') or code rule. Code tallies majority (tie=no).
// Zero Three.js, zero DOM, zero window.

import { TAGS } from '../world/worldIndex.js';
import { formatClockStamp } from './botLog.js';
import { findIndoorsBuilding } from './targetFinders.js';
import { resolveSocialConfig } from './memoryBook.js';
import { executeAgreedGive } from './talk.js';
import { resolveSquadProjectForPlace } from './squadRaids.js';
import { isArmyPlaceName } from './aiPlaceTarget.js';
import {
  buildMeetingPrompt, validateMeetingProposal, validateMeetingVote,
  templateMeetingProposal, templateMeetingVote,
  buildStartMeetingPrompt, validateStartMeetingTurn, templateStartMeetingLine,
} from '../ai/chatAi.js';

const START_MEETING_FALLBACK_TURN_SEC = 360; // L3.20.44: AI-off / failed-call opening meeting turn gap (pre-20.33 value)
const MEETING_SYS_PROMPT = 'You are a survivor at a quick meeting speaking in ultra-short punchy lines (fewest words possible). Reply with a single JSON object only.';

function proposalToProjectId(kind) {
  if (kind === 'raid') return 'gearUpgrade';
  if (kind === 'repair_base' || kind === 'prepare_horde') return 'secureHome';
  return null;
}

// === CREATE_MEETING_SYSTEM ===
export function createMeetingSystem({ config = null, talk = null, memoryBook = null, promises = null, diary = null, chatLock = null, squads = null } = {}) {
  const cfg = resolveSocialConfig(config);
  let meetingsDay = 0;
  let meetingsToday = 0;
  let startMeetingDone = false;
  const postponed = []; // [{ eventKind, proposerId, target, fact, createdSec, day }]
  const preHordeDays = new Set();
  const pendingDeathGatherings = []; // [{ botId, name, cause, day }] — waits until living survivors are near each other

  function getAttendees(proposer, bots, world, day) {
    if (!proposer || !Array.isArray(bots)) return [];
    const pBldg = world ? findIndoorsBuilding(proposer, world, proposer.getTile(world))?.obj?.id : null;
    const out = [proposer];
    for (const b of bots) {
      if (!b || b.dead || b.id === proposer.id) continue;
      const dist = Math.hypot(b.x - proposer.x, b.z - proposer.z);
      const bBldg = world ? findIndoorsBuilding(b, world, b.getTile(world))?.obj?.id : null;
      const nearby = dist <= cfg.meetingDistM || (pBldg && bBldg && pBldg === bBldg);
      if (!nearby) continue;
      // Task 6 goSolo: blocks meeting join if attendee is goSolo today & low trust (<= -25) in proposer
      if (diary && memoryBook && diary.getGoSoloForDay(b.id, day)?.active) {
        if (memoryBook.getTrust(b.id, proposer.id, day) <= -25) continue;
      }
      out.push(b);
    }
    return out;
  }

  function callMeetingRole({ bot, proposer, role, eventKind, eventFact, proposal, attendees, ctx }) {
    const { world, clock, aiController = null, day = 1 } = ctx;
    const memLines = [];
    if (memoryBook) {
      if (proposer && proposer.id !== bot.id) {
        const ml = memoryBook.summaryLine(bot.id, proposer.id, day);
        if (ml) memLines.push(ml);
      }
      if (proposal?.target && proposal.target !== bot.id && proposal.target !== proposer?.id) {
        const ml2 = memoryBook.summaryLine(bot.id, proposal.target, day);
        if (ml2) memLines.push(ml2);
      }
    }
    const prompt = buildMeetingPrompt({ speaker: bot, proposer, eventKind, eventFact, proposal, attendees, world, clock, config, memoryLines: memLines, role });
    const targetBody = proposal?.target ? (ctx.bots || []).find((b) => b && b.id === proposal.target) : null;
    const trust = memoryBook && proposer ? memoryBook.getTrust(bot.id, proposer.id, day) : 0;

    const fallback = () => (role === 'propose'
      ? { ...templateMeetingProposal(bot, { eventKind, target: ctx.target || 'maple_house' }), usedAi: false, prompt }
      : { ...templateMeetingVote(bot, proposal, { trust, config, targetBody }), usedAi: false, prompt });

    const syncThen = (v) => ({ then(fn) { const r = typeof fn === 'function' ? fn(v) : v; return (r && typeof r.then === 'function') ? r : syncThen(r); } });
    if (!aiController || typeof aiController.requestSocialCall !== 'function') return syncThen(fallback());
    const kind = role === 'propose' ? 'meeting' : 'vote';
    return aiController.requestSocialCall({
      botId: bot.id, kind, prompt, systemPrompt: MEETING_SYS_PROMPT, maxTokens: 80, clock, world,
    }).then((res) => {
      if (!res || !res.ok) return fallback();
      const chk = role === 'propose'
        ? validateMeetingProposal(res.text, { maxWords: cfg.chatMaxWords, apiKeys: res.apiKey })
        : validateMeetingVote(res.text, { maxWords: cfg.meetingVoteMaxWords, apiKeys: res.apiKey });
      if (!chk.ok) {
        if (typeof res.reportValidationFail === 'function') res.reportValidationFail(chk.reason);
        return fallback();
      }
      if (typeof res.reportOk === 'function') res.reportOk(role === 'propose' ? chk.proposal.kind : `vote:${chk.vote}`);
      return { ...chk, usedAi: true, prompt };
    });
  }

  function applyMeetingResult(proposer, proposal, attendees, votes, ctx) {
    const { world, clock, botManager = null, decisionLog = null, gameTimeSec = 0, day = 1 } = ctx;
    const timeInfo = clock?.getTime?.() || world?.getTime?.();
    let yesCount = 1; // proposer votes yes
    let noCount = 0;
    const yesIds = [proposer.id];
    for (const v of votes) {
      if (v.vote === 'yes') { yesCount += 1; yesIds.push(v.botId); }
      else noCount += 1;
    }
    // Majority required; tie = no
    const passed = yesCount > noCount;
    const tallyLine = `Tally ${yesCount} yes / ${noCount} no -> ${passed ? 'PASSED' : 'REJECTED'} (${proposal.kind})`;
    if (talk) talk.addChatLine({ timeInfo, gameTimeSec, speaker: 'meeting', listener: 'all', kind: 'meeting', text: tallyLine });
    if (!passed) return { passed, yesIds, yesCount, noCount };

    const yesSet = new Set(yesIds);
    const byId = new Map(attendees.map((b) => [b.id, b]));
    if (proposal.kind === 'give_antibiotics') {
      const target = byId.get(proposal.target) || (ctx.bots || []).find((b) => b && b.id === proposal.target);
      const giver = attendees.find((b) => b.id !== target?.id && yesSet.has(b.id) && b.hasItem('antibiotics', 1));
      if (giver && target) {
        const gRes = executeAgreedGive(giver, target, 'antibiotics', config, { botLog: botManager?.botLog, world });
        if (gRes.ok) {
          if (memoryBook) memoryBook.recordEvent(target.id, giver.id, { kind: 'gave', day, gameTimeSec, big: false, fact: `gave you antibiotics D${day}` });
          if (decisionLog) decisionLog.record({ gameTime: formatClockStamp(timeInfo), gameTimeSec, botId: giver.id, kind: 'social_give', goal: 'social_give', targetId: `${target.id}:antibiotics`, source: 'ai', reason: 'meeting_give', data: { giverId: giver.id, takerId: target.id, item: 'antibiotics' } });
        }
      }
    } else {
      const projId = proposalToProjectId(proposal.kind);
      const isRaid = proposal.kind === 'raid' && proposal.target && !(day === 1 && isArmyPlaceName(proposal.target));
      if (projId) {
        for (const bid of yesIds) {
          const brain = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(bid) : null;
          if (brain && typeof brain.setAiProjectPlan === 'function') {
            const cur = brain.getProjectsState?.();
            const isAiBot = Boolean(cur?.planSource === 'ai' || cur?.everAiPlan || ctx.aiController?.isBotAiActive?.(bid));
            const usedAiForBot = bid === proposer.id ? Boolean(ctx.proposerUsedAi) : Boolean(votes.find((v) => v.botId === bid)?.usedAi);
            if (!isAiBot || usedAiForBot) {
              const nextPlan = [projId, ...(cur?.dailyPlan || []).filter((id) => id !== projId)].slice(0, 4);
              brain.setAiProjectPlan(nextPlan, day, `meeting: ${proposal.kind}`, { stance: cur?.riskStance, world, body: byId.get(bid) || null, config, botLog: botManager?.botLog || null });
            }
          }
          if (promises && bid !== proposer.id) {
            promises.addPromise({ fromId: bid, toId: proposer.id, projectId: projId, placeId: proposal.target, text: `${proposal.kind} (${proposal.target})`, nowSec: gameTimeSec, day });
          }
        }
        if (isRaid && yesIds.length >= 2 && squads && typeof squads.createSquad === 'function') {
          const squadProj = resolveSquadProjectForPlace(proposal.target, projId);
          squads.createSquad({ targetPlace: proposal.target, projectId: squadProj, members: yesIds, proposer, bots: attendees, world, gameTimeSec });
        }
        if (decisionLog) decisionLog.record({ gameTime: formatClockStamp(timeInfo), gameTimeSec, botId: proposer.id, kind: 'social_meeting', goal: 'projectPlan', targetId: projId, source: 'ai', reason: proposal.kind, data: { yesIds, projectId: projId, kind: proposal.kind, target: proposal.target } });
      }
    }
    return { passed, yesIds, yesCount, noCount };
  }

  function startMeeting({ eventKind, proposerId = null, target = 'maple_house', fact = '' }, ctx = {}) {
    const { bots = [], world, clock, zombies = [], gameTimeSec = 0, onBubble = null } = ctx;
    const timeInfo = clock?.getTime?.() || world?.getTime?.() || { day: 1, hour: 8, minute: 0 };
    const day = Math.max(1, Math.floor(Number(timeInfo.day ?? 1)));
    if (meetingsDay !== day) { meetingsDay = day; meetingsToday = 0; }
    if (meetingsToday >= cfg.meetingMaxPerDay) return { started: false, reason: 'daily_meeting_cap' };

    const alive = bots.filter((b) => b && !b.dead && !b.escaped);
    let proposer = proposerId ? alive.find((b) => b.id === proposerId) : null;
    if (!proposer) proposer = alive.find((cand) => getAttendees(cand, alive, world, day).length >= 2) || alive[0];
    if (!proposer) return { started: false, reason: 'no_proposer' };

    const attendees = getAttendees(proposer, alive, world, day);
    if (attendees.length < 2) return { started: false, reason: 'not_enough_attendees' };

    const busyOrDanger = Boolean(
      (talk && talk.isConversationActive()) ||
      attendees.some((b) => talk && !talk.isBotCalmForTalk(b, { ...ctx, zombies, gameTimeSec, partnerIds: attendees.map((a) => a.id) }))
    );
    if (busyOrDanger) {
      if (!ctx._fromPostponed) postponed.push({ eventKind, proposerId: proposer.id, target, fact, createdSec: gameTimeSec, day });
      return { started: false, reason: 'postponed' };
    }

    meetingsToday += 1;
    if (typeof ctx.onMeetingAttendees === 'function') ctx.onMeetingAttendees(attendees, { gameTimeSec, day });
    const conv = { kind: 'meeting', participants: attendees.map((b) => b.id), eventKind, eventFact: fact || eventKind, proposal: null, votes: [], remainingVoterIds: attendees.slice(1).map((b) => b.id), turnsDone: 1, turnsLeft: Math.max(1, attendees.length - 1), resumeCount: 0, startedSec: gameTimeSec, endAtSec: gameTimeSec + cfg.chatTurnGameSec * (attendees.length + 1), result: null };
    if (talk) talk.setActiveConversation(conv);
    if (chatLock) {
      chatLock.acquireForParticipants(attendees, {
        kind: 'meeting', gameTimeSec, endAtSec: conv.endAtSec, botManager: ctx.botManager, botLog: ctx.botManager?.botLog, world,
      });
    } else {
      for (const b of attendees) { b.clearPath(); if (b.id !== proposer.id) b.facePoint(proposer.x, proposer.z); }
    }

    const runCtx = { ...ctx, day, target, bots: alive };
    conv.pendingAiCount = 1; conv.pendingAiSinceMs = Date.now();
    callMeetingRole({ bot: proposer, proposer, role: 'propose', eventKind, eventFact: fact || eventKind, proposal: null, attendees, ctx: runCtx }).then((propRes) => {
      conv.pendingAiCount = Math.max(0, (Number(conv.pendingAiCount) || 1) - 1);
      if (talk && talk.getActiveConversation() !== conv) return;
      const liveSec = Math.max(gameTimeSec, Number(ctx.botManager?.getElapsedGameSec?.() ?? gameTimeSec));
      if (liveSec > gameTimeSec + 1) { conv.endAtSec = liveSec + cfg.chatTurnGameSec * (attendees.length + 1); if (chatLock?.extendGroup) chatLock.extendGroup(conv.participants, conv.endAtSec, liveSec); }
      conv.proposal = propRes.proposal;
      conv.proposerUsedAi = Boolean(propRes.usedAi);
      if (talk) talk.addChatLine({ timeInfo, gameTimeSec, speaker: proposer.id, listener: 'meeting', kind: 'meeting', text: propRes.say, meta: `${propRes.proposal.kind}:${propRes.proposal.target}` });
      if (typeof onBubble === 'function') onBubble({ botId: proposer.id, text: propRes.say, kind: 'meeting', durationSec: cfg.bubbleRealSec });

      const voters = attendees.filter((b) => b.id !== proposer.id);
      const votes = [];
      let idx = 0;
      const stepVoter = () => {
        if (talk && talk.getActiveConversation() !== conv) return;
        if (idx >= voters.length) {
          conv.result = { proposal: propRes.proposal, attendees: attendees.map((b) => b.id), votes, tally: applyMeetingResult(proposer, propRes.proposal, attendees, votes, { ...runCtx, gameTimeSec, proposerUsedAi: conv.proposerUsedAi }) };
          if (talk) talk.setActiveConversation(null);
          if (chatLock) chatLock.releaseGroup(attendees.map((b) => b.id), 'end', { bots: alive, botManager: ctx.botManager, botLog: ctx.botManager?.botLog, world, zombies, gameTimeSec });
          return;
        }
        const voter = voters[idx++];
        conv.pendingAiCount = (Number(conv.pendingAiCount) || 0) + 1; conv.pendingAiSinceMs = Date.now();
        callMeetingRole({ bot: voter, proposer, role: 'vote', eventKind, eventFact: fact || eventKind, proposal: propRes.proposal, attendees, ctx: runCtx }).then((vRes) => {
          conv.pendingAiCount = Math.max(0, (Number(conv.pendingAiCount) || 1) - 1);
          if (talk && talk.getActiveConversation() !== conv) return;
          votes.push({ botId: voter.id, vote: vRes.vote, say: vRes.say, usedAi: Boolean(vRes.usedAi) }); conv.votes = votes; conv.remainingVoterIds = voters.slice(idx).map((b) => b.id); conv.turnsDone += 1; conv.turnsLeft = Math.max(0, voters.length - idx);
          if (talk) talk.addChatLine({ timeInfo, gameTimeSec: gameTimeSec + idx * cfg.chatTurnGameSec, speaker: voter.id, listener: 'meeting', kind: 'vote', text: vRes.say, meta: `vote:${vRes.vote}` });
          if (typeof onBubble === 'function') onBubble({ botId: voter.id, text: vRes.say, kind: 'vote', durationSec: cfg.bubbleRealSec });
          stepVoter();
        });
      };
      stepVoter();
    });

    return { started: true, attendees: attendees.map((b) => b.id), conv };
  }

  function pollMeetings(ctx = {}) {
    const { bots = [], world, clock, gameTimeSec = 0 } = ctx;
    const t = clock?.getTime?.() || world?.getTime?.() || { day: 1, hour: 8 };
    const day = Math.max(1, Math.floor(Number(t.day ?? 1)));
    const hour = Number.isFinite(t.hourFloat) ? t.hourFloat : Number(t.hour ?? 8);

    // 1. Retry postponed meetings (drop after 2 game hours)
    for (let i = postponed.length - 1; i >= 0; i -= 1) {
      const p = postponed[i];
      if ((gameTimeSec - p.createdSec) > cfg.meetingPostponeGameSec) { postponed.splice(i, 1); continue; }
      const r = startMeeting(p, { ...ctx, _fromPostponed: true });
      if (r.started || r.reason === 'daily_meeting_cap' || r.reason === 'not_enough_attendees') { postponed.splice(i, 1); break; }
    }

    // 2. Event (a): someone actually infected while another carries antibiotics
    const alive = bots.filter((b) => b && !b.dead);
    const hurtBot = alive.find((b) => b.infected && !b.hasItem('antibiotics', 1));
    const hasAbx = hurtBot && alive.some((b) => b.id !== hurtBot.id && b.hasItem('antibiotics', 1));
    if (hurtBot && hasAbx && !talk?.isConversationActive() && meetingsToday < cfg.meetingMaxPerDay) {
      const infTxt = hurtBot.infected ? `INFECTED (${Math.round(hurtBot.infectionProgress || 0)}%)` : `HP=${Math.round(hurtBot.hp)}`;
      startMeeting({ eventKind: 'hurt_antibiotics', proposerId: hurtBot.id, target: hurtBot.id, fact: `${hurtBot.id} ${infTxt} needs antibiotics` }, ctx);
      return;
    }

    // 3. Post-death gathering: next time >=2 living survivors are near each other
    if (pendingDeathGatherings.length) {
      if (alive.length < 2) {
        pendingDeathGatherings.length = 0;
      } else if (!talk?.isConversationActive() && meetingsToday < cfg.meetingMaxPerDay) {
        const host = alive.find((cand) => getAttendees(cand, alive, world, day).length >= 2);
        if (host) {
          const rec = pendingDeathGatherings[0];
          const res = startMeeting({
            eventKind: 'after_death', proposerId: host.id, target: 'maple_house',
            fact: `${rec.name || rec.botId} died on Day ${rec.day} (${rec.cause || 'unknown'}); ${alive.length} survivors remain`,
          }, ctx);
          if (res.started) { pendingDeathGatherings.shift(); return; }
        }
      }
    }

    // 4. Event (d): pre-horde (D6, D13, D20), pre-siege (D25), eve of extraction (D29)
    if ((day === 6 || day === 13 || day === 20) && hour >= 16 && hour < 18 && !preHordeDays.has(day)) {
      preHordeDays.add(day);
      startMeeting({ eventKind: 'pre_horde', target: 'maple_house', fact: `Horde night tomorrow (Day ${day + 1})` }, ctx);
    } else if (day === 25 && hour >= 16 && hour < 22 && !preHordeDays.has(25) && !talk?.isConversationActive() && meetingsToday < cfg.meetingMaxPerDay) {
      const host = alive.find((cand) => getAttendees(cand, alive, world, day).length >= 2);
      if (host) {
        const r = startMeeting({ eventKind: 'pre_siege', proposerId: host.id, target: 'maple_house', fact: 'Siege nights 26-29 start tomorrow (Day 26)' }, ctx);
        if (r.started || r.reason === 'postponed') preHordeDays.add(25);
      }
    } else if (day === 29 && hour >= 16 && hour < 22 && !preHordeDays.has(29) && !talk?.isConversationActive() && meetingsToday < cfg.meetingMaxPerDay) {
      const host = alive.find((cand) => getAttendees(cand, alive, world, day).length >= 2);
      if (host) {
        const r = startMeeting({ eventKind: 'eve_extraction', proposerId: host.id, target: 'helipad_hospital', fact: 'Rescue helicopter arrives tomorrow Day 30 06:00-08:00' }, ctx);
        if (r.started || r.reason === 'postponed') preHordeDays.add(29);
      }
    }
  }

  function noteSurvivorDeath({ botId, name = null, cause = 'unknown', day = 1 } = {}) {
    if (!botId) return;
    if (pendingDeathGatherings.some((d) => d.botId === botId)) return;
    pendingDeathGatherings.push({ botId: String(botId), name: String(name || botId), cause: String(cause || 'unknown'), day: Math.max(1, Math.floor(Number(day) || 1)) });
  }

  // === OPENING PLANNING MEETING (Day 1 game start ONLY; never daily/morning) ===
  function getHomeBase(world) {
    return world?.objectsWith?.(TAGS.HOME_BASE)?.[0] || world?.objectsWith?.(TAGS.BUILDING)?.[0] || null;
  }

  function isBotInsideBuilding(bot, world, bldg) {
    const fp = bldg?.footprint;
    if (!bot || !world || !fp) return false;
    const t = typeof bot.getTile === 'function' ? bot.getTile(world) : world.worldToTile(bot.x, bot.z);
    return Boolean(t && t.tx > fp.tx && t.tx < fp.tx + fp.w - 1 && t.tz > fp.tz && t.tz < fp.tz + fp.d - 1);
  }

  function finishStartMeeting(conv, bots, ctx, gameTimeSec, reason = 'end') {
    if (!conv || (talk && talk.getActiveConversation() !== conv)) return;
    const alive = (Array.isArray(bots) ? bots : []).filter((b) => b && !b.dead && !b.escaped);
    conv.result = { kind: 'start_plan', attendees: [...conv.participants], spokenLines: conv.spokenLines.map((x) => ({ ...x })), reason };
    if (talk) talk.setActiveConversation(null);
    if (chatLock) {
      chatLock.releaseGroup(conv.participants, reason, {
        bots: alive, botManager: ctx.botManager, botLog: ctx.botManager?.botLog,
        world: ctx.world, zombies: ctx.zombies || [], gameTimeSec,
      });
    }
  }

  function runStartMeetingTurn(conv, speaker, attendees, ctx, gameTimeSec) {
    const { world, clock, aiController = null, botManager = null, onBubble = null } = ctx;
    const timeInfo = clock?.getTime?.() || world?.getTime?.() || { day: 1, hour: 8, minute: 0 };
    const brain = typeof botManager?.getBotBrain === 'function' ? botManager.getBotBrain(speaker.id) : null;
    const ps = brain?.getProjectsState?.() || null;
    const curPlan = Array.isArray(ps?.dailyPlan) && ps.dailyPlan.length ? ps.dailyPlan : [];
    const planSource = ps?.planSource || 'fallback';
    const prompt = buildStartMeetingPrompt({
      speaker, attendees, world, clock, config,
      currentPlan: planSource === 'ai' ? curPlan : [],
      aiNote: planSource === 'ai' ? (ps?.aiNote || '') : '',
      alreadySaid: conv.spokenLines,
    });

    const fallback = () => ({
      ...templateStartMeetingLine(speaker, { plan: curPlan, speakerIdx: conv.turnsDone }),
      usedAi: false,
      prompt,
    });

    const applyLine = (resObj) => {
      if (talk && talk.getActiveConversation() !== conv) return;
      const liveSec = Math.max(gameTimeSec, Number(botManager?.getElapsedGameSec?.() ?? gameTimeSec));
      const liveTime = clock?.getTime?.() || world?.getTime?.() || timeInfo;
      const say = String(resObj?.say || '').trim();
      if (say) {
        const spkName = (speaker.name && !/^bot\s*\d+$/i.test(speaker.name)) ? speaker.name : speaker.id;
        conv.spokenLines.push({ botId: speaker.id, name: spkName, say });
        const planTag = (resObj.plan && resObj.plan.length) ? resObj.plan.join('>') : (curPlan[0] || 'plan');
        if (talk) talk.addChatLine({ timeInfo: liveTime, gameTimeSec: liveSec, speaker: speaker.id, listener: 'meeting', kind: 'meeting', text: say, meta: `start_plan:${planTag}` });
        if (typeof onBubble === 'function') onBubble({ botId: speaker.id, text: say, kind: 'meeting', durationSec: cfg.bubbleRealSec });
        const livePs = brain?.getProjectsState?.() || ps;
        const hasDay1DawnPlan = Boolean(livePs && livePs.planSource === 'ai' && livePs.aiSetDay === 1 && Array.isArray(livePs.dailyPlan) && livePs.dailyPlan.length > 0);
        if (resObj.usedAi && Array.isArray(resObj.plan) && resObj.plan.length && !hasDay1DawnPlan && typeof brain?.setAiProjectPlan === 'function') {
          brain.setAiProjectPlan(resObj.plan, 1, livePs?.aiNote || say, { stance: resObj.stance || livePs?.riskStance, world, body: speaker, config, botLog: botManager?.botLog || null });
        }
      }
      conv.turnsDone += 1;
      conv.turnsLeft = Math.max(0, conv.speakerIds.length - conv.turnsDone);
      const gapSec = resObj?.usedAi ? conv.turnGapSec : Math.min(conv.turnGapSec, START_MEETING_FALLBACK_TURN_SEC); // L3.20.44: template lines don't need the long AI turn time
      conv.nextTurnAtSec = liveSec + gapSec;
      if (conv.turnsLeft === 0) {
        conv.endAtSec = Math.min(conv.hardEndAtSec, liveSec + gapSec);
      }
    };

    if (!aiController || typeof aiController.requestSocialCall !== 'function') {
      applyLine(fallback());
      return;
    }
    conv.pendingAiCount = (Number(conv.pendingAiCount) || 0) + 1;
    conv.pendingAiSinceMs = Date.now();
    aiController.requestSocialCall({
      botId: speaker.id, kind: 'meeting', prompt, systemPrompt: MEETING_SYS_PROMPT, maxTokens: 70, clock, world,
    }).then((res) => {
      conv.pendingAiCount = Math.max(0, (Number(conv.pendingAiCount) || 1) - 1);
      if (talk && talk.getActiveConversation() !== conv) return;
      if (!res || !res.ok) { applyLine(fallback()); return; }
      const chk = validateStartMeetingTurn(res.text, { maxWords: cfg.chatMaxWords, apiKeys: res.apiKey, day: 1 });
      if (!chk.ok) {
        if (typeof res.reportValidationFail === 'function') res.reportValidationFail(chk.reason);
        applyLine(fallback());
        return;
      }
      if (typeof res.reportOk === 'function') res.reportOk('start_plan');
      applyLine({ ...chk, usedAi: true, prompt });
    });
  }

  function tryStartOpeningMeeting(ctx = {}) {
    if (startMeetingDone) return { started: false, reason: 'already_done' };
    const { bots = [], world, clock, zombies = [], gameTimeSec = 0 } = ctx;
    const timeInfo = clock?.getTime?.() || world?.getTime?.() || { day: 1, hour: 8, minute: 0 };
    const day = Math.max(1, Math.floor(Number(timeInfo.day ?? 1)));
    if (day !== 1) { startMeetingDone = true; return { started: false, reason: 'not_day1' }; }
    const alive = (Array.isArray(bots) ? bots : []).filter((b) => b && !b.dead && !b.escaped && b.hp > 0);
    if (alive.length < 2) { startMeetingDone = true; return { started: false, reason: 'not_enough_attendees' }; }
    const home = getHomeBase(world);
    if (!home || !alive.every((b) => isBotInsideBuilding(b, world, home))) {
      startMeetingDone = true;
      return { started: false, reason: 'not_all_in_home' };
    }
    if (talk && talk.isConversationActive()) return { started: false, reason: 'conv_active' };
    const allCalm = alive.every((b) => !talk || talk.isBotCalmForTalk(b, { ...ctx, zombies, gameTimeSec, partnerIds: alive.map((a) => a.id) }));
    if (!allCalm) { startMeetingDone = true; return { started: false, reason: 'not_calm' }; }

    startMeetingDone = true;
    if (typeof ctx.onMeetingAttendees === 'function') ctx.onMeetingAttendees(alive, { gameTimeSec, day });
    const turnGap = cfg.startMeetingTurnGameSec;
    const firstDelay = Math.min(180, Math.round(turnGap * 0.5));
    const hardEndAtSec = gameTimeSec + cfg.startMeetingMaxGameSec;
    const totalDur = Math.min(cfg.startMeetingMaxGameSec, firstDelay + turnGap * alive.length);
    const conv = {
      kind: 'meeting',
      eventKind: 'start_plan',
      eventFact: `Day 1 planning inside ${home.id}`,
      homeId: home.id,
      participants: alive.map((b) => b.id),
      speakerIds: alive.map((b) => b.id),
      speakerIdx: 0,
      spokenLines: [],
      turnsDone: 0,
      turnsLeft: alive.length,
      resumeCount: 0,
      startedSec: gameTimeSec,
      nextTurnAtSec: gameTimeSec + firstDelay,
      endAtSec: gameTimeSec + totalDur,
      hardEndAtSec,
      turnGapSec: turnGap,
      pendingAiCount: 0,
      pendingAiSinceMs: 0,
      result: null,
    };
    if (talk) talk.setActiveConversation(conv);
    if (chatLock) {
      chatLock.acquireForParticipants(alive, {
        kind: 'meeting',
        gameTimeSec,
        endAtSec: hardEndAtSec,
        maxLockSec: cfg.startMeetingMaxGameSec,
        botManager: ctx.botManager,
        botLog: ctx.botManager?.botLog,
        world,
      });
    } else {
      for (const b of alive) b.clearPath();
    }
    const gx = alive.reduce((sum, b) => sum + b.x, 0) / alive.length;
    const gz = alive.reduce((sum, b) => sum + b.z, 0) / alive.length;
    for (const b of alive) {
      if (Math.hypot(gx - b.x, gz - b.z) > 0.1) b.facePoint(gx, gz);
    }
    return { started: true, attendees: alive.map((b) => b.id), conv };
  }

  function tickActive(gameTimeSec, bots = [], ctx = {}) {
    const conv = talk?.getActiveConversation?.() || null;
    if (!conv || conv.kind !== 'meeting' || conv.eventKind !== 'start_plan') return;
    const awaitingAi = Boolean(Number(conv.pendingAiCount) > 0 && (Date.now() - Number(conv.pendingAiSinceMs || 0)) < 20000);
    if (gameTimeSec >= conv.hardEndAtSec) {
      finishStartMeeting(conv, bots, ctx, gameTimeSec, 'end');
      return;
    }
    if (awaitingAi) return;
    if (conv.speakerIdx >= conv.speakerIds.length) {
      if (gameTimeSec >= conv.endAtSec) finishStartMeeting(conv, bots, ctx, gameTimeSec, 'end');
      return;
    }
    if (gameTimeSec < conv.nextTurnAtSec) return;
    const byId = new Map((Array.isArray(bots) ? bots : []).filter(Boolean).map((b) => [b.id, b]));
    const attendees = conv.participants.map((id) => byId.get(id)).filter((b) => b && !b.dead && !b.escaped);
    if (attendees.length < 2) {
      finishStartMeeting(conv, bots, ctx, gameTimeSec, 'end');
      return;
    }
    const speakerId = conv.speakerIds[conv.speakerIdx];
    conv.speakerIdx += 1;
    const speaker = byId.get(speakerId);
    if (!speaker || speaker.dead || speaker.escaped) {
      conv.turnsDone += 1;
      conv.turnsLeft = Math.max(0, conv.speakerIds.length - conv.turnsDone);
      if (conv.turnsLeft === 0) conv.endAtSec = Math.min(conv.hardEndAtSec, gameTimeSec + conv.turnGapSec);
      return;
    }
    for (const b of attendees) {
      if (b.id !== speaker.id) b.facePoint(speaker.x, speaker.z);
    }
    runStartMeetingTurn(conv, speaker, attendees, ctx, gameTimeSec);
  }

  function cloneStartMeetingConv(conv) {
    if (!conv || conv.kind !== 'meeting' || conv.eventKind !== 'start_plan') return null;
    return {
      kind: 'meeting',
      eventKind: 'start_plan',
      eventFact: String(conv.eventFact || ''),
      homeId: conv.homeId ? String(conv.homeId) : null,
      participants: Array.isArray(conv.participants) ? conv.participants.map(String) : [],
      speakerIds: Array.isArray(conv.speakerIds) ? conv.speakerIds.map(String) : [],
      speakerIdx: Math.max(0, Math.floor(Number(conv.speakerIdx || 0))),
      spokenLines: Array.isArray(conv.spokenLines) ? conv.spokenLines.map((x) => ({ botId: String(x.botId || ''), name: String(x.name || ''), say: String(x.say || '') })) : [],
      turnsDone: Math.max(0, Math.floor(Number(conv.turnsDone || 0))),
      turnsLeft: Math.max(0, Math.floor(Number(conv.turnsLeft || 0))),
      resumeCount: Math.max(0, Math.floor(Number(conv.resumeCount || 0))),
      startedSec: Number(conv.startedSec || 0),
      nextTurnAtSec: Number(conv.nextTurnAtSec || 0),
      endAtSec: Number(conv.endAtSec || 0),
      hardEndAtSec: Number(conv.hardEndAtSec || 0),
      turnGapSec: Number(conv.turnGapSec || cfg.startMeetingTurnGameSec),
      pendingAiCount: 0,
      pendingAiSinceMs: 0,
      result: null,
    };
  }

  function serialize() {
    const activeStartMeeting = cloneStartMeetingConv(talk?.getActiveConversation?.() || null);
    return {
      meetingsDay, meetingsToday, startMeetingDone, preHordeDays: [...preHordeDays],
      pendingDeathGatherings: pendingDeathGatherings.map((d) => ({ ...d })),
      ...(activeStartMeeting ? { activeStartMeeting } : {}),
    };
  }

  function restore(data) {
    postponed.length = 0;
    preHordeDays.clear();
    pendingDeathGatherings.length = 0;
    startMeetingDone = false;
    if (!data || typeof data !== 'object') return;
    meetingsDay = Number(data.meetingsDay || 0);
    meetingsToday = Number(data.meetingsToday || 0);
    startMeetingDone = data.startMeetingDone !== undefined ? Boolean(data.startMeetingDone) : true;
    if (Array.isArray(data.preHordeDays)) for (const d of data.preHordeDays) preHordeDays.add(Number(d));
    if (Array.isArray(data.pendingDeathGatherings)) {
      for (const d of data.pendingDeathGatherings) if (d && d.botId) pendingDeathGatherings.push({ ...d });
    }
    if (talk && data.activeStartMeeting) {
      const restoredConv = cloneStartMeetingConv(data.activeStartMeeting);
      if (restoredConv) talk.setActiveConversation(restoredConv);
    }
  }

  function resumeMeeting(rec, ctx = {}) {
    const { bots = [], world, clock, zombies = [], gameTimeSec = 0, onBubble = null } = ctx;
    if (!rec || !rec.proposal || (talk && talk.isConversationActive())) return { started: false, reason: 'cannot_resume' };
    const alive = bots.filter((b) => b && !b.dead);
    const attendees = rec.participants.map((id) => alive.find((b) => b.id === id)).filter(Boolean);
    if (attendees.length < 2) return { started: false, reason: 'not_enough_attendees' };
    const proposer = attendees[0];
    const timeInfo = clock?.getTime?.() || world?.getTime?.() || { day: 1, hour: 8, minute: 0 };
    const day = Math.max(1, Math.floor(Number(timeInfo.day ?? 1)));
    const remVoters = (rec.remainingVoterIds || []).map((id) => attendees.find((b) => b.id === id)).filter(Boolean);
    const votes = Array.isArray(rec.votes) ? rec.votes.map((v) => ({ ...v })) : [];
    const conv = { kind: 'meeting', participants: attendees.map((b) => b.id), eventKind: rec.eventKind || 'repair_base', eventFact: rec.eventFact || '', proposal: rec.proposal, votes, remainingVoterIds: remVoters.map((b) => b.id), turnsDone: Number(rec.turnsDone || 1), turnsLeft: remVoters.length, resumed: true, resumeCount: Number(rec.resumeCount || 0) + 1, startedSec: gameTimeSec, endAtSec: gameTimeSec + cfg.chatTurnGameSec * Math.max(1, remVoters.length), result: null };
    if (talk) talk.setActiveConversation(conv);
    if (chatLock) chatLock.acquireForParticipants(attendees, { kind: 'meeting', gameTimeSec, endAtSec: conv.endAtSec, botManager: ctx.botManager, botLog: ctx.botManager?.botLog, world });
    const runCtx = { ...ctx, day, target: rec.proposal.target || 'maple_house', bots: alive };
    let idx = 0;
    const stepVoter = () => {
      if (talk && talk.getActiveConversation() !== conv) return;
      if (idx >= remVoters.length) {
        conv.result = { proposal: rec.proposal, attendees: attendees.map((b) => b.id), votes, tally: applyMeetingResult(proposer, rec.proposal, attendees, votes, { ...runCtx, gameTimeSec, proposerUsedAi: Boolean(rec.proposerUsedAi) }) };
        if (talk) talk.setActiveConversation(null);
        if (chatLock) chatLock.releaseGroup(attendees.map((b) => b.id), 'end', { bots: alive, botManager: ctx.botManager, botLog: ctx.botManager?.botLog, world, zombies, gameTimeSec });
        return;
      }
      const voter = remVoters[idx++];
      callMeetingRole({ bot: voter, proposer, role: 'vote', eventKind: conv.eventKind, eventFact: conv.eventFact, proposal: rec.proposal, attendees, ctx: runCtx }).then((vRes) => {
        if (talk && talk.getActiveConversation() !== conv) return;
        votes.push({ botId: voter.id, vote: vRes.vote, say: vRes.say, usedAi: Boolean(vRes.usedAi) }); conv.votes = votes; conv.remainingVoterIds = remVoters.slice(idx).map((b) => b.id); conv.turnsLeft = Math.max(0, remVoters.length - idx);
        if (talk) talk.addChatLine({ timeInfo, gameTimeSec, speaker: voter.id, listener: 'meeting', kind: 'vote', text: vRes.say, meta: `vote:${vRes.vote}` });
        if (typeof onBubble === 'function') onBubble({ botId: voter.id, text: vRes.say, kind: 'vote', durationSec: cfg.bubbleRealSec });
        stepVoter();
      });
    };
    stepVoter();
    return { started: true, attendees: attendees.map((b) => b.id), conv };
  }

  return { startMeeting, resumeMeeting, tryStartOpeningMeeting, tickActive, pollMeetings, noteSurvivorDeath, getPendingDeathGatherings: () => pendingDeathGatherings.map((d) => ({ ...d })), getAttendees, serialize, restore };
}
