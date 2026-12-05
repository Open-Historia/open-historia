/*! Open Historia — bounded Political World claim repair © 2026 OpenHistoria contributors, AGPL-3.0-or-later (see LICENSE). */
// A timeline event may be a perfectly usable piece of simulated history while
// its Political World write is incomplete. This module keeps that distinction
// explicit: the AI is allowed to decide/invent a plausible political outcome,
// but native code owns whether the returned operations are legal canonical
// mutations. A repair may COMPLETE the already-authored outcome; it may never
// rewrite the event or silently invent a different native outcome.

import {
  getPoliticalProfile,
  getPoliticalProfileKey,
  normalizePoliticalActors,
  normalizePoliticalParty,
  normalizePoliticalPowerBloc,
  normalizeOfficeholder,
  politicalPartyMatches,
  politicalPowerBlocMatches,
} from "../../runtime/politicalActors.js";
import {
  applyPoliticalActorOperation,
  POLITICAL_ACTOR_GENERATED_ARG_GUIDANCE,
  validatePoliticalActorOperationShape,
} from "../../runtime/politicalActorOps.js";
import { findIdeology } from "../../runtime/politics.js";
import { advancePoliticalActorPreview, previewPoliticalRenames } from "../../runtime/politicalEventPreview.js";
import { validateExplicitLegislativeEvent, assessPoliticalLegislativeCoverage, seatInteger } from "../../runtime/politicalLegislature.js";
import { matchesScriptedPoliticalOperation, scriptedPoliticalRequirements } from "../../runtime/scriptedPoliticalOutcomes.js";
import { compareGameDates, isCanonicalGameDate } from "../../runtime/gameDates.js";
import { ELECTION_KINDS, ELECTION_RESOLUTION_REQUIRED, carryElectionResolutionReason, electionDateWindow, electionObligationOf, normalizeElectionSchedule } from "../../runtime/electionSchedule.js";
import { decodePoliticalClaimRepairEnvelope } from "./jsonSalvage.js";
import { buildPoliticalDecisionContext } from "./politicalDecisionContext.js";
import { allowsPoliticalContinuityOperation, PUBLIC_POLICY_FIELDS, sourceNamesEntity } from "./politicalContinuityReview.js";
import { POLITICAL_STRATEGY_CLAIM_FIELDS } from "./politicalClaimWire.js";
import {
  politicalCompletenessRowsForEvent,
  declaredPoliticalClaimRows,
  scriptedPoliticalClaimRowsForEvent,
  leadershipContinuityIssue,
  politicalImpactCompletenessIssues,
  missingLegislativeElectionResult,
  validatePoliticalImpactCompleteness,
} from "./politicalImpactCompleteness.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const list = (value) => (Array.isArray(value) ? value : []);
const lower = (value) => clean(value).toLocaleLowerCase();
const clone = (value) => {
  if (value == null || typeof value !== "object") return value;
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
};

const GENERATED_STRUCTURAL_OPS = Object.freeze([
  "set-government",
  "form-coalition",
  "leave-coalition",
  "replace-leader",
  "set-political-system",
  "create-party",
  "update-party",
  "dissolve-party",
  "set-party-support",
  "set-party-influence",
  "set-party-leader",
  "create-power-bloc",
  "update-power-bloc",
  "set-power-bloc-influence",
  "set-strategy",
  "set-traits",
]);

const PARTY_OPS = Object.freeze([
  "create-party",
  "update-party",
  "dissolve-party",
  "set-party-support",
  "set-party-influence",
  "set-party-leader",
  "create-power-bloc",
  "update-power-bloc",
  "set-power-bloc-influence",
]);

const EFFECT_ALLOWED_OPS = Object.freeze({
  election: Object.freeze([
    ...PARTY_OPS,
    "set-government",
    "form-coalition",
    "leave-coalition",
    "replace-leader",
    "set-political-system",
    "set-strategy",
    "set-traits",
  ]),
  "election-schedule": Object.freeze(["set-government"]),
  "party-policy": Object.freeze(["update-party","update-power-bloc"]),
  strategy: Object.freeze(["set-strategy"]),
  government: Object.freeze(["set-government", "form-coalition", "leave-coalition", "replace-leader"]),
  coalition: Object.freeze(["form-coalition", "leave-coalition", "set-government"]),
  leadership: Object.freeze(["replace-leader", "set-government", "set-party-leader"]),
  "head-of-state": Object.freeze(["replace-leader", "set-government"]),
  "head-of-government": Object.freeze(["replace-leader", "set-government"]),
  "party-leadership": Object.freeze(["set-party-leader"]),
  system: Object.freeze(["set-political-system", "set-government"]),
  parties: PARTY_OPS,
  // Native-derived exact role obligations, not provider claim effects.
  "linked-office": Object.freeze(["replace-leader", "set-government"]),
  "linked-party": Object.freeze(["set-party-leader", "update-party"]),
  "linked-bloc": Object.freeze(["update-power-bloc"]),
  "governing-alignment": Object.freeze(["form-coalition", "set-government"]),
});

const repairOpSchema = {
  type: "object",
  properties: {
    op: { type: "string", enum: GENERATED_STRUCTURAL_OPS },
    polityKey: { type: "string" },
    argsJson: { type: "string" },
  },
  required: ["op", "polityKey", "argsJson"],
  additionalProperties: false,
};

export const POLITICAL_CLAIM_REPAIR_TOOL = Object.freeze({
  name: "submit_political_claim_repair",
  description: "Complete only the canonical Political Actor operations needed to make the supplied already-authored political events true.",
  schema: {
    type: "object",
    properties: {
      eventRepairs: {
        type: "array",
        maxItems: 12,
        items: {
          type: "object",
          properties: {
            eventNumber: { type: "integer", minimum: 1 },
            politicalActorOps: { type: "array", maxItems: 32, items: repairOpSchema },
            reason: { type: "string" },
          },
          required: ["eventNumber", "politicalActorOps", "reason"],
          additionalProperties: false,
        },
      },
      electionRepairs: {
        type: "array",
        maxItems: 12,
        items: {
          type: "object",
          properties: {
            eventNumber: { type: "integer", minimum: 1 },
            operationNumber: { type: "integer", minimum: 1 },
            argsJson: { type: "string" },
          },
          required: ["eventNumber", "operationNumber", "argsJson"],
          additionalProperties: false,
        },
      },
      summary: { type: "string" },
    },
    required: ["eventRepairs", "summary"],
    additionalProperties: false,
  },
});

const targetRowsForEvent = (claimContext, event, foundingPolities = [], continuity = []) => {
  const rows = claimContext?.mode === "structured" ? politicalCompletenessRowsForEvent(claimContext, event)
    : scriptedPoliticalClaimRowsForEvent(event);
  // Explicit policy claims do not grant authority through operation-derived
  // broad "parties"/"leadership" families. Keep those families for the
  // completeness checker; only independent explicit/native claims may
  // expand repair authority beyond policy.
  const scopedRows=rows.map(row=>{
    const explicit=declaredPoliticalClaimRows(claimContext,event).find(claim=>lower(claim.polityKey)===lower(row.polityKey));
    if(!explicit?.effects.includes("party-policy")||explicit.effects.some(effect=>["parties","election"].includes(effect)))return row;
    const authored=scriptedPoliticalClaimRowsForEvent(event).filter(claim=>lower(claim.polityKey)===lower(row.polityKey));
    return {...row,effects:[...new Set([...explicit.effects,...authored.flatMap(claim=>claim.effects)])]};
  });
  const merged = new Map();
  for (const row of [...scopedRows, ...foundingPolities.map(polityKey => ({ polityKey, effects: ["government"] })), ...continuity]) {
    const polityKey = clean(row?.polityKey);
    const effects = list(row?.effects).map(lower).filter(Boolean);
    if (!polityKey || !effects.length) continue;
    const prior = merged.get(lower(polityKey));
    merged.set(lower(polityKey), { polityKey: prior?.polityKey || polityKey, effects: [...new Set([...(prior?.effects || []), ...effects])] });
  }
  return [...merged.values()];
};

export const collectPoliticalClaimRepairTargets = (candidate, claimContext, { eventNumbers = null, world = null, electionGaps = [] } = {}) => {
  const selected = Array.isArray(eventNumbers) && eventNumbers.length
    ? new Set(eventNumbers.map((value) => Number(value)).filter(Number.isSafeInteger))
    : null;
  // Native founding repair targets come from the same sequential validation
  // walk, not a comparison of every event against the pre-turn snapshot.
  // Earlier events may already have established the recipient's authority.
  const issues = world ? politicalImpactCompletenessIssues(candidate, { world, claimContext }) : [];
  const foundingByIndex = new Map(issues.filter(issue => issue.kind === "founding-government").map(issue => [issue.index, issue.foundingPolities]));
  const continuityByIndex = new Map(issues.filter(issue => issue.kind === "leadership-continuity").map(issue => [issue.index, issue.repairRows]));
  return list(candidate?.events).map((event, index) => {
    if (selected && !selected.has(index + 1)) return null;
    const continuity = continuityByIndex.get(index) || [];
    const claims = targetRowsForEvent(claimContext, event, foundingByIndex.get(index) || [], continuity);
    const gaps = electionGaps.filter(gap => gap.eventNumber === index + 1);
    if (!claims.length && !gaps.length) return null;
    return {
      eventNumber: index + 1,
      event,
      claims,
      continuity,
      electionGaps: gaps,
      allowedPolities: [...new Set([...claims.map((row) => row.polityKey), ...gaps.map(gap => gap.polityKey)])],
      allowedOpsByPolity: Object.fromEntries(claims.map((row) => [
        lower(row.polityKey),
        [...new Set(row.effects.flatMap((effect) => EFFECT_ALLOWED_OPS[effect] || []))],
      ])),
    };
  }).filter(Boolean);
};

const officeholderName = (value) => {
  if (typeof value === "string") return clean(value);
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  return clean(value.name || value.id);
};

const publicPolicy = entity => Object.fromEntries(PUBLIC_POLICY_FIELDS.filter(field=>Array.isArray(entity?.[field])).map(field=>[field,entity[field].slice(0,8).map(value=>clean(value).slice(0,300))]));
const compactParty = (party, policy = false) => ({
  ...(policy ? {...publicPolicy(party),publicDescription:clean(party?.publicDescription).slice(0,500)} : {}),
  id: clean(party?.id),
  name: clean(party?.name),
  ...(clean(party?.ideology) ? { ideology: clean(party.ideology) } : {}),
  ...(Number.isFinite(Number(party?.support?.percent)) ? { supportPercent: Number(party.support.percent) } : {}),
  ...(Number.isFinite(Number(party?.influence?.percent)) ? { influencePercent: Number(party.influence.percent) } : {}),
  ...(clean(party?.influence?.label) ? { influenceLabel: clean(party.influence.label) } : {}),
  ...(officeholderName(party?.leader) ? { leader: officeholderName(party.leader) } : {}),
});

