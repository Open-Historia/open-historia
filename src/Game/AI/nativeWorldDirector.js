import { buildCompactEconomicContext, isCompleteCountryStatSheet } from "../../runtime/countryStats.js";
import { buildBoundedDiplomaticContext } from "./nativeDiplomaticDirector.js";
import { trimWorldForFocus } from "./playerFocus.js";
import {
  buildNativeWorldExplorationSlate,
  deriveWorldTrajectoryValue,
  deferredStorylineReentryHasConcreteTrigger,
  eventStructuredPartyNames,
  hardImpactKeysForEvent,
  latestCanonicalWorldEventDate,
  worldIntegrityAgeDays,
  worldActorsEquivalent,
  createWorldActorResolver,
} from "./nativeWorldIntegrity.js";
import { addGameDays, compareGameDates, gameDateDayNumber, gameDateYear } from "../../runtime/gameDates.js";
import { boardEntriesConcernedByEvent, isProjectOpen } from "../../runtime/projects.js";
import { DEFENSIVE_AGREEMENT_TYPES, GUARANTEE_TYPE } from "../../runtime/alliances.js";
import { incursionsToTell } from "../../runtime/incursions.js";
import {
  CONFLICT_STORYLINE_KINDS,
  NEUTRAL_STORYLINE_KIND,
  STORYLINE_KINDS,
  STORYLINE_KIND_LIST_TEXT,
  storylineKindOf,
} from "../../runtime/storylineKinds.js";

// Native World Director (ported from kernely's Continuum branch).
//
// Phase 6B.2: bounded multi-pass world initiative + fair persistent storyline attention.
//
// This module does NOT call AI and does NOT decide what history "must" happen.
// It only builds a bounded, current-state-first ledger so the expensive world
// simulation starts from THIS campaign instead of from the model's memorized
// historical calendar.
//
// Performance contract:
// - no network reads
// - no polling
// - one-pass territorial identity scan; never nested per-region alias rebuilds
// - recent history only
// - bounded candidate count
// - O(recent events + recent chats + a tiny bounded world-state sample)

export const DIPLOMATIC_STATE_HEADING = "Diplomatic state (the relevant slice of the ledger):";

export const WORLD_DIRECTOR_VERSION = "0.13.1-crisis-seam-repair";

const DEFAULT_MAX_CANDIDATES = 10;
const RECENT_EVENT_WINDOW = 56;
const RECENT_EVENT_CANDIDATE_MAX_AGE_DAYS = 180;
const RECENT_CHAT_WINDOW = 16;
const CONSOLIDATED_HISTORY_WINDOW = 6;
const TERRITORIAL_SAMPLE_LIMIT = 8;
const ACTIVE_UNIT_SAMPLE_LIMIT = 6;
const MAX_ATTENTION_STORYLINES = 8;
const MAX_PERSISTED_STORYLINES = 96;
const MAX_DEFERRED_STORYLINE_HINTS = 16;
const MAX_ECONOMIC_ACTORS = 8;
const CANDIDATE_STORYLINE_REPEAT_PENALTY = 4;
const CANDIDATE_TYPE_REPEAT_PENALTY = 0.75;
const CANDIDATE_TRAJECTORY_WEIGHT = 1.6;
const RECENT_VISIBLE_EVENT_PENALTY_DAYS = Object.freeze([
  [21, 6],
  [45, 3],
  [75, 1],
]);

// 08.3.1 — consequence-aware liveness calibration. This is a SIGNAL, not a new
// subsystem and not an event quota. The same World Director / composition path
// uses it to notice when a busy rolling timeline has become almost entirely
// incremental. Javascript measures the recent canon; the model still decides
// whether any mature pressure has actually crossed a threshold.
const CONSEQUENCE_LOOKBACK_DAYS = 90;
const CONSEQUENCE_MIN_VISIBLE_EVENTS = 8;

// Nothing here reads an event's words for its weight: what it carries, the
// records it changed and the model's own rating of it (importance, notable)
// say it, in every language. "dont do keywording its super unreliable" (the
// owner, 2026-11-06). Removed on 2026-11-13: STRATEGIC_CONSEQUENCE_RE and
// HARD_MILITARY_CONSEQUENCE_RE (an event's consequence score),
// STORYLINE_ESCALATION_OR_FAILURE_RE, UNRESOLVED_CRISIS_CUE_RE and
// CRISIS_RESOLUTION_CUE_RE (which events were major, and which an unresolved
// crisis owing a storyline), HUMAN_TEXTURE_RE (what spared an administrative
// card) and SYSTEMIC_ESCALATION_CUE_RE (the conflict risk's escalation
// signals). Each counted in an English game and nowhere else. Removed the same
// day, for the same reason: ROUTINE_ADMINISTRATIVE_PROCESS_RE (a world pass
// "dominated by administrative cards" sent back for another), the relation
// summaries read for hostility (HOSTILE_RELATION_STATUS_RE), the agreement
// titles and terms read for a defence pact (DEFENSE_COUPLING_RE), and a
// storyline's free-text kind read for a crisis (CRISIS_LIKE_STORYLINE_KIND_RE).
// A relation's status, an agreement's type and a storyline's kind are each one
// word of a fixed list, and those words are read instead.

const ESCALATION_LADDER = Object.freeze([
  {
    maxPressure: 34,
    id: "background-pressure",
    label: "background pressure",
    guidance: "signaling, political hardening, diplomatic warnings, intelligence activity, limited sanctions, contingency planning",
  },
  {
    maxPressure: 54,
    id: "coercive-friction",
    label: "coercive friction",
    guidance: "sanctions escalation, exercises, military signaling, covert pressure, alliance consultations, domestic emergency preparation",
  },
  {
    maxPressure: 69,
    id: "confrontation",
    label: "confrontation",
    guidance: "reserve alerts/call-ups, force dispersal, forward deployments, border or airspace restrictions, explicit ultimatums, logistics preparation, evacuation planning",
  },
  {
    maxPressure: 84,
    id: "pre-conflict-brinkmanship",
    label: "pre-conflict brinkmanship",
    guidance: "mobilization, major force concentration, combat alerts, emergency powers, blockade preparation, reciprocal deployments, dangerous interceptions/incidents, alliance activation",
  },
  {
    maxPressure: 100,
    id: "breakpoint",
    label: "breakpoint",
    guidance: "limited strikes, incursions, blockades, direct clashes, attempted faits accomplis, or canonical war when the native belligerency threshold is actually crossed; rapid de-escalation remains possible",
  },
]);

export const worldStorylineEscalationPosture = (storyline = {}) => {
  const pressure = clampPercent(storyline?.pressure);
  const momentum = clampPercent(storyline?.momentum);
  const band = ESCALATION_LADDER.find((entry) => pressure <= entry.maxPressure)
    || ESCALATION_LADDER.at(-1);
  const momentumNote =
    momentum >= 70
      ? "Momentum is high: near-term movement should be expected unless a concrete blocker or reversal intervenes."
      : momentum >= 50
        ? "Momentum is active: compare escalation and de-escalation branches rather than defaulting to stasis."
        : momentum <= 20
          ? "Momentum is low: pressure may stay dangerous while actors pause, reorganize, or seek an off-ramp."
          : "Momentum is moderate: either movement or a justified pause is plausible.";

  return {
    id: band.id,
    label: band.label,
    pressure,
    momentum,
    guidance: band.guidance,
    momentumNote,
  };
};


// The relation statuses that are hostility (nativeDiplomaticDirector.js
// RELATION_STATUS_VALUES), and the agreement types that bind a party to fight
// for another (runtime/alliances.js): fixed vocabularies, read exactly.
const HOSTILE_RELATION_STATUSES = new Set(["hostile", "rival"]);
const DEFENSIVE_COMMITMENT_TYPES = new Set([...DEFENSIVE_AGREEMENT_TYPES, GUARANTEE_TYPE]);
// The postures a skip gives a build-up and a blockade (runtime/gameState.js
// UNIT_POSTURES): escalation the map shows, in every language.
const ESCALATION_POSTURES = new Set(["massing", "blockade"]);

// R3.5 — campaign-state conflict propensity.
//
// This is NOT a probability roll and the date never decides whether war happens.
// The era supplies only a modest prior. Current campaign evidence — active wars,
// crisis pressure/momentum, hostile relations, alliance coupling, territorial
// claims and fresh escalation signals — does the heavy lifting. This lets a 1914
// start naturally tolerate much higher war risk while a stable 2020 remains more
// restrained, without creating either "1914 must go to war" or "2020 cannot" rules.
// All of it is read from the records, never from words: the same world gets the
// same posture in every language.
export const deriveWorldConflictRiskPosture = ({
  bundle,
  targetDate = "",
} = {}) => {
  const world = bundle?.world || {};
  const date = normalizeString(targetDate || bundle?.game?.gameDate);
  // Signed: 218 BC is -218, so an ancient scenario takes the unknown-era prior.
  const year = gameDateYear(date);

  let eraAdjustment = 0;
  let eraLabel = "unknown-era neutral prior";
  if (Number.isInteger(year)) {
    if (year >= 1870 && year <= 1945) {
      eraAdjustment = 18;
      eraLabel = "mass-mobilization / imperial great-power era: substantially higher baseline interstate-war friction";
    } else if (year >= 1946 && year <= 1991) {
      eraAdjustment = -3;
      eraLabel = "nuclear-deterrence / bloc-competition era: direct great-power war constrained, proxy and peripheral conflict remain plausible";
    } else if (year >= 1992) {
      eraAdjustment = -8;
      eraLabel = "post-Cold-War institutional era: lower baseline interstate-war prior, not immunity from war";
    } else if (year >= 1815) {
      eraAdjustment = 8;
      eraLabel = "pre-mass-war balance-of-power era: moderately elevated interstate-war prior";
    } else {
      eraAdjustment = 10;
      eraLabel = "pre-modern/early-modern interstate system: war is a relatively normal policy instrument when capabilities and causes support it";
    }
  }

  const activeWars = normalizeArray(world?.wars).filter((war) =>
    ["active", "ceasefire"].includes(normalizeString(war?.status).toLowerCase())
  );

  let crisisPressure = 0;
  let highMomentumProcesses = 0;
  for (const storyline of normalizeArray(world?.storylines)) {
    if (normalizeString(storyline?.status).toLowerCase() !== "active") continue;
    if (!CONFLICT_STORYLINE_KINDS.includes(storylineKindOf(storyline?.kind))) continue;
    const pressure = clampPercent(storyline?.pressure);
    const momentum = clampPercent(storyline?.momentum);
    crisisPressure += Math.max(0, pressure - 40) * 0.22;
    if (momentum >= 60) highMomentumProcesses += 1;
  }

  const hostileRelations = normalizeArray(world?.relations).filter((relation) =>
    HOSTILE_RELATION_STATUSES.has(normalizeString(relation?.status).toLowerCase())
  ).length;

  const defenseCoupling = normalizeArray(world?.agreements).filter((agreement) => {
    const status = normalizeString(agreement?.status).toLowerCase();
    if (["ended", "expired", "terminated", "suspended"].includes(status)) return false;
    return DEFENSIVE_COMMITMENT_TYPES.has(normalizeString(agreement?.type).toLowerCase());
  }).length;

  const contestedRegions = Object.values(world?.regionClaimants || {})
    .filter((claimants) => normalizeArray(claimants).length > 0)
    .length;

  // Fresh escalation: the powers with a formation massing on a border or
  // blockading. It used to be the causal candidates whose English words
  // sounded like escalation (SYSTEMIC_ESCALATION_CUE_RE), which no game in
  // another language ever had.
  const escalationSignals = new Set(normalizeArray(world?.units)
    .filter((unit) => ESCALATION_POSTURES.has(normalizeString(unit?.posture).toLowerCase()))
    .map((unit) => normalizeString(unit?.ownerCode || unit?.owner).toLowerCase())
    .filter(Boolean)).size;

  // Ground taken by troops from a country at peace with their own (runtime/incursions.js): the last turn's, still
  // with no war between the two. Troops fighting inside a country nobody is at war with are the threshold shock the
  // posture's own guidance speaks of; with one the risk is at least elevated. The skip's own period is counted too
  // where the forces engine fought it before the story was asked (gameplay.js puts its incursions on the world the
  // director reads).
  const groundTakenInPeace = new Set(incursionsToTell(world, { round: bundle?.game?.round })
    .filter((entry) => entry.how === "troops")
    .map((entry) => `${normalizeString(entry.by).toLowerCase()}|${normalizeString(entry.on).toLowerCase()}`)).size;

  const structural =
    Math.min(45, groundTakenInPeace * 40) +
    Math.min(18, activeWars.length * 8) +
    Math.min(24, crisisPressure) +
    Math.min(8, highMomentumProcesses * 3) +
    Math.min(12, hostileRelations * 3) +
    Math.min(8, defenseCoupling * 1.5) +
    Math.min(10, contestedRegions * 1.25) +
    Math.min(15, escalationSignals * 3);

  const score = Math.max(0, Math.min(100, Math.round(18 + structural + eraAdjustment)));
  // Even at the lowest, a power's own decision to strike for a motive the record gives it is a crossing: the skip's
  // [Directing the War] tells the story any country nobody plays may strike first, the player included, and the
  // low posture once read as "exceptional", which said the opposite.
  const posture = score >= 70
    ? {
        id: "acute",
        label: "acute systemic conflict risk",
        guidance: "direct clashes and new wars are plausible if actors cross a concrete threshold; do not skip the mobilization/diplomatic/operational causes that make that threshold real",
      }
    : score >= 50
      ? {
          id: "elevated",
          label: "elevated conflict risk",
          guidance: "coercion, mobilization, alliance activation, dangerous incidents and limited clashes deserve serious consideration; war is possible but still requires a causal crossing",
        }
      : score >= 30
        ? {
            id: "guarded",
            label: "guarded conflict risk",
            guidance: "new crises and coercive escalation are plausible, but direct interstate war should normally require accumulating pressure, a severe trigger, miscalculation or deliberate high-risk choice",
          }
        : {
            id: "low",
            label: "low systemic conflict risk",
            guidance: "new interstate war is rare without a threshold shock, and a power's own decision to strike, for a motive the record already gives it (a claim, a grievance, an ally to stand by, an opening), is one, whoever its target; political, economic, constitutional, separatist, diplomatic and security crises can still form and develop with real consequences",
          };

  return {
    ...posture,
    score,
    year,
    eraAdjustment,
    eraLabel,
    drivers: {
      groundTakenInPeace,
      activeWars: activeWars.length,
      hostileRelations,
      defenseCoupling,
      contestedRegions,
      escalationSignals,
      highMomentumProcesses,
      crisisPressure: Math.round(crisisPressure * 10) / 10,
    },
  };
};

// A record tied to the event by its id, or by its place among the events. A
// skip's ledgers are tied by id before its events are put in date order
// (ledgerPins.js), and a place they were written with names another event.
const linkedRecordTouchesEvent = (records, eventIndex, eventId = "") =>
  normalizeArray(records).some((entry) =>
    (eventId && normalizeArray(entry?.eventIds).map(normalizeString).includes(eventId))
    || normalizeArray(entry?.eventIndexes).some((value) => Number(value) === eventIndex)
  );

const eventCanonicalConsequenceChannels = (candidate, eventIndex, fiscalConsequenceIds) => {
  const event = normalizeArray(candidate?.events)[eventIndex];
  if (!event || typeof event !== "object") return [];
  const eventId = normalizeString(event?.id);

  const impacts = event?.impacts && typeof event.impacts === "object" ? event.impacts : {};
  const channels = [];
  // Only native provisional admission may supply this channel.
  if(fiscalConsequenceIds?.has(eventId))channels.push("fiscal");

  for (const field of [
    "regionTransfers",
    "regionClaims",
    "groupOps",
    "regionControlOps",
    "polityChanges",
    "politicalActorOps",
    "createdChats",
    "unitOps",
    "markerOps",
  ]) {
    if (normalizeArray(impacts[field]).length) channels.push(`impacts.${field}`);
  }

  if (normalizeArray(event?.storylineIds).length) channels.push("storyline");
  if (normalizeString(event?.warId)) channels.push("war-event");

  if (linkedRecordTouchesEvent(candidate?.storylineUpdates, eventIndex, eventId)) channels.push("storyline-update");
  if (linkedRecordTouchesEvent(candidate?.warUpdates, eventIndex, eventId)) channels.push("war-update");
  if (linkedRecordTouchesEvent(candidate?.relationUpdates, eventIndex, eventId)) channels.push("relation-update");
  if (linkedRecordTouchesEvent(candidate?.agreementUpdates, eventIndex, eventId)) channels.push("agreement-update");
  if (linkedRecordTouchesEvent(candidate?.countryStatPatches, eventIndex, eventId)) channels.push("stats");

  return [...new Set(channels)];
};

// A major event: one the model rated major or notable, whatever it says. It
// used to take English words as well (strategic, escalating or unresolved-crisis
// cues) or the military kind, so a major event in another language was major
// only when military.
const eventLooksStrategicallyMajor = (event) => {
  if (!event || typeof event !== "object") return false;
  return normalizeString(event?.importance).toLowerCase() === "major" || event?.notable === true;
};

