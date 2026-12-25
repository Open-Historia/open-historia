/*! Open Historia — what the player and his generals have said: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/generalTalks.test.js
//
// A talk is kept with the game, an army's under that army's id, and is
// bounded. In a shared game it is kept on the page and nowhere else.

import test from "node:test";
import assert from "node:assert/strict";

import { TALK_ARMIES_KEPT, TALK_LINES_KEPT, TALK_TEXT_MOST, forgetTalksHere, keepTalk, normalizeTalks, readTalk, talkLine, talkOf, withTalkLines } from "./generalTalks.js";

const said = (who, text, more = {}) => ({ who, text, date: "1941-06-12", ...more });

test("a line is kept as what was said, with the orders given and what could not be", () => {
  assert.deepEqual(talkLine(said("commander", "  Take   the town.\r\n\r\n\r\n\r\nAt once.  ")), { who: "commander", text: "Take the town.\n\nAt once.", date: "1941-06-12" });
  const line = talkLine(said("general", "Yes, sir.", {
    orders: [{ what: "move", count: 3.4, place: "Mid", placeTo: "", regions: ["A", "", 7], target: "", mode: "conquer", units: ["f1"] }, { count: 2 }, "noise"],
    notes: [{ kind: "unknown-place", written: "Atlantis" }, { written: "no kind" }],
  }));
  assert.deepEqual(line.orders, [{ what: "move", count: 3, place: "Mid", placeTo: "", regions: ["A", "7"], target: "", mode: "conquer" }], "an order is kept by the names of things: nothing else of it is");
  assert.deepEqual(line.notes, [{ kind: "unknown-place", written: "Atlantis", reason: "" }]);
  assert.equal(talkLine(said("narrator", "Meanwhile.")), null, "only the two of them speak");
  assert.equal(talkLine(said("general", "   ")), null, "nothing said and nothing done is no line");
  assert.equal(talkLine(said("general", "x".repeat(TALK_TEXT_MOST + 500))).text.length, TALK_TEXT_MOST);
  assert.equal(talkLine(null), null);
});

test("a talk is bounded: so many lines an army, so many armies, and none for an army that is no more", () => {
  let talks = {};
  for (let at = 0; at < TALK_LINES_KEPT + 15; at += 1) talks = withTalkLines(talks, "a1", [said("commander", `line ${at}`)]);
  assert.equal(talkOf(talks, "a1").length, TALK_LINES_KEPT);
  assert.equal(talkOf(talks, "a1").at(-1).text, `line ${TALK_LINES_KEPT + 14}`, "the newest are the ones kept");
  assert.deepEqual(talkOf(talks, "a2"), []);
  talks = withTalkLines(talks, "a2", [said("commander", "hello"), said("general", "sir")]);
  assert.equal(talkOf(talks, "a2").length, 2);
  // The next line written lets go the talk of an army that has been broken up.
  const after = withTalkLines(talks, "a2", [said("commander", "again")], { armies: ["a2", "a9"] });
  assert.deepEqual(Object.keys(after), ["a2"]);
  assert.equal(after.a2.length, 3);
  const many = Object.fromEntries(Array.from({ length: TALK_ARMIES_KEPT + 20 }, (_, at) => [`a${at}`, [said("commander", "x")]]));
  assert.equal(Object.keys(normalizeTalks(many)).length, TALK_ARMIES_KEPT);
  assert.deepEqual(normalizeTalks("nonsense"), {});
  assert.deepEqual(normalizeTalks({ a1: "nonsense", a2: [{ who: "general" }] }), {});
});

test("in a game of one's own a talk is written into the save; in a shared game it stays on the page", async () => {
  forgetTalksHere();
  const lines = [said("commander", "Report."), said("general", "All quiet, sir.")];
  // One's own game: through the world's write queue, with the talk of armies that are no more let go.
  let world = { forces: { armies: [{ id: "a1" }] }, generalTalks: { a7: [said("commander", "old")] }, other: 1 };
  const write = async (mutator) => {
    const next = mutator(world);
    if (next) world = next;
  };
  await keepTalk({ armyId: "a1", lines, write });
  assert.deepEqual(Object.keys(world.generalTalks), ["a1"]);
  assert.equal(world.other, 1, "nothing else of the world is touched");
  assert.deepEqual(readTalk({ world, armyId: "a1" }).map((line) => line.text), ["Report.", "All quiet, sir."]);
  assert.deepEqual(readTalk({ world, shared: true, campaign: "game-1", armyId: "a1" }), [], "a shared game reads none of it");

  // A shared game: the world is the host's and everybody's, so nothing is written to it.
  let written = 0;
  await keepTalk({ shared: true, campaign: "game-1", armyId: "a1", lines, write: async () => { written += 1; } });
  assert.equal(written, 0);
  assert.deepEqual(readTalk({ shared: true, campaign: "game-1", armyId: "a1" }).map((line) => line.who), ["commander", "general"]);
  assert.deepEqual(readTalk({ shared: true, campaign: "game-2", armyId: "a1" }), [], "another game's talk is another's");
  forgetTalksHere();
  assert.deepEqual(readTalk({ shared: true, campaign: "game-1", armyId: "a1" }), []);
});
