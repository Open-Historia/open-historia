// Run: node --test src/runtime/forces/scenarioFronts.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeScenarioFronts } from "../fronts/scenarioFronts.js";
import { scenarioFrontsOnForces, scenarioStances } from "./scenarioFronts.js";
import { plainStaff } from "./staff.js";
import { forcesForViewer, normalizeForces } from "./state.js";
import { worldOf } from "./testKit.js";
import { runTurnForces } from "../../Game/AI/forcesTurn.js";

const legend = { A: "Aland", B: "Borduria" };
const front = (extra = {}) => normalizeScenarioFronts([{ name: "The Western Front", sides: [["Aland"], ["Borduria"]], war: true, troops: [4, 0], stance: ["dig in", "advance"], generals: [[], []], ...extra }]);

const postures = (forces) => forces.postures.map((entry) => [entry.owner, entry.posture, entry.since]);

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
  // And each staff stands under its stance: a posture, as the story's are, from the game's first day.
  assert.deepEqual(postures(forces), [["Aland", "defend", "1916-02-21"], ["Borduria", "attack", "1916-02-21"]]);
  assert.equal(stood.stood.length, 2);
  // A country's posture is its own in a shared game.
  assert.deepEqual(postures(forcesForViewer(forces, "Aland")), [["Aland", "defend", "1916-02-21"]]);
  assert.deepEqual(forcesForViewer(forces, "Cisland").postures, []);
  // Kept as the world keeps forces.
  assert.deepEqual(normalizeForces(JSON.parse(JSON.stringify(forces))).postures, forces.postures);
  // A save from before stances were postures has them read as postures, a later posture of the story's over them.
  assert.deepEqual(postures(normalizeForces({ stances: { Aland: "defend", Borduria: "attack", Cisland: "nonsense" }, postures: [{ owner: "Borduria", posture: "all-out", since: "1916-03-01" }] })), [["Aland", "defend", ""], ["Borduria", "all-out", "1916-03-01"]]);
  assert.equal(normalizeForces({ stances: { Aland: "defend" } }).stances, undefined);
});

test("a front a player stands on is his own order, and his country has no stance; a border at peace is held", () => {
  const { world, holderOf } = scene();
  const played = scenarioFrontsOnForces({ forces: world.forces, fronts: front(), atlas: world.atlas, holderOf, players: ["Aland"], date: "1916-02-21", era: 1 });
  assert.equal(played.forces.orders.find((order) => order.owner === "Aland").by, "player");
  assert.deepEqual(postures(played.forces), [["Borduria", "attack", "1916-02-21"]]);
  const peace = scenarioFrontsOnForces({ forces: world.forces, fronts: front({ war: false, stance: ["dig in", "advance"] }), atlas: world.atlas, holderOf, date: "1950-01-01", era: 2 });
  assert.deepEqual(peace.wars, []);
  assert.deepEqual(peace.forces.orders.map((order) => order.kind).sort(), ["dig", "hold"]);
  assert.deepEqual(peace.forces.postures, []);
});

test("a stance stands from turn to turn until an event changes it, or its country is at war no more", async () => {
  const { world, holderOf } = scene();
  const stood = scenarioFrontsOnForces({ forces: world.forces, fronts: front({ stance: ["dig in", "dig in"] }), atlas: world.atlas, holderOf, date: "1916-02-21", era: 1 });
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
  assert.deepEqual(postures(quiet.forces), [["Aland", "defend", "1916-02-21"], ["Borduria", "defend", "1916-02-21"]]);
  // The story leans on Borduria: its posture is the story's from that day, Aland's stands.
  const leaned = await turn({ events: [{ id: "e1", date: "1916-02-22", impacts: { forces: ["posture~Borduria~attack"] } }] });
  assert.deepEqual(postures(leaned.forces), [["Aland", "defend", "1916-02-21"], ["Borduria", "attack", "1916-02-22"]]);
  // The war over: no posture stands.
  const peace = await turn({ warsAfter: stood.wars.map((war) => ({ ...war, status: "ended", endedDate: "1916-02-22" })) });
  assert.deepEqual(peace.forces.postures, []);
});

test("a front left at \"hold\", as the Workshop adds one, is the opening order only: no stance stands, and each staff judges its war", () => {
  const { world, holderOf } = scene();
  const fronts = front({ stance: ["hold", "hold"] });
  const stood = scenarioFrontsOnForces({ forces: world.forces, fronts, atlas: world.atlas, holderOf, date: "1916-02-21", era: 1 });
  assert.deepEqual(stood.forces.postures, []);
  assert.ok(stood.forces.orders.some((order) => order.kind === "hold"), "the line is held from the first day");
  assert.equal(scenarioStances(fronts)("Aland"), "");
  assert.equal(scenarioStances(front())("Aland"), "defend", "dig in is a stance the author chose: it stands");
  assert.equal(scenarioStances(front())("Borduria"), "attack");
});

