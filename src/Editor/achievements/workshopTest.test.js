/*! Open Historia — trying an achievement out in the Workshop: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Editor/achievements/workshopTest.test.js
//
// The Workshop's Test runs the game's own engine on the scenario's world: a
// trigger fired by hand moves the achievement, time moved on runs its waits
// out, and the world it reads is never changed.

import test from "node:test";
import assert from "node:assert/strict";

import { normalizeAchievement } from "../../runtime/achievements/definitions.js";
import { and, contains, eq, field, ge, hold, num, on, player, program, read, stop, text, unlock, waitFor } from "../../runtime/achievements/build.js";
import { createWorkshopTest, readTypedField, testCatalog } from "./workshopTest.js";

const world = { regionOwnershipOverrides: { r1: "France", r2: "France", r3: "France", r4: "France", r5: "France", r6: "Spain" } };

const steps = () => normalizeAchievement({
  id: "the-long-peace",
  title: "The long peace",
  program: program(
    on("war_ended", and(eq(field("result"), text("won")), contains(field("losers"), text("Spain"))),
      waitFor("treaty_signed", { filter: eq(field("type"), text("peace_settlement")), within: 30, timeout: [stop()] }),
      hold(ge(read("regionCount", { country: player() }), num(5)), 365, [stop()]),
      unlock()),
  ),
}).def;

test("a multi-step achievement is walked through by hand", () => {
  const before = JSON.stringify(world);
  const run = createWorkshopTest({ def: steps(), world, country: "France", gameDate: "1919-01-01" });
  run.fire("war_ended", { result: "won", losers: ["Spain"] });
  assert.equal(run.snapshot().waiting[0].trigger, "treaty_signed");
  run.fire("treaty_signed", { type: "peace_settlement", parties: ["France", "Spain"] });
  assert.equal(run.snapshot().waiting[0].kind, "hold");
  run.advance(200);
  assert.equal(run.snapshot().unlocked, false);
  run.advance(200);
  assert.equal(run.snapshot().unlocked, true);
  assert.equal(JSON.stringify(world), before, "the scenario's world is never changed");
});

test("a time limit that runs out ends the script", () => {
  const run = createWorkshopTest({ def: steps(), world, country: "France", gameDate: "1919-01-01" });
  run.fire("war_ended", { result: "won", losers: ["Spain"] });
  run.advance(45);
  assert.deepEqual(run.snapshot().waiting, []);
  run.fire("treaty_signed", { type: "peace_settlement" });
  assert.equal(run.snapshot().unlocked, false);
});

test("the map is counted from the world's own owners when no catalog could be read", () => {
  assert.equal(testCatalog([], world).length, 6);
  assert.deepEqual(testCatalog([{ id: "x", name: "X", country: "Y" }], world), [{ id: "x", name: "X", country: "Y" }]);
});

test("typed details are read as the trigger gives them", () => {
  assert.equal(readTypedField("number", "12"), 12);
  assert.equal(readTypedField("number", "twelve"), 0);
  assert.equal(readTypedField("bool", "true"), true);
  assert.deepEqual(readTypedField("list", "France, Spain,, "), ["France", "Spain"]);
  assert.equal(readTypedField("text", "won"), "won");
});
