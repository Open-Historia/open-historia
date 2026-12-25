// Run: node --test src/Game/AI/scenarioPrehistoryApply.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { scenarioPrehistoryApplied } from "./scenarioPrehistoryApply.js";
import { prehistoryPayload } from "../../runtime/scenarioPrehistory.js";
import { normalizeWorldState } from "../../runtime/gameState.js";

const START = "1914-08-01";
const WORLD = normalizeWorldState({
  customRegions: true,
  polityOverrides: { "Austria-Hungary": { name: "Austria-Hungary", status: "active" }, Serbia: { name: "Serbia", status: "active" } },
  regionOwnershipOverrides: { r1: "Austria-Hungary", r2: "Serbia" },
});
const RECORD = {
  summary: "The July Crisis.",
  events: [
    { id: "e1", date: "1914-07-28", title: "Austria-Hungary declares war on Serbia", description: "The war begins." },
    { id: "e2", date: "1914-09-01", title: "After the start", description: "Not history yet." },
  ],
  updates: { warUpdates: [{ id: "war-great", op: "start", actors: ["Austria-Hungary"], opponents: ["Serbia"], eventIds: [], eventIndexes: [0] }] },
};

test("a scenario's pre-history written into a fresh world: its events before the start, its war on the books, the record gone", () => {
  const before = JSON.stringify(WORLD);
  const applied = scenarioPrehistoryApplied(prehistoryPayload({ ...RECORD }, { startDate: START }), { world: { ...WORLD, prehistory: RECORD }, startDate: START });
  assert.deepEqual(applied.events.map((event) => event.title), ["Austria-Hungary declares war on Serbia"]);
  const war = applied.world.wars.find((entry) => entry.id === "war-great");
  assert.ok(war, JSON.stringify(applied.world.wars));
  assert.deepEqual([war.sideA, war.sideB], [["Austria-Hungary"], ["Serbia"]]);
  assert.equal(String(war.status).toLowerCase(), "active");
  assert.equal(applied.counts.wars, 1);
  assert.equal(applied.world.prehistory, undefined);
  assert.equal(applied.world.simulationHistory[0].source, "scenario");
  assert.equal(applied.world.simulationHistory[0].summary, "The July Crisis.");
  assert.equal(JSON.stringify(WORLD), before, "the world it was given is not changed");
});