test("land 0 is no army: a front's side that keeps none has nobody raised on its line, only its own stood there", () => {
  const { world, holderOf } = scene();
  // (Game/AI/forcesTurn.js menOfPeople: Aland's land figure is 0.)
  const menOf = (name) => (name === "Aland" ? 0 : Infinity);
  const stood = scenarioFrontsOnForces({ forces: world.forces, fronts: front(), atlas: world.atlas, holderOf, wars: [], date: "1916-02-21", era: 1, menOf });
  const aland = stood.forces.formations.filter((formation) => formation.owner === "Aland");
  assert.equal(aland.length, 2, "its own two, and none raised");
  assert.ok(aland.every((formation) => formation.works > 0), "stood on the line");
  assert.ok(stood.forces.formations.some((formation) => formation.owner === "Borduria"));
  // One with none at all stands nobody there.
  const bare = worldOf({ layout: ["AAABBB", "AAABBB"], legend, step: 1 });
  const none = scenarioFrontsOnForces({ forces: bare.forces, fronts: front(), atlas: bare.atlas, holderOf: (index) => bare.map.owners.get(bare.atlas.regions[index].id) ?? "", wars: [], date: "1916-02-21", era: 1, menOf });
  assert.equal(none.forces.formations.filter((formation) => formation.owner === "Aland").length, 0);
  assert.ok(!none.forces.orders.some((order) => order.owner === "Aland"));
});

test("a front's generals become named armies: each side's formations there, from the northernmost or westernmost, under each in turn", () => {
  const { world, holderOf } = scene();
  const fronts = front({ generals: [["Foch", "Pétain"], ["Falkenhayn"]] });
  const { forces } = scenarioFrontsOnForces({ forces: world.forces, fronts, atlas: world.atlas, holderOf, wars: [], date: "1916-02-21", era: 1 });
  const armyOf = (formation) => forces.armies.find((army) => army.id === formation.army);
  const aland = forces.formations.filter((formation) => formation.owner === "Aland");
  assert.deepEqual(forces.armies.map((army) => [army.owner, army.name, army.general]), [["Aland", "The Western Front", "Foch"], ["Aland", "The Western Front", "Pétain"], ["Borduria", "The Western Front", "Falkenhayn"]]);
  // The line runs north and south: Foch has the northern half of Aland's four, Pétain the southern.
  const by = (general) => aland.filter((formation) => armyOf(formation)?.general === general);
  assert.deepEqual([by("Foch").length, by("Pétain").length], [2, 2]);
  assert.ok(Math.min(...by("Foch").map((formation) => formation.lat)) >= Math.max(...by("Pétain").map((formation) => formation.lat)));
  assert.ok(forces.formations.filter((formation) => formation.owner === "Borduria").every((formation) => armyOf(formation)?.general === "Falkenhayn"));
  // A command left unnamed is left loose; a side with no names has no armies.
  const loose = scenarioFrontsOnForces({ forces: world.forces, fronts: front({ generals: [["", "Pétain"], []] }), atlas: world.atlas, holderOf, wars: [], date: "1916-02-21", era: 1 }).forces;
  assert.deepEqual(loose.armies.map((army) => army.general), ["Pétain"]);
  assert.equal(loose.formations.filter((formation) => formation.owner === "Aland" && !formation.army).length, 2);
  // Kept as the world keeps forces, and seen by its own country alone.
  assert.deepEqual(normalizeForces(JSON.parse(JSON.stringify(forces))).armies, forces.armies);
  assert.deepEqual(forcesForViewer(forces, "Borduria").armies.map((army) => army.general), ["Falkenhayn"]);
});

test("a member's stretch of a front: each of its border regions' own part of the line, and none where it shares no border", async () => {
  const { stretchOf } = await import("./scenarioFronts.js");
  const world = worldOf({ layout: ["AAABBB.CC", "AAABBB.CC"], legend: { ...legend, C: "Cisland" }, step: 1 });
  const holderOf = (index) => world.map.owners.get(world.atlas.regions[index].id) ?? "";
  const stretch = stretchOf(world.atlas, 1, holderOf, "Aland", new Set(["borduria"]));
  // Its two regions on the border, each with a line of its own; together the places it stands on.
  assert.equal(stretch.paths.length, 2);
  assert.deepEqual(stretch.paths.flat(), stretch.places);
  for (const path of stretch.paths) assert.ok(path.length >= 1);
  assert.ok(stretch.km > 0);
  // Cisland lies across the sea from Aland: the two share no border, and Aland stands nobody against it.
  assert.equal(stretchOf(world.atlas, 1, holderOf, "Aland", new Set(["cisland"])), null);
});
