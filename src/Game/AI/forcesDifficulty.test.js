// Run: node --test src/Game/AI/forcesDifficulty.test.js
//
// The game's difficulty on the forces engine: the countries that fight a person are given the level's edge
// (runtime/forces/tilt.js), and that is all it gives them: every country nobody plays is led by the one commander, a
// scenario's meant loser by the plain staff, and the story is told the edge.
import test from "node:test";
import assert from "node:assert/strict";
import { createStaff, plainStaff } from "../../runtime/forces/staff.js";
import { createForcesRun } from "../../runtime/forces/run.js";
import { DIFFICULTY_EDGES, FAIR_EDGE, shortEdge } from "../../runtime/forces/tilt.js";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { facingPlayers, forcesInput, gameCommander, meantLosers, runTurnForces } from "./forcesTurn.js";
import { RETHINK_DAYS, forcesRethinkOf } from "../../runtime/forces/edge.js";
import { STAFF_EVERY_DAYS } from "../../runtime/forces/constants.js";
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

test("one commander at every level, which tries nothing out; a meant loser is led by the plain staff", () => {
  const command = gameCommander({ losers: new Set(["aland"]) });
  assert.equal(command.leaderOf("Borduria"), "learnt");
  assert.equal(command.leaderOf("Aland"), "plain", "a meant loser is led by the plain staff");
  // A command in one go: no copies of the war are tried in a turn.
  assert.equal(command.prepare, undefined);
  // And the level changes nothing of who commands: a turn's staff is given the same at every one.
  for (const difficulty of ["very-easy", "medium", "impossible"]) {
    const input = forcesInput(turnOf(invasion(), { command: null, players: ["Borduria"], difficulty }));
    // (It keeps nothing of its own, no budget of trying nor its last looks: those are the world's, run.staffs.)
    assert.equal(input.staff.kept().command, null, difficulty);
  }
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
  // (And the exchange goes its way: what it loses for each of the player's lost is the less. What the player's troops
  // lose alone goes by how the fight went, not only by how hard: driven back faster at long odds they stand less long.)
  const exchange = async (difficulty) => (await lost(difficulty, "Aland")) / Math.max(1e-9, await lost(difficulty, "Borduria"));
  assert.ok(await exchange("impossible") < await exchange("very-easy"), "and the exchange goes its way");
});

test("the story is told the level where it weighs the land war, and nothing at Medium", () => {
  const wars = [{ id: "w1", status: "active", sideA: ["Aland"], sideB: ["Borduria"] }];
  assert.match(forcesDifficultyRule("hard", { wars, players: ["Borduria"] }), /edge \(they fight at 115% of their strength/);
  assert.match(forcesDifficultyRule("easy", { wars, players: ["Borduria"] }), /holds back the troops/);
  assert.equal(forcesDifficultyRule("medium", { wars, players: ["Borduria"] }), "");
  assert.doesNotMatch(forcesDifficultyRule("impossible", { wars, players: ["Borduria"] }), /commander/, "the level gives an edge, and no other commander");
  assert.equal(forcesDifficultyRule("hard", { wars, players: ["Cisland"] }), "", "nobody fights a person");
});

test("the commanders that fight a person can be made to look at their war less often by level; nobody else is slowed", () => {
  const wars = [
    { id: "w1", status: "active", sideA: ["Aland", "Cisland"], sideB: ["Borduria"] },
    { id: "w2", status: "active", sideA: ["Dorland"], sideB: ["Eskaria"] },
  ];
  // Never quicker on a lower level; Hard and above, and no level, at the staff's own pace. (Every level at the staff's
  // pace for now: edge.js RETHINK_DAYS, measured.)
  const days = ["very-easy", "easy", "medium", "hard", "very-hard", "impossible"].map((level) => RETHINK_DAYS[level]);
  for (let at = 1; at < days.length; at += 1) assert.ok(days[at] <= days[at - 1], `${days}`);
  for (const level of ["hard", "very-hard", "impossible", ""]) assert.equal(forcesRethinkOf({ difficulty: level, players: ["Borduria"], wars }), STAFF_EVERY_DAYS, level || "no level");
  // The lever, with a table of days that slows the lowest level.
  const table = { ...RETHINK_DAYS, "very-easy": 20 };
  const every = forcesRethinkOf({ difficulty: "very-easy", players: ["Borduria"], wars, except: new Set(["cisland"]), table });
  assert.equal(every("Aland"), 20, "a commander that fights the player is slowed");
  assert.equal(every("Cisland"), STAFF_EVERY_DAYS, "a meant loser, led by the plain staff, is not");
  assert.equal(every("Dorland"), STAFF_EVERY_DAYS, "a war between countries nobody plays is fought at full strength");
  assert.equal(every("Borduria"), STAFF_EVERY_DAYS);
  // A turn's staff is given it: the commander facing the player looks on its first day and then not again for its days.
  const looks = (paced) => {
    const seen = [];
    const input = forcesInput(turnOf(invasion(), { players: ["Borduria"], difficulty: "very-easy", command: (run, owner) => { if (owner === "Aland") seen.push(run.day); } }));
    const run = createForcesRun(paced ? { ...input, staff: createStaff({ players: ["Borduria"], every: forcesRethinkOf({ difficulty: "very-easy", players: ["Borduria"], wars: atWar, table }), command: (r, owner) => { if (owner === "Aland") seen.push(r.day); } }) } : input);
    for (let day = 0; day < 24; day += 1) run.step();
    return seen;
  };
  assert.deepEqual(looks(false), [0, 5, 10, 15, 20], "the game's table as it stands slows nobody");
  assert.deepEqual(looks(true), [0, 20]);
});