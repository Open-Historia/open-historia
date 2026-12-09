// Run: node --test src/runtime/forces/arms.test.js
// "dont do the 'eras' thing ... that stuff should be left to the scenario designer" (the owner, 2026-12-07): what a
// ship or an aircraft can do is its scenario's unit type's, and an old save fights exactly as it did once the figures
// it was fighting with are written into it as types.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { armsReader, navyOf, weaponOn } from "./arms.js";
import { withFleetTypes } from "./begin.js";
import { fleetRecord } from "./fleets.js";
import { carryOutStoryOrder } from "./storyOrders.js";
import { war, worldOf } from "./testKit.js";
import { describeUnitType, normalizeUnitTypes, UNIT_TYPES_MOST } from "../unitTypes.js";
import { CARRIED_OVER, PLAIN_SHIPPING, UNIT_TYPE_SETS, armsOf, carriedOverSet, setTypes, withArmsCarried, withSet } from "../unitTypeSets.js";

test("a type says what a ship or an aircraft is: its role, pace, range, weapons, what it finds, how it is found, what it carries", () => {
  const [raptor, galley, battery, plain] = normalizeUnitTypes([
    { name: "F-22", base: "air", role: "fighter", range: 1400, weapons: [{ hits: "aircraft", power: 2, reach: 150 }, { hits: "troops", power: 1 }, { hits: "ships", power: 0.5 }, { hits: "bases", power: 9 }], sees: { aircraft: 400, whales: 9 }, seen: "low", basing: "airfield", days: 400, pace: 900 },
    { name: "Galley", base: "naval", role: "capital", pace: 130, weapons: [{ hits: "ships", power: 99, reach: 60 }, { hits: "ships", power: 1 }], carries: { what: "troops", count: 4 }, seen: "plain", role2: "x" },
    { name: "Coastal battery", base: "garrison", role: "capital", pace: 5, weapons: [{ hits: "ships", power: 1.2, reach: 25 }], carries: { what: "troops", count: 2 } },
    { name: "Pikemen", base: "infantry" },
  ]);
  assert.deepEqual(raptor.weapons.map((weapon) => weapon.hits), ["aircraft", "troops", "ships"], "three weapons at most");
  assert.deepEqual([raptor.role, raptor.range, raptor.seen, raptor.sees, raptor.days, raptor.pace, raptor.basing], ["fighter", 1400, "low", { aircraft: 400 }, 400, undefined, undefined]);
  assert.deepEqual(galley.weapons, [{ hits: "ships", power: 20, reach: 60 }], "one weapon a kind of target, its power held to its bounds");
  assert.deepEqual([galley.role, galley.pace, galley.carries, galley.seen], ["capital", 130, { what: "troops", count: 4 }, undefined]);
  // A land type may have weapons (a coastal battery), and nothing else of the sea.
  assert.deepEqual([battery.weapons.length, battery.role, battery.pace, battery.carries], [1, undefined, undefined, undefined]);
  assert.deepEqual(Object.keys(plain).sort(), ["attack", "base", "icon", "id", "name", "note", "owners", "speed", "toughness"], "a type that says none of it is as it always was");
  assert.equal(UNIT_TYPES_MOST, 96);
  assert.match(describeUnitType(raptor), /fighter; acts within 1400 km of its base; hits aircraft \(2 from 150 km\).*hard to find/);
  assert.match(describeUnitType(galley), /a capital ship; sails 130 km a day; hits ships.*carries 4 land formations/);
  // Read for the engine: the one rule is a weapon that hits the target's kind.
  const arms = armsReader([raptor, galley, battery]);
  assert.equal(weaponOn(arms.of("f-22"), "aircraft").power, 2);
  assert.equal(weaponOn(arms.of("galley"), "aircraft"), null);
  assert.deepEqual([arms.of("galley").target, arms.of("f-22").target, arms.of("galley").lift, arms.of("galley").armed], ["ships", "aircraft", 4, true]);
  assert.deepEqual([...arms.shore.keys()], ["coastal-battery"]);
});