const compactBloc = (bloc, policy = false) => ({
  ...(policy ? {...publicPolicy(bloc),publicDescription:clean(bloc?.publicDescription).slice(0,500)} : {}),
  id: clean(bloc?.id),
  name: clean(bloc?.name),
  ...(clean(bloc?.kind) ? { kind: clean(bloc.kind) } : {}),
  ...(clean(bloc?.status) ? { status: clean(bloc.status) } : {}),
  ...(clean(bloc?.ideology) ? { ideology: clean(bloc.ideology) } : {}),
  ...(Number.isFinite(Number(bloc?.influence?.percent)) ? { influencePercent: Number(bloc.influence.percent) } : {}),
  ...(clean(bloc?.influence?.label) ? { influenceLabel: clean(bloc.influence.label) } : {}),
  ...(officeholderName(bloc?.leader) ? { leader: officeholderName(bloc.leader) } : {}),
});

const actorRepairContext = (world, polityKey, policy = false) => {
  const actor = getPoliticalProfile(world, polityKey);
  const decision = buildPoliticalDecisionContext(world, polityKey, {
    maxChars: 4400,
    limits: {
      traits: 8,
      goals: 6,
      fears: 6,
      ambitions: 6,
      domesticPressures: 6,
      pressureIssues: 6,
      governingEntities: 8,
      oppositionEntities: 12,
      perceptions: 4,
      relations: 4,
      agreements: 4,
      wars: 3,
      institutions: 6,
      institutionLifecycleCases: 4,
    },
  });
  return {
    polityKey,
    decisionText: clean(decision?.text) || "No mature Political Decision Context exists for this polity yet.",
    registry: actor ? {
      government: clone(actor.government || {}),
      ...(policy ? {electionObligation:electionObligationOf(actor.government)} : {}),
      politicalSystem: clone(actor.politicalSystem || {}),
      parties: list(actor.parties).slice(0, 24).map(party=>compactParty(party,policy)),
      powerBlocs: list(actor.powerBlocs).slice(0, 16).map(bloc=>compactBloc(bloc,policy)),
      leader: officeholderName(actor.leader),
    } : {
      government: {},
      politicalSystem: {},
      parties: [],
      powerBlocs: [],
      leader: "",
    },
  };
};

export const buildPoliticalClaimRepairRequest = ({ candidate, world, claimContext, validationError = "", validationFailure = null } = {}) => {
  const electionGaps = list(validationFailure?.electionGaps);
  const failedEventIndex = electionGaps.length ? 0 : Number.isInteger(validationFailure?.eventIndex) && validationFailure.eventIndex >= 0
    ? validationFailure.eventIndex
    : 0;
  // One bounded repair call should be able to reconcile the whole remaining
  // political portion of the answer, not only the first row the sequential
  // validator happened to report. Events before the first failure already
  // passed against the scratch world and are deliberately left out.
  const remainingEventNumbers = list(candidate?.events)
    .map((_, index) => index >= failedEventIndex ? index + 1 : null)
    .filter(Boolean);
  const targets = collectPoliticalClaimRepairTargets(candidate, claimContext, {
    eventNumbers: remainingEventNumbers,
    world,
    electionGaps,
  }).slice(0, 12);
  targets.sort((a,b)=>a.eventNumber-b.eventNumber);
  if (electionGaps.length !== targets.reduce((n, target) => n + target.electionGaps.length, 0) || electionGaps.length > 12) {
    return { targets: [], systemPrompt: "", userMessage: "" };
  }
  if (!targets.length) return { targets: [], systemPrompt: "", userMessage: "" };

  const contexts = new Map();
  const policyReviewKeys=new Set(targets.flatMap(target=>target.claims.filter(row=>row.effects.some(effect=>["election-schedule","party-policy"].includes(effect))).map(row=>lower(row.polityKey))));
  for (const target of targets) {
    for (const polityKey of target.allowedPolities) {
      const key = lower(polityKey);
      if (!contexts.has(key)) contexts.set(key, actorRepairContext(world, polityKey, policyReviewKeys.has(key)));
    }
  }

  const systemPrompt = [
    "You are OpenHistoria's BOUNDED POLITICAL WORLD CLAIM REPAIR.",
    "The timeline events below are already authored by the simulator. DO NOT rewrite, replace, soften, delete, or add events. Your only job is to return Political Actor operations that make their declared political outcome canonical.",
    "",
    "CREATIVE AUTHORITY: you ARE allowed to complete a plausible political outcome when the fixed event establishes that a transition happened but omits the exact coalition, cabinet composition, or successor. Use the supplied CURRENT Political World - party support/influence, leaders, blocs, pressures, system and government - to make that political choice. A democracy may form a plausible coalition from its real canonical parties. A succession may introduce a newly chosen/named officeholder when the event establishes that someone takes office. This is still AI simulation; native code will validate what you decide.",
    "",
    "CANONICAL BOUNDARY: existing parties and power blocs MUST be reused by their exact stable ids from the supplied registry. Do not mint replacement parties merely to form a government. Create/update party or bloc state only within the event's declared effects. A newly chosen officeholder does not need to pre-exist as a separate entity: replace-leader may establish that person by name. A legislative election requires a quantified result and seats when the legislature is known, not a new cabinet unless the event separately establishes one. Match the exact office in office-specific claims. Do not invent a structural change unrelated to the declared effects.",
    "",
    "LINKED ROLES: the exact native obligations below also authorize their associated office, party or bloc leader disposition even without a separate party-landscape claim. An outgoing officeholder may hold other offices or lead parties/blocs. For each native obligation, write the supported replacement, explicit vacancy, or justified retention. Do not retain someone the event establishes as dead or unable to serve. For parliamentary alignment, give the supported governing membership; a government change is not by itself a legislative result. Party/bloc positions can diverge from government policy.",
    "When the primary office write was missing, return it before its linked-role dispositions. Include the explicit disposition of other offices and party or bloc leaderships held by the outgoing person.",
    ...(electionGaps.length ? ["ELECTION RESOLUTION COMPLETION: electionRepairs is ONLY for the specifically numbered invalid set-government operations listed below. Return eventNumber, operationNumber, argsJson containing exactly {nextElection,electionResolution}. Supply the existing obligation's exact id, supported outcome/kind/reason, and the typed successor schedule preserving the original proposed date window or typed status. For a snap election announced but not held, do not report held. Do not change any other government fields, invent a date, or add a competing set-government operation to resolve the same schedule. Return all listed election repairs; use eventRepairs separately for any missing political operations."] : []),
    ...(policyReviewKeys.size ? ["For an explicit election-schedule or party-policy claim, change only its typed schedule or named entity public policy fields. Preserve existing valid writes and unrelated faction positions."] : []),
    ...(targets.some(target=>target.claims.some(row=>row.effects.includes("strategy"))) ? ["A strategy claim authorizes only supported national goals, fears or ambitions; retain unrelated priorities and do not overwrite existing writes or infer faction positions."] : []),
    "TRANSACTION RULE: preserve every already-present valid politicalActorOp. Return ONLY missing/supporting operations for the numbered event. Do not return map, war, diplomacy, institution, Stats, project, unit, chat, storyline, or prose edits. If the supplied evidence cannot support a coherent completion, return no operations for that event; the engine will hold the turn rather than invent canon in native code.",
    "",
    "Use the exact native argsJson shapes below. argsJson itself is a JSON OBJECT SERIALIZED AS A STRING.",
    POLITICAL_ACTOR_GENERATED_ARG_GUIDANCE.split("\n").filter(line=>!line.startsWith("- transfer-party-seats ")).join("\n"),
    "",
    `Call ${POLITICAL_CLAIM_REPAIR_TOOL.name} exactly once.`,
  ].join("\n");

  const eventBlocks = targets.map((target) => {
    const event = target.event || {};
    return [
      `EVENT ${target.eventNumber}`,
      `Date: ${clean(event.date) || "unspecified"}`,
      `Title: ${clean(event.title) || "Untitled"}`,
      `Description: ${clean(event.description) || "(none)"}`,
      `Declared/derived Political World effects: ${target.claims.map((row) => `${row.polityKey}=[${row.effects.join(",")}]`).join("; ")}`,
      ...(target.continuity?.length ? [`Native linked-role obligations: ${JSON.stringify(target.continuity)}`] : []),
      ...(scriptedPoliticalClaimRowsForEvent(event).length ? [`Native scripted political impacts (preserve authored outcomes): ${JSON.stringify(list(event?.impacts?.polityChanges).filter(change => scriptedPoliticalClaimRowsForEvent(event).some(row=>lower(row.polityKey)===lower(change?.code))).map(change=>({polity:change.code,leader:change.stats?.leader,government:change.stats?.government})))}`] : []),
      ...(target.electionGaps.length ? [`Native election resolution gaps (1-based operationNumber): ${JSON.stringify(target.electionGaps.map(({operationNumber,polityKey,previous,obligation,requested})=>({operationNumber,polityKey,previous,obligation,requested})))}`] : []),
      `Existing politicalActorOps (preserve): ${JSON.stringify(list(event?.impacts?.politicalActorOps))}`,
    ].join("\n");
  });

  const contextBlocks = [...contexts.values()].map((entry) => [
    `POLITY: ${entry.polityKey}`,
    entry.decisionText,
    "Exact canonical entity registry for references:",
    JSON.stringify(entry.registry),
  ].join("\n"));

  const userMessage = [
    `VALIDATION FAILURE TO REPAIR:\n${clean(validationError) || "Political World completeness validation failed."}`,
    "",
    "FIXED EVENTS:",
    ...eventBlocks,
    "",
    "CURRENT POLITICAL WORLD:",
    ...contextBlocks,
    "",
    "Return only the smallest coherent operation set needed to make these fixed events and their declared effects true in canonical Political World state.",
  ].join("\n\n");

  return { targets, systemPrompt, userMessage };
};

const targetByNumber = (targets) => new Map(targets.map((target) => [target.eventNumber, target]));

const parseArgs = (packed) => {
  const raw = typeof packed?.argsJson === "string" ? packed.argsJson.trim() : "";
  if (!raw) return { error: "argsJson is blank" };
  try {
    const args = JSON.parse(raw);
    if (!args || typeof args !== "object" || Array.isArray(args)) return { error: "argsJson must decode to an object" };
    return { args };
  } catch (error) {
    return { error: `argsJson is not valid JSON: ${error?.message || error}` };
  }
};

// Read the packed provider op without modifying its other arguments. Both the
// ordinary generated turn and its bounded corrective response use the same
// native reason carry; malformed or contradictory fields remain visible.
export const completeGeneratedElectionReason = packed => {
  if (packed?.op !== "set-government") return packed;
  const args = parseArgs(packed).args;
  const schedule = args?.patch?.nextElection;
  const resolution = args?.electionResolution;
  // Exact generated-wire synonym only. Normalize both copies before reason
  // carry; do not rewrite the obligation ID, dates, outcome or explicit reason.
  const canonicalSchedule = schedule?.kind === "presidential"
    ? {...schedule,kind:"head-of-state"} : schedule;
  // "Snap" specifies timing, not an elected office. Only a superseded
  // legacy untyped obligation with an explicit, valid typed successor can
  // supply the redundant kind. The native writer still checks the exact
  // current obligation ID, dates, reason and transition.
  const snapKind=resolution?.kind==="snap" && resolution.outcome==="superseded" &&
    /^election:unspecified:/.test(resolution.id??"") &&
    canonicalSchedule?.status==="scheduled" && canonicalSchedule.kind!=="unspecified" &&
    normalizeElectionSchedule(canonicalSchedule) ? canonicalSchedule.kind : "";
  const canonicalResolution = resolution?.kind === "presidential"
    ? {...resolution,kind:"head-of-state"} : snapKind ? {...resolution,kind:snapKind} : resolution;
  const next = carryElectionResolutionReason(canonicalSchedule,canonicalResolution);
  if (next === schedule && canonicalResolution === resolution) return packed;
  const fixed={...args,patch:{...args.patch,nextElection:next},
    ...(canonicalResolution!==resolution?{electionResolution:canonicalResolution}:{})};
  if((canonicalSchedule!==schedule||canonicalResolution!==resolution)&&
    validatePoliticalActorOperationShape({...fixed,op:packed.op,polityKey:packed.polityKey},{allowNativeDerived:false}))return packed;
  return {...packed,argsJson:JSON.stringify(fixed)};
};

