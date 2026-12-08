// Run: node --test src/Game/AI/forcesWarFigures.test.js
//
// The forces engine's land war reaches the turn's weariness, war resources and peace, as the old battlefields' did:
// the men each country called up and was given back, the regions that changed hands, what hunger took, and how much
// each advanced (forcesTurn.js runTurnForces, forcesApply.js withForcesWar).
import test from "node:test";
import assert from "node:assert/strict";
import { applyForcesOp } from "../../runtime/forces/ops.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { plainStaff } from "../../runtime/forces/staff.js";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { withTurnWeariness } from "../../runtime/warWeariness.js";
import { demobilise, runTurnForces } from "./forcesTurn.js";
import { withForcesWar } from "./forcesApply.js";

const legend = { A: "Aland", B: "Borduria" };
const atWar = [war("Aland", "Borduria", { startedDate: "1941-06-01" })];

const turnOf = (kit, more = {}) => ({
  command: plainStaff,
  world: { forces: kit.forces, wars: kit.wars, fortifications: kit.fortifications, unitTypes: [] },
  atlas: kit.atlas,
  cities: [],
  readers: {
    controllerOf: (id) => kit.map.owners.get(id) ?? "",
    sovereignOf: (id) => kit.map.owners.get(id) ?? "",
    groupAreas: {},
    isGroup: () => false,
    groupOwnerOf: () => "",
    strengthOf: () => 0,
    militaryOf: () => null,
  },
  fromDate: "1941-06-22",
  toDate: "1941-07-22",
  seed: "campaign|4|1941-06-22",
  era: 2,
  ...more,
});

test("a run counts each country's days at war, those spent advancing, and what hunger took", async () => {
  const kit = worldOf({ layout: ["ABBB"], legend, wars: atWar });
  const troops = [kit.stand("Aland", 0, 0, { north: 0.1 }), kit.stand("Aland", 0, 0, { north: -0.1 })];
  kit.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [kit.id(0, 1)] });
  // (One of Borduria's far from any supply of its own, with none on it.)
  kit.stand("Aland", 0, 3, { stock: 0 });
  const result = await runTurnForces(turnOf(kit, { players: ["Aland"] }));
  const aland = result.effort.find((entry) => entry.name === "Aland");
  assert.ok(aland.troopDays > 0 && aland.warDays > 0, "days at war counted");
  assert.ok(aland.advanced > 0 && aland.advanced <= aland.troopDays, "and of them those advancing");
  const worn = result.attrition.find((entry) => entry.name === "Aland");
  assert.ok(worn.lost > 0, "the formation cut off on the enemy's ground wasted away");
  assert.ok(worn.men > 0 && worn.troopDays > 0 && worn.days === result.days);
});

test("formations stood down in the war room send their men home with the next turn, once", async () => {
  const kit = worldOf({ layout: ["AB"], legend, wars: [] });
  const one = kit.stand("Aland", 0, 0);
  kit.stand("Aland", 0, 0, { north: 0.2 });
  const stood = applyForcesOp(kit.forces, { op: "standdown", units: [one.id] }, { player: "Aland", date: "1941-06-20" });
  assert.equal(stood.error, undefined);
  assert.deepEqual(stood.forces.returned, [{ owner: "Aland", strength: 100 }]);
  kit.forces = stood.forces;
  const result = await runTurnForces(turnOf(kit, { players: ["Aland"] }));
  const home = result.manpower.find((entry) => entry.name === "Aland");
  assert.ok(home.returned > 0, "their men are given back to their people");
  assert.deepEqual(result.forces.returned, [], "and the next turn gives them back no more");
});

test("a country nobody plays whose war is over goes home to its peacetime army", () => {
  const kit = worldOf({ layout: ["AB"], legend, wars: [] });
  for (let at = 0; at < 6; at += 1) kit.stand("Aland", 0, 0, { north: at * 0.05, mode: "station" });
  const sent = kit.stand("Aland", 0, 0, { north: -0.3 });
  kit.order({ owner: "Aland", kind: "hold", units: [sent.id], to: [sent.lng, sent.lat] });
  const forces = normalizeForces(kit.forces);
  const peace = demobilise(forces, { foughtIn: new Set(["aland"]), fights: () => false, players: [], weightOf: () => 0 });
  assert.ok(peace.forces.formations.length < forces.formations.length, "the army is brought down");
  assert.ok(peace.forces.formations.some((formation) => formation.id === sent.id), "those sent somewhere are never stood down here");
  assert.ok(peace.home.get("aland").strength > 0, "and their men go home");
  assert.equal(demobilise(forces, { foughtIn: new Set(["aland"]), fights: () => true, weightOf: () => 0 }).forces, forces, "not while it still fights");
  assert.equal(demobilise(forces, { foughtIn: new Set(["aland"]), fights: () => false, players: ["Aland"], weightOf: () => 0 }).forces, forces, "nor a player's");
  assert.equal(demobilise(forces, { foughtIn: new Set(), fights: () => false, weightOf: () => 0 }).forces, forces, "nor one that was at peace all along");
});

test("the turn's weariness reads the forces war: ground lost and men called up weary a country", () => {
  const turnForces = {
    manpower: [{ name: "Borduria", drawn: 200000, returned: 0 }],
    flips: [{ kind: "control", regionId: "b1", from: "Borduria", to: "Aland" }],
    attrition: [{ name: "Borduria", lost: 300, men: 36000, troopDays: 300, harshDays: 0, days: 30 }],
    effort: [{ name: "Aland", advanced: 20, troopDays: 60, warDays: 30 }],
  };
  // (The old engine's run with the forces engine on: no land of its own, a blockade at sea.)
  const fronts = { manpower: [], flips: [], attrition: [], effort: [], sea: { blockades: [] } };
  const merged = withForcesWar(fronts, turnForces);
  assert.equal(merged.sea, fronts.sea, "the sea's as it was");
  assert.equal(merged.flips.length, 1);
  assert.equal(withForcesWar(fronts, null), fronts);
  const wars = [{ id: "w", status: "active", sideA: ["Aland"], sideB: ["Borduria"] }];
  const read = (figures) => withTurnWeariness([], { days: 30, wars, manpower: figures.manpower, peopleOf: () => 10000000, flips: figures.flips, heldBy: () => 4, attrition: figures.attrition });
  const without = read(fronts).find((entry) => entry.country === "Borduria")?.value ?? 0;
  const withWar = read(merged).find((entry) => entry.country === "Borduria")?.value ?? 0;
  assert.ok(withWar > without + 5, `weariness ${withWar} against ${without} with the forces war left out`);
});
