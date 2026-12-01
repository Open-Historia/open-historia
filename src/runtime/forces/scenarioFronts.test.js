// Run: node --test src/runtime/forces/scenarioFronts.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeScenarioFronts } from "../fronts/scenarioFronts.js";
import { scenarioFrontsOnForces } from "./scenarioFronts.js";
import { plainStaff } from "./staff.js";
import { forcesForViewer, normalizeForces } from "./state.js";
import { worldOf } from "./testKit.js";
import { runTurnForces } from "../../Game/AI/forcesTurn.js";

const legend = { A: "Aland", B: "Borduria" };
const front = (extra = {}) => normalizeScenarioFronts([{ name: "The Western Front", sides: [["Aland"], ["Borduria"]], war: true, troops: [4, 0], stance: ["dig in", "advance"], generals: [[], []], ...extra }]);

const scene = () => {
  const world = worldOf({ layout: ["AAABBB", "AAABBB"], legend, step: 1 });
  world.stand("Aland", 0, 0);
  world.stand("Aland", 1, 0);
  const holderOf = (index) => world.map.owners.get(world.atlas.regions[index].id) ?? "";
  return { world, holderOf };
};

test("a scenario's front stands on the border from the first day: formations dug in on the line, under their stance", () => {
  const { world, holderOf } = scene();
  const stood = scenarioFrontsOnForces({ forces: world.forces, fronts: front(), atlas: world.atlas, holderOf, wars: [], date: "1916-02-21", era: 1 });
  // The war its front is fought in is written into the ledger.
  assert.equal(stood.wars.length, 1);
  assert.deepEqual([stood.wars[0].sideA, stood.wars[0].sideB], [["Aland"], ["Borduria"]]);
  const forces = stood.forces;
  const aland = forces.formations.filter((formation) => formation.owner === "Aland");
  const borduria = forces.formations.filter((formation) => formation.owner === "Borduria");
  // As many as the author said: its two own, and two raised on the line.
  assert.equal(aland.length, 4);
  // Borduria, of which he said none: as many as hold its line as one.
  assert.ok(borduria.length >= 1);
  // On the border, on its own ground, dug in.
  for (const formation of aland) {
    const region = world.atlas.regionAt(formation.lng, formation.lat);
    assert.equal(holderOf(region), "Aland");
    assert.ok([world.region(0, 2), world.region(1, 2)].includes(region), "on the border region");
    assert.ok(formation.works > 0);
  }
  // Told what the author said, as the story's: digging in along the line, and taking the ground across it.
  const dig = forces.orders.find((order) => order.owner === "Aland");
  assert.equal(dig.kind, "dig");
  assert.equal(dig.by, "story");
  assert.ok(Array.isArray(dig.path) && dig.path.length >= 2);
  const take = forces.orders.find((order) => order.owner === "Borduria");
  assert.equal(take.kind, "take");
  assert.deepEqual([...take.regions].sort(), [world.id(0, 2), world.id(1, 2)].sort());
  // And each staff stands under its stance.
  assert.deepEqual(forces.stances, { Aland: "defend", Borduria: "attack" });
  assert.equal(stood.stood.length, 2);
  // A country's stance is its own in a shared game.
  assert.equal(forcesForViewer(forces, "Aland").stances, undefined);
  // Kept as the world keeps forces.
  assert.deepEqual(normalizeForces(JSON.parse(JSON.stringify(forces))).stances, forces.stances);
});

test("a front a player stands on is his own order, and his country has no stance; a border at peace is held", () => {
  const { world, holderOf } = scene();
  const played = scenarioFrontsOnForces({ forces: world.forces, fronts: front(), atlas: world.atlas, holderOf, players: ["Aland"], date: "1916-02-21", era: 1 });
  assert.equal(played.forces.orders.find((order) => order.owner === "Aland").by, "player");
  assert.deepEqual(played.forces.stances, { Borduria: "attack" });
  const peace = scenarioFrontsOnForces({ forces: world.forces, fronts: front({ war: false, stance: ["dig in", "advance"] }), atlas: world.atlas, holderOf, date: "1950-01-01", era: 2 });
  assert.deepEqual(peace.wars, []);
  assert.deepEqual(peace.forces.orders.map((order) => order.kind).sort(), ["dig", "hold"]);
  assert.equal(peace.forces.stances, undefined);
});

test("a stance stands from turn to turn until an event changes it, or its country is at war no more", async () => {
  const { world, holderOf } = scene();
  const stood = scenarioFrontsOnForces({ forces: world.forces, fronts: front({ stance: ["hold", "hold"] }), atlas: world.atlas, holderOf, date: "1916-02-21", era: 1 });
  const turn = (extra = {}) => runTurnForces({
    command: plainStaff,
    world: { forces: stood.forces, wars: stood.wars, fortifications: [], unitTypes: [] },
    atlas: world.atlas,
    readers: { controllerOf: (id) => world.map.owners.get(id) ?? "", sovereignOf: (id) => world.map.owners.get(id) ?? "", groupAreas: {}, isGroup: () => false, groupOwnerOf: () => "", strengthOf: () => 0, militaryOf: () => null },
    fromDate: "1916-02-21",
    toDate: "1916-02-24",
    seed: "c|2|1916-02-21",
    era: 1,
    ...extra,
  });
  // Under "defend" neither staff sends anybody to take anything.
  const quiet = await turn();
  assert.equal(quiet.forces.orders.some((order) => order.by === "staff" && order.kind === "take"), false);
  assert.deepEqual(quiet.forces.stances, { Aland: "defend", Borduria: "defend" });
  // The story leans on Borduria: its stance is gone, Aland's stands.
  const leaned = await turn({ events: [{ id: "e1", date: "1916-02-22", impacts: { forces: ["posture~Borduria~attack"] } }] });
  assert.deepEqual(leaned.forces.stances, { Aland: "defend" });
  // The war over: no stance stands.
  const peace = await turn({ warsAfter: stood.wars.map((war) => ({ ...war, status: "ended", endedDate: "1916-02-22" })) });
  assert.equal(peace.forces.stances, undefined);
});