// A provider sometimes emits the exact obligation kind but omits its date
// suffix. Recover only a uniquely current address for an explicit supersession,
// never a stale full ID, a different kind, or a guessed decision. Native shape
// and state validation must still accept the entire operation on a scratch
// world. Return only corrections established by the validated event prefix.
export const completeGeneratedElectionAddresses = (candidate, world) => {
  const events = list(candidate?.events);
  const abbreviated = packed => {
    const args = packed?.op === "set-government" ? parseArgs(packed).args : null;
    return /^election:(unspecified|head-of-state|head-of-government|legislative)$/.test(args?.electionResolution?.id ?? "");
  };
  const needsCompletion=packed=>{
    const args=packed?.op==="set-government"?parseArgs(packed).args:null;
    return abbreviated(packed)||args?.patch?.nextElection?.kind==="presidential"||args?.electionResolution?.kind==="presidential"||args?.electionResolution?.kind==="snap"||
      (args?.patch?.nextElection?.status==="scheduled"&&!Object.hasOwn(args,"electionResolution"))||
      (args?.electionResolution?.outcome==="held"&&args?.patch&&!Object.hasOwn(args.patch,"nextElection"));
  };
  if (!events.some(event => list(event?.impacts?.politicalActorOps).some(needsCompletion))) return [];
  let scratch = clone(world || {});
  scratch.politicalActors = normalizePoliticalActors(scratch.politicalActors);
  const corrections = [], written = new Set();
  for (const [eventIndex, event] of events.entries()) {
    // After an identity transition, do not risk treating a previous schedule
    // write under the old identity as a new, unambiguous election address.
    if (written.size && list(event?.impacts?.polityChanges).some(change => clean(change?.name))) return corrections;
    try { scratch = previewPoliticalRenames(scratch, event); } catch { return corrections; }
    for (const [operationIndex, packed] of list(event?.impacts?.politicalActorOps).entries()) {
      const normalized=completeGeneratedElectionReason(packed);
      const parsed = parseArgs(normalized);
      if (parsed.error) return corrections;
      let operation = {...parsed.args, op:clean(packed.op), polityKey:clean(packed.polityKey)};
      const key = getPoliticalProfileKey(scratch, operation.polityKey) || operation.polityKey;
      const government = getPoliticalProfile(scratch, key)?.government;
      const obligation = electionObligationOf(government);
      const resolution = operation.electionResolution;
      const schedule = normalizeElectionSchedule(operation.patch?.nextElection);
      const previous = normalizeElectionSchedule(government?.nextElection);
      let corrected = null;
      if(operation.op==="set-government" && obligation && !Object.hasOwn(operation,"electionResolution") &&
          previous?.status==="scheduled" && schedule?.status==="scheduled" && previous.reason &&
          !Object.hasOwn(operation.patch.nextElection,"reason") &&
          electionObligationOf({nextElection:schedule})?.id===obligation.id){
        // Reaffirmation of the exact current obligation is not a transition.
        // Preserve the established provenance rather than deleting its reason.
        operation={...operation,patch:{...operation.patch,nextElection:previous}};
      }else if(operation.op==="set-government" && obligation && resolution?.outcome==="held" &&
          resolution.id===obligation.id && operation.patch && typeof operation.patch==="object" &&
          !Array.isArray(operation.patch) && !Object.hasOwn(operation.patch,"nextElection") &&
          isCanonicalGameDate(event.date) && compareGameDates(event.date,obligation.earliestDate)>=0){
        const kind=resolution.kind==="presidential"?"head-of-state":resolution.kind;
        if(ELECTION_KINDS.includes(kind)&&kind!=="unspecified"&&
          (obligation.kind==="unspecified"||obligation.kind===kind)){
          // The result explicitly resolves the current obligation; omission
          // of the successor establishes neither a date nor its election kind.
          // Native shape/state validation and outcome completeness still apply.
          operation={...operation,electionResolution:{...resolution,kind},patch:{...operation.patch,
            nextElection:{status:"unknown",kind:"unspecified",reason:"Next election schedule was not established by this result."}}};
        }
      } else if (operation.op==="set-government" && obligation && !written.has(key) &&
          resolution?.id === "election:" + obligation.kind &&
          resolution.outcome === "superseded" && schedule?.status === "scheduled" &&
          schedule.kind === resolution.kind) {
        operation = {...operation, electionResolution:{...resolution,id:obligation.id}};
      } else if (operation.op==="set-government" && obligation && !written.has(key) &&
          !Object.hasOwn(operation,"electionResolution") && schedule?.status==="scheduled" &&
          schedule.kind!=="unspecified" && (obligation.kind==="unspecified"||obligation.kind===schedule.kind) &&
          isCanonicalGameDate(event.date) && compareGameDates(event.date,schedule.earliestDate)<0 &&
          compareGameDates(schedule.latestDate,obligation.earliestDate)<0) {
        // An explicitly scheduled, non-overlapping earlier vote necessarily
        // replaces this outstanding obligation. No winner, deferral, held
        // election or reason for a political decision is inferred.
        const reason=schedule.reason||"Superseded by an explicitly scheduled earlier election.";
        operation={...operation,patch:{...operation.patch,nextElection:{...schedule,reason}},
          electionResolution:{id:obligation.id,kind:schedule.kind,outcome:"superseded",reason}};
      }
      if(normalized!==packed || operation.patch!==parsed.args.patch || operation.electionResolution!==parsed.args.electionResolution){
        const {op:_op,polityKey:_key,...args}=operation;
        corrected={...packed,argsJson:JSON.stringify(args)};
      }
      if (validatePoliticalActorOperationShape(operation,{allowNativeDerived:false})) return corrections;
      const result = applyPoliticalActorOperation(scratch,operation,{strictElectionTransitions:true,eventDate:event.date});
      if (!result.applied) return corrections;
      if (corrected) corrections.push({eventIndex,operationIndex,packed:corrected});
      if (operation.op === "set-government" && Object.hasOwn(operation.patch || {}, "nextElection")) written.add(key);
    }
  }
  return corrections;
};

// Timeline acceptance uses the same native operation validators as strict
// repair, but an invalid generated operation has no authority over its peers.
// Work on detached actor maps; a failed write cannot leave an empty actor
// behind. Explicit authored outcomes still have their separate exact receipts.
const settleGeneratedPoliticalEventPass = (world,event,{authoredChanges=[],scriptedNativeOutcomes=[]}={}) => {
  let next={...world,politicalActors:{...world.politicalActors,byPolity:{...world.politicalActors?.byPolity}}};
  if(!next.politicalActors.schemaVersion)next.politicalActors=normalizePoliticalActors(next.politicalActors);
  const initial=next.politicalActors.byPolity;
  const before=new Map(),accepted=[],refused=[],adjusted=[];
  const nativeRequirements=scriptedPoliticalRequirements(scriptedNativeOutcomes).filter(req=>req.eventId===event.id);
  const isAuthored=packed=>nativeRequirements.some(req=>matchesScriptedPoliticalOperation(packed,req));
  const attempt=(input,authored=false)=>{
    let packed=completeGeneratedElectionReason(input);
    let parsed=parseArgs(packed);
    if(parsed.error){refused.push({op:packed?.op,source:input,reason:parsed.error});return;}
    // A common wire mistake: a trait patch is put under the generic patch key.
    // The existing trait validator still decides whether the moved object is legal.
    if(packed.op==="set-traits"&&!Object.hasOwn(parsed.args,"traits")&&
       Object.keys(parsed.args).length===1&&parsed.args.patch&&typeof parsed.args.patch==="object"&&!Array.isArray(parsed.args.patch)){
      const patch=parsed.args.patch;
      const traits=Object.keys(patch).length===1&&Object.hasOwn(patch,"traits")?patch.traits:patch;
      packed={...packed,argsJson:JSON.stringify({traits})};
    }
    const completed=completeGeneratedElectionAddresses({events:[{date:event.date,impacts:{politicalActorOps:[packed]}}]},next)[0]?.packed;
    if(completed)packed=completed;
    parsed=parseArgs(packed);
    const operation={...parsed.args,op:clean(packed.op),polityKey:clean(packed.polityKey)};
    const shapeError=validatePoliticalActorOperationShape(operation,{allowNativeDerived:false});
    if(shapeError){refused.push({op:packed.op,polityKey:packed.polityKey,source:input,reason:shapeError});return;}
    const trial={...next,politicalActors:{...next.politicalActors,byPolity:{...next.politicalActors.byPolity}}};
    const oldKey=getPoliticalProfileKey(next,operation.polityKey)||operation.polityKey;
    if(operation.op==="transfer-party-seats"){
      const conflict=generatedTransferConflict(next,event,input,operation,nativeRequirements);
      if(conflict){refused.push({op:packed.op,polityKey:packed.polityKey,source:input,reason:conflict});return;}
    }
    const partyId=operation.op==="update-party"?
      politicalPartyMatches(getPoliticalProfile(next,operation.polityKey),operation.partyId||operation.party)[0]?.id:undefined;
    const outcome=applyPoliticalActorOperation(trial,operation,{strictElectionTransitions:true,eventDate:event.date});
    if(!outcome.applied){refused.push({op:packed.op,polityKey:packed.polityKey,source:input,reason:outcome.error||"Native political operation refused."});return;}
    const key=getPoliticalProfileKey(trial,operation.polityKey)||oldKey;
    if(!before.has(key))before.set(key,next.politicalActors.byPolity[oldKey]);
    next=trial;
    accepted.push({packed,key,source:input,authored:authored||isAuthored(input),partyId});
    if(packed!==input)adjusted.push({op:packed.op,polityKey:packed.polityKey});
  };
  for(const packed of list(event?.impacts?.politicalActorOps))attempt(packed);
  // Old authored leader/government impacts are explicit facts, not narrative
  // hints. Project only those named facts into the present canonical owner.
  // The legacy singular leader denotes head of state. A shared presidential
  // executive, or two canonical records of the exact same titled office, may
  // carry the authored successor to the second office. Regime classification
  // is not constitutional office identity (e.g. personalist regimes). Explicit
  // office dispositions always take priority; never transfer party leadership.
  const nameOf=v=>typeof v==="string"?clean(v):clean(v?.name);
  for(const change of list(authoredChanges)){
    if(clean(change?.operation).toLowerCase()!=="update")continue;
    const polityKey=clean(change.code),stats=change.stats||{};
    if(!polityKey)continue;
    const actor=getPoliticalProfile(next,polityKey);
    const old=getPoliticalProfile({...world,politicalActors:{...next.politicalActors,byPolity:initial}},polityKey);
    const leader=clean(stats.leader),form=clean(stats.government);
    const pack=(op,args)=>({op,polityKey,argsJson:JSON.stringify(args)});
    if(leader&&!nativeRequirements.some(req=>req.authoredPolity===polityKey&&req.office==="headOfState")&&
       nameOf(actor?.government?.headOfState)!==leader){
      attempt(pack("replace-leader",{office:"headOfState",leader}),true);
    }
    const oldState=normalizeOfficeholder(old?.government?.headOfState);
    const oldGovernment=normalizeOfficeholder(old?.government?.headOfGovernment);
    const sameIdentity=Boolean(nameOf(oldState)&&nameOf(oldState)===nameOf(oldGovernment)&&
      !(oldState?.id&&oldGovernment?.id&&oldState.id!==oldGovernment.id));
    const titleOf=holder=>typeof holder==="object"&&holder?clean(holder.title):"";
    const sameTitle=Boolean(titleOf(oldState)&&titleOf(oldState)===titleOf(oldGovernment));
    const separateTitles=Boolean(titleOf(oldState)&&titleOf(oldGovernment)&&!sameTitle);
    const sharedOffice=sameIdentity&&(sameTitle||(old?.politicalSystem?.type==="presidential_republic"&&!separateTitles));
    const explicitGovernmentDisposition=accepted.some(entry=>{
      if(entry.key!==(getPoliticalProfileKey(next,polityKey)||polityKey))return false;
      const args=parseArgs(entry.packed).args;
      return (entry.packed.op==="replace-leader"&&args?.office==="headOfGovernment")||
        (entry.packed.op==="set-government"&&Object.hasOwn(args?.patch||{},"headOfGovernment"))||
        entry.packed.op==="set-political-system"||
        (entry.packed.op==="set-government"&&Object.hasOwn(args?.patch||{},"form"));
    });
    if(leader&&sharedOffice&&!form&&!explicitGovernmentDisposition&&
       nameOf(getPoliticalProfile(next,polityKey)?.government?.headOfState)===leader&&
       nameOf(getPoliticalProfile(next,polityKey)?.government?.headOfGovernment)===nameOf(oldGovernment)&&
       !nativeRequirements.some(req=>req.authoredPolity===polityKey&&req.office==="headOfGovernment")){
      attempt(pack("replace-leader",{office:"headOfGovernment",leader}),true);
    }
    if(form&&clean(getPoliticalProfile(next,polityKey)?.government?.form)!==form)
      attempt(pack("set-government",{patch:{form}}),true);
  }
  // Existing legislative validation is event-scoped, because a valid transfer
  // may temporarily exceed the chamber. Roll back just the offending actor's
  // generated batch, then keep exact authored writes if any.
  for(const [key,prior] of before){
    const reason=validateExplicitLegislativeEvent(prior,next.politicalActors.byPolity[key]);
    if(!reason)continue;
    const related=accepted.filter(entry=>entry.key===key);
    next={...next,politicalActors:{...next.politicalActors,byPolity:{...next.politicalActors.byPolity}}};
    if(prior)next.politicalActors.byPolity[key]=prior;
    else delete next.politicalActors.byPolity[key];
    for(const entry of related)accepted.splice(accepted.indexOf(entry),1);
    for(const entry of related){
      if(entry.authored)attempt(entry.packed,true);
      else refused.push({op:entry.packed.op,polityKey:entry.packed.polityKey,source:entry.source,reason});
    }
    // A genuinely impossible authored legislative outcome is still detected
    // by the unchanged exact authored-outcome verification.
  }
  return {world:next,operations:accepted.map(entry=>entry.packed),refused,adjusted,accepted,before};
};