// A major event whose only consequence is a Board entry. The Board is not a
// channel the jump can write — the board pass records it after the segments —
// so such an event passes the check PROVISIONALLY: the engine's own matcher says
// it concerns an open Board entry, and the turn must later see the board pass
// materially change a Board entry because of it, or the event is kept off the
// timeline. "Probably about Westbird" is never taken for "Westbird changed".
// A crisis that runs on is a Storyline by definition, and the skip is told to
// open one for it (jumpSegments.js STORYLINE_INSTRUCTION): an event tied to one
// has a consequence of its own here. Its words no longer make it a crisis.
const eventRestsOnBoardConsequence = (candidate, index, board, playerCountry, fiscalConsequenceIds) => {
  const event = normalizeArray(candidate?.events)[index];
  if (!eventLooksStrategicallyMajor(event)) return false;
  if (eventCanonicalConsequenceChannels(candidate, index, fiscalConsequenceIds).length) return false;
  return boardEntriesConcernedByEvent(event, board, { playerCountry }).length > 0;
};

export const boardProvisionalConsequenceIndexes = (candidate, { board = [], playerCountry = "", fiscalConsequenceIds } = {}) =>
  normalizeArray(candidate?.events)
    .map((_, index) => index)
    .filter((index) => eventRestsOnBoardConsequence(candidate, index, board, playerCountry, fiscalConsequenceIds));

// A strict pass's one consequence rule: an event the model rated major or
// notable changes something on record. A pass "dominated by administrative
// cards" was refused here too, by English words (ROUTINE_ADMINISTRATIVE_PROCESS_RE),
// a second request for an English game only; the skip is told to write no
// filler instead.
export const validateWorldEventConsequencePayload = (
  candidate,
  {
    strict = true,
    board = [],
    playerCountry = "",
    fiscalConsequenceIds,
  } = {},
) => {
  if (!strict) return "";
  const events = normalizeArray(candidate?.events);

  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    const channels = eventCanonicalConsequenceChannels(candidate, index, fiscalConsequenceIds);

    if (
      eventLooksStrategicallyMajor(event) &&
      channels.length === 0 &&
      !eventRestsOnBoardConsequence(candidate, index, board, playerCountry, fiscalConsequenceIds)
    ) {
      const boardOwner = normalizeArray(board).some(isProjectOpen) ? ", a Board entry named exactly as the Board names it" : "";
      return `Strategically major event ${index + 1} ("${normalizeString(event?.title)}") has no canonical consequence at all. Keep the event only if something materially changes in an existing owner (storyline, Stats, relations, agreements, units, war, territory/control, polity metadata, markers${boardOwner}, or a created diplomatic chat); otherwise downgrade/drop the card instead of narrating a consequence-free crisis.`;
    }
  }

  return "";
};

// The events a war, an agreement or a subordination names as its source (each
// record's sourceEventIds): a declaration, an entry, a ceasefire, a peace, a
// treaty signed or ended, a puppet installed or freed. What the ledgers say an
// event did, in every language.
const ledgerSourceEventIds = (world) => new Set(["wars", "agreements", "puppets"]
  .flatMap((ledger) => normalizeArray(world?.[ledger]))
  .flatMap((record) => normalizeArray(record?.sourceEventIds))
  .map(normalizeString)
  .filter(Boolean));

// How much an event changed: by what it carries and what the ledgers record of
// it, never by its words (an English "captures", "ceasefire", "declares war" or
// "coup" used to add 3, twice over for a war event).
const eventConsequenceScore = (event, recordedEventIds = new Set()) => {
  if (!event || typeof event !== "object") return 0;
  const impacts = event?.impacts && typeof event.impacts === "object" ? event.impacts : {};
  let score = 0;

  if (normalizeArray(impacts.regionTransfers).length) score += 5;
  if (normalizeArray(impacts.regionClaims).length) score += 4;
  if (normalizeArray(impacts.regionControlOps).length) score += 4;
  if (normalizeArray(impacts.polityChanges).length) score += 4;
  if (normalizeArray(impacts.politicalActorOps).length) score += 4;

  const unitOps = normalizeArray(impacts.unitOps);
  if (unitOps.some((op) => ["remove"].includes(normalizeString(op?.op).toLowerCase()))) score += 3;
  if (recordedEventIds.has(normalizeString(event?.id))) score += 3;

  // Major events with a concrete durable map/capability object are meaningful,
  // but ordinary administrative completions do not become "strategic thresholds"
  // merely because they contain the word completed.
  if (normalizeString(event?.importance).toLowerCase() === "major") score += 1;
  if (normalizeArray(impacts.markerOps).length && normalizeString(event?.importance).toLowerCase() === "major") score += 1;

  return score;
};
// `world`: the ledgers, whose records say which events started, joined,
// paused or ended a war, a treaty or a subordination.
export const assessRecentWorldConsequenceLiveness = ({
  events = [],
  additionalEvents = [],
  referenceDate = "",
  lookbackDays = CONSEQUENCE_LOOKBACK_DAYS,
  world = {},
} = {}) => {
  const reference = parseIsoDate(referenceDate);
  if (reference == null) {
    return { level: "unknown", eventCount: 0, consequentialCount: 0, lookbackDays, examples: [] };
  }

  const seen = new Set();
  const recent = [];
  for (const event of [...normalizeArray(events), ...normalizeArray(additionalEvents)]) {
    const date = parseIsoDate(event?.date);
    if (date == null || date > reference) continue;
    const age = Math.max(0, Math.round((reference - date) / 86400000));
    if (age > lookbackDays) continue;
    const key = normalizeString(event?.id) || `${normalizeString(event?.date)}|${normalizeString(event?.title).toLowerCase()}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    recent.push(event);
  }

  const recordedEventIds = ledgerSourceEventIds(world);
  const consequential = recent
    .map((event) => ({ event, score: eventConsequenceScore(event, recordedEventIds) }))
    .filter((row) => row.score >= 3);
  const eventCount = recent.length;
  const consequentialCount = consequential.length;
  const lowCeiling = Math.max(1, Math.floor(eventCount * 0.18));
  const level =
    eventCount >= CONSEQUENCE_MIN_VISIBLE_EVENTS && consequentialCount <= lowCeiling
      ? "low"
      : "normal";

  return {
    level,
    eventCount,
    consequentialCount,
    lookbackDays,
    examples: consequential
      .slice(-4)
      .map(({ event }) => `${normalizeString(event?.date)} — ${normalizeString(event?.title)}`)
      .filter(Boolean),
  };
};

// Fix 07 — an active high-pressure process may be quiet, but it may not vanish
// from causal simulation for months at a time. STAGNATION_REAPPRAISAL_DAYS
// forces a fresh endogenous reappraisal; STAGNATION_BACKSTOP_DAYS adds an
// objective anti-stasis backstop. Neither threshold is an event quota or a
// demand for territorial movement.
const HIGH_PRESSURE_STAGNATION_THRESHOLD = 55;
const STAGNATION_REAPPRAISAL_DAYS = 21;
const STAGNATION_BACKSTOP_DAYS = 45;

let lastAnalysis = null;

const normalizeString = (value) =>
  String(value ?? "").replace(/\s+/g, " ").trim();

const normalizeArray = (value) =>
  Array.isArray(value) ? value : [];

const truncate = (value, max = 260) => {
  const text = normalizeString(value);
  if (!text || text.length <= max) return text;
  return `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
};

const parseIsoDate = (value) => {
  // Milliseconds for a game date, BC included (runtime/gameDates.js).
  const dayNumber = gameDateDayNumber(value);
  return dayNumber === null ? null : dayNumber * 86400000;
};

const addIsoDays = (value, days) => addGameDays(value, Number(days) || 0) || normalizeString(value);

const compareIso = (a, b) => {
  const left = parseIsoDate(a);
  const right = parseIsoDate(b);
  if (left == null || right == null) return 0;
  return left === right ? 0 : left < right ? -1 : 1;
};

const clampPercent = (value, fallback = 0) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(0, Math.min(100, Math.round(numeric)));
};

const ageDays = (originDate, eventDate) => {
  const origin = parseIsoDate(originDate);
  const event = parseIsoDate(eventDate);
  if (origin == null || event == null) return 99999;
  return Math.max(0, Math.round((origin - event) / 86400000));
};

const latestMessageDate = (chat) => {
  const messages = normalizeArray(chat?.messages);
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const date = normalizeString(messages[i]?.time || messages[i]?.date);
    if (date) return date;
  }
  return "";
};

const latestMemorySummary = (chat) => {
  const messages = normalizeArray(chat?.messages);
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const summary = normalizeString(messages[i]?.memorySummary);
    if (summary) return summary;
  }
  return "";
};

const importanceScore = (importance) => {
  switch (normalizeString(importance).toLowerCase()) {
    case "critical":
      return 8;
    case "major":
      return 5;
    case "moderate":
      return 3;
    case "minor":
      return 1;
    default:
      return 0;
  }
};

const recencyScore = (days) => {
  if (days <= 14) return 7;
  if (days <= 30) return 6;
  if (days <= 60) return 5;
  if (days <= 120) return 4;
  if (days <= 240) return 3;
  if (days <= 365) return 2;
  return 0;
};

const countImpactSignals = (event) => {
  const impacts = event?.impacts && typeof event.impacts === "object"
    ? event.impacts
    : {};
  let signals = 0;
  for (const key of [
    "regionTransfers",
    "regionClaims",
    "groupOps",
    "regionControlOps",
    "polityChanges",
    "politicalActorOps",
    "unitOps",
    "markerOps",
    "createdChats",
  ]) {
    if (normalizeArray(impacts[key]).length) signals += 1;
  }
  return signals;
};

// What a candidate carries besides its line in the prompt, for the
// exploration slate and the focus trim: who it concerns (`parties`, polities
// as the resolver names them, from structured fields), whether the model said
// it concerns the player, its categories (tags) and the families of what it
// changed. Never read from its title or detail.
const NO_CANDIDATE_CONTEXT = Object.freeze({
  partiesOf: () => [],
  storylinePressureOf: () => -1,
});

const eventCandidate = (event, originDate, index, { partiesOf, storylinePressureOf } = NO_CANDIDATE_CONTEXT) => {
  const title = normalizeString(event?.title);
  if (!title) return null;

  const days = ageDays(originDate, event?.date);
  const impactSignals = countImpactSignals(event);
  const kind = normalizeString(event?.kind).toLowerCase();

  let score =
    importanceScore(event?.importance) +
    recencyScore(days) +
    Math.min(6, impactSignals * 2);

  if (event?.notable) score += 2;
  if (kind === "military" || kind === "diplomacy") score += 1;

  const storylineIds = [...new Set(
    normalizeArray(event?.storylineIds)
      .map(normalizeString)
      .filter(Boolean),
  )].slice(0, 6);

  // Player-related events are NOT boosted. Phase 6 explicitly avoids treating
  // the human polity as the center of gravity merely because it is human.
  return {
    id: `event:${normalizeString(event?.id) || index}`,
    sourceEventId: normalizeString(event?.id),
    type: "recent-event",
    score,
    date: normalizeString(event?.date),
    title,
    detail: truncate(event?.description || event?.summary, 280),
    ageDays: days,
    storylineIds,
    parties: partiesOf(eventStructuredPartyNames(event)),
    playerRelated: event?.playerRelated === true,
    tags: normalizeArray(event?.tags).map(normalizeString).filter(Boolean),
    impactKeys: hardImpactKeysForEvent(event),
    trajectoryValue: deriveWorldTrajectoryValue(event, { storylinePressure: storylinePressureOf(storylineIds) }),
  };
};

// A live thread opens as many futures as any ongoing process, whatever was
// said in it (its memory's words used to be read for "talks collapse").
const DIPLOMATIC_THREAD_TRAJECTORY = 2;

const chatCandidate = (chat, originDate, index, { partiesOf } = NO_CANDIDATE_CONTEXT) => {
  if (!chat || normalizeString(chat.status).toLowerCase() === "closed") return null;

  const memory = latestMemorySummary(chat);
  if (!memory) return null;

  const participants = normalizeArray(chat.countries)
    .map((country) => normalizeString(country?.name || country?.code))
    .filter(Boolean);

  const date = latestMessageDate(chat);
  const days = ageDays(originDate, date);
  const score = 7 + recencyScore(days);

  return {
    id: `chat:${normalizeString(chat.id) || index}`,
    type: "diplomatic-thread",
    score,
    date,
    title: participants.length
      ? `Active diplomacy: ${participants.join(", ")}`
      : "Active diplomatic thread",
    detail: truncate(memory, 320),
    ageDays: days,
    parties: partiesOf(participants),
    // The player's own correspondence: a thread no other person holds
    // (a shared game names the person whose thread it is, chat.player).
    playerRelated: !normalizeString(chat?.player),
    trajectoryValue: DIPLOMATIC_THREAD_TRAJECTORY,
  };
};

const consolidatedCandidate = (entry, index) => {
  const summary = normalizeString(entry?.summary);
  if (!summary) return null;

  return {
    id: `canon:${normalizeString(entry?.id) || index}`,
    type: "durable-canon",
    score: 7,
    date: normalizeString(entry?.date || entry?.throughDate || entry?.endDate),
    title: "Durable campaign canon",
    detail: truncate(summary, 320),
    ageDays: 99999,
  };
};

const actorSuppressedByDeferredSet = (
  actor,
  suppressedActors,
  world,
  gameCountry = "",
) =>
  [...suppressedActors].some((deferredActor) =>
    worldActorsEquivalent(actor, deferredActor, world, gameCountry)
  );

// A region in a pressure's line, by its name: `regionNames` maps the ids the
// world's ledgers key by to what the model reads (nameRefs.js regionNamer),
// a plain object so it crosses to the worker. Never the id.
const UNNAMED_REGION = "an unnamed region";
const regionNameIn = (regionNames, regionId) => normalizeString(regionNames?.[regionId]) || UNNAMED_REGION;

const pushTerritorialCandidates = (candidates, world, suppressedActors = new Set(), gameCountry = "", regionNames = {}, { partiesOf } = NO_CANDIDATE_CONTEXT) => {
  const claimants = world?.regionClaimants && typeof world.regionClaimants === "object"
    ? world.regionClaimants
    : {};
  const controllers = world?.regionOwnershipOverrides && typeof world.regionOwnershipOverrides === "object"
    ? world.regionOwnershipOverrides
    : {};
  const sovereigns = world?.regionSovereigntyOverrides && typeof world.regionSovereigntyOverrides === "object"
    ? world.regionSovereigntyOverrides
    : {};

  let added = 0;
  for (const regionId in claimants) {
    if (added >= TERRITORIAL_SAMPLE_LIMIT) break;

    const contenderList = normalizeArray(claimants[regionId])
      .map(normalizeString)
      .filter(Boolean);
    const controller = normalizeString(controllers[regionId]);
    const sovereign = normalizeString(sovereigns[regionId]);

    if (!contenderList.length && (!controller || !sovereign || controller === sovereign)) {
      continue;
    }

    const territorialActors = [controller, sovereign, ...contenderList]
      .map((actor) => normalizeString(actor).toLowerCase())
      .filter(Boolean);
    if (
      territorialActors.length &&
      territorialActors.every((actor) =>
        actorSuppressedByDeferredSet(actor, suppressedActors, world, gameCountry)
      )
    ) {
      continue;
    }

    candidates.push({
      id: `territory:${regionId}`,
      type: "territorial-pressure",
      score: 10,
      date: "",
      title: `Active territorial pressure: ${regionNameIn(regionNames, regionId)}`,
      detail: [
        controller ? `controller ${controller}` : "",
        sovereign ? `legal sovereign ${sovereign}` : "",
        contenderList.length ? `claimants/contenders ${contenderList.join(", ")}` : "",
      ].filter(Boolean).join("; "),
      ageDays: 0,
      parties: partiesOf([controller, sovereign, ...contenderList]),
      trajectoryValue: 4,
    });
    added += 1;
  }
};

const pushActiveUnitCandidates = (candidates, world, suppressedActors = new Set(), gameCountry = "", regionNames = {}, { partiesOf } = NO_CANDIDATE_CONTEXT) => {
  let added = 0;
  for (const unit of normalizeArray(world?.units)) {
    if (added >= ACTIVE_UNIT_SAMPLE_LIMIT) break;

    const status = normalizeString(unit?.status).toLowerCase();
    if (!status || status === "idle") continue;

    const owner = normalizeString(unit?.ownerCode || unit?.owner);
    if (
      owner &&
      actorSuppressedByDeferredSet(owner, suppressedActors, world, gameCountry)
    ) continue;
    const name = normalizeString(unit?.name) || "Unit";
    const region = normalizeString(unit?.regionId);

    candidates.push({
      id: `unit:${normalizeString(unit?.id) || added}`,
      type: "active-military-state",
      score: 7,
      date: "",
      title: `Active military state: ${owner ? `${owner} — ` : ""}${name}`,
      detail: [status ? `status ${status}` : "", region ? `in ${regionNameIn(regionNames, region)}` : ""]
        .filter(Boolean)
        .join("; "),
      ageDays: 0,
      parties: partiesOf([owner]),
    });
    added += 1;
  }
};

