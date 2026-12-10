import test from "node:test";
import assert from "node:assert/strict";
import { restorePointIndexEntry } from "../../server/restorePoints.js";
import {
  NO_RESTORE_POINT_NOTE,
  SHARED_ROUND_NOTE,
  heldTurnOutdated,
  mergeActionsAtCommit,
  restorePointProblem,
  restorePointsFor,
  storedActionsForMerge,
  undoableTurns,
} from "./turnCommit.js";

const order = (id, status = "planned", extra = {}) => ({ id, status, kind: "action", text: `Order ${id}`, ...extra });

test("an order queued while the turn ran is kept, after the turn's own", () => {
  const base = [order("a"), order("b")];
  const turn = [order("a", "resolved"), order("b", "planned", { overdue: true })];
  const stored = [order("a"), order("b"), order("new")];
  assert.deepEqual(mergeActionsAtCommit({ base, turn, stored }), [
    order("a", "resolved"),
    order("b", "planned", { overdue: true }),
    order("new"),
  ]);
});

test("an order deleted while the turn ran stays deleted, however the turn settled it", () => {
  const base = [order("a"), order("b")];
  const turn = [order("a", "resolved"), order("b", "planned", { overdue: true })];
  const stored = [order("b")];
  assert.deepEqual(mergeActionsAtCommit({ base, turn, stored }), [order("b", "planned", { overdue: true })]);
});

test("the turn's settlement stands for every order it read", () => {
  const base = [order("a")];
  const turn = [order("a", "resolved")];
  // The stored copy is the pre-turn one; the turn's resolution wins.
  assert.deepEqual(mergeActionsAtCommit({ base, turn, stored: [order("a")] }), [order("a", "resolved")]);
});

test("nothing changed while the turn ran: the turn's list is written as it was", () => {
  const base = [order("a")];
  const turn = [order("a", "resolved")];
  assert.deepEqual(mergeActionsAtCommit({ base, turn, stored: base }), turn);
});

test("a failed re-read writes the turn's list, as before the re-read existed", () => {
  const turn = [order("a", "resolved")];
  assert.equal(mergeActionsAtCommit({ base: [order("a")], turn, stored: null }), turn);
});

test("a stored list the merge cannot match by id is not merged, so no order is written twice", () => {
  const stored = [order("a"), order("new")];
  assert.equal(storedActionsForMerge(stored), stored);
  assert.deepEqual(storedActionsForMerge([]), [], "every order deleted while the turn ran");
  // Saved without an id: normalizeActions would give it a fresh one on every read.
  assert.equal(storedActionsForMerge([order("a"), { kind: "action", text: "Hold the line" }]), null);
  assert.equal(storedActionsForMerge(["Hold the line"]), null);
  // Not a list at all (a failed or garbled read).
  assert.equal(storedActionsForMerge(null), null);
  assert.equal(storedActionsForMerge({}), null);
});

test("a held turn may be retried only on the round it was read on", () => {
  assert.equal(heldTurnOutdated({ round: 6 }, { round: 6 }), false);
  // An Undo while the jump was held took the campaign back a round.
  assert.equal(heldTurnOutdated({ round: 5 }, { round: 6 }), true);
  // A game with no round yet is round 1 either way.
  assert.equal(heldTurnOutdated({}, { round: 1 }), false);
});

// Restore points, newest first; each records the round its turn started on.
const point = (round, extra = {}) => ({ id: `snap-${round}`, round, ...extra });

test("the last turn's restore point is one round behind the game, and may be restored", () => {
  const list = [point(5), point(4), point(3)];
  assert.equal(restorePointProblem(list, { round: 6 }), "");
  assert.equal(restorePointProblem(list, { round: 6, index: 2 }), "");
  assert.equal(undoableTurns(list, { round: 6 }), 3);
});

test("a turn that saved no restore point stops Undo instead of taking two turns back", () => {
  // Round 5's turn landed without one: the newest is round 4's.
  const list = [point(4), point(3)];
  assert.equal(restorePointProblem(list, { round: 6 }), NO_RESTORE_POINT_NOTE);
  assert.equal(undoableTurns(list, { round: 6 }), 0);
  // A gap further back ends the run there.
  assert.equal(undoableTurns([point(5), point(3)], { round: 6 }), 1);
});

test("a restore point left by a turn that never landed is not offered", () => {
  // Saved for round 6's turn, whose commit then failed: the game is still on 6.
  const list = [point(6), point(5), point(4)];
  assert.deepEqual(restorePointsFor(list, { round: 6 }).map((entry) => entry.round), [5, 4]);
  assert.equal(undoableTurns(list, { round: 6 }), 2);
});

test("a restore point from another campaign is refused", () => {
  const list = [point(5, { campaignId: "game-b" })];
  assert.equal(restorePointProblem(list, { round: 6, campaignId: "game-a" }), NO_RESTORE_POINT_NOTE);
  assert.equal(restorePointProblem(list, { round: 6, campaignId: "game-b" }), "");
  // One saved before restore points knew their campaign cannot be checked.
  assert.equal(restorePointProblem([point(5)], { round: 6, campaignId: "game-a" }), "");
});

// "get rid of undoing a round UNLESS there is a failure" (the owner, 2026-11-15, on the host's powers). The host
// could stop sharing and undo the shared rounds alone: the players came back to a world, orders and boards rewound.
test("a shared game's round is not undone alone, in the game or after it stopped being shared", () => {
  const list = [point(5, { shared: true }), point(4)];
  assert.equal(restorePointProblem(list, { round: 6 }), SHARED_ROUND_NOTE);
  assert.equal(undoableTurns(list, { round: 6 }), 0, "Undo is not offered");
  // The rounds played alone after it may be undone, down to the first shared one.
  assert.equal(undoableTurns([point(7), point(6), point(5, { shared: true })], { round: 8 }), 2);
  // The index the Undo button counts by keeps the mark; one with none is as before.
  assert.equal(undoableTurns([point(5, { shared: true })].map(restorePointIndexEntry), { round: 6 }), 0);
  assert.equal("shared" in restorePointIndexEntry(point(5)), false);
});

test("nothing to restore is a problem; a restore point with no round is taken on trust", () => {
  assert.equal(restorePointProblem([], { round: 3 }), NO_RESTORE_POINT_NOTE);
  assert.equal(restorePointProblem([{ id: "old" }], { round: 3 }), "");
  assert.equal(undoableTurns(null, { round: 3 }), 0);
});

test("marked campaign Undo stops at its actor boundary including the lean restore index",()=>{
  const game={country:"France",round:5,gameDate:"1914-09-01",playerControl:{version:1,revision:2,formerCountries:["Spain"]}};
  const points=[point(4,{state:{game:{...game,round:4,gameDate:"1914-08-01"}}}),point(3,{state:{game:{...game,round:3,gameDate:"1914-07-01",playerControl:{...game.playerControl,revision:1}}}})];
  assert.equal(undoableTurns(points,{round:5,game}),1);
  assert.equal(undoableTurns(points.map(restorePointIndexEntry),{round:5,game}),1);
  assert.match(restorePointProblem(points,{round:5,game,index:1}),/before changing countries/);
  assert.equal(undoableTurns([point(4)],{round:5,game}),0);
});
