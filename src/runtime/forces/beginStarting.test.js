// Run: node --test src/runtime/forces/beginStarting.test.js
// The forces a scenario's author placed (world.startingForces: runtime/startingForces.js), as the engine first finds
// them (begin.js beginForces), and its fronts stood up beside them (scenarioFronts.js).
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeUnitTypes } from "../unitTypes.js";
import { normalizeWorldState } from "../gameState.js";
import { normalizeScenarioFronts } from "../fronts/scenarioFronts.js";
import { beginForces, placedArmsOf, placedLandOf } from "./begin.js";
import { BASE_WORKS_MOST, FIELD_WORKS_MOST } from "./constants.js";
import { scenarioFrontsOnForces } from "./scenarioFronts.js";
import { standingSizeOf } from "./muster.js";
import { worldOf } from "./testKit.js";

const legend = { A: "Aland", I: "Isla", B: "Borduria" };
const strait = () => ["AAB~~~~~~~II", "AAB~~~~~~~II", "AAA~~~~~~~II"];
const hit = (hits, power, reach = 0) => ({ hits, power, reach });
const unitTypes = normalizeUnitTypes([
  { name: "Cruiser", base: "naval", role: "capital", pace: 500, share: 1, weapons: [hit("ships", 1, 150)] },
  { name: "Carrier", base: "naval", role: "carrier", pace: 500, carries: { what: "aircraft", count: 2 } },
  { name: "Fighter", base: "air", role: "fighter", range: 600, weapons: [hit("aircraft", 1.2)] },
  { name: "Deck strike", base: "air", role: "strike", range: 500, basing: "deck", weapons: [hit("ships", 1.6)] },
]);
const id = (name) => unitTypes.find((type) => type.name === name).id;

const setup = () => {
  const map = worldOf({ layout: strait(), legend, step: 1 });
  const holderOf = (region) => map.map.owners.get(map.atlas.regions[region].id) ?? "";
  const at = (row, col) => ({ lng: map.place(row, col)[0], lat: map.place(row, col)[1] });
  const begin = (world, more = {}) => beginForces({ world: normalizeWorldState({ unitTypes, ...world }), atlas: map.atlas, holderOf, weightOf: () => 3, era: 2, navies: true, air: true, unitTypes, ...more });
  return { map, holderOf, at, begin };
};

test("placed formations stand as placed: in the mode they were given, dug in as deep, in their author's armies under their generals", () => {
  const { map, at, begin } = setup();
  const startingForces = {
    armies: [{ id: "a1", owner: "Aland", name: "First Army", general: "Joffre" }, { id: "empty", owner: "Aland", name: "Nobody's", general: "Nobody" }],
    formations: [
      { id: "f1", owner: "Aland", kind: "infantry", name: "I Corps", strength: 90, ...at(0, 0), mode: "defend", works: 2, army: "a1" },
      { id: "f2", owner: "Aland", kind: "armor", name: "Cavalry Corps", strength: 100, ...at(1, 1), army: "a1" },
      { id: "f3", owner: "Aland", kind: "garrison", name: "Fortress", strength: 100, ...at(2, 1), mode: "station", works: 3 },
    ],
  };
  const { forces, carried } = begin({ startingForces });
  const aland = forces.formations.filter((formation) => formation.owner === "Aland");
  assert.deepEqual(aland.map((formation) => formation.name), ["I Corps", "Cavalry Corps", "Fortress"], "exactly as placed: no army raised beside them");
  const [corps, cavalry, fortress] = aland;
  assert.deepEqual([corps.mode, corps.works, corps.strength, corps.kind], ["defend", FIELD_WORKS_MOST, 90, "infantry"]);
  assert.deepEqual([cavalry.mode ?? "ease", cavalry.works, cavalry.kind], ["ease", 0, "armor"]);
  assert.deepEqual([fortress.mode, fortress.works], ["station", BASE_WORKS_MOST]);
  assert.equal(map.atlas.regionAt(corps.lng, corps.lat), map.region(0, 0), "where it was placed");
  // Its author's army: its formations in it, under its general. An army he put nobody in is none.
  assert.equal(forces.armies.length, 1);
  assert.deepEqual([forces.armies[0].owner, forces.armies[0].name, forces.armies[0].general], ["Aland", "First Army", "Joffre"]);
  assert.deepEqual(aland.filter((formation) => formation.army === forces.armies[0].id).map((formation) => formation.name), ["I Corps", "Cavalry Corps"]);
  assert.equal(carried.taken, 3);
  // Borduria, which placed nothing, has the army it keeps in peace.
  assert.equal(forces.formations.filter((formation) => formation.owner === "Borduria").length, standingSizeOf(3));
});

