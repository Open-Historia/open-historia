/*! Open Historia — what programs do to the world: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/language/actions.test.js
//
// Every action goes through the engine's own door for it, and what cannot be
// done is refused with its reason while the rest go on.

import test from "node:test";
import assert from "node:assert/strict";

import { ACTION_OPS, applyProgramActions } from "./actions.js";
import { readModStat, programLogForRound } from "./ledgers.js";
import { EXTRA_STATEMENT_OPS } from "./vocabulary.js";

const sheet = (overrides = {}) => ({
  stability: 60,
  indices: { internalSecurity: 55 },
  economy: { gdp: 1000, publicDebt: 40, unemployment: 5 },
  military: { land: 50 },
  population: { total: 1000000 },
  ...overrides,
});

const baseWorld = () => ({
  countryStats: { France: sheet(), Spain: sheet({ stability: 10 }), Portugal: sheet() },
  regionOwnershipOverrides: { "reg-bav": "France", "reg-cat": "Spain", "reg-gal-a": "Spain", "reg-gal-b": "Spain" },
  wars: [],
  agreements: [],
  relations: [],
  internationalReputation: { France: 50 },
  units: [{ id: "u1", name: "1st Army", type: "infantry", ownerCode: "France", lng: 2.3, lat: 48.8, strength: 100, status: "idle" }],
});

const catalog = [
  { id: "reg-bav", name: "Bavaria", country: "France" },
  { id: "reg-cat", name: "Catalonia", country: "Spain" },
  { id: "reg-gal-a", name: "Galicia", country: "Spain" },
  { id: "reg-gal-b", name: "Galicia", country: "Spain" },
];

const context = { date: "1900-05-01", round: 4, player: "France", regionCatalog: catalog };
const eventSource = { kind: "event", name: "The Crisis", text: "Tension rises.", outcomes: [{ title: "Peace", text: "Peace holds." }] };
const run = (actions, world = baseWorld(), source = eventSource) => applyProgramActions({ world, context, actions: actions.map((entry, at) => ({ key: `k${at}`, source, ...entry })) });

test("every action the language has is carried out here", () => {
  // (A stage's own statements are carried out by the stage, language/stageEngine.js.)
  const actions = Object.keys(EXTRA_STATEMENT_OPS).filter((op) => !["note", "ask"].includes(op) && EXTRA_STATEMENT_OPS[op].kinds?.join() !== "stage");
  assert.deepEqual([...actions].sort(), [...ACTION_OPS].sort());
});

test("figures: a sheet's figure changed or set through the sheet's door, on its own scale", () => {
  const result = run([
    { op: "changeStat", args: { country: "France", stat: "stability", by: -80 } },
    { op: "setStat", args: { country: "Spain", stat: "indices.internalSecurity", to: 140 } },
    { op: "changeStat", args: { country: "france", stat: "economy.gdp", by: 10 } },
    { op: "changeStat", args: { country: "France", stat: "reputation", by: 7 } },
    { op: "changeStat", args: { country: "Atlantis", stat: "stability", by: 3 } },
    { op: "changeStat", args: { country: "France", stat: "nonsense.figure", by: 3 } },
    { op: "changeStat", args: { country: "France", stat: "warWeariness", by: 3 } },
  ]);
  assert.equal(result.world.countryStats.France.stability, 0);
  assert.equal(result.world.countryStats.Spain.indices.internalSecurity, 100);
  assert.equal(result.world.countryStats.France.economy.gdp, 1100);
  assert.equal(result.world.internationalReputation.France, 57);
  assert.deepEqual(result.refused.map((entry) => entry.reason), ["no-country", "unknown-figure", "figure-not-changeable"]);
  assert.equal(result.applied.length, 4);
});

test("the map: a region moves by its name through the event door; a name of several moves them all", () => {
  const result = run([
    { op: "moveRegion", args: { region: "Bavaria", to: "Spain" } },
    { op: "moveRegion", args: { region: "Galicia", to: "Portugal" } },
    { op: "moveRegion", args: { region: "Atlantis", to: "Spain" } },
  ]);
  assert.equal(result.world.regionOwnershipOverrides["reg-bav"], "Spain");
  assert.equal(result.world.regionOwnershipOverrides["reg-gal-a"], "Portugal");
  assert.equal(result.world.regionOwnershipOverrides["reg-gal-b"], "Portugal");
  assert.deepEqual(result.refused.map((entry) => entry.reason), ["no-region"]);
});

test("war: a war started through the war ledger, and ended with who lost", () => {
  const started = run([{ op: "startWar", args: { attacker: "France", defender: "Spain", name: "The Pyrenees War" } }]);
  const [war] = started.world.wars;
  assert.equal(war.status, "active");
  assert.equal(war.title, "The Pyrenees War");
  assert.deepEqual([war.sideA, war.sideB], [["France"], ["Spain"]]);
  // A second start between two already at war is nothing.
  assert.equal(run([{ op: "startWar", args: { attacker: "Spain", defender: "France" } }], started.world).world.wars.length, 1);
  const ended = run([{ op: "endWar", args: { a: "Spain", b: "France", loser: "Spain" } }], started.world);
  assert.equal(ended.world.wars[0].status, "ended");
  assert.deepEqual(ended.world.wars[0].outcome.lost, ["Spain"]);
  assert.deepEqual(run([{ op: "endWar", args: { a: "Spain", b: "Portugal" } }], started.world).refused.map((entry) => entry.reason), ["no-war"]);
});

test("diplomacy: a treaty signed and ended through the agreements' doors; relations moved", () => {
  const signed = run([
    { op: "signTreaty", args: { type: "non aggression", a: "France", b: "Spain" } },
    { op: "changeRelation", args: { a: "France", b: "Spain", by: 25 } },
    { op: "signTreaty", args: { type: "friendship", a: "France", b: "Spain" } },
  ]);
  const [agreement] = signed.world.agreements;
  assert.equal(agreement.type, "non_aggression");
  assert.equal(agreement.status, "active");
  assert.equal(signed.world.relations[0].score, 25);
  assert.deepEqual(signed.refused.map((entry) => entry.reason), ["no-treaty-type"]);
  const ended = run([{ op: "endTreaty", args: { type: "non_aggression", a: "Spain", b: "France" } }], signed.world);
  assert.equal(ended.world.agreements[0].status, "ended");
  assert.deepEqual(run([{ op: "endTreaty", args: { type: "alliance", a: "Spain", b: "France" } }], signed.world).refused.map((entry) => entry.reason), ["no-treaty"]);
});

test("forces: units raised through the event door, beside the country's own", () => {
  const result = run([{ op: "addUnits", args: { country: "France", unitType: "artillery", count: 2 } }, { op: "addUnits", args: { country: "Spain", unitType: "infantry", count: 1 } }]);
  const raised = result.world.units.filter((unit) => unit.id.startsWith("program-"));
  assert.equal(raised.length, 2);
  assert.ok(raised.every((unit) => unit.ownerCode === "France" && unit.type === "artillery"));
  // Spain has no place on the map to raise them yet.
  assert.deepEqual(result.refused.map((entry) => entry.reason), ["no-place"]);
});

test("a country dissolved through its one door, its land to an heir", () => {
  const result = run([{ op: "dissolveCountry", args: { country: "Spain", heir: "Portugal" } }]);
  assert.equal(result.world.polityOverrides.Spain.status, "dissolved");
  assert.equal(result.world.regionOwnershipOverrides["reg-cat"], "Portugal");
});

test("happen, addEvent, tellAi: the history, and the log the next skip is told", () => {
  const result = run([{ op: "happen", args: { outcome: "Peace" } }, { op: "tellAi", args: { text: "Spain is exhausted." } }, { op: "addEvent", args: { title: "Riots", text: "In Madrid." } }]);
  assert.deepEqual(result.history.map((event) => event.title), ["The Crisis: Peace", "Riots"]);
  assert.equal(result.history[0].description, "Peace holds.");
  assert.deepEqual(result.triggers, [{ type: "scripted_event", payload: { event: "The Crisis", outcome: "Peace", byProgram: true } }]);
  assert.deepEqual(programLogForRound(result.world, 4).map((entry) => [entry.kind, entry.title || entry.text]), [["event", "The Crisis: Peace"], ["note", "Spain is exhausted."], ["event", "Riots"]]);
  // A mod has no event of its own to make happen.
  assert.deepEqual(run([{ op: "happen", args: {} }], baseWorld(), { kind: "mod", name: "Faith" }).refused.map((entry) => entry.reason), ["not-an-event"]);
});

test("a mod's own figures, held to their bounds; messages and calls are handed back", () => {
  const source = { kind: "mod", name: "Faith", modId: "faith", modStats: [{ id: "faith", name: "Faith", initial: 50, min: 0, max: 100 }] };
  const result = run([
    { op: "changeModStat", args: { country: "France", stat: "Faith", by: 70 } },
    { op: "setModStat", args: { country: "Spain", stat: "faith", to: -5 } },
    { op: "setModStat", args: { country: "Spain", stat: "Gold", to: 5 } },
    { op: "message", args: { text: "Faith rises." } },
    { op: "notice", args: { title: "Devout", text: "Strong faith." } },
    { op: "callEvent", args: { event: "The Schism" } },
  ], baseWorld(), source);
  assert.equal(readModStat(result.world, "faith", "France", "Faith", source.modStats), 100);
  assert.equal(readModStat(result.world, "faith", "Spain", "Faith", source.modStats), 0);
  assert.equal(readModStat(result.world, "faith", "Portugal", "Faith", source.modStats), 50);
  assert.deepEqual(result.refused.map((entry) => entry.reason), ["unknown-figure"]);
  assert.deepEqual(result.messages.map((entry) => entry.kind), ["toast", "notice"]);
  assert.deepEqual(result.triggers, [{ type: "called", targetEvent: "The Schism", payload: { caller: "Faith" } }]);
});

test("the world handed in is never changed", () => {
  const world = baseWorld();
  const before = JSON.stringify(world);
  run([{ op: "changeStat", args: { country: "France", stat: "stability", by: 5 } }, { op: "moveRegion", args: { region: "Bavaria", to: "Spain" } }, { op: "dissolveCountry", args: { country: "Spain", heir: "France" } }], world);
  assert.equal(JSON.stringify(world), before);
});
