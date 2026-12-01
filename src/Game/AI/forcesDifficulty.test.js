// Run: node --test src/Game/AI/forcesDifficulty.test.js
//
// The game's difficulty on the forces engine: the countries that fight a person are given the level's edge
// (runtime/forces/tilt.js) and led by the level's commander, a scenario's meant loser by the plainer one, and the
// story is told so.
import test from "node:test";
import assert from "node:assert/strict";
import { plainStaff } from "../../runtime/forces/staff.js";
import { createForcesRun } from "../../runtime/forces/run.js";
import { DIFFICULTY_EDGES, FAIR_EDGE, shortEdge } from "../../runtime/forces/tilt.js";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { COMMANDER_PLAINER, COMMANDER_SEARCH, COMMANDER_THOROUGH, commanderByDifficulty, facingPlayers, forcesInput, meantLosers, runTurnForces } from "./forcesTurn.js";
import { forcesDifficultyRule } from "./forcesApply.js";

const legend = { A: "Aland", B: "Borduria", C: "Cisland" };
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
    strengthOf: () => 1,
    militaryOf: () => null,
  },
  fromDate: "1941-06-22",
  toDate: "1941-07-22",
  seed: "campaign|4|1941-06-22",
  era: 2,
  ...more,
});

const invasion = () => {
  const kit = worldOf({ layout: ["ABB"], legend, wars: atWar });
  const troops = [kit.stand("Aland", 0, 0, { north: 0.1 }), kit.stand("Aland", 0, 0, { north: -0.1 })];
  kit.stand("Borduria", 0, 1);
  kit.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [kit.id(0, 1)] });
  return kit;
};

test("only the countries that fight a person are weighed, and nobody beside one or against another player", () => {
  const wars = [
    { id: "w1", status: "active", sideA: ["Aland", "Cisland"], sideB: ["Borduria"] },
    { id: "w2", status: "active", sideA: ["Dorland"], sideB: ["Eskaria"] },
    { id: "w3", status: "ended", sideA: ["Fenland"], sideB: ["Borduria"] },
  ];
  assert.deepEqual([...facingPlayers(wars, ["Borduria"])].sort(), ["aland", "cisland"]);
  assert.deepEqual([...facingPlayers(wars, ["Borduria", "Aland"])], [], "people on both sides: nobody is handicapped against another player");
  assert.deepEqual([...facingPlayers(wars, [])], []);
});

test("a scenario's meant loser is known in a war against its winner, whichever side began it", () => {
  const wars = [{ id: "w1", status: "active", sideA: ["Aland"], sideB: ["Borduria"] }];
  assert.deepEqual([...meantLosers(wars, [{ winner: "Borduria", loser: "Aland" }])], ["aland"]);
  assert.deepEqual([...meantLosers(wars, [{ winner: "Cisland", loser: "Aland" }])], [], "not in a war with its winner");
});

test("the commander by the level: plainer below Medium, the current one at it, every plan tried above it", () => {
  const facing = new Set(["aland"]);
  const searchOf = (difficulty, losers = new Set()) => commanderByDifficulty({ difficulty, facing, losers, pool: null }).searchOf;
  assert.equal(searchOf("easy")("Aland"), COMMANDER_PLAINER);
  assert.equal(searchOf("medium")("Aland"), COMMANDER_SEARCH);
  assert.equal(searchOf("hard")("Aland"), COMMANDER_THOROUGH);
  assert.equal(searchOf("impossible")("Aland"), COMMANDER_THOROUGH);
  assert.equal(searchOf("impossible")("Cisland"), COMMANDER_SEARCH, "one that fights no person is led as ever");
  assert.equal(searchOf("impossible", new Set(["aland"]))("Aland"), COMMANDER_PLAINER, "a meant loser is led by the plainer one at any level");
  // A command in two halves where the one chosen searches, and in one go where it does not.
  assert.equal(typeof commanderByDifficulty({ difficulty: "hard", facing, losers: new Set(), pool: null }).prepare, "function");
});

test("the edge reaches the troops: how hard they fight and are hurt, their pace, their mending and how many they field", () => {
  const input = forcesInput(turnOf(invasion(), { players: ["Borduria"], difficulty: "impossible" }));
  assert.deepEqual(input.edgeOf("Aland"), DIFFICULTY_EDGES.impossible);
  assert.deepEqual(input.edgeOf("Borduria"), FAIR_EDGE, "the player's own troops are given nothing");
  const run = createForcesRun(input);
  const aland = run.troops.find((troop) => troop.owner === "Aland");
  const fair = createForcesRun(forcesInput(turnOf(invasion(), { players: ["Borduria"], difficulty: "medium" }))).troops.find((troop) => troop.owner === "Aland");
  assert.ok(Math.abs(aland.quality - fair.quality * 1.75) < 1e-9);
  assert.ok(Math.abs(aland.toughness - fair.toughness * 1.75) < 1e-9);
  assert.ok(Math.abs(aland.speed - fair.speed * 1.4) < 1e-9);
  assert.equal(aland.mend, 2.5);
  assert.equal(input.armySizeOf("Aland"), Math.round(forcesInput(turnOf(invasion(), { players: ["Borduria"] })).armySizeOf("Aland") * 3));
  // And another edge beside it (a shortage) is multiplied in.
  const short = forcesInput(turnOf(invasion(), { players: ["Borduria"], difficulty: "hard", edgeOf: (owner) => (owner === "Aland" ? shortEdge(FAIR_EDGE, 1) : null) }));
  assert.ok(Math.abs(short.edgeOf("Aland").power - 1.15 * 0.85) < 1e-9);
});

test("the same war goes further for the side the level favours", async () => {
  const lost = async (difficulty, owner) => (await runTurnForces(turnOf(invasion(), { players: ["Borduria"], difficulty }))).losses.find((loss) => loss.owner === owner)?.strength ?? 0;
  const hard = await lost("impossible", "Aland");
  const soft = await lost("very-easy", "Aland");
  assert.ok(hard < soft, `the side that fights the player loses less where the level is harder: ${hard} against ${soft}`);
  // (The player's troops fare no better: what is left of them. What they lose counts what was made good of them before
  // they went, which a longer fight gives them more of.)
  const left = async (difficulty, owner) => (await runTurnForces(turnOf(invasion(), { players: ["Borduria"], difficulty }))).forces.formations.filter((formation) => formation.owner === owner).reduce((sum, formation) => sum + formation.strength, 0);
  assert.ok(await left("impossible", "Borduria") <= await left("very-easy", "Borduria"), "and the player's troops no better");
});

test("the story is told the level where it weighs the land war, and nothing at Medium", () => {
  const wars = [{ id: "w1", status: "active", sideA: ["Aland"], sideB: ["Borduria"] }];
  assert.match(forcesDifficultyRule("hard", { wars, players: ["Borduria"] }), /edge \(they fight at 115% of their strength/);
  assert.match(forcesDifficultyRule("easy", { wars, players: ["Borduria"] }), /holds back[^.]*plainer commander/);
  assert.equal(forcesDifficultyRule("medium", { wars, players: ["Borduria"] }), "");
  assert.equal(forcesDifficultyRule("hard", { wars, players: ["Cisland"] }), "", "nobody fights a person");
});