const normalizeStorylineForDirector = (entry, index = 0) => {
  if (!entry || typeof entry !== "object") return null;
  const title = normalizeString(entry.title);
  if (!title) return null;
  const statusRaw = normalizeString(entry.status).toLowerCase();
  const status = ["active", "dormant", "resolved"].includes(statusRaw)
    ? statusRaw
    : "active";
  return {
    id: normalizeString(entry.id) || `storyline-${index}`,
    // One of the fixed kinds (runtime/storylineKinds.js): free text, a save's
    // included, is the neutral kind, by its exact value only.
    kind: storylineKindOf(entry.kind),
    title,
    participants: [...new Set(normalizeArray(entry.participants).map(normalizeString).filter(Boolean))].slice(0, 12),
    status,
    pressure: clampPercent(entry.pressure),
    momentum: clampPercent(entry.momentum),
    startedDate: normalizeString(entry.startedDate),
    accountedThroughDate: normalizeString(entry.accountedThroughDate || entry.lastUpdatedDate || entry.startedDate),
    lastUpdatedDate: normalizeString(entry.lastUpdatedDate || entry.accountedThroughDate || entry.startedDate),
    lastVisibleEventDate: normalizeString(entry.lastVisibleEventDate),
    nextReviewDate: status === "resolved" ? "" : normalizeString(entry.nextReviewDate),
    state: truncate(entry.state || entry.summary || entry.description, 520),
    ...(entry.canonicalIdentity === true ? { canonicalIdentity: true } : {}),
    sourceEventIds: [...new Set(normalizeArray(entry.sourceEventIds).map(normalizeString).filter(Boolean))].slice(0, 16),
    createdRound: Math.max(0, Math.trunc(Number(entry.createdRound) || 0)),
    updatedRound: Math.max(0, Math.trunc(Number(entry.updatedRound) || 0)),
  };
};

// Pure Round-Zero constructors. They create canonical scheduler records without
// invoking the normal-turn storyline mutation/coalescing path. Baseline identity
// is explicit: newly allocated Round-Zero ids and adopted scenario-authored ids
// carry canonicalIdentity so ordinary coalescing cannot silently replace them.
export const buildPregameStorylineBaselineRecord = ({
  id = "",
  processKind = "",
  title = "",
  participants = [],
  status = "active",
  pressure = 0,
  momentum = 0,
  startedDate = "",
  state = "",
  sourceEventIds = [],
  observedDate = "",
  round = 1,
} = {}) => {
  const canonicalId = normalizeString(id);
  // A kind outside the fixed list is the neutral kind (runtime/storylineKinds.js).
  const kind = normalizeString(processKind) ? storylineKindOf(processKind) : "";
  const canonicalStatus = normalizeString(status).toLowerCase();
  const start = normalizeString(startedDate);
  const observed = normalizeString(observedDate);
  if (!canonicalId) return { record: null, error: "Round-Zero storyline requires a native canonical id." };
  if (!kind || kind === "war") return { record: null, error: `Round-Zero storyline ${canonicalId} must describe a non-war process.` };
  if (!["active", "dormant"].includes(canonicalStatus)) return { record: null, error: `Round-Zero storyline ${canonicalId} must be active or dormant.` };
  if (!normalizeString(title)) return { record: null, error: `Round-Zero storyline ${canonicalId} requires a title.` };
  if (start && parseIsoDate(start) == null) return { record: null, error: `Round-Zero storyline ${canonicalId} has an invalid startedDate.` };
  if (observed && parseIsoDate(observed) == null) return { record: null, error: `Round-Zero storyline ${canonicalId} has an invalid observed date.` };
  const record = normalizeStorylineForDirector({
    id: canonicalId,
    kind,
    title: normalizeString(title),
    participants,
    status: canonicalStatus,
    pressure,
    momentum,
    startedDate: start,
    accountedThroughDate: observed,
    lastUpdatedDate: observed || start,
    lastVisibleEventDate: "",
    nextReviewDate: "",
    state: normalizeString(state) || normalizeString(title),
    canonicalIdentity: true,
    drivers: [],
    constraints: [],
    sourceEventIds,
    createdRound: Math.max(0, Math.trunc(Number(round) || 0)),
    updatedRound: Math.max(0, Math.trunc(Number(round) || 0)),
  });
  if (!record || record.participants.length === 0) {
    return { record: null, error: `Round-Zero storyline ${canonicalId} requires at least one participant.` };
  }
  return { record, error: "" };
};

// The participants a war's scheduler storyline follows: at most the twelve a
// storyline holds, taken from the two sides in turn (each side's leading members
// first), so a coalition larger than that is followed by its leaders on both
// sides. A war with more belligerents used to have no mirror, and its whole
// pre-game history was refused for it.
export const warMirrorParticipants = (war) => {
  const sides = [normalizeArray(war?.sideA), normalizeArray(war?.sideB)].map((side) => [...new Set(side.map(normalizeString).filter(Boolean))]);
  const result = [];
  for (let at = 0; result.length < 12 && at < Math.max(sides[0].length, sides[1].length); at += 1) {
    for (const side of sides) {
      if (result.length < 12 && side[at] && !result.includes(side[at])) result.push(side[at]);
    }
  }
  return result;
};

export const buildPregameWarStorylineMirrorRecord = ({
  id = "",
  war = null,
  assessment = null,
  observedDate = "",
  round = 1,
} = {}) => {
  const warId = normalizeString(war?.id);
  if (!warId) return { record: null, error: "Round-Zero war mirror requires a canonical war id." };
  const participants = warMirrorParticipants(war);
  if (participants.length < 2) return { record: null, error: `Round-Zero war mirror ${warId} requires both belligerent sides.` };
  const warStatus = normalizeString(war?.status).toLowerCase();
  if (!["active", "ceasefire"].includes(warStatus)) return { record: null, error: `Round-Zero war mirror ${warId} requires a live war.` };
  const observed = normalizeString(observedDate);
  if (observed && parseIsoDate(observed) == null) return { record: null, error: `Round-Zero war mirror ${warId} has an invalid observed date.` };
  const pressure = Number.isFinite(Number(assessment?.pressure))
    ? Number(assessment.pressure)
    : (warStatus === "ceasefire" ? 60 : 85);
  const momentum = Number.isFinite(Number(assessment?.momentum))
    ? Number(assessment.momentum)
    : (warStatus === "ceasefire" ? 15 : 30);
  const record = normalizeStorylineForDirector({
    id: normalizeString(id) || `storyline-${warId}`,
    kind: "war",
    title: normalizeString(war?.title) || warId,
    participants,
    status: "active",
    pressure,
    momentum,
    startedDate: normalizeString(war?.startedDate),
    accountedThroughDate: observed,
    lastUpdatedDate: observed || normalizeString(war?.startedDate),
    lastVisibleEventDate: "",
    nextReviewDate: "",
    state: normalizeString(assessment?.state) || normalizeString(war?.note) || normalizeString(war?.title) || warId,
    canonicalIdentity: true,
    drivers: [],
    constraints: [],
    sourceEventIds: normalizeArray(war?.sourceEventIds),
    createdRound: Math.max(0, Math.trunc(Number(round) || 0)),
    updatedRound: Math.max(0, Math.trunc(Number(round) || 0)),
  });
  return record ? { record, error: "" } : { record: null, error: `Round-Zero war mirror ${warId} could not be normalized.` };
};


const storylineParticipantsKey = (participants) =>
  [...new Set(
    normalizeArray(participants)
      .map((actor) => normalizeString(actor).toLowerCase())
      .filter(Boolean),
  )]
    .sort()
    .join("|");

const isNativePregameStorylineId = (value) =>
  /^storyline-(?:war-)?r0v\d+-/i.test(normalizeString(value));

const storylineSemanticIdentityKey = (storyline) => {
  const id = normalizeString(storyline?.id);
  if (storyline?.canonicalIdentity === true || isNativePregameStorylineId(id)) return `id:${id}`;
  const kind = normalizeString(storyline?.kind).toLowerCase() || "world";
  const title = normalizeString(storyline?.title).toLowerCase();
  const participants = storylineParticipantsKey(storyline?.participants);
  if (!title) return "";
  return `${kind}|${title}|${participants}`;
};

const storylineFreshnessValue = (storyline) => {
  const date =
    parseIsoDate(storyline?.lastUpdatedDate) ??
    parseIsoDate(storyline?.accountedThroughDate) ??
    parseIsoDate(storyline?.startedDate);
  if (date != null) return date;
  return Math.max(0, Number(storyline?.updatedRound) || 0);
};

const canonicalWarStorylineIdForGroup = (world, group) => {
  if (!group.length || normalizeString(group[0]?.kind).toLowerCase() !== "war") return "";
  const participantsKey = storylineParticipantsKey(group[0]?.participants);
  if (!participantsKey) return "";

  const matchingWars = normalizeArray(world?.wars).filter((war) => {
    const warParticipants = [
      ...normalizeArray(war?.sideA),
      ...normalizeArray(war?.sideB),
    ];
    return storylineParticipantsKey(warParticipants) === participantsKey;
  });

  if (matchingWars.length !== 1) return "";
  const warId = normalizeString(matchingWars[0]?.id);
  if (!warId) return "";

  const preferred = `storyline-${warId}`;
  return group.some((entry) => normalizeString(entry?.id) === preferred)
    ? preferred
    : "";
};

// Fix 07.4 — canonical ACTIVE wars receive causal attention by conflict status,
// not by whether a pressure score happens to sit above an arbitrary threshold.
// Prefer exact war-id linkage, then fall back to kind+participant identity for
// compatibility saves whose storyline ids predate the canonical war id.
const activeCanonicalWarForStoryline = (storyline, worldLike) => {
  if (!storyline || normalizeString(storyline?.status).toLowerCase() !== "active") return null;
  const world = worldLike && typeof worldLike === "object" ? worldLike : {};
  const storylineId = normalizeString(storyline?.id);
  const kind = normalizeString(storyline?.kind).toLowerCase();
  const participantsKey = storylineParticipantsKey(storyline?.participants);

  for (const war of normalizeArray(world?.wars)) {
    if (normalizeString(war?.status).toLowerCase() !== "active") continue;
    const warId = normalizeString(war?.id);
    if (warId && storylineId === `storyline-${warId}`) return war;

    if (kind !== "war" || !participantsKey) continue;
    const warParticipants = [
      ...normalizeArray(war?.sideA),
      ...normalizeArray(war?.sideB),
    ];
    if (storylineParticipantsKey(warParticipants) === participantsKey) return war;
  }

  return null;
};

export const coalesceWorldStorylines = (worldLike) => {
  const world = worldLike && typeof worldLike === "object" ? worldLike : {};
  const normalized = normalizeArray(world?.storylines)
    .map(normalizeStorylineForDirector)
    .filter(Boolean);

  const groups = new Map();
  for (const storyline of normalized) {
    const semanticKey = storylineSemanticIdentityKey(storyline) || `id:${storyline.id}`;
    if (!groups.has(semanticKey)) groups.set(semanticKey, []);
    groups.get(semanticKey).push(storyline);
  }

  const aliasToCanonical = new Map();
  const storylines = [];
  const duplicateGroups = [];

  for (const group of groups.values()) {
    const ordered = [...group].sort((a, b) =>
      (storylineFreshnessValue(b) - storylineFreshnessValue(a)) ||
      ((Number(b?.updatedRound) || 0) - (Number(a?.updatedRound) || 0)) ||
      (normalizeArray(b?.sourceEventIds).length - normalizeArray(a?.sourceEventIds).length) ||
      normalizeString(a?.id).localeCompare(normalizeString(b?.id))
    );

    const freshest = ordered[0];
    const canonicalId =
      canonicalWarStorylineIdForGroup(world, group) ||
      normalizeString(freshest?.id);

    for (const entry of group) {
      aliasToCanonical.set(normalizeString(entry?.id), canonicalId);
    }

    if (group.length === 1) {
      storylines.push({
        ...freshest,
        id: canonicalId,
      });
      continue;
    }

    const startedDates = group
      .map((entry) => normalizeString(entry?.startedDate))
      .filter((date) => parseIsoDate(date) != null)
      .sort(compareIso);

    const lastVisibleDates = group
      .map((entry) => normalizeString(entry?.lastVisibleEventDate))
      .filter((date) => parseIsoDate(date) != null)
      .sort(compareIso);

    const sourceEventIds = [...new Set(
      group.flatMap((entry) => normalizeArray(entry?.sourceEventIds))
        .map(normalizeString)
        .filter(Boolean),
    )].slice(-16);

    const createdRounds = group
      .map((entry) => Math.max(0, Math.trunc(Number(entry?.createdRound) || 0)))
      .filter((value) => value > 0);

    const merged = normalizeStorylineForDirector({
      ...freshest,
      id: canonicalId,
      participants: [...new Set(
        group.flatMap((entry) => normalizeArray(entry?.participants))
          .map(normalizeString)
          .filter(Boolean),
      )],
      startedDate: startedDates[0] || freshest?.startedDate,
      lastVisibleEventDate: lastVisibleDates.at(-1) || "",
      sourceEventIds,
      createdRound: createdRounds.length
        ? Math.min(...createdRounds)
        : Math.max(0, Math.trunc(Number(freshest?.createdRound) || 0)),
      updatedRound: Math.max(
        ...group.map((entry) => Math.max(0, Math.trunc(Number(entry?.updatedRound) || 0))),
      ),
    });

    if (merged) storylines.push(merged);

    duplicateGroups.push({
      canonicalId,
      ids: group.map((entry) => normalizeString(entry?.id)).filter(Boolean),
      title: normalizeString(freshest?.title),
    });
  }

  return {
    storylines,
    aliasToCanonical,
    duplicateGroups,
    mergedDuplicateCount: normalized.length - storylines.length,
  };
};

// A storyline's title as it is compared: the letters, marks and digits of
// every script, case, accents and punctuation folded away. Folded to a-z0-9, a
// title in Cyrillic, Arabic or Chinese had no key at all: two processes of one
// kind among the same participants were one storyline whatever each was
// called. An ASCII title keeps the key it had.
const pregameStorylineTitleKey = (value) => normalizeString(value)
  .toLocaleLowerCase()
  .normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "")
  .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
  .replace(/\s+/g, " ")
  .trim();

const pregameStorylineSourceContains = (superset, required) => {
  const values = new Set(normalizeArray(superset).map(normalizeString).filter(Boolean));
  return normalizeArray(required).map(normalizeString).filter(Boolean).every((id) => values.has(id));
};

// Which storyline on record a Round-Zero fact is. Unlike a war or an agreement
// (resolvePregameWarBaselineMatch, resolvePregameAgreementBaselineMatch), a
// storyline under another title is NOT read as a restatement of the one on
// record: kind, participants and date do not say which process it is. Two
// crises of one country in one year are two crises, and a gas dispute among the
// same two governments is not their border talks. So another title stays an
// ambiguity, as does a title that fits more than one record. Both are marked
// `ambiguous`, which lets the caller leave that one fact out on its last
// attempt instead of losing the whole Round-Zero answer.
export const resolvePregameStorylineBaselineMatch = ({ records = [], candidate = null } = {}) => {
  if (!candidate) return { match: null, error: "Round-Zero storyline resolver requires a candidate." };
  // Read as the records are (normalizeStorylineForDirector): one of the fixed kinds.
  const kind = storylineKindOf(candidate.processKind || candidate.kind);
  const participants = storylineParticipantsKey(candidate.participants);
  const title = pregameStorylineTitleKey(candidate.title);
  const date = normalizeString(candidate.startedDate);
  const candidates = normalizeArray(records)
    .map(normalizeStorylineForDirector)
    .filter(Boolean)
    .filter((entry) => normalizeString(entry.kind).toLowerCase() === kind)
    .filter((entry) => storylineParticipantsKey(entry.participants) === participants);
  const dateCompatible = (entry) => !date || !normalizeString(entry.startedDate) || normalizeString(entry.startedDate) === date;
  const possible = candidates.filter(dateCompatible);
  const exact = possible.filter((entry) => pregameStorylineTitleKey(entry.title) === title);
  if (exact.length > 1) return { match: null, ambiguous: true, error: "Round-Zero storyline identity matches multiple canonical processes." };
  if (exact.length === 1) return { match: exact[0], error: "" };
  if (possible.length) return { match: null, ambiguous: true, error: "Round-Zero storyline identity is ambiguous: the same kind/participants/date already exist under a different canonical title." };
  return { match: null, error: "" };
};

export const mergePregameStorylineBaselineRecord = ({ existing = null, incoming = null } = {}) => {
  const prior = normalizeStorylineForDirector(existing);
  const next = normalizeStorylineForDirector(incoming);
  if (!prior || !next || normalizeString(prior.id) !== normalizeString(next.id)) return { record: null, error: "Round-Zero storyline merge requires the same valid canonical id." };
  if (normalizeString(prior.kind).toLowerCase() !== normalizeString(next.kind).toLowerCase()) return { record: null, error: `Round-Zero storyline ${prior.id} changes canonical kind.` };
  if (storylineParticipantsKey(prior.participants) !== storylineParticipantsKey(next.participants)) return { record: null, error: `Round-Zero storyline ${prior.id} changes canonical participants.` };
  if (pregameStorylineTitleKey(prior.title) !== pregameStorylineTitleKey(next.title)) return { record: null, error: `Round-Zero storyline ${prior.id} changes canonical title identity.` };
  if (prior.status !== next.status || Number(prior.pressure) !== Number(next.pressure) || Number(prior.momentum) !== Number(next.momentum)) {
    return { record: null, error: `Round-Zero storyline ${prior.id} conflicts on status, pressure, or momentum.` };
  }
  if (prior.startedDate && next.startedDate && prior.startedDate !== next.startedDate) return { record: null, error: `Round-Zero storyline ${prior.id} conflicts on known start date.` };
  if (normalizeString(prior.state) && normalizeString(next.state) && normalizeString(prior.state) !== normalizeString(next.state)) return { record: null, error: `Round-Zero storyline ${prior.id} conflicts on canonical state.` };
  const startedDate = prior.startedDate || next.startedDate;
  const sourceEventIds = [...new Set([...prior.sourceEventIds, ...next.sourceEventIds])].slice(-16);
  return {
    record: normalizeStorylineForDirector({
      ...prior,
      startedDate,
      accountedThroughDate: prior.accountedThroughDate || next.accountedThroughDate,
      lastUpdatedDate: prior.lastUpdatedDate || next.lastUpdatedDate || startedDate,
      state: prior.state || next.state,
      sourceEventIds,
      canonicalIdentity: true,
      createdRound: prior.createdRound || next.createdRound,
      updatedRound: Math.max(prior.updatedRound || 0, next.updatedRound || 0),
    }),
    error: "",
  };
};