test("placed fleets lie at sea or in port, patrolling where told; wings at an airfield or aboard their named carrier; each arm exactly as placed", () => {
  const { map, at, begin } = setup();
  const startingForces = {
    fleets: [
      { id: "home", owner: "Aland", unitType: id("Cruiser"), name: "Home Fleet", strength: 80, ...at(1, 5), at: "sea", patrol: true },
      { id: "ark", owner: "Aland", unitType: id("Carrier"), name: "Ark Royal", strength: 100, ...at(2, 6), at: "port" },
      { id: "eagle", owner: "Aland", unitType: id("Carrier"), name: "Eagle", strength: 100, ...at(0, 7), at: "sea" },
    ],
    wings: [
      // Placed beside the Eagle, put on the Ark Royal.
      { id: "w1", owner: "Aland", unitType: id("Deck strike"), name: "Deck group", strength: 80, ...at(0, 7), carrier: "ark" },
      { id: "w2", owner: "Isla", unitType: id("Fighter"), name: "Isla Air Arm", strength: 100, ...at(1, 10), grounded: true },
    ],
  };
  const { forces } = begin({ startingForces });
  const fleet = (name) => forces.fleets.find((entry) => entry.name === name);
  assert.equal(fleet("Home Fleet").order?.kind, "patrol");
  assert.equal(fleet("Home Fleet").state, "at-sea");
  assert.equal(fleet("Ark Royal").state, "in-port", "in its country's harbour nearest where it was put");
  assert.deepEqual([fleet("Ark Royal").lng, fleet("Ark Royal").lat], fleet("Ark Royal").port);
  assert.ok(Math.abs(fleet("Ark Royal").lng - map.place(2, 6)[0]) > 0.5, "not where it was drawn, out at sea");
  assert.equal(fleet("Eagle").state, "at-sea");
  // Aland placed fleets: none raised for it. Isla placed none: its peacetime navy.
  assert.equal(forces.fleets.filter((entry) => entry.owner === "Aland").length, 3);
  assert.ok(forces.fleets.some((entry) => entry.owner === "Isla"));
  const group = forces.wings.find((wing) => wing.name === "Deck group");
  assert.equal(forces.fleets.find((entry) => entry.id === group.deck)?.name, "Ark Royal");
  const arm = forces.wings.find((wing) => wing.name === "Isla Air Arm");
  assert.equal(arm.mission?.kind, "grounded");
  assert.ok(!arm.deck);
  // Isla placed one wing: it has that one; Aland placed one: that one. Borduria placed none: its peacetime air force.
  assert.equal(forces.wings.filter((wing) => wing.owner === "Isla").length, 1);
  assert.equal(forces.wings.filter((wing) => wing.owner === "Aland").length, 1);
  assert.ok(forces.wings.some((wing) => wing.owner === "Borduria"));
  // Each arm by itself: Aland placed no formations, so it has its army.
  assert.ok(forces.formations.some((formation) => formation.owner === "Aland"));
  assert.deepEqual(Object.fromEntries(Object.entries(placedArmsOf(normalizeWorldState({ unitTypes, startingForces }))).map(([arm, set]) => [arm, [...set].sort()])), { land: [], sea: ["aland"], air: ["aland", "isla"] });
});

test("the placed forces are read once: a world whose forces have been found makes nothing of them again", () => {
  const { at, begin } = setup();
  const startingForces = { formations: [{ id: "f1", owner: "Aland", name: "I Corps", ...at(0, 0) }], fleets: [{ id: "s1", owner: "Aland", name: "Home Fleet", ...at(1, 5) }], wings: [{ id: "w1", owner: "Aland", name: "Wing", ...at(0, 1), unitType: id("Fighter") }] };
  const first = begin({ startingForces });
  const again = begin({ startingForces, forces: first.forces });
  assert.deepEqual(again.forces.formations.length, first.forces.formations.length);
  assert.deepEqual(again.forces.fleets.length, first.forces.fleets.length);
  assert.deepEqual(again.forces.wings.length, first.forces.wings.length);
  // Without navies or aircraft, the placed ships and wings are none of the war's.
  const plain = begin({ startingForces }, { navies: false, air: false });
  assert.equal(plain.forces.fleets.length, 0);
  assert.equal(plain.forces.wings.length, 0);
  assert.deepEqual(plain.forces.formations.filter((formation) => formation.owner === "Aland").map((formation) => formation.name), ["I Corps"]);
});

test("a world with no starting forces begins as it always did", () => {
  const { begin } = setup();
  const bare = begin({});
  const empty = begin({ startingForces: { formations: [], fleets: [], wings: [], armies: [] } });
  assert.deepEqual(empty.forces, bare.forces);
  assert.equal(normalizeWorldState({ startingForces: { formations: [] } }).startingForces, null, "a world that places none keeps none");
  assert.equal(Object.hasOwn(normalizeWorldState({}), "startingForces"), false);
});