export const PARTY_SPLIT_SEATS_REQUIRED = "New party and donor seat reduction require an explicit coherent seat allocation.";

// A pure same-event party founding plus one explicit donor seat reduction,
// with no receiving seat reading, is an ambiguous incomplete transaction.
// Detect the structural evidence, not the event's language. Existing unknown
// seats remain unknown. Do not guess whether this was a transfer or a
// separate resignation. A bounded correction must establish the allocation.
const generatedPartySplitGaps=(result,source,withheld)=>{
  const gaps=[];
  for(const [polityKey,prior] of result.before){
    if(prior?.politicalSystem?.representation!=="electoral")continue;
    const after=result.world.politicalActors.byPolity[polityKey];
    const oldCoverage=assessPoliticalLegislativeCoverage(prior),newCoverage=assessPoliticalLegislativeCoverage(after);
    if(!oldCoverage.capacity||oldCoverage.status==="overallocated"||newCoverage.capacity!==oldCoverage.capacity)continue;
    const related=result.accepted.filter(entry=>entry.key===polityKey);
    if(related.some(entry=>entry.authored||!source.includes(entry.source)||withheld.has(entry.source)||
      entry.packed.polityKey!==polityKey||entry.packed!==entry.source))continue;
    const creates=related.filter(entry=>entry.packed.op==="create-party");
    if(creates.length!==1)continue;
    const creation=creates[0],args=parseArgs(creation.packed).args,partyId=clean(args?.party?.id);
    if(!partyId||Object.hasOwn(args.party,"seats")||list(prior.parties).some(p=>p.id===partyId))continue;
    const newParty=list(after?.parties).find(p=>p.id===partyId);
    if(!newParty||seatInteger(newParty.seats)!==null||list(after.parties).length!==list(prior.parties).length+1)continue;
    const donors=related.filter(entry=>{
      const a=parseArgs(entry.packed).args;
      return entry.packed.op==="update-party"&&a?.partyId&&Object.keys(a).length===2&&
        Object.keys(a.patch??{}).length===1&&Object.hasOwn(a.patch,"seats")&&a.partyId!==partyId;
    });
    if(donors.length!==1)continue;
    const donor=donors[0],donorArgs=parseArgs(donor.packed).args,sourcePartyId=donorArgs.partyId;
    const oldDonor=list(prior.parties).find(p=>p.id===sourcePartyId),newDonor=list(after.parties).find(p=>p.id===sourcePartyId);
    const previousSeats=seatInteger(oldDonor?.seats),remainingSeats=seatInteger(newDonor?.seats);
    if(previousSeats===null||remainingSeats===null||remainingSeats>=previousSeats||
      !Number.isSafeInteger(donorArgs.patch.seats)||donorArgs.patch.seats!==remainingSeats)continue;
    const expectedSeats=previousSeats-remainingSeats;
    if(newCoverage.recorded!==oldCoverage.recorded-expectedSeats||
      list(prior.parties).some(p=>p.id!==sourcePartyId&&seatInteger(p.seats)!==seatInteger(list(after.parties).find(n=>n.id===p.id)?.seats)))continue;
    // Keep this recovery narrowly confined to an otherwise pure split. Do not
    // absorb unrelated government decisions or complex multi-party transfers.
    if(!related.every(entry=>entry===creation||entry===donor||
      (["set-party-support","set-party-influence","set-party-leader","update-party"].includes(entry.packed.op)&&
       parseArgs(entry.packed).args?.partyId===partyId&&
       !Object.hasOwn(parseArgs(entry.packed).args?.patch??{},"seats"))))continue;
    gaps.push({polityKey,partyId,sourcePartyId,partyName:newParty.name,sourcePartyName:oldDonor.name,
      previousSeats,remainingSeats,expectedSeats,priorUnaccounted:oldCoverage.unaccounted,
      creationIndex:source.indexOf(creation.source),operationIndexes:related.map(entry=>source.indexOf(entry.source))});
  }
  return gaps;
};

export const PARTY_REORGANIZATION_SEATS_REQUIRED = "Party formation and dissolution must preserve the established legislative allocation.";

// The old lifecycle vocabulary is still valid for standalone founding and
// dissolution. But a same-event formation plus seated dissolution must not
// erase known seats while the successors await their allocation. Hold the
// linked generated operations together, not just the missing seat write.
const generatedPartyReorganizationGaps=(result,source,withheld)=>{
  const gaps=[];
  for(const [polityKey,prior] of result.before){
    if(prior?.politicalSystem?.representation!=="electoral")continue;
    const after=result.world.politicalActors.byPolity[polityKey];
    const oldCoverage=assessPoliticalLegislativeCoverage(prior),newCoverage=assessPoliticalLegislativeCoverage(after);
    if(!oldCoverage.capacity||oldCoverage.status==="overallocated"||newCoverage.capacity!==oldCoverage.capacity||
      newCoverage.recorded===oldCoverage.recorded)continue;
    const related=result.accepted.filter(entry=>entry.key===polityKey);
    if(related.some(entry=>entry.authored||!source.includes(entry.source)||withheld.has(entry.source)||
      entry.packed!==entry.source||
      entry.packed.op==="set-government"&&parseArgs(entry.packed).args?.electionResolution?.outcome==="held"))continue;
    const creates=related.filter(entry=>entry.packed.op==="create-party");
    const attemptedCreates=source.filter(packed=>packed.op==="create-party"&&
      (getPoliticalProfileKey(result.world,packed.polityKey)||packed.polityKey)===polityKey&&!withheld.has(packed));
    if(!attemptedCreates.length)continue;
    const dissolves=related.filter(entry=>entry.packed.op==="dissolve-party");
    const donors=dissolves.map(entry=>{
      const a=parseArgs(entry.packed).args;
      const matches=politicalPartyMatches(prior,a.partyId||a.party);
      return matches.length===1?{id:matches[0].id,name:matches[0].name,seats:seatInteger(matches[0].seats)}:null;
    });
    if(!donors.some(p=>p?.seats>0))continue;
    const recipients=creates.map(entry=>{
      const party=parseArgs(entry.packed).args.party;
      const row=list(after.parties).find(p=>p.id===party.id);
      return {id:party.id,name:party.name,seats:seatInteger(row?.seats)};
    });
    const ids=new Set([...donors.filter(Boolean),...recipients].map(p=>p.id));
    const group=related.filter(entry=>{
      if(creates.includes(entry)||dissolves.includes(entry))return true;
      if(!["update-party","set-party-support","set-party-influence","set-party-leader","leave-coalition"].includes(entry.packed.op))return false;
      const a=parseArgs(entry.packed).args,token=a.partyId||a.party;
      return ids.has(token)||[prior,after].some(actor=>politicalPartyMatches(actor,token).some(p=>ids.has(p.id)));
    });
    const governing=new Set([...list(prior.government?.rulingPartyIds),...list(prior.government?.coalitionPartyIds)]);
    const pure=donors.length===1&&donors[0]?.seats>0&&!governing.has(donors[0].id)&&
      creates.length===attemptedCreates.length&&creates.length>0&&creates.length<=16&&
      group.length===creates.length+dissolves.length&&
      related.every(entry=>group.includes(entry)||entry.packed.op!=="transfer-party-seats"&&
        entry.packed.op!=="form-coalition"&&entry.packed.op!=="set-government"&&
        !(entry.packed.op==="update-party"&&Object.hasOwn(parseArgs(entry.packed).args?.patch??{},"seats")))&&
      recipients.every(p=>p.id&&p.name&&(p.seats===null||p.seats>0))&&
      new Set(recipients.map(p=>p.id)).size===recipients.length;
    gaps.push({polityKey,donors,recipients,pure,priorUnaccounted:oldCoverage.unaccounted,
      creationIndexes:creates.map(entry=>source.indexOf(entry.source)),operationIndexes:group.map(entry=>source.indexOf(entry.source))});
  }
  return gaps;
};

