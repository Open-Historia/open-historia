/*! Open Historia — a scenario's own pre-history, written into the world a game begins on © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The record a scenario keeps of its pre-history (world.prehistory,
// runtime/scenarioPrehistory.js) as a fresh game writes it, with no request:
// its events on the timeline and its Day-one facts in the ledgers. The facts
// are applied as the generation that wrote them answered:
//   - the lifecycle records of a generation made before the answer became
//     semantic facts (warUpdates, relationUpdates, agreementUpdates,
//     puppetUpdates, storylineUpdates) are bound to the record's events and
//     merged by the ledgers' own appliers, as a turn's are;
//   - the semantic facts of a generation made since (canonicalUpdates) are
//     compiled against the world as it stands at the write, as a model's
//     answer is (pregameBootstrapCompiler.js).
//
// One making, for the game (gameplay.js applyScenarioPrehistory, which writes
// it under the game's lock) and for the designer's rehearsal of a scenario's
// war (Editor/rehearsal.js, which fights its first days on it and writes
// nothing). Pure, and runs in bare node.

import { normalizeEvents } from "../../runtime/gameState.js";
import { PUBLICATION_SOURCE } from "../../runtime/publicCommunications.js";
import { applyWarUpdates, bindWarUpdatesToEvents, decodeWarUpdates } from "./nativeWarLedger.js";
import {
  DIPLOMATIC_LEDGER_VERSION,
  applyDiplomaticUpdates,
  bindAgreementUpdatesToEvents,
  bindPuppetUpdatesToEvents,
  bindRelationUpdatesToEvents,
  decodeAgreementUpdates,
  decodePuppetUpdates,
  decodeRelationUpdates,
} from "./nativeDiplomaticDirector.js";
import { applyWorldStorylineUpdates, decodeWorldStorylineUpdates } from "./nativeWorldDirector.js";
import { PREGAME_BOOTSTRAP_CONTRACT_VERSION, compilePregameBootstrapCandidate } from "./pregameBootstrapCompiler.js";

const normalizeString = (value) => String(value ?? "").trim();
const normalizeArray = (value) => (Array.isArray(value) ? value : []);

// An event as a model's answer or a scenario's record gives it, as the game keeps it: null for none.
export const normalizeGeneratedEvent = (entry, index = 0) => {
  const normalized = normalizeEvents([entry])[0];
  if (!normalized) {
    return null;
  }

  // Whether an event invites a reaction, and what came of it, is the Event
  // Editor's to write. The schema has no such field, but not every provider
  // holds a model to its schema.
  const { npcReaction, interactiveTranscript: _interactiveTranscript, ...generated } = normalized;
  delete generated.publicStatement;
  if(generated.source===PUBLICATION_SOURCE)generated.source="ai";
  return {
    ...generated,
    id: normalized.id || `generated-event-${index}`,
  };
};

// Storyline ids ride on the events they establish (event.storylineIds); that
// is how applyWorldStorylineUpdates links a record to canonical history.
export const attachStorylineIdsByIndexes = (events, decodedStorylineUpdates) => {
  const resultEvents = normalizeArray(events).map((event) => ({
    ...(event && typeof event === "object" ? event : {}),
    storylineIds: normalizeArray(event?.storylineIds),
  }));

  for (const update of normalizeArray(decodedStorylineUpdates)) {
    const storylineId = normalizeString(update?.id);
    if (!storylineId) continue;
    for (const eventIndex of normalizeArray(update?.eventIndexes)) {
      if (!Number.isInteger(eventIndex) || eventIndex < 0 || eventIndex >= resultEvents.length) continue;
      resultEvents[eventIndex].storylineIds = [...new Set([
        ...normalizeArray(resultEvents[eventIndex].storylineIds).map(normalizeString).filter(Boolean),
        storylineId,
      ])].slice(0, 6);
    }
  }

  return resultEvents;
};

// The storylines a compilation made, put on the events they cite.
export const attachCompiledPregameStorylines = (events, world) => {
  const eventIds = new Set(normalizeArray(events).map((event) => normalizeString(event?.id)).filter(Boolean));
  const storylineIdsByEvent = new Map();
  for (const storyline of normalizeArray(world?.storylines)) {
    const storylineId = normalizeString(storyline?.id);
    if (!storylineId) continue;
    for (const sourceEventId of normalizeArray(storyline?.sourceEventIds)) {
      const eventId = normalizeString(sourceEventId);
      if (!eventIds.has(eventId)) continue;
      if (!storylineIdsByEvent.has(eventId)) storylineIdsByEvent.set(eventId, new Set());
      storylineIdsByEvent.get(eventId).add(storylineId);
    }
  }
  return normalizeArray(events).map((event) => ({
    ...event,
    storylineIds: [...new Set([
      ...normalizeArray(event?.storylineIds).map(normalizeString).filter(Boolean),
      ...(storylineIdsByEvent.get(normalizeString(event?.id)) || []),
    ])],
  }));
};

// The semantic facts of a scenario's record, compiled against `world`. A
// model's answer that does not compile is refused and asked for again. A record
// cannot be asked again, and what held when it was generated may not hold in
// the game that opens it: a polity renamed since, a start date moved back past
// a fact's own. So a fact the compiler refuses is left out (`leftOut`), and the
// rest are compiled without it. `compilation` is null when none could be;
// `refused` says why when the refusal was no single fact's.
export const compileScenarioPrehistoryFacts = ({ facts, world, eventIdsByRef, startDate }) => {
  let remaining = normalizeArray(facts).filter((fact) => fact && typeof fact === "object" && !Array.isArray(fact));
  const leftOut = [];
  while (remaining.length > 0) {
    // What a fact points at may be gone: an event the designer removed or the
    // start date overtook, a war fact left out on an earlier pass. The fact
    // stands without it.
    const warRefs = new Set(remaining
      .filter((fact) => normalizeString(fact.kind).toLowerCase() === "war")
      .map((fact) => normalizeString(fact.ref)));
    const candidateFacts = remaining.map((fact) => {
      const tidy = { ...fact };
      if (Array.isArray(tidy.sourceEventRefs)) {
        tidy.sourceEventRefs = tidy.sourceEventRefs.filter((ref) => eventIdsByRef.has(normalizeString(ref)));
      }
      if (tidy.distinctFromWarRef !== undefined && !warRefs.has(normalizeString(tidy.distinctFromWarRef))) {
        delete tidy.distinctFromWarRef;
      }
      return tidy;
    });
    let compilation;
    try {
      compilation = compilePregameBootstrapCandidate({
        // (The semantic candidate as gameplay.js buildPregameSemanticCandidate makes one.)
        candidate: { contractVersion: PREGAME_BOOTSTRAP_CONTRACT_VERSION, facts: candidateFacts },
        world,
        eventIdsByRef,
        startDate,
        round: 1,
      });
    } catch (error) {
      compilation = { ok: false, error: normalizeString(error?.message || error) };
    }
    if (compilation.ok) return { compilation, leftOut, refused: "" };

    // The compiler names the fact it refused by its place in the list
    // ("$.facts[3] ..."), or by its ref in the receipt.
    const reason = normalizeString(compilation.error) || "The facts could not be compiled.";
    const place = /^\$\.facts\[(\d+)\]/.exec(reason);
    const refusedRef = normalizeString(
      normalizeArray(compilation.receipt?.facts).find((entry) => entry?.outcome === "rejected")?.ref,
    );
    const index = place
      ? Number(place[1])
      : refusedRef ? remaining.findIndex((fact) => normalizeString(fact.ref) === refusedRef) : -1;
    // Not one fact's doing (the subordinations taken together, a war's own
    // storyline): none of them can be kept.
    if (!(index >= 0 && index < remaining.length)) return { compilation: null, leftOut, refused: reason };
    leftOut.push({ ref: normalizeString(remaining[index].ref), reason });
    remaining = remaining.filter((_, at) => at !== index);
  }
  return { compilation: null, leftOut, refused: "" };
};

// A scenario's pre-history (its record as runtime/scenarioPrehistory.js prehistoryPayload gives it) written into
// `world`, a fresh game's world, as of `startDate`: { events, world, leftOut, refused, counts }. `events` the game's
// timeline of it; `world` the world it begins on, its ledgers written and the record taken out of it; `leftOut` and
// `refused` what of its semantic facts could not be kept (compileScenarioPrehistoryFacts); `counts` how many of each
// were written.
export const scenarioPrehistoryApplied = (payload, { world, startDate }) => {
  // A fact cites an event by the ref its generation gave it. The game's event
  // never carries the ref: its id is what the ledgers keep.
  const eventIdsByRef = new Map();
  const generatedEvents = [];
  normalizeArray(payload?.events).forEach((entry, index) => {
    const { ref, ...stored } = entry && typeof entry === "object" ? entry : {};
    const event = normalizeGeneratedEvent({ ...stored, impacts: undefined, source: "pregame" }, index);
    if (!event) return;
    generatedEvents.push(event);
    const eventRef = normalizeString(ref);
    if (eventRef && !eventIdsByRef.has(eventRef)) eventIdsByRef.set(eventRef, event.id);
  });

  // Round-zero ledgers: bind the Day-1 wars, relations and agreements to the
  // backstory events and merge them into the world the game starts on, and
  // stamp the ledger version on it.
  // Storyline ids are attached to the backstory events first, so every Day-1
  // process starts with real sourceEventIds and a last visible date.
  const storylineUpdates = decodeWorldStorylineUpdates(payload?.storylineUpdates);
  const bootstrapEvents = attachStorylineIdsByIndexes(generatedEvents, storylineUpdates);
  const warUpdates = bindWarUpdatesToEvents(decodeWarUpdates(payload?.warUpdates), bootstrapEvents);
  const relationUpdates = bindRelationUpdatesToEvents(decodeRelationUpdates(payload?.relationUpdates), bootstrapEvents);
  const puppetUpdates = bindPuppetUpdatesToEvents(decodePuppetUpdates(payload?.puppetUpdates), bootstrapEvents);
  const agreementUpdates = bindAgreementUpdatesToEvents(decodeAgreementUpdates(payload?.agreementUpdates), bootstrapEvents);
  const summary = normalizeString(payload?.summary);

  const warMerge = applyWarUpdates({
    world,
    updates: warUpdates,
    events: bootstrapEvents,
    stopDate: startDate,
    round: 1,
  });
  const diplomaticMerge = applyDiplomaticUpdates({
    world: warMerge.world,
    relationUpdates,
    agreementUpdates,
    puppetUpdates,
    events: bootstrapEvents,
    stopDate: startDate,
    round: 1,
    allowUnboundBaseline: true,
  });
  const storylineMerge = applyWorldStorylineUpdates({
    world: diplomaticMerge.world,
    updates: storylineUpdates,
    events: bootstrapEvents,
    stopDate: startDate,
    round: 1,
  });

  // The semantic facts, compiled on top of what the lifecycle records left.
  // A record made by one generation holds one kind or the other.
  const semantic = compileScenarioPrehistoryFacts({
    facts: payload?.canonicalUpdates,
    world: storylineMerge.world,
    eventIdsByRef,
    startDate,
  });
  const compilation = semantic.compilation;
  const hasSemanticBootstrap=Boolean(compilation||payload?.materializedDiplomacy==="semantic");
  const compiledStorylineIds = compilation
    ? [
      ...normalizeArray(compilation.receipt?.facts).filter((entry) => normalizeString(entry?.kind) === "storyline"),
      ...normalizeArray(compilation.receipt?.derived).filter((entry) => normalizeString(entry?.kind) === "war-storyline"),
    ].map((entry) => normalizeString(entry?.canonicalId)).filter(Boolean)
    : [];
  const timelineEvents = compilation
    ? attachCompiledPregameStorylines(bootstrapEvents, compilation.projectedWorld)
    : bootstrapEvents;

  const bootstrapWorld = {
    ...(compilation ? compilation.projectedWorld : storylineMerge.world),
    diplomaticLedgerVersion: Math.max(Number(diplomaticMerge.world.diplomaticLedgerVersion) || 0, DIPLOMATIC_LEDGER_VERSION),
    ...(hasSemanticBootstrap ? { pregameBootstrapContractVersion: PREGAME_BOOTSTRAP_CONTRACT_VERSION } : {}),
  };
  bootstrapWorld.simulationHistory = [
    {
      date: startDate,
      eventIds: timelineEvents.map((event) => event.id),
      fallbackReason: "",
      fromDate: normalizeString(timelineEvents[0]?.date) || startDate,
      mode: "pregame",
      plannedActions: [],
      ...(hasSemanticBootstrap ? { pregameBootstrapContractVersion: PREGAME_BOOTSTRAP_CONTRACT_VERSION } : {}),
      round: 1,
      summary,
      source: "scenario",
      storylineIds: [...new Set([...storylineMerge.appliedIds, ...compiledStorylineIds])],
      toDate: startDate,
    },
  ];
  // The scenario's record has done its work: the events and the ledgers are
  // the game's now, and the world file every panel polls need not carry a
  // second copy of them.
  delete bootstrapWorld.prehistory;
  return {
    events: timelineEvents,
    world: bootstrapWorld,
    leftOut: semantic.leftOut,
    refused: semantic.refused,
    counts: {
      storylines: storylineMerge.appliedIds.length,
      wars: warMerge.appliedIds.length,
      relations: diplomaticMerge.appliedRelationIds.length,
      agreements: diplomaticMerge.appliedAgreementIds.length,
      facts: compilation ? normalizeArray(compilation.receipt?.facts).length : 0,
    },
  };
};
