/*! Open Historia — portions (turn-pipeline ordering guard) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Reads gameplay.js as TEXT rather than importing it, and that is deliberate.
//
// applySimulationResult is not exported, and exporting it purely to test it would
// mean building an entire turn's worth of fixtures to assert something that is
// really a statement about ORDER. What matters here cannot be observed from
// outside the function anyway: three steps have to happen in one sequence, and
// every one of them is invisible if they do not.
//
// These are the cheapest possible guards against a refactor quietly undoing work
// that has no other alarm. Each failure message says what breaks, because a test
// that only says "order changed" is worse than no test.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import url from "node:url";

const source = fs.readFileSync(
  path.join(path.dirname(url.fileURLToPath(import.meta.url)), "gameplay.js"),
  "utf8",
);

// The body of applySimulationResult, so a match somewhere else in the file (the
// idle pulse also resolves espionage-ish things) cannot satisfy these by accident.
const applyBody = (() => {
  const start = source.indexOf("const applySimulationResult = async ({");
  assert.notEqual(start, -1, "applySimulationResult has been renamed; this guard needs updating");
  const end = source.indexOf("\nconst ", start + 1);
  return source.slice(start, end === -1 ? undefined : end);
})();

const at = (needle, label) => {
  const index = applyBody.indexOf(needle);
  assert.notEqual(index, -1, `${label} is gone from applySimulationResult; this guard needs updating`);
  return index;
};

// A skip and a clock period share a resolver. Guard both its work and
// the exact point where the skip supplies the mutable event list.
const spyCall = () => {
  const opening = source.indexOf("export const resolveTurnEspionage = (");
  assert.notEqual(opening, -1, "the shared espionage resolver must exist");
  const body = source.slice(opening, source.indexOf("\n};", opening));
  const resolve = body.indexOf('const espionage = isActiveFeatureEnabled("espionage")');
  const operations = body.indexOf("operations: normalizeArray(result.covertOperations)");
  const append = body.indexOf("freshEvents.push(entry);");
  assert.ok(resolve >= 0 && operations > resolve && append > operations, "resolve operations before appending their events");
  assert.ok(body.includes("? resolveEspionage(worldWithImpacts,"), "resolve on the settled world");
  const call = at("= resolveTurnEspionage({", "the shared resolver");
  assert.match(applyBody.slice(call, call + 180), /world: worldWithImpacts, baseGame, nextGame, result, freshEvents, relationUpdates,/);
  return call;
};

test("the board task runs AFTER espionage resolves", () => {
  // Espionage produces events partway through the turn. A board call made before
  // it never sees an exposure, so a covert operation can be rolled up in the story
  // while its entry carries on filling. Nothing else fails if this order flips.
  const espionage = spyCall();
  const board = at("if (projects) {", "the projects/board call");
  assert.ok(
    espionage < board,
    "the Projects board must run after resolveEspionage, or an exposed agent cannot move the board on the turn it happened",
  );
});

test("nextEvents is built AFTER espionage has appended its events", () => {
  // [...priorEvents, ...freshEvents] is a COPY. Taken before the espionage loop
  // it cannot see an exposure, and that copy is what writeEventsState persists —
  // so the events are never written anywhere and the player never sees them.
  const espionageAppend = spyCall();
  const nextEvents = at("let nextEvents = [...priorEvents, ...freshEvents];", "the nextEvents copy");
  assert.ok(
    espionageAppend < nextEvents,
    "nextEvents must be built after the espionage loop, or espionage events are never persisted",
  );
});

test("the board runs BEFORE anything is written", () => {
  // The held-turn UX rests entirely on this: a board failure must mean nothing
  // happened, so the turn can be held and retried without applying twice.
  const board = at("if (projects) {", "the projects/board call");
  const write = at("await writeCanonicalTurnState({", "the atomic canonical state write");
  assert.ok(
    board < write,
    "the board must run before the state write, or a held turn cannot be retried safely",
  );
});

test("covert operations are synced to the board before the board is asked about them", () => {
  // Otherwise the model is shown an entry describing an agent that was caught a
  // moment ago, and asked to reason about it as though it were still in place.
  // (Every service's, each on its own board: runtime/agentBoards.js.)
  const sync = at("syncBoardsWithAgents(", "the covert-operation sync");
  const board = at("if (projects) {", "the projects/board call");
  assert.ok(sync < board, "syncBoardsWithAgents must run before the board task sees the entries");
});

// --- The Board reads every Canonical event ----------------------------------
//
// The timeline cleanup (integrity screen, curator) keeps routine events off the
// timeline; those Hidden events still happened, and the board pass must see them,
// or a standing Operation whose progress is routine never moves on the Board.

test("the curator hands on the events it keeps off the timeline", () => {
  at("curateGeneratedEventsWithHidden(", "the curator call that returns Hidden events");
});

test("the board pass is given the Hidden events, and their ops land before the write", () => {
  const board = at("if (projects) {", "the projects/board call");
  const handedOn = at("hiddenEvents: boardHiddenEvents", "passing the Hidden events to the board pass");
  // The carriers are applied in boardPassApply.js, where a Hidden event's ops
  // go in without stamping activity (boardPassApply.test.js).
  const applied = at("applyBoardCarriers({", "applying the board pass's ops, Hidden events' included");
  const write = at("await writeCanonicalTurnState({", "the atomic canonical state write");
  assert.ok(board < handedOn && handedOn < write, "the board pass must receive the Hidden events before the write");
  assert.ok(applied < write, "a Hidden event's Board ops must be applied before the write, or they are lost");
});

test("a provisional major event the board pass did not back is kept off the timeline before the write", () => {
  const settle = at("if (unbackedIds.has(list[index]?.id)) list.splice(index, 1);", "removing unbacked provisional events");
  const write = at("await writeCanonicalTurnState({", "the atomic canonical state write");
  assert.ok(settle < write, "an unbacked provisional event must leave nextEvents before it is written");
});

test("the Hidden events ride in the turn's result, so a held board Retry sees the same ones", () => {
  // retryPendingProjectsJump re-runs applySimulationResult with the held
  // applyArgs; anything kept outside `result` would be missing on the retry.
  const start = source.indexOf("const finishTimelineJump = async");
  assert.notEqual(start, -1, "finishTimelineJump has been renamed; this guard needs updating");
  const body = source.slice(start, source.indexOf("const applyArgs = {", start));
  assert.match(body, /hiddenEvents: state.hiddenEvents/, "the segments' Hidden events must be carried in result");
  // (Only with a board part to prove them: without one no event is provisional.)
  assert.match(body, /boardProvisionalEventIds: review\.parts\?\.board \? state\.boardProvisionalEventIds : \[\]/, "the provisional event ids must be carried in result");
});

test("the agents' operations are decided once a skip, told to its first part alone, and carried out from the turn's result", () => {
  const planned = source.indexOf("state.covertOperations = isActiveFeatureEnabled(\"espionage\")");
  assert.notEqual(planned, -1, "the skip no longer plans the operations once");
  assert.ok(source.indexOf("if (!Array.isArray(state.covertOperations))") !== -1 && source.indexOf("if (!Array.isArray(state.covertOperations))") < planned, "a held skip's retry would roll its operations again");
  assert.ok(source.includes('covertOperations: segmentIndex === 0 ? covertBrief : ""'), "a skip in several parts would write each operation once a part");
  assert.ok(source.includes('covertOperations: normalizeString(state.generation?.source) === "fallback" ? [] : normalizeArray(state.covertOperations)'), "a canned turn would carry out operations nobody wrote");
  spyCall();
  at("covertOperations: result.covertOperations", "the operations kept in the turn's journal for Intervene");
});