// An optional relative transfer may never supersede an independent absolute
// seat allocation or an authored outcome. Check before applying it, so a
// competing transfer cannot make otherwise valid legacy operations fail the
// event-level capacity guard. Malformed competing rows do not acquire authority.
const generatedTransferConflict=(world,event,input,operation,requirements)=>{
  const key=getPoliticalProfileKey(world,operation.polityKey)||operation.polityKey;
  const actor=getPoliticalProfile(world,key);
  const ids=new Set(operation.transfers.flatMap(edge=>[edge.fromPartyId,edge.toPartyId]));
  const dissolved=new Set(list(operation.dissolvePartyIds));
  if(requirements.some(req=>(getPoliticalProfileKey(world,req.a)||req.a)===key&&
    (["set_party_seats","dissolve_party"].includes(req.type)&&ids.has(req.partyId)||
      req.type==="set_party_support"&&dissolved.has(req.partyId))))
    return "Seat transfer conflicts with an exact authored party outcome.";
  const newParties=list(operation.newParties).map(p=>normalizePoliticalParty(p));
  const roster={parties:[...list(actor?.parties),...newParties]};
  const overlaps=list(event?.impacts?.politicalActorOps).some(peer=>{
    if(peer===input||(getPoliticalProfileKey(world,peer?.polityKey)||peer?.polityKey)!==key)return false;
    const parsed=parseArgs(peer),a=parsed.args,op=peer.op;
    if(parsed.error||validatePoliticalActorOperationShape({...a,op,polityKey:peer.polityKey},{allowNativeDerived:false}))return false;
    if(op==="transfer-party-seats")return (operation.governmentMembership&&a.governmentMembership)||
      a.transfers.some(t=>ids.has(t.fromPartyId)||ids.has(t.toPartyId));
    if(operation.governmentMembership&&(op==="form-coalition"||op==="leave-coalition"||
      op==="set-government"&&["rulingPartyIds","rulingParties","rulingParty","coalitionPartyIds","coalitionParties","coalition","coalitionName"].some(field=>Object.hasOwn(a.patch??{},field))))return true;
    if(op==="create-party")return newParties.some(p=>[a.party.id,a.party.name,a.party.shortName,...list(a.party.aliases)]
      .filter(Boolean).some(token=>politicalPartyMatches({parties:[p]},token).length));
    if(!["dissolve-party","update-party","set-party-leader","set-party-support","set-party-influence"].includes(op))return false;
    const matches=politicalPartyMatches(roster,a.partyId||a.party);
    if(matches.length!==1)return false;
    const id=matches[0].id;
    return dissolved.has(id)||ids.has(id)&&(op==="dissolve-party"||op==="update-party"&&Object.hasOwn(a.patch??{},"seats"));
  });
  return overlaps?"Seat transfer overlaps a separate seat allocation, dissolution, creation or transfer in the same event.":"";
};

export const IDEOLOGY_CLASSIFICATION_FIELDS=Object.freeze(["ideologyFamily","subideology","politicalPosition"]);
export const IDEOLOGY_CLASSIFICATION_REQUIRED="Changed party ideology requires explicit disposition of established ideological classification.";
export const validIdeologyClassification=(field,value)=>value===null||
  (typeof value==="string"&&Boolean(clean(value))&&(field!=="ideologyFamily"||Boolean(findIdeology(value))));

// A real change of the recorded ideological label must not silently carry
// forward established classifications. A same-event separate update counts.
// Unset fields stay unset; equal labels, initial hydration and historical
// journal replay are not subject to this generated-outcome guard.
const generatedIdeologyGaps=(result,source,withheld)=>{
  const gaps=[];
  for(const [polityKey,prior] of result.before){
    const after=result.world.politicalActors.byPolity[polityKey];
    for(const party of list(prior?.parties)){
      const next=list(after?.parties).find(row=>row.id===party.id);
      if(!clean(party.ideology)||!clean(next?.ideology)||lower(party.ideology)===lower(next.ideology))continue;
      const related=result.accepted.filter(entry=>entry.key===polityKey&&entry.partyId===party.id&&
        ["ideology",...IDEOLOGY_CLASSIFICATION_FIELDS].some(field=>Object.hasOwn(parseArgs(entry.packed).args?.patch??{},field)));
      if(!related.length||related.some(entry=>entry.authored||!source.includes(entry.source)||withheld.has(entry.source)))continue;
      const writes=Object.assign({},...related.map(entry=>parseArgs(entry.packed).args.patch));
      const established=IDEOLOGY_CLASSIFICATION_FIELDS.filter(field=>Object.hasOwn(party,field));
      const missing=established.filter(field=>!Object.hasOwn(writes,field));
      const invalid=IDEOLOGY_CLASSIFICATION_FIELDS.filter(field=>Object.hasOwn(writes,field)&&!validIdeologyClassification(field,writes[field]));
      if(!missing.length&&!invalid.length)continue;
      gaps.push({polityKey,partyId:party.id,partyName:party.name,previousIdeology:party.ideology,newIdeology:next.ideology,
        previous:Object.fromEntries(established.map(field=>[field,party[field]])),missing,invalid,
        operationIndexes:related.map(entry=>source.indexOf(entry.source))});
    }
  }
  return gaps;
};

export const HELD_LEGISLATIVE_RESULT_REQUIRED = "Held legislative election requires its admitted political result before closing the obligation.";

// A held election is an event-level transaction, not a standalone schedule
// write. Test the final admitted operations, including seat writes after the
// resolution. When its result is absent, re-run the remaining source ops from
// the original state; no peer may rely on a closure we did not admit.
// Historical journal replay and non-held schedule transitions are unchanged.
export const settleGeneratedPoliticalEvent = (world,event,options={}) => {
  const source=list(event?.impacts?.politicalActorOps),withheld=new Map(),partySplitGaps=[],partyReorganizationGaps=[],ideologyGaps=[];
  let result;
  while(true){
    const candidate=withheld.size?{...event,impacts:{...event.impacts,
      politicalActorOps:source.filter(op=>!withheld.has(op))}}:event;
    result=settleGeneratedPoliticalEventPass(world,candidate,options);
    const incomplete=result.accepted.filter(entry=>{
      const args=parseArgs(entry.packed).args;
      return entry.packed.op==="set-government"&&args?.electionResolution?.outcome==="held"&&
        args.electionResolution.kind==="legislative"&&
        missingLegislativeElectionResult(result.before.get(entry.key),
          result.accepted.filter(peer=>peer.key===entry.key).map(peer=>peer.packed));
    });
    let added=0;
    for(const gap of generatedPartyReorganizationGaps(result,source,withheld)){
      partyReorganizationGaps.push(gap);
      for(const index of gap.operationIndexes){
        const packed=source[index];
        withheld.set(packed,{op:packed.op,polityKey:packed.polityKey,source:packed,reason:PARTY_REORGANIZATION_SEATS_REQUIRED});
        added++;
      }
    }
    for(const gap of generatedPartySplitGaps(result,source,withheld)){
      partySplitGaps.push(gap);
      for(const index of gap.operationIndexes){
        const packed=source[index];
        withheld.set(packed,{op:packed.op,polityKey:packed.polityKey,source:packed,reason:PARTY_SPLIT_SEATS_REQUIRED});
        added++;
      }
    }
    for(const gap of generatedIdeologyGaps(result,source,withheld)){
      ideologyGaps.push(gap);
      for(const index of gap.operationIndexes){
        const packed=source[index];
        withheld.set(packed,{op:packed.op,polityKey:packed.polityKey,source:packed,reason:IDEOLOGY_CLASSIFICATION_REQUIRED});
        added++;
      }
    }
    for(const entry of incomplete){
      if(!source.includes(entry.source)||withheld.has(entry.source))continue;
      withheld.set(entry.source,{op:entry.packed.op,polityKey:entry.packed.polityKey,
        source:entry.source,normalized:entry.packed,reason:HELD_LEGISLATIVE_RESULT_REQUIRED});
      added++;
    }
    if(!added)break;
  }
  return {world:result.world,operations:result.operations,refused:[...result.refused,...withheld.values()],adjusted:result.adjusted,partySplitGaps,partyReorganizationGaps,ideologyGaps};
};

// Detect only the exact missing-resolution native guard. This detached scan
// never accepts a projected operation. It retains other valid fields in its
// scratch world to discover repair targets, and the final transaction replays
// the complete corrected operations with strict election transitions.
export const collectElectionResolutionGaps = (candidate, world) => {
  const events = list(candidate?.events);
  const potential = events.some(event => list(event?.impacts?.politicalActorOps).some(packed => {
    if (packed?.op !== "set-government") return false;
    const args = parseArgs(packed).args;
    return args?.patch && Object.hasOwn(args.patch, "nextElection") && !Object.hasOwn(args, "electionResolution");
  }));
  if (!potential) return [];
  let scratch = clone(world || {});
  scratch.politicalActors = normalizePoliticalActors(scratch.politicalActors);
  const gaps = [], unresolved = new Set();
  for (const [index, event] of events.entries()) {
    try { scratch = previewPoliticalRenames(scratch, event); } catch { return []; }
    for (const [opIndex, packed] of list(event?.impacts?.politicalActorOps).entries()) {
      const parsed = parseArgs(packed);
      if (parsed.error) return [];
      const operation = { ...parsed.args, op: clean(packed.op), polityKey: clean(packed.polityKey) };
      if (validatePoliticalActorOperationShape(operation, { allowNativeDerived: false })) return [];
      const government = getPoliticalProfile(scratch, operation.polityKey)?.government;
      const outcome = applyPoliticalActorOperation(scratch, operation, { strictElectionTransitions: true, eventDate: event.date });
      if (outcome.applied) continue;
      if (outcome.error !== ELECTION_RESOLUTION_REQUIRED || operation.op !== "set-government") return [];
      const obligation = electionObligationOf(government);
      const requested = normalizeElectionSchedule(operation.patch.nextElection);
      // A vague legacy label or null does not establish a successor schedule.
      // A second unresolved change for the same polity needs its real prior
      // transition, not an obligation guessed from our detached projection.
      if (!obligation || !requested || (typeof requested === "string" && !electionDateWindow(requested)) || unresolved.has(lower(operation.polityKey))) return [];
      unresolved.add(lower(operation.polityKey));
      gaps.push({ eventNumber: index + 1, operationNumber: opIndex + 1, polityKey: operation.polityKey,
        previous: clone(government.nextElection), obligation, requested, original: clone(packed) });
      const { nextElection, ...patch } = operation.patch;
      if (Object.keys(patch).length) {
        const projected = applyPoliticalActorOperation(scratch, {...operation, patch}, {strictElectionTransitions:true,eventDate:event.date});
        if (!projected.applied) return [];
      }
      if (gaps.length > 12) return [];
    }
  }
  return gaps;
};