// ---- fronts ---------------------------------------------------------------------------------------------------------

const frontScene = () => {
  const world = worldOf({ layout: ["AAABBBCC", "AAABBBCC"], legend: { A: "Aland", B: "Borduria", C: "Cisland" }, step: 1 });
  const holderOf = (index) => world.map.owners.get(world.atlas.regions[index].id) ?? "";
  return { world, holderOf };
};

test("a front's member given a count of its own stands that many; the rest of its side share the side's", () => {
  const { world, holderOf } = frontScene();
  const fronts = normalizeScenarioFronts([{ name: "East", sides: [["Borduria"], ["Aland", "Cisland"]], war: true, troops: [3, 0], stance: ["hold", "hold"], generals: [[], []], counts: [{}, { cisland: 5 }] }]);
  assert.deepEqual(fronts[0].counts, [{}, { Cisland: 5 }], "kept by the member's name as its side spells it");
  const stood = scenarioFrontsOnForces({ forces: world.forces, fronts, atlas: world.atlas, holderOf, era: 2 });
  const count = (owner) => stood.stood.filter((entry) => entry.owner === owner).reduce((sum, entry) => sum + entry.count, 0);
  assert.equal(count("Cisland"), 5);
  assert.equal(count("Borduria"), 3);
  assert.ok(count("Aland") >= 1, "Aland, given none, as many as hold its line");
  // Without counts, the same front as before.
  const plain = normalizeScenarioFronts([{ ...fronts[0], counts: undefined }]);
  assert.equal(plain[0].counts, undefined);
});

test("a front's generals command armies named as their author named them, else for the front", () => {
  const { world, holderOf } = frontScene();
  const fronts = normalizeScenarioFronts([{ name: "Western Front", sides: [["Aland"], ["Borduria"]], war: true, troops: [4, 2], stance: ["dig in", "hold"], generals: [["Foch", "Haig"], ["Moltke"]], armies: [["Army of the North", ""], []] }]);
  assert.deepEqual(fronts[0].armies, [["Army of the North", ""], [""]]);
  const stood = scenarioFrontsOnForces({ forces: world.forces, fronts, atlas: world.atlas, holderOf, era: 2 });
  const armies = stood.forces.armies.map((army) => [army.owner, army.name, army.general]).sort();
  assert.deepEqual(armies, [["Aland", "Army of the North", "Foch"], ["Aland", "Western Front", "Haig"], ["Borduria", "Western Front", "Moltke"]]);
});

test("a member whose army the author placed stands only its own on a front: none raised for it", () => {
  const { world, holderOf } = frontScene();
  world.stand("Aland", 0, 0);
  const fronts = normalizeScenarioFronts([{ name: "East", sides: [["Aland"], ["Borduria"]], war: true, troops: [4, 2], stance: ["hold", "hold"], generals: [[], []] }]);
  const asPlaced = placedLandOf({ startingForces: { formations: [{ owner: "aland" }] } });
  const stood = scenarioFrontsOnForces({ forces: world.forces, fronts, atlas: world.atlas, holderOf, era: 2, asPlaced });
  assert.equal(stood.forces.formations.filter((formation) => formation.owner === "Aland").length, 1, "its one placed formation, and no more");
  assert.equal(stood.stood.find((entry) => entry.owner === "Aland").raised, 0);
  assert.equal(stood.forces.formations.filter((formation) => formation.owner === "Borduria").length, 2, "the other side as before");
});

test("a group may be a side: its formations stand on the border of the area it controls", () => {
  const world = worldOf({ layout: ["AAABBB", "AAABBB"], legend: { A: "Aland", B: "Borduria" }, step: 1 });
  // The Free Corps controls Borduria's two western regions.
  const area = new Set([world.id(0, 3), world.id(1, 3)]);
  const holderOf = (index) => (area.has(world.atlas.regions[index].id) ? "Free Corps" : world.map.owners.get(world.atlas.regions[index].id) ?? "");
  const fronts = normalizeScenarioFronts([{ name: "The Rising", sides: [["Free Corps"], ["Aland"]], war: true, troops: [2, 2], stance: ["hold", "hold"], generals: [[], []] }]);
  const stood = scenarioFrontsOnForces({ forces: world.forces, fronts, atlas: world.atlas, holderOf, era: 2 });
  const corps = stood.forces.formations.filter((formation) => formation.owner === "Free Corps");
  assert.equal(corps.length, 2);
  assert.ok(corps.every((formation) => area.has(world.atlas.regions[world.atlas.regionAt(formation.lng, formation.lat)].id)));
  assert.deepEqual(stood.wars[0].sideA, ["Free Corps"]);
});
