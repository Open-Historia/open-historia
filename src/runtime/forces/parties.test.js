/*! Open Historia — forces: who fights whom, and the incursions an order makes: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/forces/parties.test.js
//
// "when I told my troops to take ontario it got called off because im not at war with them" and "annexing a region
// or taking territory shouldnt by default start war, that should be something the ai is asked if they declare war
// because of it" (the owner, 2026-11-26). An order to take or attack what a country at peace holds is carried out,
// as an incursion: no war comes of it on the ground.

import test from "node:test";
import assert from "node:assert/strict";
import { incursionsOf, relationsOf } from "./parties.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria", C: "Cisland", N: "Neutralia" };
// Aland, with Cisland beside it, at war with Borduria; Neutralia, between them, at peace with everybody.
const kitOf = (wars = [war(["Aland", "Cisland"], "Borduria")]) => worldOf({ layout: ["ANBC"], legend, wars });
const meant = (kit, order) => {
  const run = kit.begin();
  return incursionsOf(order, { owner: "Aland", relations: relationsOf({ wars: kit.wars }), atlas: run.atlas, holders: run.holders });
};

test("taking or attacking ground of a country the owner is at peace with is an incursion on it, by name, with the regions named", () => {
  const kit = kitOf();
  assert.deepEqual(meant(kit, { kind: "take", regions: [kit.id(0, 1)] }), [{ name: "Neutralia", regions: ["Neutralia 0-1"] }]);
  assert.deepEqual(meant(kit, { kind: "attack", regions: [kit.id(0, 1)] }), [{ name: "Neutralia", regions: ["Neutralia 0-1"] }]);
  // Each holder once, as the order first names it, whatever else it names.
  assert.deepEqual(meant(kit, { kind: "take", regions: [kit.id(0, 2), kit.id(0, 1), kit.id(0, 1), "nowhere"] }), [{ name: "Neutralia", regions: ["Neutralia 0-1"] }]);
  // The troops of a country at peace, attacked; a place attacked: whoever holds it.
  assert.deepEqual(meant(kit, { kind: "attack", regions: [], target: "Neutralia" }), [{ name: "Neutralia", regions: [] }]);
  assert.deepEqual(meant(kit, { kind: "attack", regions: [], to: kit.place(0, 1) }), [{ name: "Neutralia", regions: ["Neutralia 0-1"] }]);
});

test("an enemy's ground, one's own side's, and an order that only moves make no incursion", () => {
  const kit = kitOf();
  assert.deepEqual(meant(kit, { kind: "take", regions: [kit.id(0, 2)] }), [], "Borduria is at war with Aland already");
  assert.deepEqual(meant(kit, { kind: "take", regions: [kit.id(0, 0), kit.id(0, 3)] }), [], "its own, and its partner's in a war");
  assert.deepEqual(meant(kit, { kind: "move", regions: [], to: kit.place(0, 1) }), [], "going onto it is asked about as leave");
  assert.deepEqual(meant(kit, { kind: "hold", regions: [kit.id(0, 1)] }), []);
  // A ceasefire makes no enemies: taking ground across it is an incursion.
  const truce = kitOf([war("Aland", "Neutralia", { status: "ceasefire" })]);
  assert.deepEqual(meant(truce, { kind: "take", regions: [truce.id(0, 1)] }).map((entry) => entry.name), ["Neutralia"]);
});

test("an incursion makes the two hostile on the ground, and at war with nobody", () => {
  const relations = relationsOf({ wars: [war("Aland", "Borduria")], incursion: (one, other) => one === "aland" && other === "neutralia" });
  assert.equal(relations.hostile("Aland", "Neutralia"), true);
  assert.equal(relations.hostile("Neutralia", "Aland"), true, "the country it is made on defends itself");
  assert.equal(relations.mayEnter("Aland", "Neutralia"), true);
  assert.deepEqual([relations.atWar("Neutralia"), relations.enemiesOf("Aland"), relations.fought.length], [false, ["borduria"], 1], "the wars are the ledger's alone");
  assert.equal(relations.hostile("Borduria", "Neutralia"), false);
});

test("the engine carries the order out, and records the incursion: who, on whom, from when, for what, and what was taken", () => {
  const kit = kitOf([]);
  const troop = kit.stand("Aland", 0, 0, { east: 0.4 });
  const order = kit.order({ owner: "Aland", kind: "take", units: [troop.id], regions: [kit.id(0, 1)] });
  const result = kit.run(60);
  assert.deepEqual([result.order(order.id).state, result.holder(0, 1)], ["done", "Aland"], "not called off for want of a war");
  assert.deepEqual(result.order(order.id).against, ["Neutralia"]);
  assert.deepEqual(result.incursions, [{ by: "Aland", on: "Neutralia", date: "d0", regions: ["Neutralia 0-1"], taken: ["Neutralia 0-1"] }]);
  assert.deepEqual(result.incidents, [], "an incursion is not a trespass");
  // Nothing of it is a war: the run's wars are what it was given.
  assert.deepEqual(result.run.wars, []);
  assert.equal(result.run.relations.atWar("Neutralia"), false);
  // Once done, the two are at peace on the ground again, and what was taken stays taken.
  assert.equal(result.run.relations.hostile("Aland", "Neutralia"), false);
});

test("the country an incursion is made on fights the troops that make it where they meet, as they come onto its ground", () => {
  const kit = kitOf([]);
  const troops = [0, 1].map((index) => kit.stand("Aland", 0, 0, { east: 0.4, north: index * 0.05 }));
  const defender = kit.stand("Neutralia", 0, 1, { mode: "defend" });
  kit.order({ owner: "Aland", kind: "take", units: troops.map((entry) => entry.id), regions: [kit.id(0, 1)] });
  const result = kit.run(20);
  assert.ok(result.battles.some((battle) => battle.sides.some((side) => side.owner === "Neutralia") && battle.sides.some((side) => side.owner === "Aland")), "they fought");
  assert.ok((result.at(defender.id)?.strength ?? 0) < 100 || !result.at(defender.id), "the defender was worn");
});
