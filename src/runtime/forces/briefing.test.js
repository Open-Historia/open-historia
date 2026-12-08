/*! Open Historia — forces: what a general is told: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/forces/briefing.test.js
//
// A general "didn't know what was going on" (the owner, 2026-11-15). What he
// is told is the engine's own reading: these hold that it says who really
// holds a town, what each formation is doing, where his line is closed and
// where it is open, and that nothing in it is an id.

import test from "node:test";
import assert from "node:assert/strict";

import { ALL_FORMATIONS, BRIEF_FORMATIONS_LISTED, buildBriefing, formationLabels, wayWord } from "./briefing.js";
import { LINK_KM } from "./constants.js";
import { kmBetween } from "./globe.js";
import { war, worldOf } from "./testKit.js";

// Two countries side by side, six squares across and two down: Aland the west three columns, Borduria the east.
const LAYOUT = ["AAABBB", "AAABBB"];
const LEGEND = { A: "Aland", B: "Borduria" };

const stage = ({ wars = [war("Aland", "Borduria")], cities = [], layout = LAYOUT } = {}) => {
  const world = worldOf({ layout, legend: LEGEND, wars, cities, era: 2 });
  const input = world.input();
  const brief = (army, more = {}) => buildBriefing({
    atlas: world.atlas,
    cities,
    era: 2,
    forces: world.forces,
    wars: world.wars,
    army,
    date: "12 June 1941",
    controllerOf: input.controllerOf,
    sovereignOf: input.sovereignOf,
    groupOf: input.groupOf,
    isGroup: input.isGroup,
    kinOf: input.kinOf,
    ...more,
  });
  return { world, brief };
};
const town = (world, name, row, col, more = {}) => {
  const [lng, lat] = world.place(row, col);
  return { name, lng, lat, population: 100000, capital: false, ...more };
};

test("a town is told as held by whoever holds the ground it stands on, not by its region's holder in the records", () => {
  const cities = [];
  const { world, brief } = stage({ cities });
  cities.push(town(world, "Westford", 0, 1), town(world, "Mid", 0, 3), town(world, "Farholt", 0, 5, { capital: true }));
  const one = world.stand("Aland", 0, 3, { mode: "conquer" });
  const army = world.army({ owner: "Aland", name: "First Army", general: "Gen. Varga", units: [one.id] });
  // Aland's troops have taken the ground round Mid, which lies in a square the records give to Borduria.
  const [lng, lat] = world.place(0, 3);
  world.forces = { ...world.forces, claims: { [world.id(0, 3)]: [["Aland", lng - 0.1, lat, lng + 0.1, lat, 14, 3]] } };
  const briefing = brief(army);
  const mid = briefing.towns.find((entry) => entry.name === "Mid");
  assert.equal(mid.heldBy, "Aland", "the ground under it was taken");
  assert.equal(briefing.towns.find((entry) => entry.name === "Farholt").heldBy, "Borduria");
  assert.equal(briefing.towns.find((entry) => entry.name === "Farholt").capitalOf, "Borduria");
  assert.match(briefing.text, /- Mid \| held by Aland \|/);
  assert.match(briefing.text, /- Farholt \| held by Borduria \| the capital of Borduria \|/);
  // His formation stands on ground his own country holds, in a region that is lawfully the enemy's.
  assert.equal(briefing.formations[0].heldBy, "Aland");
  const region = briefing.regions.find((entry) => entry.id === world.id(0, 3));
  assert.deepEqual(region.holders.map((holder) => holder.name).sort(), ["Aland", "Borduria"], "the region is told as shared, each with its part");
  assert.equal(region.lawful, "Borduria");
  assert.match(briefing.text, new RegExp(`- ${region.handle} \\| .*Aland holds \\d+%.* \\| lawfully Borduria's \\| 1`));
  assert.match(briefing.text, /^You are Gen\. Varga of Aland, commanding First Army: 1 formations\. Today is 12 June 1941\./);
});

test("every formation is told with its mode, its order and where it stands, by a label and never by an id", () => {
  const cities = [];
  const { world, brief } = stage({ cities });
  cities.push(town(world, "Westford", 0, 1), town(world, "Mid", 0, 3));
  const conquering = world.stand("Aland", 0, 2, { mode: "conquer", east: 0.3 });
  const resting = world.stand("Aland", 0, 0);
  const tanks = world.stand("Aland", 1, 1, { kind: "armor", mode: "defend", name: "Iron Guard" });
  const other = world.stand("Aland", 1, 0, { mode: "attack" });
  const army = world.army({ owner: "Aland", name: "First Army", general: "Gen. Varga", units: [conquering.id, resting.id, tanks.id] });
  world.order({ owner: "Aland", by: "general", kind: "take", units: [conquering.id], regions: [world.id(0, 3)] });
  const briefing = brief(army);
  assert.deepEqual(briefing.names.formations, ["Infantry 1", "Infantry 2", "Iron Guard"], "its own name where it has one, else its kind and a number");
  assert.equal(briefing.formations.length, 3, "a formation of the country that is not in his army is not his");
  const [first, second, third] = briefing.formations;
  assert.equal(first.mode, "conquer");
  assert.equal(second.mode, "ease");
  assert.equal(third.mode, "defend");
  assert.match(first.order, /^take .+ \(your own order, given\)$/);
  assert.equal(second.order, "");
  assert.match(briefing.text, /- Infantry 1 \| infantry \| 100% \| 10 of 10 \| standing ready \| conquering \| order: take /);
  assert.match(briefing.text, /- Infantry 2 \| infantry \| 100% \| 10 of 10 \| standing ready \| at ease \| under no order \|/);
  assert.match(briefing.text, /- Iron Guard \| armor \| .* \| defending \|/);
  assert.match(briefing.text, /- Standing: take .+; your own order; given; for Infantry 1\./);
  // Where it stands: by the town nearest it, how far and which way, and whose ground.
  assert.match(first.at, /^\d+ km west of Mid$/);
  assert.equal(second.heldBy, "Aland");
  // Nothing in what he reads is an id: not a formation's, an army's, an order's or a region's.
  for (const id of [conquering.id, resting.id, tanks.id, other.id, army.id, world.id(0, 3), world.id(0, 2), ...world.forces.orders.map((order) => order.id)]) {
    assert.ok(!new RegExp(`(^|[^\\w])${id.replace(/[-]/g, "\\-")}([^\\w]|$)`).test(briefing.text), `${id} is not in the briefing`);
  }
  assert.equal(briefing.lookup.formations.get("Iron Guard"), tanks.id, "the game itself knows which formation a label is");
  assert.match(briefing.text, new RegExp(`or ${ALL_FORMATIONS} for all of them`));
});

test("his line: which formations are linked, which stand at ease, and where the gap is", () => {
  // (A long country, so that a formation can stand far down its line.)
  const { world, brief } = stage({ layout: ["AAAAAABB", "AAAAAABB"] });
  const reach = LINK_KM[2];
  const left = world.stand("Aland", 0, 0, { mode: "defend" });
  const middle = world.stand("Aland", 0, 1, { mode: "defend" });
  const right = world.stand("Borduria", 0, 7, { mode: "defend" });
  // (A third of his own, far along it: within three reaches of the middle one, and more than one.)
  const far = world.stand("Aland", 0, 5, { mode: "defend" });
  const idle = world.stand("Aland", 1, 0);
  const army = world.army({ owner: "Aland", name: "Second Army", units: [left.id, middle.id, far.id, idle.id] });
  const near = kmBetween(left.lng, left.lat, middle.lng, middle.lat);
  const wide = kmBetween(middle.lng, middle.lat, far.lng, far.lat);
  assert.ok(near <= reach && wide > reach && wide <= 3 * reach, `the stage is as meant (${Math.round(near)} km, ${Math.round(wide)} km, reach ${reach})`);
  const briefing = brief(army);
  assert.deepEqual(briefing.line.links, [{ a: "Infantry 1", b: "Infantry 2", km: Math.round(near) }]);
  assert.equal(briefing.line.gaps.length, 1, "one gap");
  assert.deepEqual([briefing.line.gaps[0].a, briefing.line.gaps[0].b].sort(), ["Infantry 2", "Infantry 3"]);
  assert.equal(briefing.line.gaps[0].km, Math.round(wide));
  assert.match(briefing.text, new RegExp(`- Infantry 1 and Infantry 2 are linked: ${Math.round(near)} km apart\\.`));
  assert.match(briefing.text, new RegExp(`- A gap: Infantry [23] and Infantry [23] are ${Math.round(wide)} km apart, too far to be linked\\. The ground between them is open\\.`));
  assert.match(briefing.text, /- In no line \(at ease, or broken\): Infantry 4\./);
  const told = Object.fromEntries(briefing.formations.map((formation) => [formation.label, formation]));
  assert.deepEqual(told["Infantry 1"].linked, ["Infantry 2"]);
  assert.equal(told["Infantry 4"].inLine, false, "a formation at ease holds no line");
  assert.match(briefing.text, new RegExp(`YOUR LINE \\(two formations of one side no more than ${reach} km apart`));
  // The enemy is no part of his line, and is told where he stands.
  assert.ok(!briefing.line.links.some((link) => link.a.includes("Borduria") || link.b.includes("Borduria")));
  void right;

  // A country at peace holds no line at all.
  const peace = stage({ wars: [] });
  const one = peace.world.stand("Aland", 0, 0, { mode: "defend" });
  const two = peace.world.stand("Aland", 0, 1, { mode: "defend" });
  const quiet = peace.brief(peace.world.army({ owner: "Aland", name: "Home Army", units: [one.id, two.id] }));
  assert.equal(quiet.atWar, false);
  assert.deepEqual(quiet.line, { links: [], gaps: [] });
  assert.match(quiet.text, /Your country is at peace: no line is held\./);
  assert.match(quiet.text, /THE WARS YOUR COUNTRY IS IN\nNone\. Your country is at peace\./);
});

test("the enemy near him is told by whose he is, how strong, how far and which way from which of his formations", () => {
  const cities = [];
  const { world, brief } = stage({ cities });
  cities.push(town(world, "Mid", 0, 3));
  const mine = world.stand("Aland", 0, 2, { mode: "defend" });
  world.stand("Borduria", 0, 3, { kind: "armor", strength: 80 });
  world.stand("Borduria", 1, 5);
  const briefing = brief(world.army({ owner: "Aland", name: "First Army", units: [mine.id] }));
  assert.equal(briefing.enemy.length, 2, "both are within three reaches of him");
  const [nearest] = briefing.enemy;
  assert.equal(nearest.owner, "Borduria");
  assert.equal(nearest.kind, "armor");
  assert.equal(nearest.strength, 80);
  assert.equal(nearest.way, "east");
  assert.equal(nearest.from, "Infantry 1");
  assert.equal(nearest.at, "at Mid");
  assert.match(briefing.text, /- Borduria \| armor \| 80% \| standing ready \| \d+ km east of Infantry 1 \| at Mid, in /);
  assert.deepEqual(briefing.names.enemies, ["Borduria"]);
  assert.equal(briefing.wars.length, 1);
  assert.match(briefing.text, / {2}Your side: Aland: 1 formations at 100% strength; holds all 6 regions of its own land\./);
  assert.match(briefing.text, / {2}The other side: Borduria: 2 formations at 90% strength; holds all 6 regions of its own land\./);
});

test("a town and a region of one name are each told with its kind, and regions of one name are told apart", () => {
  const cities = [];
  const { world, brief } = stage({ cities });
  // (The test map names a square by its country and its place: a town given a square's own name shares it.)
  const shared = world.atlas.regions[world.region(0, 1)].name;
  cities.push(town(world, shared, 0, 1), town(world, "Mid", 0, 3));
  const mine = world.stand("Aland", 0, 1);
  const briefing = brief(world.army({ owner: "Aland", name: "First Army", units: [mine.id] }));
  assert.ok(briefing.names.towns.includes(`city: ${shared}`), "the town is said as a city");
  assert.ok(briefing.names.regions.includes(`region: ${shared}`), "and the region as a region");
  assert.ok(briefing.names.towns.includes("Mid"), "a name nothing else carries stands alone");
  assert.equal(new Set([...briefing.names.towns, ...briefing.names.regions].map((name) => name.toLowerCase())).size, briefing.names.towns.length + briefing.names.regions.length, "no two of them are called the same");
  assert.equal(briefing.formations[0].at, `at city: ${shared}`);
});

test("labels are told apart, and a bearing is said as a word", () => {
  const labels = formationLabels([
    { id: "f1", kind: "infantry", name: "" },
    { id: "f2", kind: "infantry", name: "Old Guard" },
    { id: "f3", kind: "infantry", name: "old guard" },
    { id: "f4", kind: "armor", name: "all" },
    { id: "f5", kind: "infantry", unitType: "dragon", name: "" },
    { id: "f6", kind: "infantry", name: "Infantry 1" },
  ], [{ id: "dragon", name: "Dragon", base: "infantry" }]);
  assert.deepEqual([...labels.values()].sort(), ["Armor 1", "Dragon 1", "Infantry 1", "Infantry 2", "Infantry 3", "Old Guard"].sort());
  assert.equal(labels.get("f6"), "Infantry 1", "a name it was given is its own");
  assert.equal(labels.get("f4"), "Armor 1", "the word that stands for all of them is nobody's name");
  assert.equal(wayWord(0), "north");
  assert.equal(wayWord(92), "east");
  assert.equal(wayWord(225), "south-west");
  assert.equal(wayWord(-45), "north-west");
  assert.equal(buildBriefing({ atlas: null }), null);
});

test("a large army is told by its formations in groups of those alike, and grows by names, not by lines", () => {
  const { world, brief } = stage();
  const units = [];
  // Ninety formations: sixty dug in on the border, thirty at ease at home, a few of them worn.
  for (let at = 0; at < 60; at += 1) units.push(world.stand("Aland", at % 2, 2, { mode: "defend", strength: at < 5 ? 70 : 100 }).id);
  for (let at = 0; at < 30; at += 1) units.push(world.stand("Aland", 0, 0).id);
  const army = world.army({ owner: "Aland", name: "Grand Army", units });
  world.order({ owner: "Aland", by: "player", kind: "hold", units: units.slice(0, 60), to: world.place(0, 2) });
  const briefing = brief(army);
  assert.equal(briefing.formations.length, 90);
  assert.ok(briefing.formations.length > BRIEF_FORMATIONS_LISTED);
  const rows = briefing.text.split("\n").slice(briefing.text.split("\n").findIndex((line) => line.startsWith("YOUR FORMATIONS")) + 1);
  const formationRows = rows.slice(0, rows.indexOf(""));
  assert.ok(formationRows.length <= 4, `${formationRows.length} lines for 90 formations`);
  assert.ok(formationRows.some((line) => /\(30 formations\) \| infantry \| 100% \| 10 of 10 \| standing ready \| at ease \| under no order \|/.test(line)), formationRows.join("\n"));
  assert.ok(formationRows.some((line) => /formations\) \| infantry \| 70% to 100% \|/.test(line)), "strengths told as a span");
  // An order over sixty is told by how many it is over; the links of his line by how many there are.
  assert.match(briefing.text, /- Standing: hold .+; the commander's order; given; for 60 of your formations \(their lines above say which\)\./);
  assert.match(briefing.text, /- \d+ links join your formations into a line/);
  // Every one can still be named.
  for (let at = 1; at <= 90; at += 1) assert.ok(briefing.names.formations.includes(`Infantry ${at}`));
  assert.ok(briefing.text.length < 20000, `${briefing.text.length} characters`);
});
