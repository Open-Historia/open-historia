/*! Open Historia — forces: who fights whom, and the incursions an order makes: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/forces/parties.test.js
//
// "when I told my troops to take ontario it got called off because im not at war with them" and "annexing a region
// or taking territory shouldnt by default start war, that should be something the ai is asked if they declare war
// because of it" (the owner, 2026-11-26). An order to take or attack what a country at peace holds is carried out,
// as an incursion: no war comes of it on the ground.

import test from "node:test";
import assert from "node:assert/strict";
import { incursionsOf, incursionsWhere, pressingModes, relationsOf } from "./parties.js";
import { modeForOrder } from "./state.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria", C: "Cisland", N: "Neutralia" };
// Aland, with Cisland beside it, at war with Borduria; Neutralia, between them, at peace with everybody.
const kitOf = (wars = [war(["Aland", "Cisland"], "Borduria")], more = {}) => worldOf({ layout: ["ANBC"], legend, wars, ...more });
// (By default, the modes formations at ease are put in by the order: to take is to conquer, to attack is to attack.)
const meant = (kit, order, modes = [modeForOrder(order.kind, "ease")]) => {
  const run = kit.begin();
  return incursionsOf(order, { owner: "Aland", modes, relations: relationsOf({ wars: kit.wars, access: kit.input().access }), atlas: run.atlas, holders: run.holders });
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

test("an enemy's ground, one's own side's, and troops in a peaceful mode make no incursion", () => {
  const kit = kitOf();
  assert.deepEqual(meant(kit, { kind: "take", regions: [kit.id(0, 2)] }), [], "Borduria is at war with Aland already");
  assert.deepEqual(meant(kit, { kind: "take", regions: [kit.id(0, 0), kit.id(0, 3)] }), [], "its own, and its partner's in a war");
  assert.deepEqual(meant(kit, { kind: "move", regions: [], to: kit.place(0, 1) }), [], "at ease, going onto it is asked about as leave");
  for (const mode of ["ease", "station", "defend"]) assert.deepEqual(meant(kit, { kind: "move", regions: [], to: kit.place(0, 1) }, [mode]), [], mode);
  assert.deepEqual(meant(kit, { kind: "hold", regions: [kit.id(0, 1)] }), []);
  // Withdrawing, they are leaving, whatever their mode.
  assert.deepEqual(meant(kit, { kind: "withdraw", regions: [], to: kit.place(0, 1) }, ["conquer"]), []);
  // A ceasefire makes no enemies: taking ground across it is an incursion.
  const truce = kitOf([war("Aland", "Neutralia", { status: "ceasefire" })]);
  assert.deepEqual(meant(truce, { kind: "take", regions: [truce.id(0, 1)] }).map((entry) => entry.name), ["Neutralia"]);
});

test("the rule is the troops' mode, not the order's kind: conquering or attacking onto a country at peace without leave is an incursion", () => {
  // "I sent my troops to invade mexico in conqour mode but no territory was taken ... mexico didnt even react" (the
  // owner, 2026-11-26): an order to move, of formations conquering.
  const kit = kitOf();
  const move = { kind: "move", regions: [], to: kit.place(0, 1) };
  assert.deepEqual(meant(kit, move, ["conquer"]), [{ name: "Neutralia", regions: ["Neutralia 0-1"] }]);
  assert.deepEqual(meant(kit, move, ["ease", "attack"]), [{ name: "Neutralia", regions: ["Neutralia 0-1"] }], "one of them is enough");
  // Each place on the way drawn, and a line or a formation drawn, as much as the place it ends at.
  assert.deepEqual(meant(kit, { kind: "move", regions: [], to: kit.place(0, 0), via: [kit.place(0, 1)] }, ["conquer"]).map((entry) => entry.name), ["Neutralia"]);
  assert.deepEqual(meant(kit, { kind: "move", regions: [], path: [kit.place(0, 0), kit.place(0, 1)] }, ["conquer"]).map((entry) => entry.name), ["Neutralia"]);
  // Leave to be on its ground covers going there in any mode; it never covers being sent to take or attack it.
  const leave = kitOf(undefined, { access: (owner, host) => owner === "Aland" && host === "Neutralia" });
  assert.deepEqual(meant(leave, move, ["conquer"]), []);
  assert.deepEqual(meant(leave, { kind: "take", regions: [leave.id(0, 1)] }).map((entry) => entry.name), ["Neutralia"]);
  assert.deepEqual(meant(leave, { kind: "attack", regions: [], target: "Neutralia" }).map((entry) => entry.name), ["Neutralia"]);
  // And where they stand already.
  const run = kit.begin();
  const reading = { owner: "Aland", relations: relationsOf({ wars: kit.wars }), atlas: run.atlas, holders: run.holders };
  assert.deepEqual(incursionsWhere([kit.place(0, 1), kit.place(0, 0), kit.place(0, 2)], reading), [{ name: "Neutralia", regions: ["Neutralia 0-1"] }]);
  assert.deepEqual([pressingModes(["conquer"]), pressingModes(["attack"]), pressingModes(["ease", "station", "defend"])], [true, true, false]);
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

// A long country at peace beside Aland: far enough in that troops outrun what they carry.
const deepOf = () => worldOf({ layout: ["AANNNNNN"], legend, wars: [] });
const takenBy = (result, owner) => Object.values(result.forces.claims ?? {}).flat().filter((band) => band[0] === owner).length;

test("troops conquering, sent only to move onto a country at peace, take ground as they go: an incursion, recorded", () => {
  const kit = deepOf();
  const troops = [0, 1].map((index) => kit.stand("Aland", 0, 1, { mode: "conquer", north: index * 0.1 }));
  const order = kit.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), to: kit.place(0, 5) });
  const result = kit.run(20);
  assert.ok(takenBy(result, "Aland") > 0, "ground was taken");
  assert.deepEqual(result.order(order.id).against, ["Neutralia"]);
  assert.deepEqual(result.incursions.map((entry) => [entry.by, entry.on, entry.date]), [["Aland", "Neutralia", "d0"]]);
  assert.deepEqual(result.incidents, [], "an incursion is not a trespass");
  assert.equal(result.run.relations.atWar("Neutralia"), false, "no war came of it");
  // Standing on its ground still conquering, with the move done, they go on being an incursion; put at ease, they are not.
  assert.equal(result.run.relations.hostile("Aland", "Neutralia"), true);
  result.run.setMode("Aland", troops.map((troop) => troop.id), "ease");
  result.run.markIncursions();
  assert.equal(result.run.relations.hostile("Aland", "Neutralia"), false);
});

test("troops in a peaceful mode sent onto a country at peace without leave trespass: nothing is taken, and it is no incursion", () => {
  const kit = deepOf();
  const troop = kit.stand("Aland", 0, 1, { mode: "ease" });
  kit.order({ owner: "Aland", kind: "move", units: [troop.id], to: kit.place(0, 5), trespass: true });
  const result = kit.run(20);
  assert.equal(takenBy(result, "Aland"), 0);
  assert.deepEqual(result.incursions, []);
  assert.deepEqual(result.incidents.map((entry) => [entry.owner, entry.on]), [["Aland", "Neutralia"]]);
  // Without the player's word to go in without leave, it does not go at all.
  const kept = deepOf();
  const other = kept.stand("Aland", 0, 1, { mode: "ease" });
  kept.order({ owner: "Aland", kind: "move", units: [other.id], to: kept.place(0, 5) });
  const held = kept.run(10);
  assert.equal(held.run.holders.holder(held.run.atlas.regionAt(held.at(other.id).lng, held.at(other.id).lat)), "Aland");
});

test("an incursion's troops are supplied as troops taking an enemy's ground are, over the ground they took; a trespasser deep in lives on what it carries", () => {
  // "I sent my troops to invade mexico in conqour mode ... it almost seems like nothing happened" (the owner,
  // 2026-11-26): they took nothing there, so nothing of theirs lay behind them for supply to come up over, and they
  // were cut off with nothing left.
  const run = (mode, wars = []) => {
    const kit = worldOf({ layout: ["AANNNNNN"], legend, wars });
    const troops = [0, 1].map((index) => kit.stand("Aland", 0, 1, { mode, north: index * 0.1 }));
    kit.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), to: kit.place(0, 5), trespass: true });
    const result = kit.run(30);
    return troops.map((troop) => result.at(troop.id)).filter(Boolean);
  };
  const conquering = run("conquer");
  assert.equal(conquering.length, 2);
  assert.ok(conquering.every((troop) => troop.stock > 0 && troop.state !== "cut-off"), JSON.stringify(conquering.map((troop) => [troop.stock, troop.state, troop.dry])));
  // As at war: the same ground taken the same way, and supplied the same way.
  const atWar = run("conquer", [war("Aland", "Neutralia")]);
  assert.deepEqual(conquering.map((troop) => troop.stock > 0), atWar.map((troop) => troop.stock > 0));
  const trespassing = run("ease");
  assert.ok(trespassing.every((troop) => troop.stock === 0 && troop.dry > 0), JSON.stringify(trespassing.map((troop) => [troop.stock, troop.state, troop.dry])));
  // Nobody is at hand to give itself up to, at peace: it wastes, and is not made prisoner.
  assert.ok(trespassing.every((troop) => troop.strength > 0));
});