const matchingElectionSuccessor = (requested, supplied) => {
  const next = normalizeElectionSchedule(supplied);
  if (!next || typeof next !== "object") return false;
  if (typeof requested === "string") {
    const window = electionDateWindow(requested);
    return !!window && next.status === "scheduled" && next.earliestDate === window.earliestDate && next.latestDate === window.latestDate;
  }
  return Object.entries(requested).every(([key,value]) => next[key] === value);
};

const stageElectionRepairs = (stagedEvents, targets, payload) => {
  const gaps = targets.flatMap(target => target.electionGaps || []);
  const rows = payload.electionRepairs === undefined ? [] : payload.electionRepairs;
  if (!Array.isArray(rows) || rows.length !== gaps.length) return {error:"Political claim repair must complete exactly the targeted election resolution gaps."};
  const remaining = new Map(gaps.map(gap => [gap.eventNumber + ":" + gap.operationNumber, gap]));
  for (const row of rows) {
    if (!Number.isSafeInteger(row?.eventNumber) || !Number.isSafeInteger(row?.operationNumber)) return {error:"Invalid election repair address."};
    const key = row.eventNumber + ":" + row.operationNumber, gap = remaining.get(key);
    if (!gap) return {error:"Election repair references a non-target or duplicate operation."};
    const packed = stagedEvents[gap.eventNumber - 1]?.impacts?.politicalActorOps?.[gap.operationNumber - 1];
    if (!packed || !samePackedOperation(packed, gap.original)) return {error:"Election repair source operation changed."};
    const parsed = parseArgs(row), original = parseArgs(packed);
    const args = parsed.args;
    if (!args || Object.keys(args).sort().join(",") !== "electionResolution,nextElection" ||
        args.electionResolution?.id !== gap.obligation.id) return {error:"Election repair must preserve the proposed successor schedule and address the exact existing obligation."};
    const proposal = {...original.args,patch:{...original.args.patch,nextElection:args.nextElection},electionResolution:args.electionResolution};
    const normalized = completeGeneratedElectionReason({...packed,argsJson:JSON.stringify(proposal)});
    const replacement = parseArgs(normalized).args;
    if(!matchingElectionSuccessor(gap.requested,replacement?.patch?.nextElection))return {error:"Election repair must preserve the proposed successor schedule and address the exact existing obligation."};
    const operation = {...replacement,op:packed.op,polityKey:packed.polityKey};
    const shapeError = validatePoliticalActorOperationShape(operation,{allowNativeDerived:false});
    if (shapeError) return {error:shapeError};
    stagedEvents[gap.eventNumber - 1].impacts.politicalActorOps[gap.operationNumber - 1] = {...packed,argsJson:JSON.stringify(replacement)};
    remaining.delete(key);
  }
  return {corrected:rows.length};
};

const samePackedOperation = (left, right) => clean(left?.op) === clean(right?.op)
  && lower(left?.polityKey) === lower(right?.polityKey)
  && left?.argsJson === right?.argsJson;

const structuralConflictKey = (packed) => {
  const op = lower(packed?.op);
  const polity = lower(packed?.polityKey);
  const parsed = parseArgs(packed);
  const args = parsed.args || {};
  if (op === "replace-leader") return `${polity}|${op}|${lower(args.office)}`;
  if (op === "leave-coalition") return `${polity}|${op}|${lower(args.partyId || args.party)}`;
  if (["set-government", "form-coalition", "set-political-system"].includes(op)) return `${polity}|${op}`;
  return "";
};

// A native linked-role repair can append a disjoint government patch without
// replacing an authored decision. Treat legacy membership aliases as the same
// field and keep election-resolution writes exclusive to the existing op.
const governmentPatchKey = key => ["rulingParties","rulingParty"].includes(key) ? "rulingPartyIds"
  : ["coalitionParties","coalition"].includes(key) ? "coalitionPartyIds" : key;
const linkedGovernmentPatch = (operation, native) => {
  const keys = Object.keys(operation.patch || {});
  return native && operation.op === "set-government" && keys.length > 0
    && !operation.electionResolution && keys.every(key => native.missingOffices.includes(key)
      || (native.needsAlignment && ["rulingPartyIds","coalitionPartyIds","coalitionName"].includes(key)));
};
const disjointLinkedGovernmentPatch = (packed, previous, native) => {
  const args = parseArgs(packed).args;
  if (!args || !linkedGovernmentPatch({...args,op:"set-government"},native)) return false;
  const keys = new Set(Object.keys(args.patch).map(governmentPatchKey));
  return previous.every(entry => {
    const prior = parseArgs(entry).args;
    return prior?.patch && !Object.keys(prior.patch).map(governmentPatchKey).some(key => keys.has(key));
  });
};

const canonicalizePartyTokens = (actor, values) => {
  const out = [];
  for (const token of list(values)) {
    const matches = politicalPartyMatches(actor, token);
    if (matches.length > 1) return {error:"Ambiguous canonical party reference: "+clean(token)};
    const party = matches[0];
    if (!party?.id) return { error: `Unknown canonical party reference: ${clean(token) || "(blank)"}.` };
    if (!out.includes(party.id)) out.push(party.id);
  }
  return { ids: out };
};

const canonicalizeRepairOperation = (world, operation) => {
  const actor = getPoliticalProfile(world, operation.polityKey);
  const op = clean(operation.op);
  const next = clone(operation);
  if (op === "set-government" || op === "form-coalition") {
    const error = validatePoliticalActorOperationShape(next,{allowNativeDerived:false});
    if (error) return {error};
  }

  if (op === "create-party") {
    const normalized = normalizePoliticalParty(next.party);
    if (normalized) next.party = normalized;
    return { operation: next };
  }
  if (op === "create-power-bloc") {
    const normalized = normalizePoliticalPowerBloc(next.bloc || next.powerBloc);
    if (normalized) {
      delete next.powerBloc;
      next.bloc = normalized;
    }
    return { operation: next };
  }
  if (!actor) return { operation: next };

  if (op === "form-coalition") {
    const ruling = canonicalizePartyTokens(actor, next.rulingPartyIds || next.rulingParties || []);
    if (ruling.error) return ruling;
    const coalition = canonicalizePartyTokens(actor, next.coalitionPartyIds || next.coalitionParties || []);
    if (coalition.error) return coalition;
    delete next.rulingParties;
    delete next.coalitionParties;
    next.rulingPartyIds = ruling.ids;
    next.coalitionPartyIds = coalition.ids.filter((id) => !ruling.ids.includes(id));
  } else if (["leave-coalition", "update-party", "dissolve-party", "set-party-support", "set-party-influence", "set-party-leader"].includes(op)) {
    const token = next.partyId || next.party;
    const matches = politicalPartyMatches(actor, token);
    if (matches.length > 1) return {error:"Ambiguous canonical party reference: "+clean(token)};
    const party = matches[0];
    if (!party?.id) return { error: `Unknown canonical party reference: ${clean(token) || "(blank)"}.` };
    next.partyId = party.id;
    delete next.party;
  } else if (["update-power-bloc", "set-power-bloc-influence"].includes(op)) {
    const token = next.blocId || next.powerBlocId || next.bloc || next.powerBloc;
    const matches = politicalPowerBlocMatches(actor, token);
    if (matches.length > 1) return {error:"Ambiguous canonical power-bloc reference: "+clean(token)};
    const bloc = matches[0];
    if (!bloc?.id) return { error: `Unknown canonical power-bloc reference: ${clean(token) || "(blank)"}.` };
    next.blocId = bloc.id;
    delete next.powerBlocId;
    delete next.bloc;
    delete next.powerBloc;
  } else if (op === "set-government" && next.patch && typeof next.patch === "object" && !Array.isArray(next.patch)) {
    const patch = { ...next.patch };
    if (typeof patch.coalition === "string") {
      if (!clean(patch.coalitionName)) patch.coalitionName = patch.coalition;
      delete patch.coalition;
    }
    const hasRuling = ["rulingPartyIds","rulingParties","rulingParty"].some(key=>Object.hasOwn(patch,key));
    const hasCoalition = ["coalitionPartyIds","coalitionParties","coalition"].some(key=>Object.hasOwn(patch,key));
    if (hasRuling) {
      const ruling = canonicalizePartyTokens(actor, patch.rulingPartyIds || patch.rulingParties || (patch.rulingParty ? [patch.rulingParty] : []));
      if (ruling.error) return ruling;
      patch.rulingPartyIds = ruling.ids;
      delete patch.rulingParties;
      delete patch.rulingParty;
    }
    if (hasCoalition) {
      const coalition = canonicalizePartyTokens(actor, patch.coalitionPartyIds || patch.coalitionParties || patch.coalition || []);
      if (coalition.error) return coalition;
      patch.coalitionPartyIds = coalition.ids;
      delete patch.coalitionParties;
      delete patch.coalition;
    }
    next.patch = patch;
  }
  return { operation: next };
};

const packOperation = (operation) => {
  const { op, polityKey, ...args } = operation;
  return { op: clean(op), polityKey: clean(polityKey), argsJson: JSON.stringify(args) };
};

// Only a structural leadership claim can authorize this transport projection.
const leadershipOnlyRepair = (target, polityLower) => {
  const effects = target.claims.find(row => lower(row.polityKey) === polityLower)?.effects || [];
  return effects.some(effect => ["leadership","head-of-state","head-of-government"].includes(effect))
    && effects.every(effect => ["leadership","head-of-state","head-of-government","party-leadership","linked-office","linked-party","linked-bloc"].includes(effect));
};
const surplusStrategy = args => args && Object.keys(args).length === 1 && args.patch
  && typeof args.patch === "object" && !Array.isArray(args.patch) && Object.keys(args.patch).length > 0
  && Object.entries(args.patch).every(([key,values]) => ["goals","fears","ambitions","domesticPressures"].includes(key)
    && Array.isArray(values) && values.every(value => typeof value === "string" && clean(value)));

const officeKeys = ["headOfState","headOfGovernment"];
const officeValue = (packed, office) => {
  const args = parseArgs(packed).args;
  if (packed?.op === "replace-leader" && args?.office === office) return args.leader;
  if (packed?.op === "set-government" && Object.hasOwn(args?.patch || {},office)) return args.patch[office];
  return undefined;
};
const preservesOfficeholder = (beforeValue, afterValue, {exact = false} = {}) => {
  if (beforeValue === null || afterValue === null) return beforeValue === afterValue;
  const before = normalizeOfficeholder(beforeValue), after = normalizeOfficeholder(afterValue);
  if (!officeholderName(before) || officeholderName(before) !== officeholderName(after)) return false;
  if (exact) return JSON.stringify(before) === JSON.stringify(after);
  return typeof before !== "object" || Object.entries(before).every(([key,value]) =>
    key === "name" || (typeof after === "object" && after[key] === value));
};
// Compare overlapping offices even when the previous operation used another
// operation kind. An authored officeholder must remain exactly as supplied;
// only newly staged repair assignments may gain compatible missing metadata.
const officeOverlapError = (packed, prior, original, world) => {
  const identity = entry => lower(getPoliticalProfileKey(world,entry.polityKey) || entry.polityKey);
  const polity = identity(packed);
  for (const office of officeKeys) {
    const after = officeValue(packed,office);
    if (after === undefined) continue;
    for (const previous of prior) {
      if (identity(previous) !== polity) continue;
      const before = officeValue(previous,office);
      if (before === undefined) continue;
      if (!preservesOfficeholder(before,after,{exact:original.includes(previous)})) {
        return "Leadership repair contradicts an already supplied office assignment.";
      }
    }
  }
  return "";
};
const leadershipOfficeScope = (target, polityLower, operation, native) => {
  const effects = target.claims.find(row => lower(row.polityKey) === polityLower)?.effects || [];
  const allowed = new Set(native?.missingOffices || []);
  if (effects.includes("leadership") || effects.includes("head-of-state")) allowed.add("headOfState");
  if (effects.includes("leadership") || effects.includes("head-of-government")) allowed.add("headOfGovernment");
  if (operation.op === "replace-leader") return allowed.has(operation.office);
  if (operation.op !== "set-government") return true;
  if (operation.electionResolution) return false;
  const keys = Object.keys(operation.patch || {});
  return keys.length > 0 && keys.every(key => allowed.has(key) ||
    (native?.needsAlignment && ["rulingPartyIds","coalitionPartyIds","coalitionName"].includes(key)));
};