export const pregameStorylineBaselineCompatibilityError = (expected, actual) => {
  const left = normalizeStorylineForDirector(expected);
  const right = normalizeStorylineForDirector(actual);
  if (!left || !right) return "storyline record is missing or invalid";
  if (left.id !== right.id) return "storyline id changed";
  if (left.kind.toLowerCase() !== right.kind.toLowerCase()) return "storyline kind changed";
  if (storylineParticipantsKey(left.participants) !== storylineParticipantsKey(right.participants)) return "storyline participants changed";
  if (pregameStorylineTitleKey(left.title) !== pregameStorylineTitleKey(right.title)) return "storyline title identity changed";
  if (left.status !== right.status || left.pressure !== right.pressure || left.momentum !== right.momentum) return "storyline assessment changed";
  if (left.startedDate !== right.startedDate) return "storyline start date was not conserved";
  if (normalizeString(left.state) !== normalizeString(right.state)) return "storyline state was not conserved";
  if (left.canonicalIdentity === true && right.canonicalIdentity !== true) return "storyline canonical identity authority was not conserved";
  if (!pregameStorylineSourceContains(right.sourceEventIds, left.sourceEventIds)) return "storyline provenance was not conserved";
  return "";
};

// Round-Zero identity-preserving merge. Unlike the legacy semantic coalescer,
// this seam treats a native canonical id as authoritative and never merges two
// distinct ids merely because kind/title/participants match. Existing exact ids
// are retained when structurally compatible; incompatible id collisions fail
// closed. This is pure foundation for the CP2 compiler and is not wired into
// ordinary storyline application yet.
export const mergePregameStorylineBaselines = ({ world = {}, records = [] } = {}) => {
  const existing = normalizeArray(world?.storylines)
    .map(normalizeStorylineForDirector)
    .filter(Boolean);
  const byId = new Map();
  for (const entry of existing) {
    const id = normalizeString(entry?.id);
    if (!id) continue;
    if (byId.has(id)) {
      return { world, storylines: existing, appliedIds: [], mergedIds: [], error: `Round-Zero storyline canon contains duplicate id ${id}.` };
    }
    byId.set(id, entry);
  }

  const appliedIds = [];
  const mergedIds = [];
  for (const raw of normalizeArray(records)) {
    const next = normalizeStorylineForDirector(raw);
    const id = normalizeString(next?.id);
    if (!next || !id) {
      return { world, storylines: [...byId.values()], appliedIds, mergedIds, error: "Round-Zero storyline baseline contains an invalid canonical record." };
    }
    const prior = byId.get(id);
    if (prior) {
      const merged = mergePregameStorylineBaselineRecord({ existing: prior, incoming: next });
      if (merged.error) {
        return { world, storylines: [...byId.values()], appliedIds, mergedIds, error: merged.error };
      }
      byId.set(id, merged.record);
      mergedIds.push(id);
      continue;
    }
    byId.set(id, { ...next, canonicalIdentity: true });
    appliedIds.push(id);
  }

  if (byId.size > MAX_PERSISTED_STORYLINES) {
    return {
      world,
      storylines: existing,
      appliedIds: [],
      mergedIds: [],
      error: `Round-Zero storyline baseline would exceed the canonical capacity of ${MAX_PERSISTED_STORYLINES}; silent truncation is forbidden.`,
    };
  }

  const statusRank = { active: 0, dormant: 1, resolved: 2 };
  const storylines = [...byId.values()].sort((a, b) =>
    (statusRank[a.status] ?? 9) - (statusRank[b.status] ?? 9) ||
    compareGameDates(b.lastUpdatedDate || b.startedDate || "", a.lastUpdatedDate || a.startedDate || "") ||
    normalizeString(a.id).localeCompare(normalizeString(b.id))
  );
  return {
    world: { ...(world && typeof world === "object" ? world : {}), storylines },
    storylines,
    appliedIds,
    mergedIds,
    error: "",
  };
};

export const recentEventEligibleForInitiative = (event, originDate) => {
  if (!event || typeof event !== "object") return false;

  const originParsed = parseIsoDate(originDate);
  const eventParsed = parseIsoDate(event?.date);
  if (originParsed != null && eventParsed != null) {
    if (ageDays(originDate, event?.date) > RECENT_EVENT_CANDIDATE_MAX_AGE_DAYS) {
      return false;
    }
  }

  // A recent timeline card is not automatically a present-tense causal seed.
  if (countImpactSignals(event) > 0) return true;
  if (event?.notable === true) return true;
  if (event?.playerRelated === true) return true;
  if (normalizeArray(event?.storylineIds).length > 0) return true;

  const importance = normalizeString(event?.importance).toLowerCase();
  if (["critical", "major"].includes(importance)) return true;

  const age = eventParsed != null && originParsed != null
    ? ageDays(originDate, event?.date)
    : 99999;

  if (importance === "moderate" && age <= 60) return true;

  if (normalizeString(event?.kind).toLowerCase() === "diplomacy" && age <= 45) {
    return true;
  }

  return false;
};

export const storylineStagnationAgeDays = (storyline, referenceDate) => {
  if (!storyline || parseIsoDate(referenceDate) == null) return 0;

  const anchor =
    parseIsoDate(storyline.lastVisibleEventDate) != null
      ? storyline.lastVisibleEventDate
      : parseIsoDate(storyline.lastUpdatedDate) != null
        ? storyline.lastUpdatedDate
        : parseIsoDate(storyline.accountedThroughDate) != null
          ? storyline.accountedThroughDate
          : storyline.startedDate;

  if (parseIsoDate(anchor) == null) return 0;
  return ageDays(referenceDate, anchor);
};

// Soft 21-day causal reappraisal is about time since the simulator last looked at
// the process, not time since the last visible card. This prevents an active war
// that honestly remains quiet from being selected on every one-day jump forever.
// The 45-day objective anti-stasis backstop still uses visible-stagnation age.
export const storylineReviewAgeDays = (storyline, referenceDate) => {
  if (!storyline || parseIsoDate(referenceDate) == null) return 0;
  const anchor =
    parseIsoDate(storyline.lastUpdatedDate) != null
      ? storyline.lastUpdatedDate
      : parseIsoDate(storyline.accountedThroughDate) != null
        ? storyline.accountedThroughDate
        : storyline.startedDate;
  if (parseIsoDate(anchor) == null) return 0;
  return ageDays(referenceDate, anchor);
};

const storylineAttentionScore = (storyline, originDate, targetDate, world = null) => {
  if (!storyline || storyline.status === "resolved") return -Infinity;

  let score = storyline.status === "active" ? 8 : 1;
  score += storyline.pressure / 10;
  score += storyline.momentum / 8;

  const stagnationAgeAtHorizon = storylineStagnationAgeDays(storyline, targetDate);
  const reviewAgeAtHorizon = storylineReviewAgeDays(storyline, targetDate);
  const activeWar = Boolean(activeCanonicalWarForStoryline(storyline, world));
  if (activeWar) {
    if (stagnationAgeAtHorizon >= STAGNATION_BACKSTOP_DAYS) score += 24;
    else if (reviewAgeAtHorizon >= STAGNATION_REAPPRAISAL_DAYS) score += 14;
  } else if (
    storyline.status === "active" &&
    storyline.pressure >= HIGH_PRESSURE_STAGNATION_THRESHOLD
  ) {
    if (stagnationAgeAtHorizon >= STAGNATION_BACKSTOP_DAYS) score += 24;
    else if (stagnationAgeAtHorizon >= STAGNATION_REAPPRAISAL_DAYS) score += 14;
  }

  const nextReview = storyline.nextReviewDate;
  if (!nextReview) {
    score += storyline.status === "active" ? 12 : 3;
  } else if (parseIsoDate(nextReview) != null && parseIsoDate(targetDate) != null) {
    if (parseIsoDate(originDate) != null && compareIso(nextReview, originDate) <= 0) score += 16;
    else if (compareIso(nextReview, targetDate) <= 0) score += 11;
  }

  // Starvation bonus: a lower-ranked but still unresolved process gradually
  // climbs if it has not received semantic attention. This prevents one crisis
  // from permanently monopolising the scheduler without inventing filler.
  const staleDays = ageDays(originDate, storyline.lastUpdatedDate || storyline.accountedThroughDate);
  if (staleDays >= 240) score += 8;
  else if (staleDays >= 120) score += 6;
  else if (staleDays >= 60) score += 4;
  else if (staleDays >= 30) score += 2;

  // Visible-history cooldown is deliberately separate from unresolved pressure.
  // A storyline may remain dangerous for months without deserving another card
  // every time the scheduler looks at it. Recent visibility pays a modest score
  // penalty so other due processes can compete; genuine high momentum can still win.
  if (parseIsoDate(storyline.lastVisibleEventDate) != null) {
    const visibleAge = ageDays(originDate, storyline.lastVisibleEventDate);
    for (const [maxDays, penalty] of RECENT_VISIBLE_EVENT_PENALTY_DAYS) {
      if (visibleAge <= maxDays) {
        score -= penalty;
        break;
      }
    }
  }

  return score;
};

export const storylineNeedsAttentionWithin = (storyline, originDate, targetDate, world = null) => {
  if (!storyline || storyline.status === "resolved") return false;

  // Fix 07.4: every canonical ACTIVE war gets a causal reappraisal after
  // STAGNATION_REAPPRAISAL_DAYS since its last semantic review regardless of
  // numerical pressure. This is hidden simulation attention, not a demand for a
  // battle/event. Non-war storylines keep the existing high-pressure
  // visible-stagnation override.
  const stagnationAgeAtHorizon = storylineStagnationAgeDays(storyline, targetDate);
  const reviewAgeAtHorizon = storylineReviewAgeDays(storyline, targetDate);
  const activeWar = Boolean(activeCanonicalWarForStoryline(storyline, world));
  if (activeWar && reviewAgeAtHorizon >= STAGNATION_REAPPRAISAL_DAYS) {
    return true;
  }
  if (
    storyline.status === "active" &&
    storyline.pressure >= HIGH_PRESSURE_STAGNATION_THRESHOLD &&
    stagnationAgeAtHorizon >= STAGNATION_REAPPRAISAL_DAYS
  ) {
    return true;
  }

  if (!storyline.nextReviewDate) return storyline.status === "active";
  if (parseIsoDate(storyline.nextReviewDate) == null || parseIsoDate(targetDate) == null) {
    return storyline.status === "active";
  }

  // Urgency is normally encoded into nextReviewDate when updates are persisted.
  // Active-war review age above is an additional compatibility guard for older
  // saves whose review date was scheduled under the pre-07.4 pressure cliff.
  return compareGameDates(storyline.nextReviewDate, targetDate) <= 0;
};

const selectStorylineAttention = (world, originDate, targetDate) => {
  const coalesced = coalesceWorldStorylines(world);
  const normalized = coalesced.storylines
    .slice(0, MAX_PERSISTED_STORYLINES);

  const ranked = normalized
    .filter((entry) => storylineNeedsAttentionWithin(entry, originDate, targetDate, world))
    .map((entry) => ({
      ...entry,
      attentionScore: Math.round(storylineAttentionScore(entry, originDate, targetDate, world) * 10) / 10,
    }))
    .sort((a, b) =>
      (b.attentionScore - a.attentionScore) ||
      (b.momentum - a.momentum) ||
      (b.pressure - a.pressure) ||
      a.id.localeCompare(b.id)
    );

  // Greedy diversity-aware selection. A dominant war/crisis can still rank first
  // and receive attention every pass, but closely-overlapping processes pay a
  // small penalty once the same participants/kind already occupy slots. This is
  // a fairness bias, NOT a quota: genuinely urgent related processes can still win.
  const pool = [...ranked];
  const selected = [];
  const kindUse = new Map();
  const participantUse = new Map();

  while (pool.length > 0 && selected.length < MAX_ATTENTION_STORYLINES) {
    let bestIndex = 0;
    let bestAdjusted = -Infinity;

    for (let index = 0; index < pool.length; index += 1) {
      const entry = pool[index];
      const kindKey = normalizeString(entry.kind).toLowerCase() || "world";
      const overlapPenalty =
        (kindUse.get(kindKey) || 0) * 1.5 +
        normalizeArray(entry.participants).reduce(
          (sum, participant) =>
            sum + (participantUse.get(normalizeString(participant).toLowerCase()) || 0) * 1.25,
          0,
        );
      const adjusted = entry.attentionScore - overlapPenalty;
      if (
        adjusted > bestAdjusted ||
        (
          adjusted === bestAdjusted &&
          (
            entry.momentum > pool[bestIndex].momentum ||
            (
              entry.momentum === pool[bestIndex].momentum &&
              entry.pressure > pool[bestIndex].pressure
            )
          )
        )
      ) {
        bestAdjusted = adjusted;
        bestIndex = index;
      }
    }

    const [picked] = pool.splice(bestIndex, 1);
    selected.push({
      ...picked,
      adjustedAttentionScore: Math.round(bestAdjusted * 10) / 10,
    });

    const kindKey = normalizeString(picked.kind).toLowerCase() || "world";
    kindUse.set(kindKey, (kindUse.get(kindKey) || 0) + 1);
    for (const participant of normalizeArray(picked.participants)) {
      const key = normalizeString(participant).toLowerCase();
      if (key) participantUse.set(key, (participantUse.get(key) || 0) + 1);
    }
  }

  return {
    all: normalized,
    ranked,
    selected,
    aliasToCanonical: coalesced.aliasToCanonical,
    duplicateGroups: coalesced.duplicateGroups,
    mergedDuplicateCount: coalesced.mergedDuplicateCount,
  };
};

export const recommendedReviewDays = (pressure, momentum, status, { activeWar = false } = {}) => {
  if (status === "resolved") return 0;

  // Pressure is unresolved seriousness; momentum is the rate of meaningful change.
  // Fix 07.4 keeps genuinely fast processes on shorter cadence, caps every canonical
  // ACTIVE war at 21 days regardless of pressure, and keeps the same 21-day guard
  // for other active high-pressure processes. This is never a visible-card cadence.
  const p = clampPercent(pressure);
  const m = clampPercent(momentum);

  if (m >= 85) return 10;
  if (m >= 70) return 18;
  if (normalizeString(status).toLowerCase() === "active" && activeWar) {
    return STAGNATION_REAPPRAISAL_DAYS;
  }
  if (
    normalizeString(status).toLowerCase() === "active" &&
    p >= HIGH_PRESSURE_STAGNATION_THRESHOLD
  ) return STAGNATION_REAPPRAISAL_DAYS;
  if (m >= 50) return 30;
  if (m >= 30) return 45;

  if (p >= 50) return 75;
  if (p >= 30) return 120;
  return 180;
};

const clampNextReviewDate = ({ stopDate, pressure, momentum, status, requested, activeWar = false }) => {
  if (status === "resolved") return "";
  if (parseIsoDate(stopDate) == null) return normalizeString(requested);
  const latestAllowed = addIsoDays(
    stopDate,
    recommendedReviewDays(pressure, momentum, status, { activeWar }),
  );
  const requestedText = normalizeString(requested);
  if (parseIsoDate(requestedText) == null || requestedText <= stopDate || requestedText > latestAllowed) {
    return latestAllowed;
  }
  return requestedText;
};


const STORYLINE_RECORD_SEPARATOR = "~";
const MAX_STORYLINE_UPDATES_PER_JUMP = 16;

// A record short of separators whose state slot is empty: did the model leave
// out empty positional fields, so that its last field is its state? Read from
// the record's shape alone. Where every field between its startedDate and its
// last one is empty, those were the empty kind, title or participants it
// collapsed, and the last field is the state. A last field after a written kind
// or title is that slot's own value (a list of names, a title), and the state
// stays empty for the validator to report; and alone after the startedDate, an
// exact storyline kind is the kind. A state was once told from a list by its
// words, six or more ending in ".", "!" or "?", which no Chinese, Japanese or
// Thai state ever passed ("there should be absolutely no keywording done in this
// game anywhere", the owner, 2026-11-13).
const stateInLastField = (fields, separators) => {
  if (separators < 5 || separators > 7) return false;
  if (fields.slice(5, separators).some((field) => normalizeString(field))) return false;
  return separators > 5 || !STORYLINE_KINDS.includes(normalizeString(fields[separators]).toLowerCase());
};