test("the default sets are starting points of unit types: each is kept whole, none reads a date, and one is added to a scenario's own types", () => {
  assert.deepEqual(UNIT_TYPE_SETS.map((set) => set.name), ["Oar and ram", "Sail and shot", "Steam and steel", "Carrier age", "Missile age", "Near future"]);
  for (const set of UNIT_TYPE_SETS) {
    const types = setTypes(set.id);
    assert.equal(types.length, set.types.length, `${set.name}: every type is kept, each by its own name`);
    assert.ok(types.some((type) => type.base === "naval" && type.role === "transport" && type.carries?.what === "troops"), `${set.name} has a transport`);
    assert.ok(types.filter((type) => type.base === "naval").some((type) => type.share > 0), `${set.name}'s navy is raised of something`);
    assert.ok(types.some((type) => type.base !== "naval" && type.base !== "air" && type.weapons?.some((weapon) => weapon.hits === "ships")), `${set.name} has a land answer to ships`);
    assert.ok(set.shipping.km > 0 && set.shipping.lift > 0 && set.shipping.feeds > 0);
  }
  // No aircraft in the first two; aircraft, and an answer to them ashore, from the third.
  assert.deepEqual(UNIT_TYPE_SETS.map((set) => setTypes(set.id).some((type) => type.base === "air")), [false, false, true, true, true, true]);
  // An F-22 in a scenario of galleys: the designer's to have.
  const mixed = withSet([{ name: "F-22", base: "air", role: "fighter", range: 1400, weapons: [{ hits: "aircraft", power: 2 }] }], "oar-and-ram");
  assert.ok(mixed.some((type) => type.name === "F-22") && mixed.some((type) => type.name === "War galley"));
  assert.equal(withSet(mixed, "oar-and-ram").length, mixed.length, "added twice, it is there once");
  // Nothing of the sets, nor of the engine's reading of types, reads a date or an era.
  for (const file of ["../unitTypes.js", "./arms.js", "./naval.js", "./jointStaff.js", "./airWar.js", "./sight.js", "./fires.js", "./wings.js", "./airForces.js", "./fleets.js", "./fleetNames.js"]) {
    const source = fs.readFileSync(new URL(file, import.meta.url), "utf8").split("\n").filter((line) => !/^\s*\/\//.test(line)).join("\n");
    assert.doesNotMatch(source.replace(/separationKm\(run\.era\)/g, ""), /\bera\b|yearOf|\[run\.era\]/, `${file} reads no era`);
  }
});

test("an old save is given, once, the types it was already fighting with, and a scenario that has its own is left alone", () => {
  // Every figure of the four ages, as the tables had them the day they were taken out.
  const sea = (era) => Object.fromEntries(carriedOverSet(era).types.filter((type) => type.base === "naval").map((type) => [type.role, type]));
  assert.deepEqual([0, 1, 2, 3].map((era) => sea(era).capital.pace), [130, 200, 480, 750]);
  assert.deepEqual([0, 1, 2, 3].map((era) => sea(era).escort.pace), [149.5, 230, 552, 862.5]);
  assert.deepEqual([0, 1, 2, 3].map((era) => sea(era).transport.pace), [110.5, 170, 408, 637.5]);
  assert.deepEqual([0, 1, 2, 3].map((era) => sea(era).capital.weapons[0].reach), [60, 100, 180, 300]);
  assert.deepEqual([0, 1, 2, 3].map((era) => sea(era).capital.sees.ships), [150, 300, 600, 900]);
  assert.deepEqual([0, 1, 2, 3].map((era) => sea(era).transport.carries.count), [4, 6, 10, 12]);
  assert.deepEqual([0, 1, 2, 3].map((era) => sea(era).capital.days), [60, 120, 240, 300]);
  assert.deepEqual([0, 1, 2, 3].map((era) => Boolean(sea(era).submarine)), [false, false, true, true], "submarines from the age of steam");
  assert.deepEqual([sea(2).capital.share, sea(2).escort.share, sea(2).submarine.share, sea(2).transport.share], [0.3, 0.35, 0.2, 0.15]);
  assert.deepEqual([sea(2).capital, sea(2).escort, sea(2).submarine, sea(2).transport].map((type) => type.toughness), [1.4, 0.8, 0.6, 0.4]);
  assert.deepEqual(sea(2).escort.weapons, [{ hits: "ships", power: 0.8, reach: 180 }, { hits: "submarines", power: 2, reach: 180 }], "an escort was 2.5 times as good against a submarine");
  assert.deepEqual([0, 1, 2, 3].map((era) => carriedOverSet(era).shipping), [{ km: 110, lift: 8, feeds: 24 }, { km: 170, lift: 12, feeds: 40 }, { km: 400, lift: 24, feeds: 80 }, { km: 650, lift: 30, feeds: 160 }]);
  const air = (era, year) => carriedOverSet(era, year).types.filter((type) => type.base === "air");
  assert.deepEqual([air(0, 1200).length, air(1, 1700).length, air(2, 1916).map((type) => type.range), air(3, 1950).map((type) => type.range), air(3, 1970).map((type) => type.range)], [0, 0, [500], [900, 5500], [900, 15000]]);
  // Written into a save once.
  const save = { unitTypes: [{ name: "Dragoons", base: "infantry" }], warSettings: { era: null } };
  const arms = armsOf(save, { era: 2, date: "1916-05-31" });
  assert.equal(arms.carried, true);
  const written = withArmsCarried(save, { era: 2, date: "1916-05-31" });
  assert.deepEqual(written.unitTypes.map((type) => type.name), ["Dragoons", "Battleships", "Cruisers and destroyers", "Submarines", "Troopships", "Air wing"]);
  assert.deepEqual([written.warSettings.arms, written.warSettings.shipping], [CARRIED_OVER, { km: 400, lift: 24, feeds: 80 }]);
  // Read again later, in another age: it is its own now, and nothing is added or changed.
  const later = armsOf(written, { era: 3, date: "1950-01-01" });
  assert.deepEqual([later.carried, later.unitTypes.length, later.shipping], [false, 6, { km: 400, lift: 24, feeds: 80 }]);
  assert.equal(withArmsCarried(written, { era: 3 }), written);
  // A scenario with sea types of its own, or whose designer chose none, is given nothing.
  assert.equal(armsOf({ unitTypes: setTypes("oar-and-ram") }, { era: 3 }).carried, false);
  const none = armsOf({ unitTypes: [], warSettings: { arms: "none" } }, { era: 3 });
  assert.deepEqual([none.carried, none.unitTypes.length, none.shipping], [false, 0, PLAIN_SHIPPING]);
  // Its fleets, kept by one of four kinds, are each of the type of that role.
  const forces = withFleetTypes({ v: 1, next: 5, formations: [], fleets: [
    { id: "f1", owner: "Aland", kind: "battleline", lng: 1, lat: 1, strength: 100 },
    { id: "f2", owner: "Aland", kind: "escorts", lng: 2, lat: 1, strength: 100 },
    { id: "f3", owner: "Aland", kind: "submarines", lng: 3, lat: 1, strength: 100 },
    { id: "f4", owner: "Aland", kind: "transports", lng: 4, lat: 1, strength: 100, cargo: ["u1"] },
  ], yards: [{ owner: "Aland", kind: "escorts", since: "d0", days: 240 }] }, written.unitTypes);
  assert.deepEqual(forces.fleets.map((fleet) => [fleet.kind, fleet.unitType]), [["capital", "battleships"], ["escort", "cruisers-and-destroyers"], ["submarine", "submarines"], ["transport", "troopships"]]);
  assert.deepEqual(forces.yards.map((entry) => [entry.kind, entry.unitType]), [["escort", "cruisers-and-destroyers"]]);
  assert.equal(fleetRecord({ id: "f9", owner: "Aland", kind: "dreadnoughts", lng: 0, lat: 0 }), null, "a kind that is none is no fleet");
});

test("an old game is fought with the figures it had: the North Sea of 1916 fights its battles and presses its blockade, the same each time", () => {
  // (Fought with the carried-over types and nothing read off a date, this run was the era tables' own battle for battle
  // when ships became types (commit 34e2f84b1: d0, d14 United Kingdom; d28, d31, d45 Germany; d49 United Kingdom; the
  // blockade 0.594). Since then a fleet fights only what its side has found, and a staff sweeps for an enemy it has not:
  // the figures are the same, the battles are those of fleets that must find each other first. And since each fleet
  // is ordered from its own port (jointStaff.js), Britain's escorts keep their own North Sea ports instead of being
  // sent to the harbour nearest London on the far coast, find the U-boats lying off Dover and drive them off for a
  // while: the blockade is pressed the less, some 0.2.)
  const layout = ["UUU~~~~~~~DDDD", "UUU~~~~~~~DDDD", "UUU~~~~~~~GGGG", "UUU~~~~~~~GGGG", "UUU~~~~~~~GGGG"];
  const world = worldOf({ layout, legend: { U: "United Kingdom", G: "Germany", D: "Denmark" }, step: 1, west: 20, north: 57, wars: [war("Germany", "United Kingdom")], seas: [{ name: "North Sea", aliases: [], point: [26.5, 55.5] }], era: 2, stock: 10 });
  for (let row = 0; row < 5; row += 1) for (const col of [0, 1]) world.stand("United Kingdom", row, col);
  for (let row = 2; row < 5; row += 1) for (const col of [11, 12, 13]) world.stand("Germany", row, col);
  for (let row = 2; row < 5; row += 1) world.stand("Germany", row, 10, { east: 0.2 });
  const port = (row, col) => world.place(row, col);
  world.fleet("United Kingdom", 1, 3, { name: "Grand Fleet", port: port(1, 3) });
  world.fleet("United Kingdom", 3, 3, { name: "Channel Fleet", port: port(3, 3) });
  world.fleet("United Kingdom", 2, 3, { kind: "escorts", name: "Harwich Force", port: port(2, 3) });
  world.fleet("United Kingdom", 4, 3, { kind: "escorts", name: "Dover Patrol", port: port(4, 3) });
  world.fleet("Germany", 3, 9, { name: "High Seas Fleet", port: port(3, 9) });
  world.fleet("Germany", 2, 9, { kind: "escorts", name: "Scouting Group", port: port(2, 9) });
  world.fleet("Germany", 4, 9, { kind: "submarines", name: "U-boat Flotilla", port: port(4, 9) });
  world.fleet("Germany", 4, 9, { kind: "submarines", name: "U-boat Flotilla II", port: port(4, 9), north: -0.2 });
  world.fleet("Germany", 2, 9, { kind: "transports", name: "Invasion Transports", port: port(2, 9), north: 0.2 });
  const run = world.begin();
  assert.equal(carryOutStoryOrder(run, "fleet~Germany~all~country: United Kingdom~blockade~Submarines").done, true);
  assert.equal(carryOutStoryOrder(run, "land~Germany~6~region: United Kingdom 2-2").done, true);
  for (let day = 0; day < 60; day += 1) run.step();
  const result = run.result();
  assert.ok(result.seas.battles.length >= 3, "the fleets found each other and fought");
  assert.equal(result.seas.blockades[0]?.country, "United Kingdom", "the U-boats pressed their blockade");
  assert.ok(result.seas.blockades[0].pressure > 0.15);
  assert.ok(result.forces.fleets.every((fleet) => fleet.unitType), "every fleet is of one of the types written into the save");
  // (The same world and orders fight the same war.)
  const again = world.begin();
  carryOutStoryOrder(again, "fleet~Germany~all~country: United Kingdom~blockade~Submarines");
  carryOutStoryOrder(again, "land~Germany~6~region: United Kingdom 2-2");
  for (let day = 0; day < 60; day += 1) again.step();
  assert.deepEqual(again.result().seas.battles, result.seas.battles);
});

test("a scenario with no sea type has no navy: none is raised, and none can be laid down", () => {
  const world = worldOf({ layout: ["AA~~~~II", "AA~~~~II"], legend: { A: "Aland", I: "Isla" }, step: 1, arms: false });
  const run = world.begin();
  assert.equal(run.layDown("Aland", 3), 0);
  assert.deepEqual(navyOf(run.arms, "Aland", 5), []);
  assert.equal(run.arms.hasSea, false);
});

test("a new scenario's ships and aircraft are the set its designer chose as it was made, and the built-in scenario has its own", async () => {
  const { withArmsChosen } = await import("../unitTypeSets.js");
  // Copied from the built-in scenario: its missile-age types and a type of the designer's own.
  const seed = JSON.parse(fs.readFileSync(new URL("../../../server/seed/default/world.json", import.meta.url), "utf8"));
  assert.equal(seed.warSettings.arms, "missile-age", "Modern Day is fought with the missile age's ships and aircraft");
  assert.ok(seed.unitTypes.some((type) => type.base === "naval") && seed.unitTypes.some((type) => type.base === "air"));
  const copied = [...seed.unitTypes, { name: "Militia", base: "infantry" }];
  const sail = withArmsChosen(copied, seed.warSettings, "sail-and-shot");
  assert.ok(sail.unitTypes.some((type) => type.name === "Ship of the line"));
  assert.ok(!sail.unitTypes.some((type) => type.base === "air"), "the copied aircraft are let go");
  assert.ok(sail.unitTypes.some((type) => type.name === "Militia"), "the designer's own types are kept");
  assert.deepEqual(sail.warSettings, { arms: "sail-and-shot", shipping: { km: 170, lift: 12, feeds: 40 } });
  const none = withArmsChosen(copied, seed.warSettings, "none");
  assert.ok(!none.unitTypes.some((type) => type.base === "naval" || type.base === "air"));
  assert.equal(none.warSettings.arms, "none");
  // (Said "none", the scenario has no navy: nothing is carried over into it.)
  assert.equal(armsOf({ unitTypes: none.unitTypes, warSettings: none.warSettings }).carried, false);
});