const redundantOfficePatch = (args, priorReplacements) => {
  if (!args?.patch || Object.keys(args).length !== 1) return null;
  const offices = ["headOfState","headOfGovernment"].filter(office => Object.hasOwn(args.patch,office));
  if (!offices.length) return null;
  const matches = offices.map(office => priorReplacements.filter(entry => parseArgs(entry).args?.office === office));
  if (!matches.some(rows => rows.length)) return null;
  // Do not turn contradictory or competing leadership decisions into a
  // successful repair. A consistent office restatement may supply metadata.
  for (const [index,office] of offices.entries()) {
    if (!matches[index].length) continue;
    if (matches[index].length !== 1) return {error:"Leadership repair repeats an ambiguous office assignment."};
    if (!preservesOfficeholder(parseArgs(matches[index][0]).args?.leader,args.patch[office])) {
      return {error:"Leadership repair contradicts an already supplied office assignment."};
    }
  }
  const withheld = Object.keys(args.patch).filter(key => !offices.includes(key));
  if (!withheld.length) return null;
  if (!matches.every(rows => rows.length === 1) || !withheld.every(key => ["status","stability"].includes(key))) return null;
  return {withheld,args:{patch:Object.fromEntries(offices.map(office => [office,args.patch[office]]))}};
};

const validateRepairEnvelope = (payload, targets) => {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return "Political claim repair did not return an object.";
  if (!Array.isArray(payload.eventRepairs)) return "Political claim repair is missing eventRepairs[].";
  if (payload.eventRepairs.length > 12) return "Political claim repair returned too many event repairs.";
  const targetMap = targetByNumber(targets);
  const seen = new Set();
  for (const row of payload.eventRepairs) {
    const eventNumber = Number(row?.eventNumber);
    if (!Number.isSafeInteger(eventNumber) || !targetMap.has(eventNumber)) return `Political claim repair references non-target event ${row?.eventNumber ?? "(blank)"}.`;
    if (seen.has(eventNumber)) return `Political claim repair contains duplicate event ${eventNumber}.`;
    seen.add(eventNumber);
    if (!Array.isArray(row?.politicalActorOps)) return `Political claim repair event ${eventNumber} is missing politicalActorOps[].`;
    if (row.politicalActorOps.length > 32) return `Political claim repair event ${eventNumber} returned too many politicalActorOps.`;
  }
  return "";
};