const parseStorylineRecord = (line, index = 0) => {
  const text = normalizeString(line);
  // Fields joined by the separator make a record, so a line with none is not
  // one. It is prose a model wrote where records go, a heading or "No
  // changes." (nativeWarLedger.js has the report this comes from). Read as a
  // record it had an id and no status, and a strict pass refused the whole
  // answer over it.
  if (!text || !text.includes(STORYLINE_RECORD_SEPARATOR)) return null;

  // Format:
  // id~status~pressure~momentum~startedDate~kind~title~participantsCSV~eventIndexesCSV~state
  // Split only the first nine separators so accidental "~" in the final state
  // can be preserved rather than corrupting the record.
  const fields = [];
  let rest = text;
  let separators = 9;
  for (let cut = 0; cut < 9; cut += 1) {
    const pos = rest.indexOf(STORYLINE_RECORD_SEPARATOR);
    if (pos < 0) {
      fields.push(rest);
      rest = "";
      separators = cut;
      break;
    }
    fields.push(rest.slice(0, pos));
    rest = rest.slice(pos + 1);
  }
  while (fields.length < 9) fields.push("");
  fields.push(rest);

  // Two or more empty positional fields left out. The one-short shape (state in
  // the event-number slot) is recovered below; a model that also drops an empty
  // kind/title/participants field pushes the state further left — a player's
  // turn came back as "id~active~20~75~2024-01-09~~~<state>", seven separators,
  // which put every state into participantsCSV and cost the whole jump to
  // "record 1 must describe the process state". The line's final field is where
  // the model put the state; move it home when the record's shape says so
  // (stateInLastField). Only kind, title and participants are recovered: a
  // record short enough to put its state in startedDate or earlier is too broken
  // to read positionally.
  if (
    !normalizeString(fields[9]) &&
    normalizeString(fields[separators]) &&
    stateInLastField(fields, separators)
  ) {
    fields[9] = fields[separators];
    fields[separators] = "";
  }

  const [
    idRaw,
    statusRaw,
    pressureRaw,
    momentumRaw,
    startedDateRaw,
    kindRaw,
    titleRaw,
    participantsRaw,
    eventIndexesRaw,
    stateRaw,
  ] = fields;

  let normalizedEventNumbersRaw = normalizeString(eventIndexesRaw);
  let normalizedStateRaw = normalizeString(stateRaw);

  // Native linkage means the event-number field is optional. Cheap models may
  // omit the empty positional field entirely, producing
  // ...~participantsCSV~state instead of ...~participantsCSV~~state. Detect that
  // harmless shape and recover the state rather than misreading prose as indexes.
  if (
    !normalizedStateRaw &&
    normalizedEventNumbersRaw &&
    !/^\d+(?:\s*,\s*\d+)*$/.test(normalizedEventNumbersRaw)
  ) {
    normalizedStateRaw = normalizedEventNumbersRaw;
    normalizedEventNumbersRaw = "";
  }

  const eventIndexes = normalizedEventNumbersRaw
    .split(",")
    .map((entry) => Number.parseInt(entry.trim(), 10))
    .filter((entry) => Number.isInteger(entry) && entry >= 1)
    .map((entry) => entry - 1)
    .slice(0, 12);

  return {
    id: normalizeString(idRaw) || `storyline-${index}`,
    status: normalizeString(statusRaw).toLowerCase(),
    pressure: clampPercent(pressureRaw),
    momentum: clampPercent(momentumRaw),
    startedDate: normalizeString(startedDateRaw),
    kind: normalizeString(kindRaw),
    title: normalizeString(titleRaw),
    participants: participantsRaw
      .split(",")
      .map(normalizeString)
      .filter(Boolean)
      .slice(0, 12),
    eventIndexes,
    state: normalizedStateRaw,
  };
};

// The cap is per model answer. A merged turn (every segment's records, plus
// motion repairs and engine seeds) passes { limit: Infinity }: each answer in
// it was held to the cap already, and cutting the whole turn to one answer's
// worth dropped every later segment's records.
export const decodeWorldStorylineUpdates = (value, { limit = MAX_STORYLINE_UPDATES_PER_JUMP } = {}) => {
  // Internal/back-compat callers may already provide object records.
  if (Array.isArray(value)) {
    return value
      .map((entry, index) => {
        if (typeof entry === "string") return parseStorylineRecord(entry, index);
        if (!entry || typeof entry !== "object") return null;
        return {
          ...entry,
          eventIndexes: normalizeArray(entry.eventIndexes)
            .map((item) => Number(item))
            .filter((item) => Number.isInteger(item) && item >= 0)
            .slice(0, 12),
        };
      })
      .filter(Boolean)
      .slice(0, limit);
  }

  return String(value ?? "")
    .split(/\r?\n/)
    .map((line, index) => parseStorylineRecord(line, index))
    .filter(Boolean)
    .slice(0, limit);
};

// The records with the ids of the events their numbers name, as the other
// ledgers' binders tie theirs: a skip's answer is tied this way before its
// events are put in date order (ledgerPins.js), so its numbers still name the
// events the model meant. A record that has ids keeps them. They are the
// authority on which events the record names: normalizeWorldStorylineEventLinks
// reads them as the places those events then stand in, and the record leaves
// it with places alone, as it always has.
export const bindWorldStorylineUpdatesToEvents = (value, events, { limit } = {}) => {
  const ids = normalizeArray(events).map((event) => normalizeString(event?.id));
  return decodeWorldStorylineUpdates(value, { limit }).map((update) => {
    const pinned = normalizeArray(update?.eventIds).map(normalizeString).filter(Boolean);
    return {
      ...update,
      eventIds: [...new Set(pinned.length
        ? pinned
        : normalizeArray(update?.eventIndexes).map((index) => ids[index]).filter(Boolean))].slice(0, 12),
    };
  });
};

// The events each storyline record names, where they stand now: the events it
// was tied to by id before the answer was put in date order (ledgerPins.js),
// the places it was written with when it has no ids (the Game Master's
// records, the engine's own), and every event whose storylineIds name the
// storyline. Ids and places only, exactly: a record whose number names no
// event loses that number, and nothing is ever tied by what a record and an
// event say.
//
// A text scorer used to decide instead (scoreStorylineEventLink: the words of
// four letters or more that a record's title and state shared with an event,
// and its participants' names in the event's prose, with an English
// stoplist). It overrode the events a record was pinned to, took away a number
// whose event shared too few words, and tied events to the selected
// storylines (bindSelectedStorylineEvents) and new storylines to events
// (bindNewStorylineEvents) by the same score. A storyline and its event in
// another language shared few words, so its number was stripped and the
// anti-stasis rule failed it; in English, generic shared words moved events
// between storylines.
export const normalizeWorldStorylineEventLinks = (candidate) => {
  if (!candidate || typeof candidate !== "object") {
    return { updates: [], strippedInvalid: 0 };
  }

  const events = normalizeArray(candidate?.events);
  const updates = decodeWorldStorylineUpdates(candidate?.storylineUpdates);
  let strippedInvalid = 0;
  // A record tied to its events by id (bindWorldStorylineUpdatesToEvents) names
  // them where they stand now: its ids are the numbers it was written with.
  const placeOfId = new Map();
  events.forEach((event, index) => {
    const id = normalizeString(event?.id);
    if (id && !placeOfId.has(id)) placeOfId.set(id, index);
  });

  const normalized = updates.map(({ eventIds, ...update }) => {
    const pinned = normalizeArray(eventIds).map(normalizeString).filter(Boolean);
    const supplied = pinned.length
      ? pinned.map((id) => (placeOfId.has(id) ? placeOfId.get(id) : -1))
      : normalizeArray(update?.eventIndexes)
        .map(Number)
        .filter((index) => Number.isInteger(index));
    const valid = supplied.filter((index) => index >= 0 && index < events.length);
    strippedInvalid += supplied.length - valid.length;

    const id = normalizeString(update?.id);
    const tagged = id
      ? events.reduce((indexes, event, index) => {
        if (normalizeArray(event?.storylineIds).map(normalizeString).includes(id)) indexes.push(index);
        return indexes;
      }, [])
      : [];

    return {
      ...update,
      eventIndexes: [...new Set([...valid, ...tagged])].slice(0, 12),
    };
  });

  candidate.storylineUpdates = normalized;

  if (strippedInvalid) {
    console.info(
      `[OH storyline links] ${strippedInvalid} event reference(s) that name no event of this answer stripped.`,
    );
  }

  return { updates: normalized, strippedInvalid };
};

const storylineSemanticStateKey = (value) =>
  normalizeString(value)
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

const storylinePassDays = (originDate, stopDate) => {
  const origin = parseIsoDate(originDate);
  const stop = parseIsoDate(stopDate);
  if (origin == null || stop == null) return 0;
  return Math.max(0, Math.round((stop - origin) / 86400000));
};

const storylineMateriallyEvolved = (prior, update) => {
  if (!prior || !update) return true;
  const nextStatus = normalizeString(update.status).toLowerCase();
  if (nextStatus && nextStatus !== normalizeString(prior.status).toLowerCase()) return true;
  if (Math.abs(clampPercent(update.pressure) - clampPercent(prior.pressure)) >= 4) return true;
  if (Math.abs(clampPercent(update.momentum) - clampPercent(prior.momentum)) >= 6) return true;

  const beforeState = storylineSemanticStateKey(prior.state);
  const afterState = storylineSemanticStateKey(update.state);
  if (beforeState && afterState && beforeState !== afterState) return true;

  return normalizeArray(update.eventIndexes).length > 0;
};

// The smallest numeric movement the anti-stasis backstop accepts as real hidden
// evolution. Exported so the motion repair's prompt states the same numbers the
// validator enforces.
export const ANTI_STASIS_MIN_PRESSURE_DELTA = 4;
export const ANTI_STASIS_MIN_MOMENTUM_DELTA = 6;

// The backstop's rule in words, built from the same constants the validator
// (storylineHasObjectiveEvolution) enforces, so no prompt can promise the model
// something the validator then rejects. The main pass, the validator's
// rejection and the motion repair all read it. `withEvent` names the one way
// out only the main pass has: linking a material event, which the repair may
// not manufacture.
export const describeAntiStasisObjectiveRule = ({ withEvent = true } = {}) =>
  `${withEvent ? "link a material event, " : ""}change status, move pressure by ${ANTI_STASIS_MIN_PRESSURE_DELTA} or more points, or move momentum by ${ANTI_STASIS_MIN_MOMENTUM_DELTA} or more points`;

// Whether a storyline is past its anti-stasis backstop at stopDate: an active
// war or high-pressure process with no visible milestone for
// STAGNATION_BACKSTOP_DAYS. The one test behind the repair detector, the
// validator, and the repair prompt, so the three cannot drift apart.
export const storylineAtAntiStasisBackstop = (prior, stopDate, world = null) => {
  if (!prior || normalizeString(prior?.status).toLowerCase() !== "active") return false;
  const activeWar = Boolean(activeCanonicalWarForStoryline(prior, world));
  if (!activeWar && clampPercent(prior?.pressure) < HIGH_PRESSURE_STAGNATION_THRESHOLD) return false;
  return storylineStagnationAgeDays(prior, stopDate) >= STAGNATION_BACKSTOP_DAYS;
};

// Stronger than storylineMateriallyEvolved: this deliberately ignores prose-only
// state rewording. At the 45-day anti-stasis backstop, the model must either link
// a real event, change status, or move pressure/momentum enough to represent an
// actual hidden evolution rather than paraphrasing the same stalemate.
const storylineHasObjectiveEvolution = (prior, update, candidate = null) => {
  if (!prior || !update) return true;
  const nextStatus = normalizeString(update.status).toLowerCase();
  if (nextStatus && nextStatus !== normalizeString(prior.status).toLowerCase()) return true;
  if (Math.abs(clampPercent(update.pressure) - clampPercent(prior.pressure)) >= ANTI_STASIS_MIN_PRESSURE_DELTA) return true;
  if (Math.abs(clampPercent(update.momentum) - clampPercent(prior.momentum)) >= ANTI_STASIS_MIN_MOMENTUM_DELTA) return true;

  const eventIndexes = normalizeArray(update.eventIndexes);
  return Boolean(
    eventIndexes.length &&
    candidate &&
    deferredStorylineReentryHasConcreteTrigger(
      candidate,
      eventIndexes,
      prior,
      update,
      { requireObjectiveDelta: false },
    )
  );
};

// Fix 07.2 / 07.2B — selected-storyline motion is a LOCAL repair concern, not
// a reason to throw away an otherwise-valid whole-world simulation. This detector
// covers both objective anti-stasis failures AND a selected native-attention process
// that the main pass omitted entirely. Callers can preserve the main pass, repair
// only the affected process, and leave a failed repair overdue for the next turn
// instead of falling back the entire world.
export const findWorldStorylineAntiStasisIssues = (
  candidate,
  {
    existingStorylines = [],
    selectedStorylines = [],
    originDate = "",
    stopDate = "",
    world = null,
    limit,
  } = {},
) => {
  const updates = decodeWorldStorylineUpdates(candidate?.storylineUpdates, { limit });
  const updateById = new Map(
    updates
      .map((entry) => [normalizeString(entry?.id), entry])
      .filter(([id]) => Boolean(id)),
  );
  const existingById = new Map(
    normalizeArray(existingStorylines)
      .map(normalizeStorylineForDirector)
      .filter(Boolean)
      .map((entry) => [entry.id, entry]),
  );

  const issues = [];
  for (const selected of normalizeArray(selectedStorylines)) {
    const id = normalizeString(selected?.id);
    if (!id) continue;
    const prior = existingById.get(id) || normalizeStorylineForDirector(selected);
    if (!prior) continue;

    // When the caller supplies the pass origin, mirror the same native-attention
    // horizon test used by strict validation. Without an origin (older callers and
    // self-tests), selectedStorylines is already treated as the due repair set.
    if (
      normalizeString(originDate) &&
      !storylineNeedsAttentionWithin(selected, originDate, stopDate, world)
    ) {
      continue;
    }

    const update = updateById.get(id);
    const stagnationAgeAtStop = storylineStagnationAgeDays(prior, stopDate);
    const activeWar = Boolean(activeCanonicalWarForStoryline(prior, world));
    // The repair's own validator enforces the backstop on either kind of issue,
    // so the repair prompt has to know when the numeric rule applies.
    const requiresObjectiveDelta = storylineAtAntiStasisBackstop(prior, stopDate, world);

    if (!update) {
      issues.push({
        id,
        prior,
        update: null,
        activeWar,
        kind: "missing-update",
        requiresObjectiveDelta,
        stagnationAgeDays: stagnationAgeAtStop,
        reason: `Native-attention storyline ${id} was omitted from the main pass and needs a local semantic repair through ${stopDate || "the pass horizon"}.`,
      });
      continue;
    }
    if (
      requiresObjectiveDelta &&
      !storylineHasObjectiveEvolution(prior, update, candidate)
    ) {
      issues.push({
        id,
        prior,
        update,
        activeWar,
        kind: "anti-stasis",
        requiresObjectiveDelta,
        stagnationAgeDays: stagnationAgeAtStop,
        reason: `${activeWar ? "Active-war" : "High-pressure"} storyline ${id} has gone ${stagnationAgeAtStop} day(s) without a visible milestone and still has no objective evolution.`,
      });
    }
  }

  return issues;
};

// ---- Motion repair, judged once per skip ------------------------------------
// The repair used to run after every segment with no memory: a 92-day segment
// is longer than the 21-day review and 45-day backstop, so every segment
// re-flagged the same protected storylines, and a four-segment skip could make
// 32 unbounded calls on the same few processes. Segments are a transport
// detail, so the skip is judged as the one round it is: after the last segment,
// each storyline selected at any point is checked once, from where it stood
// before the skip to its last update in it.

