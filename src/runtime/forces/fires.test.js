// Run: node --test src/runtime/forces/fires.test.js
// "ships attacking land should show visual paths" (the owner, 2026-12-07): ships shell the shore, the coast fires back,
// and every shot is a path from where it was fired to its target, on its day.
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeUnitTypes } from "../unitTypes.js";
import { setTypes } from "../unitTypeSets.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", I: "Isla" };
// Aland in the west, Isla across a sea of eight squares.
const strait = () => ["AA~~~~~~~~II", "AA~~~~~~~~II", "AA~~~~~~~~II"];
const hit = (hits, power, reach = 0) => ({ hits, power, reach });
const types = normalizeUnitTypes([
  { name: "Battleship", base: "naval", role: "capital", pace: 500, share: 1, toughness: 1.4, weapons: [hit("ships", 1.6, 150), hit("troops", 1, 90), hit("bases", 1, 90)], sees: { ships: 300 } },
  { name: "Coastal battery", base: "garrison", ground: 0, weapons: [hit("ships", 1.5, 100)] },
]);
const id = (name) => types.find((type) => type.name === name).id;
const input = { arms: false, unitTypes: types, players: ["Aland", "Isla"] };

test("a fleet sent to bombard a place lies off the coast nearest it and shells the enemy's troops there, drawn as a path on each day", () => {
  const shelling = (bombard) => {
    const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
    const target = world.stand("Isla", 1, 10);
    const ship = world.fleet("Aland", 1, 8, { unitType: id("Battleship"), kind: "capital", port: world.place(1, 2) });
    if (bombard) world.forces.fleets.find((entry) => entry.id === ship.id).order = { kind: "bombard", to: world.place(1, 10), by: "player", state: "standing" };
    const result = world.run(6, input);
    return { lost: 100 - (result.at(target.id)?.strength ?? 0), paths: result.forces.paths };
  };
  const quiet = shelling(false);
  const shelled = shelling(true);
  assert.ok(shelled.lost > quiet.lost, `shelled it lost ${shelled.lost}, left alone ${quiet.lost}`);
  const bombardments = shelled.paths.filter((path) => path.k === "bombard");
  assert.ok(bombardments.length >= 2, "a path a day it fired");
  assert.equal(bombardments[0].o, "Aland");
  assert.equal(bombardments[0].v, "Isla");
  assert.ok(bombardments.some((path) => path.r === "hit"));
});

test("the coast fires back: a battery of a shore type fires on the ships its side has found within its guns' reach, and on nothing beyond", () => {
  const exchange = (col) => {
    const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
    world.stand("Isla", 1, 10, { unitType: id("Coastal battery"), kind: "garrison" });
    const ship = world.fleet("Aland", 1, col, { unitType: id("Battleship"), kind: "capital", port: world.place(1, 2) });
    const result = world.run(3, input);
    return { strength: result.fleet(ship.id)?.strength ?? 0, coast: result.forces.paths.filter((path) => path.k === "coast") };
  };
  const close = exchange(9);
  const far = exchange(5);
  assert.ok(close.strength < 100 && close.coast.length > 0, "within the battery's reach the ship was hit");
  assert.equal(close.coast[0].v, "Aland");
  assert.equal(far.strength, 100, "beyond it, nothing");
});

test("a sail-age blockade with no aircraft: ships of the line close a coast, the shore batteries answer, nothing flies", () => {
  const sail = setTypes("sail-and-shot");
  const line = sail.find((type) => type.role === "capital");
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")], date: "1805-10-21" });
  world.stand("Isla", 1, 10);
  for (const row of [0, 1, 2]) {
    const fleet = world.fleet("Aland", row, 6, { unitType: line.id, kind: "capital", port: world.place(row, 2) });
    world.forces.fleets.find((entry) => entry.id === fleet.id).order = { kind: "blockade", against: "Isla", by: "player", state: "standing" };
  }
  const result = world.run(20, { arms: false, unitTypes: sail, players: ["Aland", "Isla"], navies: true, air: true });
  assert.equal(result.seas.blockades[0]?.country, "Isla", "Isla is blockaded");
  assert.ok(result.seas.blockades[0].pressure > 0.2);
  assert.equal(result.forces.wings.length, 0, "an age of sail has no aircraft: nobody has a wing");
  assert.ok(result.forces.paths.every((path) => path.k === "coast" || path.k === "bombard"), "only ships and the shore fire");
});

test("a missile-age carrier group against a coast with shore missiles and surface-to-air missiles: the shore's missiles reach the fleet, the SAMs the aircraft", () => {
  const missile = setTypes("missile-age");
  const of = (name) => missile.find((type) => type.name === name);
  const world = worldOf({ layout: ["AA~~~~~~~~~~IIII", "AA~~~~~~~~~~IIII", "AA~~~~~~~~~~IIII"], legend, step: 1, wars: [war("Aland", "Isla")] });
  const target = world.stand("Isla", 1, 13);
  world.stand("Isla", 1, 12, { unitType: of("Shore missile battery").id, kind: "garrison" });
  world.stand("Isla", 1, 13, { unitType: of("Surface-to-air missiles").id, kind: "garrison" });
  const carrier = world.fleet("Aland", 1, 9, { unitType: of("Carrier group").id, kind: "carrier", port: world.place(1, 1) });
  const strike = world.wing("Aland", 1, 0, { unitType: of("Carrier air wing").id, kind: "strike", deck: carrier.id, mission: { kind: "strike", to: world.place(1, 13), by: "player", state: "standing" } });
  const result = world.run(4, { arms: false, unitTypes: missile, players: ["Aland", "Isla"] });
  assert.ok((result.fleet(carrier.id)?.strength ?? 0) < 100, "the shore's missiles hit the carrier group they found");
  assert.ok(result.forces.paths.some((path) => path.k === "coast" && path.o === "Isla"));
  assert.ok(result.forces.paths.some((path) => path.k === "strike" && path.by === strike.id), "the carrier's air wing flew its strike from the deck");
  const wing = result.forces.wings.find((entry) => entry.id === strike.id);
  assert.ok(!wing || wing.strength < 100, "and the SAMs over the target hurt it");
  assert.ok((result.at(target.id)?.strength ?? 0) < 100, "what got through hit the troops");
});

test("nothing is shelled, nor drawn, at a place no enemy holds: at peace, or of a country it is not at war with, a bombardment is over", () => {
  const shell = (wars) => {
    const world = worldOf({ layout: ["AAA~~", "AAA~~", "III~~"], legend, step: 1, wars });
    const ship = world.fleet("Aland", 2, 3, { unitType: id("Battleship"), kind: "capital" });
    world.forces.fleets.find((entry) => entry.id === ship.id).order = { kind: "bombard", to: world.place(2, 2), by: "player", state: "standing" };
    world.stand("Isla", 2, 2);
    const result = world.run(4, input);
    return { paths: (result.forces.paths ?? []).filter((path) => path.k === "bombard"), order: result.forces.fleets.find((entry) => entry.id === ship.id).order };
  };
  const peace = shell([]);
  assert.deepEqual(peace.paths, [], "nothing drawn into a neighbour at peace");
  assert.equal(peace.order.state, "stopped");
  assert.match(peace.order.reason, /no enemy/);
  const elsewhere = shell([war("Aland", "Borduria")]);
  assert.deepEqual(elsewhere.paths, [], "nor into a country it is not at war with");
  const atWar = shell([war("Aland", "Isla")]);
  assert.ok(atWar.paths.length > 0, "at war it shells");
});
