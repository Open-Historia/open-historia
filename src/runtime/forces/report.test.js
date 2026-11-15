// Run: node --test src/runtime/forces/report.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { bodyReport, bodyText, holdingsOf, holdingsText, readGround, warStanding } from "./report.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria", C: "Cisland" };

test("a country that a group has taken nearly all of is told so, and so is the group", () => {
  // Borduria's four regions; the Free Army, a group, holds three of them and Borduria's capital.
  const groups = {};
  const world = worldOf({ layout: ["BBBB"], legend, wars: [war("Free Army", "Borduria")], groups, groupOwners: { "Free Army": "" } });
  for (const col of [1, 2, 3]) groups[world.id(0, col)] = "Free Army";
  const cities = [{ name: "Brod", lng: world.place(0, 2)[0], lat: world.place(0, 2)[1], population: 500000, capital: true }];
  const ground = readGround({ ...world.input(), cities });
  const country = holdingsOf(ground, "Borduria");
  assert.equal(country.own, 4);
  assert.equal(country.ownWhole, 1);
  assert.equal(country.ownPart, 0);
  assert.equal(country.ownShare, 0.25);
  assert.deepEqual(country.lost, [{ name: "Free Army", whole: 3, part: 0 }]);
  assert.deepEqual(country.capital, { name: "Brod", heldBy: "Free Army", stands: false });
  assert.equal(holdingsText(country), "Borduria holds 1 of the 4 regions of its own land; Free Army holds 3; its capital Brod is held by Free Army.");
  const group = holdingsOf(ground, "Free Army");
  assert.equal(group.own, 0);
  assert.deepEqual(group.taken, [{ name: "Borduria", whole: 3, part: 0 }]);
  assert.equal(holdingsText(group), "Free Army owns no land of its own; it holds 3 of Borduria's.");
  // And the war says the same of each of them, against the other.
  const [[free], [borduria]] = warStanding(ground, war("Free Army", "Borduria"), world.forces);
  assert.deepEqual(free.takenFromThem, { whole: 3, part: 0 });
  assert.deepEqual(borduria.lostToThem, { whole: 3, part: 0 });
  assert.equal(borduria.capital.stands, false);
});

test("a country at peace holds all its own, and the report says no more than that", () => {
  const world = worldOf({ layout: ["AAB"], legend });
  const ground = readGround(world.input());
  assert.equal(holdingsText(holdingsOf(ground, "Aland")), "Aland holds all 2 regions of its own land.");
  assert.equal(holdingsOf(ground, "Aland").capital, null);
});

test("an army is told the ground it stands on, the towns within reach and whose each is, and what it faces", () => {
  const atWar = [war("Aland", "Borduria")];
  const world = worldOf({ layout: ["AABB"], legend, step: 1, wars: atWar });
  const cities = [
    { name: "Alba", lng: world.place(0, 0)[0], lat: world.place(0, 0)[1], population: 400000, capital: true },
    { name: "Mid", lng: world.place(0, 2, -0.3)[0], lat: world.place(0, 2)[1], population: 90000 },
    { name: "Brod", lng: world.place(0, 3)[0], lat: world.place(0, 3)[1], population: 900000, capital: true },
  ];
  // Two formations on Aland's side of the border, one across it; one of Borduria's close to that one.
  const army = [world.stand("Aland", 0, 1, { east: 0.3 }), world.stand("Aland", 0, 1, { east: 0.35, north: 0.1 }), world.stand("Aland", 0, 2, { east: -0.45 })];
  world.stand("Borduria", 0, 2, { east: -0.3 });
  const order = world.order({ owner: "Aland", kind: "take", units: army.map((troop) => troop.id), regions: [world.id(0, 2)] });
  const ground = readGround({ ...world.input(), cities });
  const mine = world.forces.formations.filter((formation) => formation.owner === "Aland");
  const report = bodyReport(ground, mine, { forces: world.forces, wars: atWar, era: 2 });
  assert.equal(report.count, 3);
  assert.equal(report.strength, 100);
  assert.deepEqual(report.regions.map((row) => [row.heldBy, row.formations]), [["Aland", 2], ["Borduria", 1]]);
  // Mid is within reach and is Borduria's; Alba and Brod are too far to be spoken of.
  assert.deepEqual(report.towns.map((town) => [town.name, town.heldBy]), [["Mid", "Borduria"]]);
  assert.deepEqual(report.facing, [{ owner: "Borduria", formations: 1 }]);
  assert.deepEqual(report.orders.map((entry) => [entry.id, entry.kind, entry.state, entry.formations]), [[order.id, "take", "standing", 3]]);
  const text = bodyText(report);
  assert.match(text, /3 formations at 100% strength with 10 of 10 days of supply/);
  assert.match(text, /Mid \(held by Borduria, \d+ km\)/);
  assert.match(text, /in contact with 1 of Borduria's/);
  // Nothing is said of a town because it is the nearest to their middle: a body far from any town names none.
  const lone = bodyReport(ground, [world.forces.formations[0]].map((formation) => ({ ...formation, lng: world.place(0, 0, 0, 0.45)[0], lat: world.place(0, 0, 0, 0.45)[1] + 0 })), { forces: world.forces, wars: atWar });
  assert.ok(lone.towns.every((town) => town.km <= 60));
});
