/*! Open Historia — an event's simple form as a program: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/language/eventPrograms.test.js
//
// Any existing event opens as blocks: the program made from its simple form
// does what the form did — not before its date, only when its conditions
// hold, its chance rolled once, one outcome drawn by its weights (never one
// weighted 0) — and the way back keeps the conditions.

import test from "node:test";
import assert from "node:assert/strict";

import { eventProgramText, eventToProgram, programTriggerOf, simpleTriggerOf } from "./eventPrograms.js";
import { createProgramSession } from "./programSession.js";
import { normalizeScriptedEvents } from "../../../server/gameFeatures.js";

const catalog = [{ id: "a", name: "Alsace", country: "France" }];
const world = () => ({ countryStats: { France: { stability: 50 }, Serbia: { stability: 50 } }, regionOwnershipOverrides: { a: "France" }, polityOverrides: {} });
const docsAt = (date, round, w) => ({ world: w, game: { country: "France", gameDate: date, startDate: "1914-01-01", round }, events: [], chats: [] });

// The event as a program event, run through turns; what happened, by title.
const play = (event, { seed = "s", turns = ["1914-03-01", "1914-08-01", "1915-01-01"] } = {}) => {
  const [normalized] = normalizeScriptedEvents([{ ...event, trigger: programTriggerOf(event.trigger), program: eventToProgram(event) }]);
  assert.ok(normalized.program, "the converted program is kept");
  const session = createProgramSession({ game: { id: seed }, programEvents: [normalized] });
  let current = world();
  session.begin(docsAt("1914-01-01", 1, current), { catalog });
  const happened = [];
  turns.forEach((date, at) => {
    const reading = session.read(docsAt(date, at + 2, current));
    const plan = session.apply(current, reading, { date, round: at + 2, regionCatalog: catalog });
    current = plan.world;
    happened.push(...plan.history.map((entry) => `${date}:${entry.title}`));
  });
  return happened;
};

test("the program of a plain dated event: not before its date, then once", () => {
  const event = { id: "e", date: "1914-06-28", title: "Sarajevo", text: "The archduke is shot.", trigger: { mode: "rules", operator: "all", conditions: [], percent: 100 } };
  assert.ok(eventToProgram(event));
  assert.deepEqual(play(event), ["1914-08-01:Sarajevo"]);
});

test("its conditions are the form's, read by the program: false, it never happens", () => {
  const holds = { id: "e", date: "1914-06-28", title: "Holds", text: "x", trigger: { mode: "rules", operator: "all", conditions: [{ type: "polity_exists", polityId: "Serbia" }], percent: 100 } };
  const fails = { ...holds, title: "Fails", trigger: { mode: "rules", operator: "all", conditions: [{ type: "polity_exists", polityId: "Atlantis" }], percent: 100 } };
  assert.match(eventProgramText(holds), /if rulesHold\(\) \{/);
  assert.deepEqual(play(holds), ["1914-08-01:Holds"]);
  assert.deepEqual(play(fails), []);
});

test("its chance is rolled once, from the game's seed; 0% never happens", () => {
  const event = { id: "e", date: "1914-06-28", title: "Maybe", text: "x", trigger: { mode: "rules", operator: "all", conditions: [], percent: 50 } };
  assert.match(eventProgramText(event), /if chance\(50\) \{/);
  const outcomes = Array.from({ length: 40 }, (_, at) => play(event, { seed: `game-${at}` }).length);
  assert.ok(outcomes.every((count) => count <= 1), "at most once");
  assert.ok(outcomes.some((count) => count === 1) && outcomes.some((count) => count === 0), "sometimes, by the seed");
  assert.deepEqual(play(event, { seed: "game-3" }), play(event, { seed: "game-3" }));
  assert.deepEqual(play({ ...event, trigger: { ...event.trigger, percent: 0 } }), []);
});

test("outcomes drawn by weight: never one weighted 0; none weighted at all, never", () => {
  const event = {
    id: "e", date: "1914-06-28", title: "Crisis", text: "x",
    trigger: { mode: "rules", operator: "all", conditions: [], percent: 100 },
    outcomes: [{ id: "a", title: "War", text: "War.", weight: 3 }, { id: "b", title: "Never", text: "No.", weight: 0 }, { id: "c", title: "Peace", text: "Peace.", weight: 1 }],
  };
  const seen = new Set(Array.from({ length: 30 }, (_, at) => play(event, { seed: `w-${at}` })[0]));
  assert.ok(seen.has("1914-08-01:Crisis: War") && seen.has("1914-08-01:Crisis: Peace"));
  assert.equal([...seen].some((title) => title.includes("Never")), false);
  assert.deepEqual(play({ ...event, outcomes: event.outcomes.map((outcome) => ({ ...outcome, weight: 0 })) }), []);
});

test("the way back to the simple form keeps the conditions", () => {
  const trigger = { mode: "rules", operator: "at_least", requiredCount: 2, conditions: [{ type: "polity_exists", polityId: "A" }, { type: "polity_exists", polityId: "B" }], percent: 40 };
  const program = programTriggerOf(trigger);
  assert.deepEqual(program, { mode: "program", operator: "at_least", requiredCount: 2, conditions: trigger.conditions });
  assert.deepEqual(simpleTriggerOf(program), { mode: "rules", operator: "at_least", requiredCount: 2, conditions: trigger.conditions, percent: 100 });
});
