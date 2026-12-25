// Run: node --test src/Editor/testFight.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { FIGHT_DAYS_MOST, fightTroopsOf, testFightOf } from "./testFight.js";

const TYPES = [
  { id: "guards", name: "Guards", base: "infantry", attack: 1.6, toughness: 1.6 },
  { id: "levy", name: "Levy", base: "infantry", attack: 0.6, toughness: 0.6 },
  { id: "galleys", name: "Galleys", base: "naval" },
];
const ZONE = { id: "steppe", name: "Steppe", rings: [[[0, 0], [1, 0], [1, 1], [0, 0]]], blendKm: 0, transitionDays: 0, seasons: [{ name: "Long winter", start: "11-01", end: "03-31", weather: { blizzard: 1 }, effects: {} }, { name: "Summer", start: "04-01", end: "10-31", weather: { clear: 1 }, effects: {} }] };
const fight = (more = {}) => testFightOf({ unitTypes: TYPES, date: "1916-02-21", era: 1, days: 20, attackers: { type: "guards", count: 4 }, defenders: { type: "levy", count: 4 }, ...more });
const last = (series) => series[series.length - 1];

test("the troops a test fight may field: the scenario's own land types, and an ordinary formation of each land kind", () => {
  assert.deepEqual(fightTroopsOf(TYPES), [
    { type: "guards", name: "Guards", kind: "infantry" },
    { type: "levy", name: "Levy", kind: "infantry" },
    { kind: "infantry" }, { kind: "armor" }, { kind: "artillery" }, { kind: "garrison" },
  ]);
});

test("a test fight: each side's strength every day from the first morning, the same every time", () => {
  const result = fight();
  assert.equal(result.days, 20);
  assert.equal(result.strength[0].length, 21);
  assert.deepEqual([result.strength[0][0], result.strength[1][0]], [400, 400]);
  assert.deepEqual(result.formations.map((side) => side[0]), [4, 4]);
  assert.ok(last(result.strength[0]) < 400 && last(result.strength[1]) < 400, "both sides lose to the fighting");
  assert.ok(result.battles > 0);
  assert.deepEqual(fight(), result);
  assert.equal(result.held.of, 6);
  assert.ok(result.held.share >= 0 && result.held.share <= 1);
  assert.equal(testFightOf({ days: 10_000 }).days, FIGHT_DAYS_MOST);
});

test("the troops' types count: the better type loses less against the worse than the worse against the better", () => {
  const strong = fight();
  const weak = fight({ attackers: { type: "levy", count: 4 }, defenders: { type: "guards", count: 4 } });
  const lostBy = (result, side) => result.strength[side][0] - last(result.strength[side]);
  assert.ok(lostBy(strong, 1) > lostBy(weak, 1), `the levy defending loses more (${lostBy(strong, 1)}) than the guards defending (${lostBy(weak, 1)})`);
});

test("dug in, hard ground and the weather each change the fight", () => {
  const open = fight({ attackers: { kind: "infantry", count: 4 }, defenders: { kind: "infantry", count: 4 } });
  const dug = fight({ attackers: { kind: "infantry", count: 4 }, defenders: { kind: "infantry", count: 4 }, works: 3 });
  assert.ok(last(dug.strength[1]) > last(open.strength[1]), "dug in, the defenders keep more");
  const rough = fight({ attackers: { kind: "infantry", count: 4 }, defenders: { kind: "infantry", count: 4 }, terrain: 6 });
  assert.notDeepEqual(rough.strength, open.strength, "hard ground");
  const winter = fight({ attackers: { kind: "infantry", count: 4 }, defenders: { kind: "infantry", count: 4 }, zone: ZONE, season: "Long winter" });
  assert.equal(winter.from, "1916-11-01", "from the first day of the season, in the scenario's year");
  assert.notDeepEqual(winter.strength, open.strength, "the weather");
  const marsh = fight({ attackers: { kind: "infantry", count: 4 }, defenders: { kind: "infantry", count: 4 }, regionTypes: [{ id: "marsh", name: "Marsh", pathfindingSpeed: 0.3 }], regionType: "marsh" });
  assert.notDeepEqual(marsh.strength, open.strength, "the region type");
});