export const applyPoliticalClaimRepairResponse = ({ candidate, world, claimContext, targets, payload, scriptedNativeOutcomes = [] } = {}) => {
  const envelopeError = validateRepairEnvelope(payload, targets || []);
  if (envelopeError) return { applied: false, added: 0, error: envelopeError };

  const targetMap = targetByNumber(targets || []);
  const repairs = new Map(list(payload?.eventRepairs).map((row) => [Number(row.eventNumber), row]));
  const sourceEvents = list(candidate?.events);
  const stagedEvents = sourceEvents.map((event) => ({
    ...event,
    impacts: {
      ...(event?.impacts && typeof event.impacts === "object" && !Array.isArray(event.impacts) ? event.impacts : {}),
      politicalActorOps: [...list(event?.impacts?.politicalActorOps)],
    },
  }));
  const electionRepair = stageElectionRepairs(stagedEvents, targets || [], payload);
  if (electionRepair.error) return {applied:false,added:0,error:electionRepair.error};
  const stagedCandidate = { ...candidate, events: stagedEvents };
  // Every claim an event is checked against (the answer's, and a scripted
  // beat's authored ones) is bound to it by an enumerable symbol, which the
  // staged shallow clones carry: the final all-event validation sees each
  // clone's claims as its source event's.
  const stagedClaimContext = claimContext;

  let scratch = clone(world || {});
  scratch.politicalActors = normalizePoliticalActors(scratch.politicalActors);
  let added = 0;

  for (let index = 0; index < stagedEvents.length; index += 1) {
    const event = stagedEvents[index];
    // Preserve the pre-event state so a newly supplied primary replacement
    // can expose exact linked-role obligations in the same repair.
    const beforeEvent = repairs.has(index + 1) ? clone(scratch) : null;
    try { scratch = previewPoliticalRenames(scratch, event); }
    catch (error) { return { applied: false, added: 0, error: error?.message || "Political identity re-key refused." }; }

    // Re-apply every already-accepted operation so references in a later event are
    // resolved against the same Political World state the real turn will have.
    const existing = [...list(event?.impacts?.politicalActorOps)];
    for (const packed of existing) {
      const parsed = parseArgs(packed);
      if (parsed.error) return { applied: false, added: 0, error: `Existing event ${index + 1} Political Actor operation became unreadable during repair: ${parsed.error}` };
      const operation = { ...parsed.args, op: clean(packed?.op), polityKey: clean(packed?.polityKey) };
      const shapeError = validatePoliticalActorOperationShape(operation, { allowNativeDerived: false });
      if (shapeError) return { applied: false, added: 0, error: `Existing event ${index + 1} Political Actor operation is invalid during repair: ${shapeError}` };
      const outcome = applyPoliticalActorOperation(scratch, operation, { strictElectionTransitions: true, eventDate: event?.date });
      if (!outcome?.applied) return { applied: false, added: 0, error: `Existing event ${index + 1} Political Actor operation was refused during repair: ${clean(outcome?.error) || "native validation refused it"}` };
    }

    const target = targetMap.get(index + 1);
    const row = repairs.get(index + 1);
    if (!target || !row) continue;

    const existingConflictKeys = new Map(existing
      .map((packed) => [structuralConflictKey(packed), packed])
      .filter(([key]) => key));

    for (const [operationIndex, packed] of list(row.politicalActorOps).entries()) {
      const polityKey = clean(packed?.polityKey);
      const polityLower = lower(polityKey);
      const allowedOps = new Set(target.allowedOpsByPolity?.[polityLower] || []);
      const op = clean(packed?.op);
      const native = leadershipContinuityIssue(event, beforeEvent)?.repairRows?.find(row => lower(row.polityKey) === polityLower);
      if (!target.allowedPolities.some((value) => lower(value) === polityLower)) {
        return { applied: false, added: 0, error: `Repair event ${index + 1} tried to mutate ${polityKey || "(blank)"}, which is outside that event's Political World claim.` };
      }
      const leadershipOnly = leadershipOnlyRepair(target,polityLower);
      const priorReplacements = event.impacts.politicalActorOps.slice(existing.length)
        .filter(entry => entry.op === "replace-leader" && lower(entry.polityKey) === polityLower);
      if (!allowedOps.has(op) && !native?.effects.some(effect => EFFECT_ALLOWED_OPS[effect]?.includes(op))) {
        const refusal = { applied: false, added: 0, error: `Repair event ${index + 1} tried ${op || "(blank op)"} for ${polityKey}; that operation is outside the event's declared Political World effects.` };
        // The strict transaction still refuses this operation. Only the wire
        // adapter may withhold a well-formed unsolicited strategy suggestion,
        // after a leadership disposition has passed the staged native checks.
        const args = parseArgs(packed).args;
        if (op === "set-strategy" && leadershipOnly && priorReplacements.length && !native
          && getPoliticalProfile(scratch,polityKey) && surplusStrategy(args)
          && !validatePoliticalActorOperationShape({...args,op,polityKey},{allowNativeDerived:false})
          && row.politicalActorOps.filter(entry => entry?.op === op && lower(entry.polityKey) === polityLower).length === 1) {
          refusal.wireProjection = {eventNumber:index+1,operationIndex,polityKey,withheld:[op],packed:null};
        }
        return refusal;
      }
      if (existing.some((entry) => samePackedOperation(entry, packed))) continue;

      const conflictKey = structuralConflictKey(packed);
      const prior = conflictKey ? existingConflictKeys.get(conflictKey) : null;
      const disjoint = op === "set-government" && prior && disjointLinkedGovernmentPatch(packed,
        list(event.impacts.politicalActorOps).filter(entry => structuralConflictKey(entry) === conflictKey), native);
      if (prior && !samePackedOperation(prior, packed) && !disjoint) {
        return { applied: false, added: 0, error: `Repair event ${index + 1} tried to overwrite an already-valid ${op} decision for ${polityKey}.` };
      }

      const parsed = parseArgs(packed);
      if (parsed.error) return { applied: false, added: 0, error: `Repair event ${index + 1} ${op}: ${parsed.error}` };
      const completedArgs = parseArgs(completeGeneratedElectionReason(packed)).args || parsed.args;
      const rawOperation = { ...completedArgs, op, polityKey };
      if (op === "set-government" && leadershipOnly && priorReplacements.length
          && !validatePoliticalActorOperationShape(rawOperation,{allowNativeDerived:false})) {
        const projection = redundantOfficePatch(completedArgs,priorReplacements);
        if (projection?.error) return {applied:false,added:0,error:projection.error};
        if (projection?.withheld.length) return {applied:false,added:0,
          error:"Leadership repair restated office assignments with unrelated government fields.",
          wireProjection:{eventNumber:index+1,operationIndex,polityKey,withheld:projection.withheld,
            packed:{...packed,argsJson:JSON.stringify(projection.args)}}};
      }
      const canonicalized = canonicalizeRepairOperation(scratch, rawOperation);
      if (canonicalized.error) return { applied: false, added: 0, error: `Repair event ${index + 1} ${op}: ${canonicalized.error}` };
      const operation = canonicalized.operation;
      const ordinary = target.claims.find(row => lower(row.polityKey) === polityLower)?.effects
        .filter(effect => !["linked-office", "linked-party", "linked-bloc", "governing-alignment"].includes(effect))
        .some(effect => EFFECT_ALLOWED_OPS[effect]?.includes(op));
      const officeError = officeOverlapError(packOperation(operation),event.impacts.politicalActorOps,existing,scratch);
      if (officeError) {
        const refusal = {applied:false,added:0,error:officeError};
        // A correction must not alter an already-authored assignment, even
        // by supplying a new title. A pure compatible restatement may be
        // withheld as a whole; the original operations remain authoritative.
        const fields = Object.keys(operation.patch || {});
        if (leadershipOnly && op === "set-government" &&
            Object.keys(completedArgs).length === 1 && fields.length &&
            !validatePoliticalActorOperationShape(operation,{allowNativeDerived:false}) &&
            fields.every(office => officeKeys.includes(office) &&
              existing.some(entry => lower(entry.polityKey) === polityLower &&
                officeValue(entry,office) !== undefined) &&
              event.impacts.politicalActorOps.filter(entry =>
                lower(entry.polityKey) === polityLower && officeValue(entry,office) !== undefined
              ).every(entry=>preservesOfficeholder(officeValue(entry,office),operation.patch[office])))) {
          refusal.wireProjection = {eventNumber:index+1,operationIndex,polityKey,withheld:fields,packed:null};
        }
        return refusal;
      }
      if (leadershipOnly && !leadershipOfficeScope(target,polityLower,operation,native)) {
        return {applied:false,added:0,error:"Leadership repair attempted government fields or offices outside its declared authority."};
      }
      if (!ordinary) {
        if (!native) return {applied:false, added:0, error:"Native linked-role repair attempted an unrelated political mutation."};
        const partyAllowed = op === "set-party-leader"
          ? native.missingParties.includes(operation.partyId)
          : op === "update-party" && native.missingParties.includes(operation.partyId)
            && Object.keys(operation.patch || {}).every(key => key === "leader");
        const blocAllowed = op === "update-power-bloc" && native.missingBlocs.includes(operation.blocId)
          && Object.keys(operation.patch || {}).every(key => key === "leader");
        const officeAllowed = op === "replace-leader" && native.missingOffices.includes(operation.office);
        const alignmentAllowed = op === "form-coalition" && native.needsAlignment;
        const governmentAllowed = linkedGovernmentPatch(operation, native);
        if (!(partyAllowed || blocAllowed || officeAllowed || alignmentAllowed || governmentAllowed)) {
          const refusal = {applied:false, added:0, error:"Native linked-role repair attempted an unrelated political mutation."};
          // The strict transaction still refuses every unrelated field. Expose
          // only an exact native scope projection when the wire response also
          // contains the requested leader disposition for the correct entity.
          const exactLeaderTarget = (op === "update-party" && native.missingParties.includes(operation.partyId))
            || (op === "update-power-bloc" && native.missingBlocs.includes(operation.blocId));
          const withheld = Object.keys(operation.patch || {}).filter(key => key !== "leader");
          if (exactLeaderTarget && Object.hasOwn(operation.patch || {}, "leader") && withheld.length) {
            refusal.wireProjection = {eventNumber:index + 1, operationIndex, polityKey, withheld,
              packed:{...packed,argsJson:JSON.stringify({...parsed.args,patch:{leader:parsed.args.patch.leader}})}};
          }
          return refusal;
        }
      }
      const effects = target.claims.find(row=>lower(row.polityKey)===polityLower)?.effects || [];
      const broad = effects.some(effect=>!["election-schedule","party-policy","linked-office","linked-party","linked-bloc","governing-alignment"].includes(effect) && EFFECT_ALLOWED_OPS[effect]?.includes(op));
      // Operation-derived "parties" establishes a completeness obligation,
      // not blanket authority to revise other parties during a policy repair.
      const explicitEffects=declaredPoliticalClaimRows(claimContext,event).find(row=>lower(row.polityKey)===polityLower)?.effects||[];
      const explicitPolicyOnly=explicitEffects.includes("party-policy")&&
        !explicitEffects.some(effect=>["parties","election"].includes(effect));
      const scopedPolicy=explicitPolicyOnly&&["update-party","update-power-bloc"].includes(op);
      if(scopedPolicy){
        const actor=getPoliticalProfile(scratch,polityKey);
        const party=op==="update-party";
        const entities=[...list(actor?.parties).map(p=>({...p,id:"party:"+p.id})),
          ...list(actor?.powerBlocs).map(b=>({...b,id:"bloc:"+b.id}))];
        if(!sourceNamesEntity(event,entities,(party?"party:":"bloc:")+(party?operation.partyId:operation.blocId)))
          return {applied:false,added:0,error:"Policy claim repair does not identify the uniquely named party or power bloc in the fixed event."};
      }
      if (ordinary && (!broad||scopedPolicy) && (effects.includes("election-schedule") && op==="set-government" || effects.includes("party-policy") && ["update-party","update-power-bloc"].includes(op))) {
        const scope={reviewRows:[{polityKey,allowSchedule:effects.includes("election-schedule"),allowPolicy:effects.includes("party-policy")}]};
        if (!allowsPoliticalContinuityOperation(scope,operation,event.impacts.politicalActorOps,scratch)) return {applied:false,added:0,error:"Schedule/policy claim repair attempted an unrelated or conflicting write."};
      }
      if(op==="set-strategy" && effects.includes("strategy") &&
         !effects.some(effect=>effect!=="strategy"&&EFFECT_ALLOWED_OPS[effect]?.includes(op))){
        const fields=Object.keys(operation.patch||{});
        const written=new Set(event.impacts.politicalActorOps.filter(entry=>entry.op===op&&lower(entry.polityKey)===polityLower)
          .flatMap(entry=>Object.keys(parseArgs(entry).args?.patch||{})));
        if(!fields.length||fields.some(field=>!POLITICAL_STRATEGY_CLAIM_FIELDS.includes(field)||written.has(field))){
          const refusal={applied:false,added:0,error:"Strategy claim repair attempted an unrelated or conflicting write."};
          // The strategy claim owns goals/fears/ambitions, not the actor's
          // domestic-pressure reading. A well-formed mixed proposal can be
          // projected by the existing wire adapter, never by the strict
          // writer. Do not mask conflicts, unknown keys or malformed values.
          const allowed=fields.filter(field=>POLITICAL_STRATEGY_CLAIM_FIELDS.includes(field));
          if(allowed.length&&fields.includes("domesticPressures")&&
            fields.every(field=>!written.has(field)&&(field==="domesticPressures"||allowed.includes(field)))&&
            surplusStrategy(completedArgs)&&
            !validatePoliticalActorOperationShape(rawOperation,{allowNativeDerived:false})){
            refusal.wireProjection={eventNumber:index+1,operationIndex,polityKey,withheld:["domesticPressures"],
              packed:{...packed,argsJson:JSON.stringify({patch:Object.fromEntries(allowed.map(field=>[field,operation.patch[field]]))})}};
          }
          return refusal;
        }
      }
      const shapeError = validatePoliticalActorOperationShape(operation, { allowNativeDerived: false });
      if (shapeError) return { applied: false, added: 0, error: `Repair event ${index + 1} ${op}: ${shapeError}` };
      const outcome = applyPoliticalActorOperation(scratch, operation, { strictElectionTransitions: true, eventDate: event?.date });
      if (!outcome?.applied) {
        return { applied: false, added: 0, error: `Repair event ${index + 1} ${op} was refused: ${clean(outcome?.error) || "native Political Actor validation refused it"}` };
      }
      const canonicalPacked = packOperation(operation);
      event.impacts.politicalActorOps.push(canonicalPacked);
      if (conflictKey) existingConflictKeys.set(conflictKey, canonicalPacked);
      added += 1;
    }
  }

  const remainingError = validatePoliticalImpactCompleteness(stagedCandidate, { world, claimContext: stagedClaimContext });
  if (remainingError) return { applied: false, added: 0, error: `Political claim repair remained incomplete: ${remainingError}` };
  if (added + electionRepair.corrected <= 0) return { applied: false, added: 0, error: "Political claim repair returned no new canonical operations." };

  // A repair may satisfy its claims while overwriting an authored reading via
  // a different operation kind. Verify the whole staged event sequence before
  // publishing any repaired operations.
  if (scriptedNativeOutcomes.length) {
    try { advancePoliticalActorPreview(world, stagedEvents, {scriptedNativeOutcomes}); }
    catch (error) { return {applied: false, added: 0, error: error.message}; }
  }

  // Commit only after the whole repair transaction passes native validation.
  for (let index = 0; index < sourceEvents.length; index += 1) {
    const source = sourceEvents[index];
    const staged = stagedEvents[index];
    if (!source || !staged) continue;
    const before = list(source?.impacts?.politicalActorOps);
    const after = list(staged?.impacts?.politicalActorOps);
    if (after.length === before.length && after.every((packed,index) => samePackedOperation(packed,before[index]))) continue;
    source.impacts = {
      ...(source.impacts && typeof source.impacts === "object" && !Array.isArray(source.impacts) ? source.impacts : {}),
      politicalActorOps: after,
    };
  }

  return { applied: true, added, correctedElections: electionRepair.corrected, error: "", summary: clean(payload?.summary) };
};

// Decode the repair wire response, never an original timeline operation.
// A leadership reply can contain a valid disposition mixed with surplus
// description, government or strategy suggestions. The strict transaction
// refuses the excess and identifies only a bounded projection. Re-run every
// native guard from the original world; no partial candidate is committed.
// Wrong entities, conflicting assignments, incomplete claims and other
// refusals are not eligible for recovery.
export const applyPoliticalClaimRepairWireResponse = options => {
  let payload = decodePoliticalClaimRepairEnvelope(options.payload) ?? options.payload;
  const projectedFields = [];
  for (let attempt = 0; attempt <= 12; attempt++) {
    const outcome = applyPoliticalClaimRepairResponse({...options,payload});
    if (outcome.applied) return {...outcome,projectedFields,
      ...(projectedFields.length ? {summary:"Canonical repair passed after surplus content was withheld."} : {})};
    const projection = outcome.wireProjection;
    if (!projection || attempt === 12) return outcome;
    payload = clone(payload);
    const row = list(payload.eventRepairs).find(row => Number(row.eventNumber) === projection.eventNumber);
    if (!row?.politicalActorOps?.[projection.operationIndex]) return outcome;
    if (projection.packed === null) row.politicalActorOps.splice(projection.operationIndex,1);
    else row.politicalActorOps[projection.operationIndex] = projection.packed;
    projectedFields.push({eventNumber:projection.eventNumber,polityKey:projection.polityKey,fields:projection.withheld});
  }
};

// A political reconciliation substitutes for a corrective jump request;
// it is not an extra background task or a new permitted budget category.
export const createPoliticalClaimCorrection = () => {
  let attempted = false;
  return {
    get attempted() { return attempted; },
    async run({ request, budget, execute }) {
      if (attempted) return { attempted: false, applied: false, added: 0, error: "Political World correction was already attempted for this segment." };
      if (!request?.targets?.length) return { attempted: false, applied: false, added: 0, error: "No structured Political World claim targets were available for repair." };
      if (budget && !budget.take("jumpRetry")) return { attempted: false, applied: false, added: 0, error: "The time skip has no corrective request available for Political World repair." };
      attempted = true;
      return execute(request);
    },
  };
};

export const shouldPreventDeterministicFallback = (error) => Boolean(
  error && error.preventDeterministicFallback === true && ["political-world","timeline-transaction"].includes(error.canonicalIntegrity),
);

export const politicalClaimRepairHoldError = (message, { cause = null, correctionExhausted = false } = {}) => {
  const detail = clean(message) || "Political World could not be reconciled with the generated political event.";
  const error = new Error(`Political World canonical repair could not complete, so this turn was held instead of advancing on a canned fallback: ${detail}`);
  error.preventDeterministicFallback = true;
  error.canonicalIntegrity = "political-world";
  if (correctionExhausted) error.correctionExhausted = true;
  if (cause) error.cause = cause;
  return error;
};