// A storyline selected by any segment, first sighting kept: the earliest copy
// is the one closest to the state the skip started from. Deduped by id, so the
// skip-level check sees each storyline once however many segments chose it.
export const mergeSkipAttentionStorylines = (existing = [], incoming = []) => {
  const seen = new Set(normalizeArray(existing).map((entry) => normalizeString(entry?.id)));
  const merged = [...normalizeArray(existing)];
  for (const entry of normalizeArray(incoming)) {
    const id = normalizeString(entry?.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    merged.push(entry);
  }
  return merged;
};

// The skip's storylines as one pass: the last update each storyline received in
// any segment stands for its end state (its numbers are what the ledger ends
// on), and its event links are rebuilt from the skip's events, which carry
// storylineIds once each segment is screened — per-segment eventIndexes point
// into that segment's own events and mean nothing across the skip.
export const findSkipStorylineMotionIssues = ({
  events = [],
  storylineUpdates = [],
  existingStorylines = [],
  selectedStorylines = [],
  originDate = "",
  stopDate = "",
  world = null,
} = {}) => {
  const skipEvents = normalizeArray(events);
  const lastUpdateById = new Map();
  for (const update of decodeWorldStorylineUpdates(storylineUpdates, { limit: Infinity })) {
    const id = normalizeString(update?.id);
    if (id) lastUpdateById.set(id, update);
  }
  const netUpdates = [...lastUpdateById.entries()].map(([id, update]) => ({
    ...update,
    eventIndexes: skipEvents.reduce((indexes, event, index) => {
      if (normalizeArray(event?.storylineIds).map(normalizeString).includes(id)) indexes.push(index);
      return indexes;
    }, []),
  }));
  return findWorldStorylineAntiStasisIssues(
    { events: skipEvents, storylineUpdates: netUpdates },
    { existingStorylines, selectedStorylines, originDate, stopDate, world, limit: Infinity },
  );
};

// Limits on what the skip's one repair pass may spend. A skipped repair is
// handled exactly like a failed one (the storyline stays overdue for the main
// pass), so these cost staleness, never the turn.

// The most one pass has ever needed: every attention storyline repaired once.
export const MAX_MOTION_REPAIRS_PER_JUMP = MAX_ATTENTION_STORYLINES;
// What repairs may use of one skip in total. None starts once it is spent, and
// the one still running when it runs out is stopped (repairCall.js), so this
// caps the pass rather than only saying when repairs may start.
export const MAX_MOTION_REPAIR_MS_PER_JUMP = 600000;
// A storyline whose repair failed is left to the main pass for this many
// rounds, unless it changes in the meantime. The main pass is told the same
// numeric rule the repair is (describeAntiStasisObjectiveRule), so it can move
// the storyline itself; until it does, the storyline's copy-forwards are
// withdrawn and it stays overdue.
export const MOTION_REPAIR_FAILURE_COOLDOWN_ROUNDS = 3;
const MAX_REMEMBERED_MOTION_REPAIR_FAILURES = 64;

export const createMotionRepairBudget = () => ({
  calls: 0,
  ms: 0,
});

// What a failed repair saw. Anything that moves the storyline (a main-pass
// update, a newly linked event) changes it and makes the storyline eligible again.
export const storylineRepairFingerprint = (storyline) => {
  const normalized = normalizeStorylineForDirector(storyline);
  if (!normalized) return "";
  return JSON.stringify([
    normalized.status,
    normalized.pressure,
    normalized.momentum,
    normalized.accountedThroughDate,
    normalized.lastUpdatedDate,
    normalized.lastVisibleEventDate,
    normalized.state,
  ]);
};

const motionRepairFailureKey = (campaignId, id) =>
  `${normalizeString(campaignId)}::${normalizeString(id)}`;

// "" when the issue may be repaired now, otherwise why not.
export const motionRepairSkipReason = (
  issue,
  { budget = null, failures = null, campaignId = "", round = 0 } = {},
) => {
  const id = normalizeString(issue?.id);
  const currentRound = Number(round) || 0;

  // Only a failure from this round or the few before it counts. A round EARLIER
  // than the failure means the player rewound (undo, or an older save of the same
  // campaign): that failure belongs to a future that no longer exists.
  const failure = failures?.get?.(motionRepairFailureKey(campaignId, id));
  if (
    failure &&
    failure.fingerprint === storylineRepairFingerprint(issue?.prior) &&
    currentRound >= failure.round &&
    currentRound < failure.round + MOTION_REPAIR_FAILURE_COOLDOWN_ROUNDS
  ) {
    return "failed-recently";
  }

  if (budget && budget.calls >= MAX_MOTION_REPAIRS_PER_JUMP) return "call-cap";
  if (budget && budget.ms >= MAX_MOTION_REPAIR_MS_PER_JUMP) return "time-budget";
  return "";
};

// Counted whatever the outcome: a failed attempt still spent a call and its time.
export const recordMotionRepairAttempt = (budget, ms = 0) => {
  if (!budget) return;
  budget.calls += 1;
  budget.ms += Math.max(0, Number(ms) || 0);
};

export const recordMotionRepairOutcome = (
  failures,
  { campaignId = "", id = "", fingerprint = "", round = 0, ok = false } = {},
) => {
  if (!failures) return;
  const key = motionRepairFailureKey(campaignId, id);
  failures.delete(key);
  if (ok) return;
  failures.set(key, { fingerprint, round: Number(round) || 0 });
  // Map iteration is insertion order, and the delete above re-inserts a
  // refreshed failure at the end, so the first key is always the oldest.
  while (failures.size > MAX_REMEMBERED_MOTION_REPAIR_FAILURES) {
    failures.delete(failures.keys().next().value);
  }
};

// How long the next repair may run before the skip's repair time is spent.
// The repair call is stopped at this (repairCall.js), so the budget holds
// while a call runs as well as before one starts.
export const motionRepairTimeRemainingMs = (budget) =>
  Math.max(0, MAX_MOTION_REPAIR_MS_PER_JUMP - Math.max(0, Number(budget?.ms) || 0));

// What one repair call means for the pass and for the failure memory. Its
// time always counts against the skip's budget. A repair stopped because the
// PASS ran out of time is not the storyline failing: it is left overdue like
// any issue past the budget and starts no cooldown, so the next skip may try
// it again. Returns "repaired", "failed" or "stopped-at-time-budget".
export const settleMotionRepairCall = (
  issue,
  { budget = null, failures = null, campaignId = "", round = 0, ms = 0, ok = false, stoppedAtTimeBudget = false } = {},
) => {
  recordMotionRepairAttempt(budget, ms);
  if (!ok && stoppedAtTimeBudget) return "stopped-at-time-budget";
  recordMotionRepairOutcome(failures, {
    campaignId,
    id: normalizeString(issue?.id),
    fingerprint: storylineRepairFingerprint(issue?.prior),
    round,
    ok,
  });
  return ok ? "repaired" : "failed";
};

// Each segment's storylineUpdates once the skip's motion repair pass has
// settled. The skip's copy-forwards are withdrawn for every settled storyline
// (repaired, failed or skipped) that existed before the skip: a failed or
// skipped one then keeps its old accounted/review dates and stays overdue next
// turn instead of being silently pushed forward, and a repaired one ends on its
// repair. A storyline BORN in the skip keeps its updates — withdrawing them
// would erase it. The repairs ride on the last segment, after its own updates,
// so they are the last word on their storylines when the merged updates are
// applied in order.
//
// One entry per segment, index for index. An entry nothing touched comes back
// as it went in (internal transport may be object records after schema
// validation, and the native decoder accepts that form), so an untouched
// segment is never rewritten.
export const settleSkipStorylineUpdates = (
  segmentUpdates = [],
  { settledIds = [], preSkipIds = [], repairedUpdates = [] } = {},
) => {
  const preSkip = new Set([...(preSkipIds ?? [])].map((id) => normalizeString(id)).filter(Boolean));
  const withdraw = new Set(
    [...(settledIds ?? [])].map((id) => normalizeString(id)).filter((id) => id && preSkip.has(id)),
  );
  const settled = (Array.isArray(segmentUpdates) ? segmentUpdates : []).map((raw) => {
    if (!withdraw.size) return raw;
    const updates = decodeWorldStorylineUpdates(raw);
    if (!updates.some((entry) => withdraw.has(normalizeString(entry?.id)))) return raw;
    return updates.filter((entry) => !withdraw.has(normalizeString(entry?.id)));
  });
  const repairs = normalizeArray(repairedUpdates);
  if (repairs.length && settled.length) {
    const last = settled.length - 1;
    settled[last] = [...decodeWorldStorylineUpdates(settled[last]), ...repairs];
  }
  return settled;
};

// Surgical salvage for deferred-storyline bookkeeping mistakes.
//
// Deferred storylines are outside the native attention window. The model may still
// mention their actors, but an existing deferred storyline is allowed to re-enter
// only when this pass actually contains a concrete endogenous/external trigger.
// A single invalid deferred update must never discard unrelated valid events from
// an otherwise-good whole-world response.
//
// We therefore remove BOTH:
//   1) quiet deferred bookkeeping records with no event link; and
//   2) linked deferred records whose linked event(s) still fail the SAME concrete-
//      trigger predicate used by validateWorldStorylinePayload.
//
// When case (2) is salvaged, the invalid storyline id is also removed from the
// linked event's storylineIds. The event itself survives and can still be judged by
// the normal consequence/integrity/Curator paths on its own merits.
export const stripQuietDeferredStorylineUpdates = (
  candidate,
  deferredStorylines = [],
) => {
  if (!candidate || typeof candidate !== "object") {
    return {
      strippedIds: [],
      strippedQuietIds: [],
      strippedNonMaterialIds: [],
      unlinkedEventIndexes: [],
    };
  }

  const deferredById = new Map(
    normalizeArray(deferredStorylines)
      .map(normalizeStorylineForDirector)
      .filter(Boolean)
      .map((entry) => [normalizeString(entry.id), entry])
      .filter(([id]) => Boolean(id)),
  );

  if (!deferredById.size) {
    return {
      strippedIds: [],
      strippedQuietIds: [],
      strippedNonMaterialIds: [],
      unlinkedEventIndexes: [],
    };
  }

  const raw = candidate.storylineUpdates;
  const strippedQuietIds = [];
  const strippedNonMaterialIds = [];
  const unlinkByEventIndex = new Map();

  const classifyStrip = (entry) => {
    const parsed = typeof entry === "string"
      ? parseStorylineRecord(entry)
      : decodeWorldStorylineUpdates([entry])[0];
    if (!parsed) return false;

    const id = normalizeString(parsed.id);
    const deferred = deferredById.get(id);
    if (!deferred) return false;

    const eventIndexes = normalizeArray(parsed.eventIndexes)
      .map((value) => Number(value))
      .filter((value) => Number.isInteger(value) && value >= 0);

    if (!eventIndexes.length) {
      strippedQuietIds.push(id);
      return true;
    }

    if (
      deferredStorylineReentryHasConcreteTrigger(
        candidate,
        eventIndexes,
        deferred,
        parsed,
      )
    ) {
      return false;
    }

    strippedNonMaterialIds.push(id);
    for (const eventIndex of eventIndexes) {
      if (!unlinkByEventIndex.has(eventIndex)) unlinkByEventIndex.set(eventIndex, new Set());
      unlinkByEventIndex.get(eventIndex).add(id);
    }
    return true;
  };

  if (Array.isArray(raw)) {
    candidate.storylineUpdates = raw.filter((entry) => !classifyStrip(entry));
  } else {
    const lines = String(raw ?? "")
      .split(/\r?\n/)
      .filter((line) => normalizeString(line));
    candidate.storylineUpdates = lines
      .filter((line) => !classifyStrip(line))
      .join("\n");
  }

  const events = normalizeArray(candidate.events);
  for (const [eventIndex, ids] of unlinkByEventIndex) {
    const event = events[eventIndex];
    if (!event || typeof event !== "object") continue;
    event.storylineIds = normalizeArray(event.storylineIds)
      .map(normalizeString)
      .filter((id) => id && !ids.has(id));
  }

  const strippedIds = [...new Set([
    ...strippedQuietIds,
    ...strippedNonMaterialIds,
  ])];

  return {
    strippedIds,
    strippedQuietIds: [...new Set(strippedQuietIds)],
    strippedNonMaterialIds: [...new Set(strippedNonMaterialIds)],
    unlinkedEventIndexes: [...unlinkByEventIndex.keys()].sort((a, b) => a - b),
  };
};

export const validateWorldStorylinePayload = (
  candidate,
  {
    existingStorylines = [],
    selectedStorylines = [],
    deferredStorylines = [],
    originDate = "",
    stopDate = "",
    enforceAntiStasis = true,
    enforceSelectedCoverage = true,
    world = null,
  } = {},
) => {
  const updates = decodeWorldStorylineUpdates(candidate?.storylineUpdates);
  const updateById = new Map();

  if (updates.length > MAX_STORYLINE_UPDATES_PER_JUMP) {
    return `$.storylineUpdates may contain at most ${MAX_STORYLINE_UPDATES_PER_JUMP} records.`;
  }

  for (let index = 0; index < updates.length; index += 1) {
    const update = updates[index];
    const id = normalizeString(update?.id);
    if (!id) return `$.storylineUpdates record ${index + 1} must have an id.`;
    if (updateById.has(id)) {
      return `$.storylineUpdates contains duplicate storyline id ${id}.`;
    }
    updateById.set(id, update);

    const status = normalizeString(update?.status).toLowerCase();
    if (!["active", "dormant", "resolved"].includes(status)) {
      return `$.storylineUpdates record ${index + 1} status must be active, dormant, or resolved.`;
    }
    if (!normalizeString(update?.state)) {
      return `$.storylineUpdates record ${index + 1} must describe the process state through ${stopDate || "the jump horizon"}.`;
    }

    const started = normalizeString(update?.startedDate);
    if (started && parseIsoDate(started) == null) {
      return `$.storylineUpdates record ${index + 1} startedDate must be YYYY-MM-DD or blank.`;
    }

    for (const eventIndex of normalizeArray(update?.eventIndexes)) {
      if (eventIndex < 0 || eventIndex >= normalizeArray(candidate?.events).length) {
        return `$.storylineUpdates record ${index + 1} references event ${eventIndex + 1}, but only ${normalizeArray(candidate?.events).length} event(s) exist.`;
      }
    }
  }

  const existingById = new Map(
    normalizeArray(existingStorylines)
      .map(normalizeStorylineForDirector)
      .filter(Boolean)
      .map((entry) => [entry.id, entry]),
  );
  const passDays = storylinePassDays(originDate, stopDate);

  for (const selected of normalizeArray(selectedStorylines)) {
    if (!storylineNeedsAttentionWithin(selected, originDate, stopDate, world)) continue;
    const id = normalizeString(selected?.id);
    if (!id) continue;
    const update = updateById.get(id);
    if (!update) {
      if (enforceSelectedCoverage) {
        return `$.storylineUpdates must include native-attention storyline ${id} (${normalizeString(selected?.title) || "untitled"}) with its semantic state through ${stopDate}.`;
      }
      // Whole-world generation may preserve otherwise-valid events and hand this
      // one missing selected process to the targeted local repair seam. The strict
      // default remains unchanged for all other callers.
      continue;
    }

    // Momentum must have mechanical meaning. A high-momentum process cannot
    // claim that several weeks passed while its status, numeric trajectory,
    // visible milestones, AND semantic state all remained unchanged.
    const prior = existingById.get(id) || normalizeStorylineForDirector(selected);
    const activeWar = Boolean(activeCanonicalWarForStoryline(prior, world));

    if (
      passDays >= 21 &&
      clampPercent(prior?.momentum) >= 70 &&
      !storylineMateriallyEvolved(prior, update)
    ) {
      return `High-momentum storyline ${id} (${clampPercent(prior?.momentum)}) did not materially evolve during the ${passDays}-day internal world pass. Advance it, cool its momentum, resolve/dormant it, or describe a genuinely changed state; do not silently freeze it.`;
    }

    const stagnationAgeAtStop = storylineStagnationAgeDays(prior, stopDate);
    if (
      enforceAntiStasis &&
      storylineAtAntiStasisBackstop(prior, stopDate, world) &&
      !storylineHasObjectiveEvolution(prior, update, candidate)
    ) {
      return `${activeWar ? "Active-war" : "High-pressure"} storyline ${id} has gone ${stagnationAgeAtStop} day(s) without a visible milestone and reached the ${STAGNATION_BACKSTOP_DAYS}-day anti-stasis backstop. Do not copy the same equilibrium forward again — reworded prose with the same numbers is rejected. You must ${describeAntiStasisObjectiveRule()}.`;
    }
  }

  // Scheduler authority is native, but scheduling controls ATTENTION rather than
  // permission for history to happen. A deferred existing storyline may not receive
  // a quiet bookkeeping update merely because it exists; however, its own actors
  // and internal conditions remain autonomous. A linked MATERIAL endogenous
  // development (or external trigger) may reactivate it. Routine artillery/patrol
  // continuation and prose-only rewording still do not qualify.
  const deferredById = new Map(
    normalizeArray(deferredStorylines)
      .map(normalizeStorylineForDirector)
      .filter(Boolean)
      .map((entry) => [entry.id, entry]),
  );

  for (const [id, deferred] of deferredById) {
    const update = updateById.get(id);
    if (!update) continue;

    const eventIndexes = normalizeArray(update?.eventIndexes);
    if (!eventIndexes.length) {
      return `Deferred storyline ${id} (${normalizeString(deferred?.title) || "untitled"}) is outside focused attention and may not receive a quiet bookkeeping update. Leave it untouched unless this pass produces a linked material endogenous development or external trigger.`;
    }

    if (
      !deferredStorylineReentryHasConcreteTrigger(
        candidate,
        eventIndexes,
        deferred,
        update,
      )
    ) {
      return `Deferred storyline ${id} (${normalizeString(deferred?.title) || "untitled"}) re-entered without a material development. Its actors may act autonomously, but routine artillery/patrol continuation, meetings, weather-only stasis, or fresh wording of the same state do not qualify.`;
    }
  }

  return "";
};

// Use the original storyline validator, but retain the preceding valid rows
// when a later row is malformed. The previous native storyline remains intact.
export const settleGeneratedStorylineUpdates = (candidate,options) => {
  const kept=[],refused=[];
  for(const update of decodeWorldStorylineUpdates(candidate?.storylineUpdates)){
    const error=validateWorldStorylinePayload({...candidate,storylineUpdates:[...kept,update]},options);
    if(error)refused.push({id:update.id,error});
    else kept.push(update);
  }
  candidate.storylineUpdates=kept;
  return refused;
};

export const applyWorldStorylineUpdates = ({
  world,
  updates,
  events = [],
  stopDate = "",
  round = 0,
  limit,
  // Round Zero may know that a process is already active without knowing its
  // historical start date. Ordinary turn application can still fall back to
  // the accounting horizon, but bootstrap callers must be able to preserve
  // explicit "unknown" instead of fabricating the campaign start date.
  preserveUnknownStartedDate = false,
} = {}) => {
  const coalescedExisting = coalesceWorldStorylines(world);
  const existing = coalescedExisting.storylines;
  const actorResolver = createWorldActorResolver(world);
  const byId = new Map(existing.map((entry) => [entry.id, entry]));
  const canonicalStorylineId = (value) => {
    const id = normalizeString(value);
    return coalescedExisting.aliasToCanonical.get(id) || id;
  };

  const linkedEvents = new Map();
  for (const event of normalizeArray(events)) {
    for (const rawId of normalizeArray(event?.storylineIds).map(normalizeString).filter(Boolean)) {
      const id = canonicalStorylineId(rawId);
      if (!linkedEvents.has(id)) linkedEvents.set(id, []);
      linkedEvents.get(id).push(event);
    }
  }

  const decodedUpdates = decodeWorldStorylineUpdates(updates, { limit });
  const appliedIds = [];

  for (let index = 0; index < decodedUpdates.length; index += 1) {
    const raw = decodedUpdates[index];
    const requestedId = normalizeString(raw?.id);
    const id = canonicalStorylineId(requestedId);
    if (!id) continue;

    const prior = byId.get(id) || null;
    const statusRaw = normalizeString(raw?.status).toLowerCase();
    const status = ["active", "dormant", "resolved"].includes(statusRaw)
      ? statusRaw
      : (prior?.status || "active");
    const pressure = clampPercent(raw?.pressure, prior?.pressure || 0);
    const momentum = clampPercent(raw?.momentum, prior?.momentum || 0);
    const accountedThroughDate = normalizeString(stopDate || prior?.accountedThroughDate);

    const related = linkedEvents.get(id) || [];
    const relatedDates = related
      .map((event) => normalizeString(event?.date))
      .filter((date) => parseIsoDate(date) != null)
      .sort(compareIso);
    const earliestVisible = relatedDates[0] || "";
    const newestVisible = relatedDates.at(-1) || "";

    const sourceEventIds = [...new Set([
      ...normalizeArray(prior?.sourceEventIds),
      ...related.map((event) => normalizeString(event?.id)).filter(Boolean),
    ])].slice(-16);

    const title =
      normalizeString(raw?.title) ||
      normalizeString(prior?.title) ||
      normalizeString(related[0]?.title) ||
      id.replace(/^storyline[-_:]?/i, "").replaceAll("-", " ");
    // One of the fixed kinds (runtime/storylineKinds.js): the record's, else the
    // storyline's own. A word outside the list says nothing, like a blank one;
    // an event's category (its kind) is another list and is not read for it.
    const kind =
      storylineKindOf(raw?.kind, "") ||
      storylineKindOf(prior?.kind, "") ||
      NEUTRAL_STORYLINE_KIND;
    // Storyline participant lists are cumulative causal membership, not a
    // replacement projection of whichever actors happened to appear in the latest
    // event. Omission can never silently eject Japan/China/Russia/etc. from a
    // six-party crisis. Incoming aliases are canonicalized against current world
    // identity first, then merged with the prior participant set.
    const priorParticipants = normalizeArray(prior?.participants)
      .map((actor) => actorResolver.canonical(actor))
      .map(normalizeString)
      .filter(Boolean);
    const incomingParticipants = normalizeArray(raw?.participants)
      .map((actor) => actorResolver.canonical(actor))
      .map(normalizeString)
      .filter(Boolean);
    const nextParticipants = [...new Set([
      ...priorParticipants,
      ...incomingParticipants,
    ])].slice(0, 12);

    const rawStarted = normalizeString(raw?.startedDate);
    const validRawStarted = parseIsoDate(rawStarted) != null ? rawStarted : "";
    const activeWar = Boolean(activeCanonicalWarForStoryline({
      ...(prior || {}),
      id,
      kind,
      participants: nextParticipants,
      status,
    }, world));

    const next = normalizeStorylineForDirector({
      ...prior,
      id,
      kind,
      title,
      participants: nextParticipants,
      status,
      pressure,
      momentum,
      startedDate: prior?.startedDate || validRawStarted || earliestVisible || (preserveUnknownStartedDate ? "" : accountedThroughDate),
      accountedThroughDate,
      lastUpdatedDate: accountedThroughDate || prior?.lastUpdatedDate,
      lastVisibleEventDate: newestVisible || prior?.lastVisibleEventDate || "",
      nextReviewDate: clampNextReviewDate({
        stopDate: accountedThroughDate,
        pressure,
        momentum,
        status,
        requested: "",
        activeWar,
      }),
      state: normalizeString(raw?.state) || prior?.state || title,
      sourceEventIds,
      createdRound: prior?.createdRound || Math.max(0, Math.trunc(Number(round) || 0)),
      updatedRound: Math.max(0, Math.trunc(Number(round) || 0)),
    }, index);

    if (!next) continue;
    byId.set(id, next);
    appliedIds.push(id);
  }

  // R3.7 bookkeeping salvage: visible causal linkage is objective history even
  // when the semantic storyline update was omitted/rejected. Do NOT invent a new
  // state/pressure/momentum here; simply advance lastVisibleEventDate and source
  // provenance for existing storylines so a March event cannot still look 100+
  // days invisible in May. Semantic review remains due independently.
  const semanticallyApplied = new Set(appliedIds);
  for (const [id, related] of linkedEvents) {
    if (semanticallyApplied.has(id)) continue;
    const prior = byId.get(id);
    if (!prior) continue;

    const relatedDates = normalizeArray(related)
      .map((event) => normalizeString(event?.date))
      .filter((date) => parseIsoDate(date) != null)
      .sort(compareIso);
    const newestVisible = relatedDates.at(-1) || "";
    if (!newestVisible) continue;

    const priorVisible = normalizeString(prior?.lastVisibleEventDate);
    const nextVisible =
      parseIsoDate(priorVisible) == null || compareIso(newestVisible, priorVisible) > 0
        ? newestVisible
        : priorVisible;

    const sourceEventIds = [...new Set([
      ...normalizeArray(prior?.sourceEventIds),
      ...normalizeArray(related).map((event) => normalizeString(event?.id)).filter(Boolean),
    ])].slice(-16);

    byId.set(id, {
      ...prior,
      lastVisibleEventDate: nextVisible,
      sourceEventIds,
    });
  }

  const postMerge = coalesceWorldStorylines({
    ...(world && typeof world === "object" ? world : {}),
    storylines: [...byId.values()],
  });
  const statusRank = { active: 0, dormant: 1, resolved: 2 };
  const storylines = postMerge.storylines
    .sort((a, b) =>
      Number(b.canonicalIdentity === true) - Number(a.canonicalIdentity === true) ||
      (statusRank[a.status] ?? 9) - (statusRank[b.status] ?? 9) ||
      compareGameDates(b.lastUpdatedDate || "", a.lastUpdatedDate || "") ||
      a.id.localeCompare(b.id)
    )
    .slice(0, MAX_PERSISTED_STORYLINES);

  return {
    world: {
      ...(world && typeof world === "object" ? world : {}),
      storylines,
    },
    appliedIds,
    storylines,
  };
};


const resolveCountryStatEntry = (worldLike, token) => {
  const world = worldLike && typeof worldLike === "object" ? worldLike : {};
  const raw = normalizeString(token);
  if (!raw) return null;

  const countryStats = world.countryStats && typeof world.countryStats === "object"
    ? world.countryStats
    : {};
  const directKey = Object.keys(countryStats)
    .find((key) => normalizeString(key).toLowerCase() === raw.toLowerCase());
  if (directKey) return { key: directKey, sheet: countryStats[directKey] };

  const overrides = world.polityOverrides && typeof world.polityOverrides === "object"
    ? world.polityOverrides
    : {};
  for (const [key, polity] of Object.entries(overrides)) {
    const names = [
      key,
      polity?.code,
      polity?.name,
      ...normalizeArray(polity?.aliases),
    ]
      .map(normalizeString)
      .filter(Boolean);
    if (!names.some((name) => name.toLowerCase() === raw.toLowerCase())) continue;

    const statKey = Object.keys(countryStats)
      .find((candidate) => normalizeString(candidate).toLowerCase() === normalizeString(key).toLowerCase());
    if (statKey) return { key: statKey, sheet: countryStats[statKey] };
  }

  return null;
};

const buildEconomicAttentionContext = (bundle, storylineAttention, extraActors = []) => {
  const world = bundle?.world || {};
  const requested = [
    normalizeString(bundle?.game?.country),
    ...normalizeArray(storylineAttention?.selected)
      .flatMap((storyline) => normalizeArray(storyline?.participants))
      .map(normalizeString),
    ...normalizeArray(extraActors).map(normalizeString),
  ].filter(Boolean);

  const seen = new Set();
  const rows = [];
  for (const actor of requested) {
    if (rows.length >= MAX_ECONOMIC_ACTORS) break;
    const key = actor.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const resolved = resolveCountryStatEntry(world, actor);
    // Partial sheets can exist after a leadership-only event. They are useful as
    // persistence scaffolding but are NOT a canonical economic baseline. Do not
    // let a stray debt/growth field masquerade as a complete national economy.
    if (!resolved?.sheet || !isCompleteCountryStatSheet(resolved.sheet)) continue;
    const summary = buildCompactEconomicContext(resolved.sheet, { name: actor });
    if (!summary) continue;

    rows.push({
      actor,
      canonicalKey: resolved.key,
      summary: truncate(summary, 620),
    });
  }

  return rows;
};

const candidateKey = (candidate) =>
  `${normalizeString(candidate?.type).toLowerCase()}|${normalizeString(candidate?.title).toLowerCase()}|${normalizeString(candidate?.detail).toLowerCase()}`;

const candidateStorylineKeys = (candidate) =>
  [...new Set(
    normalizeArray(candidate?.storylineIds)
      .map((id) => normalizeString(id).toLowerCase())
      .filter(Boolean),
  )];

const selectBoundedCandidates = (rankedCandidates, limit) => {
  const pool = normalizeArray(rankedCandidates).map((candidate) => ({ ...candidate }));
  const selected = [];
  const storylineUse = new Map();
  const typeUse = new Map();
  const boundedLimit = Math.max(1, Math.min(20, Number(limit) || DEFAULT_MAX_CANDIDATES));

  while (pool.length > 0 && selected.length < boundedLimit) {
    let bestIndex = 0;
    let bestAdjusted = -Infinity;

    for (let index = 0; index < pool.length; index += 1) {
      const candidate = pool[index];
      const storylinePenalty = candidateStorylineKeys(candidate)
        .reduce(
          (sum, key) =>
            sum + (storylineUse.get(key) || 0) * CANDIDATE_STORYLINE_REPEAT_PENALTY,
          0,
        );
      const typeKey = normalizeString(candidate?.type).toLowerCase() || "unknown";
      const typePenalty = Math.max(0, (typeUse.get(typeKey) || 0) - 1) *
        CANDIDATE_TYPE_REPEAT_PENALTY;
      const trajectoryValue = Number.isFinite(Number(candidate?.trajectoryValue))
        ? Math.max(0, Math.min(5, Number(candidate.trajectoryValue)))
        : deriveWorldTrajectoryValue(candidate);
      const adjusted =
        (Number(candidate?.score) || 0) +
        trajectoryValue * CANDIDATE_TRAJECTORY_WEIGHT -
        storylinePenalty -
        typePenalty;

      if (
        adjusted > bestAdjusted ||
        (
          adjusted === bestAdjusted &&
          (
            (Number(candidate?.score) || 0) > (Number(pool[bestIndex]?.score) || 0) ||
            (
              (Number(candidate?.score) || 0) === (Number(pool[bestIndex]?.score) || 0) &&
              (
                Number.isFinite(Number(candidate?.ageDays)) ? Number(candidate.ageDays) : 99999
              ) <
              (
                Number.isFinite(Number(pool[bestIndex]?.ageDays)) ? Number(pool[bestIndex].ageDays) : 99999
              )
            )
          )
        )
      ) {
        bestAdjusted = adjusted;
        bestIndex = index;
      }
    }

    const [picked] = pool.splice(bestIndex, 1);
    const storylineKeys = candidateStorylineKeys(picked);
    const typeKey = normalizeString(picked?.type).toLowerCase() || "unknown";
    selected.push({
      ...picked,
      trajectoryValue: Number.isFinite(Number(picked?.trajectoryValue))
        ? Math.max(0, Math.min(5, Number(picked.trajectoryValue)))
        : deriveWorldTrajectoryValue(picked),
      adjustedSelectionScore: Math.round(bestAdjusted * 10) / 10,
    });

    for (const key of storylineKeys) {
      storylineUse.set(key, (storylineUse.get(key) || 0) + 1);
    }
    typeUse.set(typeKey, (typeUse.get(typeKey) || 0) + 1);
  }

  return selected;
};

const installDebugApi = () => {
  if (typeof globalThis === "undefined") return;

  // No self-test here: the director's regression cases run under node --test
  // (nativeWorldDirector.storylines.test.js), not in every player's bundle.
  globalThis.__OH_NATIVE_WORLD_DIRECTOR__ = {
    version: WORLD_DIRECTOR_VERSION,
    last: () => lastAnalysis
      ? JSON.parse(JSON.stringify(lastAnalysis))
      : null,
  };
};

installDebugApi();

// The regions buildWorldInitiativeContext may name: those the claimants
// ledger keys and those its active units stand in. Its caller turns them into
// names (the `regionNames` option).
export const directorRegionIds = (world) => [...new Set([
  ...Object.keys(world?.regionClaimants && typeof world.regionClaimants === "object" ? world.regionClaimants : {}),
  ...normalizeArray(world?.units).map((unit) => normalizeString(unit?.regionId)),
].filter(Boolean))];

export const buildWorldInitiativeContext = (
  bundle,
  {
    targetDate = "",
    maxCandidates = DEFAULT_MAX_CANDIDATES,
    playerFocus = "",
    // { [regionId]: name } for the regions the world's ledgers name
    // (directorRegionIds); a region it lacks is "an unnamed region".
    regionNames = {},
  } = {},
) => {
  const originDate = normalizeString(bundle?.game?.gameDate);
  const horizonDate = normalizeString(targetDate) || originDate;
  const candidates = [];
  const storylineAttention = selectStorylineAttention(
    bundle?.world || {},
    originDate,
    horizonDate,
  );

  const selectedStorylineIds = new Set(
    storylineAttention.selected
      .map((storyline) => normalizeString(storyline.id))
      .filter(Boolean),
  );

  const allDeferredStorylines = storylineAttention.all
    .filter((storyline) =>
      storyline.status !== "resolved" &&
      !selectedStorylineIds.has(normalizeString(storyline.id))
    );

  const deferredStorylineIds = new Set(
    allDeferredStorylines
      .map((storyline) => normalizeString(storyline.id))
      .filter(Boolean),
  );

  const deferredSourceEventIds = new Set(
    allDeferredStorylines
      .flatMap((storyline) => normalizeArray(storyline?.sourceEventIds))
      .map(normalizeString)
      .filter(Boolean),
  );

  const selectedParticipantKeys = new Set(
    storylineAttention.selected
      .flatMap((storyline) => normalizeArray(storyline?.participants))
      .map((actor) => normalizeString(actor).toLowerCase())
      .filter(Boolean),
  );

  const suppressedDeferredParticipantKeys = new Set(
    allDeferredStorylines
      .flatMap((storyline) => normalizeArray(storyline?.participants))
      .map((actor) => normalizeString(actor).toLowerCase())
      .filter((actor) => actor && !selectedParticipantKeys.has(actor)),
  );

  const diplomaticAttention = buildBoundedDiplomaticContext(bundle?.world || {}, {
    playerPolity: normalizeString(bundle?.game?.country),
    selectedStorylines: storylineAttention.selected,
    maxActors: 8,
  });

  const canonicalStorylineId = (value) => {
    const id = normalizeString(value);
    return storylineAttention.aliasToCanonical?.get(id) || id;
  };

  // What each candidate carries besides its line (NO_CANDIDATE_CONTEXT): the
  // polities its record names, as the world names them, and the pressure of
  // the busiest open storyline it advances.
  const gameCountry = normalizeString(bundle?.game?.country);
  const actorResolver = createWorldActorResolver(bundle?.world || {}, gameCountry);
  const openStorylinePressure = new Map(storylineAttention.all
    .filter((storyline) => storyline.status !== "resolved")
    .map((storyline) => [normalizeString(storyline.id), clampPercent(storyline.pressure)]));
  const candidateContext = {
    partiesOf: (names) => [...new Set(normalizeArray(names)
      .map((name) => actorResolver.knownCanonical(normalizeString(name)))
      .filter(Boolean))],
    storylinePressureOf: (ids) => normalizeArray(ids).reduce((most, id) => {
      const pressure = openStorylinePressure.get(canonicalStorylineId(id));
      return pressure === undefined ? most : Math.max(most, pressure);
    }, -1),
  };

  const recentEvents = normalizeArray(bundle?.events).slice(-RECENT_EVENT_WINDOW);
  // R3.7: crisis discovery gets a separate cheap evidence lane sourced from the
  // same bounded recent-history window. This prevents a trajectory-4/5 rupture
  // from disappearing merely because the ordinary top-10 initiative ranking is
  // crowded by newer diplomatic/admin cards. No extra AI call is introduced.
  const crisisEvidenceCandidates = [];
  let deferredRecentEventsSuppressed = 0;
  let staleRecentEventsSuppressed = 0;
  let lowSignalRecentEventsSuppressed = 0;

  recentEvents.forEach((event, index) => {
    const eventId = normalizeString(event?.id);
    const eventStorylineIds = normalizeArray(event?.storylineIds)
      .map(canonicalStorylineId)
      .filter(Boolean);

    // Preserve only unresolved-looking, high-trajectory cards for crisis
    // discovery. Existing storyline-linked history is not eligible to bootstrap
    // a second parallel crisis. Age remains bounded by the same 180-day window.
    const crisisCandidate = eventCandidate(event, originDate, index, candidateContext);
    if (
      crisisCandidate &&
      crisisCandidate.ageDays <= RECENT_EVENT_CANDIDATE_MAX_AGE_DAYS &&
      !eventStorylineIds.length &&
      Number(crisisCandidate.trajectoryValue) >= 4
    ) {
      crisisEvidenceCandidates.push(crisisCandidate);
    }

    if (!recentEventEligibleForInitiative(event, originDate)) {
      const age = ageDays(originDate, event?.date);
      if (
        parseIsoDate(originDate) != null &&
        parseIsoDate(event?.date) != null &&
        age > RECENT_EVENT_CANDIDATE_MAX_AGE_DAYS
      ) {
        staleRecentEventsSuppressed += 1;
      } else {
        lowSignalRecentEventsSuppressed += 1;
      }
      return;
    }

    const belongsToSelected =
      eventStorylineIds.some((id) => selectedStorylineIds.has(id));

    const belongsToDeferred =
      eventStorylineIds.some((id) => deferredStorylineIds.has(id)) ||
      (eventId && deferredSourceEventIds.has(eventId));

    // A deferred process remains canonical through its storyline state, but its
    // recent cards are not fresh initiative candidates. Otherwise the causal
    // ledger immediately re-injects the exact process the scheduler deferred.
    if (belongsToDeferred && !belongsToSelected) {
      deferredRecentEventsSuppressed += 1;
      return;
    }

    const candidate = eventCandidate(event, originDate, index, candidateContext);
    if (candidate) candidates.push(candidate);
  });

  const recentChats = normalizeArray(bundle?.chats).slice(-RECENT_CHAT_WINDOW);
  recentChats.forEach((chat, index) => {
    const candidate = chatCandidate(chat, originDate, index, candidateContext);
    if (candidate) candidates.push(candidate);
  });

  const consolidated = normalizeArray(bundle?.world?.consolidatedHistory)
    .slice(-CONSOLIDATED_HISTORY_WINDOW);
  const durableCanonExcludedFromInitiative = consolidated.length;
  // Consolidated history remains available in the ordinary world-history prompt.
  // It is chronology/continuity, not present-tense pressure, so do not inject it
  // again into CURRENT EXPLICIT EVIDENCE.

  pushTerritorialCandidates(
    candidates,
    bundle?.world || {},
    suppressedDeferredParticipantKeys,
    normalizeString(bundle?.game?.country),
    regionNames,
    candidateContext,
  );
  pushActiveUnitCandidates(
    candidates,
    bundle?.world || {},
    suppressedDeferredParticipantKeys,
    normalizeString(bundle?.game?.country),
    regionNames,
    candidateContext,
  );

  const activeInteractive = bundle?.world?.activeInteractive;
  if (activeInteractive && typeof activeInteractive === "object") {
    const title = normalizeString(activeInteractive.title);
    const premise = normalizeString(activeInteractive.premise || activeInteractive.opening);
    if (title || premise) {
      candidates.push({
        id: "active-interactive",
        type: "active-crisis",
        score: 11,
        date: originDate,
        title: title || "Active unresolved crisis",
        detail: truncate(premise, 320),
        ageDays: 0,
        // The player is playing it out.
        playerRelated: true,
        trajectoryValue: 5,
      });
    }
  }

  const deduped = [];
  const seen = new Set();
  for (const candidate of candidates) {
    const key = candidateKey(candidate);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(candidate);
  }

  deduped.sort((a, b) =>
    (b.score - a.score) ||
    (a.ageDays - b.ageDays) ||
    compareGameDates(b.date || "", a.date || "")
  );

  const bounded = selectBoundedCandidates(
    deduped,
    maxCandidates,
  );

  const explorationSlate = buildNativeWorldExplorationSlate({
    bundle,
    allStorylines: storylineAttention.all,
    selectedStorylines: storylineAttention.selected,
    diplomaticActors: diplomaticAttention.actors,
    causalCandidates: bounded,
    crisisCandidates: crisisEvidenceCandidates,
  });

  const conflictRiskPosture = deriveWorldConflictRiskPosture({
    bundle,
    targetDate: horizonDate,
  });

  const explorationActors = explorationSlate
    .filter((slot) => slot.type === "actor-domain")
    .map((slot) => slot.actor);

  const economicAttention = buildEconomicAttentionContext(
    bundle,
    storylineAttention,
    explorationActors,
  );

  const currentUnitCount = normalizeArray(bundle?.world?.units).length;

  // The player's focus decides how much of the world's own attention this
  // context carries (AI/playerFocus.js): all of it at World first and Balanced,
  // less at Focused and Spotlight. The world loses its weakest ranked evidence
  // first; anything of the player's stays (a candidate the model said concerns
  // the player, or whose record names the player's polity: never one whose text
  // merely contains the name), as does every player-sphere exploration lane and
  // the protected crisis lane below.
  const keptCandidates = trimWorldForFocus(bounded, {
    focus: playerFocus,
    isPlayerItem: (candidate) => candidate?.playerRelated === true
      || (Boolean(gameCountry) && normalizeArray(candidate?.parties).some((party) => actorResolver.equivalent(party, gameCountry))),
  });
  const lines = keptCandidates.map((candidate, index) => {
    const when = candidate.date ? ` (${candidate.date})` : "";
    return `${index + 1}. ${candidate.title}${when}` +
      (candidate.detail ? `\n   ${candidate.detail}` : "");
  });

  const deferredStorylines = allDeferredStorylines
    .slice(0, MAX_DEFERRED_STORYLINE_HINTS);
  const deferredLines = deferredStorylines.map((storyline, index) =>
    `${index + 1}. [${[storyline.id, storyline.kind, storyline.status, `pressure ${storyline.pressure}`].join(" | ")}] ${storyline.title}`);

  const attentionLines = storylineAttention.selected.map((storyline, index) => {
    const visibleAge = parseIsoDate(storyline.lastVisibleEventDate) != null
      ? ageDays(originDate, storyline.lastVisibleEventDate)
      : null;
    const stagnationAge = storylineStagnationAgeDays(storyline, horizonDate);
    // The same test the detector and the validator use: a storyline here that
    // does not move is sent back for a repair, which is a whole extra request.
    const atBackstop = storylineAtAntiStasisBackstop(storyline, horizonDate, bundle?.world);
    const meta = [
      storyline.id,
      storyline.kind,
      storyline.status,
      `pressure ${storyline.pressure}`,
      `momentum ${storyline.momentum}`,
    ].join(" | ");
    const detail = [
      storyline.participants.length ? `participants: ${storyline.participants.join(", ")}` : "",
      storyline.state ? `state: ${storyline.state}` : "",
      visibleAge == null ? "no visible event yet" : `last visible event ${visibleAge} day(s) before this jump`,
      atBackstop
        ? `MUST MOVE THIS PERIOD: ${stagnationAge} days with no visible development by the stop date; it must ${describeAntiStasisObjectiveRule()}.`
        : "",
    ].filter(Boolean).join("\n   ");
    return `${index + 1}. [${meta}] ${storyline.title}${detail ? `\n   ${detail}` : ""}`;
  });

  // A lane the ledger itself flags as a possible crisis is the one piece of the
  // exploration slate worth showing: named evidence, not an assignment.
  const crisisLines = explorationSlate
    .filter((slot) => slot?.type === "crisis-discovery" && Number(slot?.trajectoryValue) >= 4 && normalizeString(slot?.basis))
    .map((slot) => `- ${normalizeString(slot.actor)}: ${normalizeString(slot.basis)}`);

  const latestVisibleDate = latestCanonicalWorldEventDate(
    bundle?.events,
    originDate,
  );

  const visibleSilenceDays = latestVisibleDate
    ? worldIntegrityAgeDays(originDate, latestVisibleDate)
    : 99999;

  const horizonDays = originDate && horizonDate
    ? worldIntegrityAgeDays(horizonDate, originDate)
    : 0;

  const consequenceSignal = assessRecentWorldConsequenceLiveness({
    events: bundle?.events,
    referenceDate: originDate,
    world: bundle?.world,
  });

  const text = [
    `[What Is in Motion — ${originDate || "unknown"} to ${horizonDate || "unknown"}]`,
    "Storylines are this world's ongoing processes — wars, crises, standoffs, movements. Each one due this period gets one storylineUpdates record saying where it stands on the stop date, whether or not it produces a visible event:",
    attentionLines.length ? attentionLines.join("\n") : "None due this period.",
    "",
    "Other open storylines (a record only when something material happens in one):",
    deferredLines.length
      ? deferredLines.join("\n") + (allDeferredStorylines.length > deferredLines.length ? `\n... and ${allDeferredStorylines.length - deferredLines.length} more.` : "")
      : "None.",
    "",
    "Pressures in the record, most pressing first:",
    lines.length ? lines.join("\n") : "Nothing in the record stands out.",
    ...(crisisLines.length ? ["", "Instability the record says may be turning into a crisis:", ...crisisLines] : []),
    "",
    `Conflict risk in this world right now: ${conflictRiskPosture.label}. ${conflictRiskPosture.guidance}.`,
    // The breadth repair is told this too, but it is its own request and is
    // skipped while requests are saved; this line reaches every skip for free.
    // Not while troops are taking ground inside a country at peace: that is an
    // outcome of the first order, if no event's records count it, and "do not
    // invent drama" would tell the story to look away from it.
    ...(consequenceSignal.level === "low" && !(conflictRiskPosture.drivers?.groundTakenInPeace > 0)
      ? [`Recent history is busy but thin on real outcomes: ${consequenceSignal.consequentialCount} of the last ${consequenceSignal.eventCount} events in about ${consequenceSignal.lookbackDays} days changed what anyone can do next. Check first whether a pressure already in the record has matured into a real outcome (a vote, a resignation or appointment, a strike settled, a capability completed, an escalation or a climb-down); where none has, write ordinary history and do not invent drama.`]
      : []),
    "",
    "Economic baselines (a strained state can still borrow, tax or print, at a price):",
    economicAttention.length
      ? economicAttention.map((row, index) => `${index + 1}. ${row.summary}`).join("\n")
      : "None recorded yet.",
    "",
    DIPLOMATIC_STATE_HEADING,
    diplomaticAttention.text,
    "",
    "[Storyline Records]",
    "Put storylineUpdates on the event that moves the process, one record per line, at most 16 in the answer, fields separated by ~ (never inside a field):",
    "id~status~pressure~momentum~startedDate~kind~title~participantsCSV~eventNumbersCSV~state",
    `status is active, dormant or resolved. kind is one of ${STORYLINE_KIND_LIST_TEXT}. pressure (how much is at stake) and momentum (how fast it is changing) run 0-100. startedDate is YYYY-MM-DD for a new storyline; an existing one may leave kind, title and participants blank; Leave eventNumbersCSV empty; native code binds the enclosing event. One update per storyline ID on the latest causal event. Quiet updates with no causal event may go at answer level, also with a blank event slot. State says what is true on the stop date. Open a new storyline when an event starts something that will run over several turns — a crisis, an insurgency, a standoff, a war — never for a one-off announcement, and never for an effort on the Projects board.`,
    `An active war or high-pressure storyline with no visible development for ${STAGNATION_BACKSTOP_DAYS} days may not stand still: it must ${describeAntiStasisObjectiveRule()}.`,
  ].join("\n");

  lastAnalysis = {
    version: WORLD_DIRECTOR_VERSION,
    originDate,
    targetDate: normalizeString(targetDate),
    candidateCount: bounded.length,
    storylineCount: storylineAttention.all.length,
    attentionCount: storylineAttention.selected.length,
    attentionStorylines: storylineAttention.selected,
    deferredCount: allDeferredStorylines.length,
    deferredStorylines: allDeferredStorylines,
    deferredPromptStorylines: deferredStorylines,
    explorationSlate,
    explorationSlotCount: explorationSlate.length,
    explorationActorCount: explorationSlate.filter((slot) => slot.type === "actor-domain").length,
    explorationPlayerSphereCount: explorationSlate.filter((slot) => slot.scope === "player-sphere").length,
    explorationWiderWorldCount: explorationSlate.filter((slot) => slot.scope === "wider-world").length,
    crisisDiscoverySlotCount: explorationSlate.filter((slot) => slot.type === "crisis-discovery").length,
    conflictRiskPosture,
    visibleSilenceDays,
    horizonDays,
    consequenceSignal,
    stagnationPolicy: {
      highPressure: HIGH_PRESSURE_STAGNATION_THRESHOLD,
      activeWarsRegardlessOfPressure: true,
      reappraisalDays: STAGNATION_REAPPRAISAL_DAYS,
      backstopDays: STAGNATION_BACKSTOP_DAYS,
    },
    deferredRecentEventsSuppressed,
    staleRecentEventsSuppressed,
    lowSignalRecentEventsSuppressed,
    durableCanonExcludedFromInitiative,
    mergedDuplicateStorylines: storylineAttention.mergedDuplicateCount || 0,
    duplicateStorylineGroups: storylineAttention.duplicateGroups || [],
    economicActors: economicAttention,
    currentUnitCount,
    diplomaticActors: diplomaticAttention.actors,
    diplomaticRelations: diplomaticAttention.relations,
    diplomaticAgreements: diplomaticAttention.agreements,
    scanned: {
      recentEvents: recentEvents.length,
      recentEventsSuppressedAsDeferredEvidence: deferredRecentEventsSuppressed,
      recentEventsSuppressedAsStaleInitiative: staleRecentEventsSuppressed,
      recentEventsSuppressedAsLowSignalInitiative: lowSignalRecentEventsSuppressed,
      durableCanonExcludedFromCurrentInitiative: durableCanonExcludedFromInitiative,
      mergedDuplicateStorylines: storylineAttention.mergedDuplicateCount || 0,
      recentChats: recentChats.length,
      consolidatedHistory: consolidated.length,
      storylines: storylineAttention.all.length,
    },
    candidates: bounded,
    doctrine: {
      historicalEvents: "candidates-not-appointments",
      historicalTiming: "causally-re-earned",
      historicalConsequences: "branch-recomputed",
      historicalContinuity: "causal-inertia-not-penalized",
      unchangedHistoricalStructure: "surviving-causes-are-present-tense-reason",
      unchangedHistoricalDateRequires: "surviving-scheduling-mechanism",
      playerSilence: "no-new-authorization",
      worldProcesses: "persistent-storylines-not-event-cards",
      currentUnits: "world.units-exhaustive-history-cannot-resurrect-absent-formations",
      storylineTransport: "compact-line-records",
      storylineBookkeeping: "runtime-owned",
      schedulerFairness: "diversity-aware-with-starvation-and-recent-visibility-cooldown",
      liveness: "breadth-plus-endogenous-active-war-and-high-pressure-motion-without-event-quota",
      reviewCadence: "21d-active-war-or-high-pressure-reappraisal-45d-objective-anti-stasis",
      visibleMilestones: "strategic-ordinary-consequential-or-human-texture",
      deferredStorylines: "low-attention-not-frozen-material-endogenous-reentry-allowed",
      candidateBreadth: "deferred-storyline-evidence-suppressed-plus-repeat-penalties-plus-native-trajectory-bias",
      exploration: "structural-5-5-player-wider-slate-with-protected-trajectory-crisis-lane",
      precuration: "native-integrity-screen-before-hidden-pass-state",
      stagnation: "21d-active-war-or-high-pressure-soft-reappraisal-45d-no-copy-forward-backstop",
      scheduler: "bounded-native-attention",
      eventDensity: "state-dependent-two-stage-world-composition-post-curator-no-hard-quota",
    },
    generatedAt: new Date().toISOString(),
  };

  installDebugApi();

  console.info(
    `[OH Native World Director v${WORLD_DIRECTOR_VERSION}] ` +
    `${storylineAttention.selected.length}/${storylineAttention.all.length} storyline(s) selected, ` +
    `${explorationSlate.length} exploration slot(s) (${explorationSlate.filter((slot) => slot.scope === "player-sphere").length} player-sphere / ${explorationSlate.filter((slot) => slot.scope === "wider-world").length} wider-world), ${bounded.length} causal candidate(s), ` +
    `${economicAttention.length} economic actor baseline(s), ${currentUnitCount} current unit(s), ` +
    `${diplomaticAttention.relations.length} relation(s), ${diplomaticAttention.agreements.length} agreement(s), ` +
    `${recentEvents.length} recent event(s), ${recentChats.length} recent chat(s)`,
  );

  if (typeof globalThis !== "undefined" && globalThis.__OH_CONTEXT_DIAGNOSTICS__ === true) {
    console.groupCollapsed(
      `[OH World Exploration v${WORLD_DIRECTOR_VERSION}] ${explorationSlate.length} slot(s); ` +
      `visible silence ${visibleSilenceDays < 99999 ? `${visibleSilenceDays}d` : "unknown"}; ` +
      `${deferredRecentEventsSuppressed} deferred + ${staleRecentEventsSuppressed} stale + ${lowSignalRecentEventsSuppressed} low-signal recent event candidate(s) suppressed; ` +
      `${durableCanonExcludedFromInitiative} durable canon block(s) kept out of current initiative; ` +
      `${storylineAttention.mergedDuplicateCount || 0} duplicate storyline(s) coalesced`,
    );
    console.table(
      explorationSlate.map((slot) => ({
        id: slot.id,
        actor: slot.actor,
        relevance: slot.relevance ?? "",
        domain: slot.domain,
        basis: slot.basis || "",
        deferredTopics: slot.deferredTopics.join("; "),
      })),
    );
    console.info("selected storylines:", storylineAttention.selected.map((entry) => entry.id));
    console.info("deferred storylines:", allDeferredStorylines.map((entry) => entry.id));
    console.groupEnd();
  }

  return {
    text,
    analysis: lastAnalysis,
  };
};
