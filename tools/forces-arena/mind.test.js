// Run: node --test tools/forces-arena/mind.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BASE_SIZE, CANDIDATES, CANDIDATE_SIZE, INPUT_SIZE, candidatesOf, createMindCommander, decideAll, doingOf, inputOf, learnt, lookOf, scoreOf } from "./mind.js";
import { MIND_WEIGHTS } from "./mindWeights.js";
import { PLANS } from "../../src/runtime/forces/planner.js";
import { createStaff, readWar } from "../../src/runtime/forces/staff.js";
import { war, worldOf } from "../../src/runtime/forces/testKit.js";

const legend = { A: "Aland", B: "Borduria" };
const atWar = [war("Aland", "Borduria")];
const source = readFileSync(new URL("./mind.js", import.meta.url), "utf8");

// A network of one layer that gives every candidate of one kind a one and the rest nothing: every formation
// then does that, where it can. (None of these tests goes by what a network has been trained to do.)
const always = (kind) => {
  const w = new Array(INPUT_SIZE).fill(0);
  w[BASE_SIZE + CANDIDATES.indexOf(kind)] = 1;
  return { trained: "a test", layers: [{ into: INPUT_SIZE, out: 1, w, b: [0] }] };
};
const kindsOf = (candidates) => candidates.map((candidate) => candidate.kind);
const staffOrders = (run) => run.orders.filter((order) => order.by === "staff");

test("the network is sums and the larger of two numbers, so every machine gets the same answer from it", () => {
  // Nothing in the commander asks the machine for a curve or a chance: those differ from one to the next.
  assert.doesNotMatch(source, /Math\.(tanh|exp|expm1|log|log2|log10|log1p|pow|sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|random|cbrt|hypot)\b/);
  const weights = {
    trained: "a test",
    layers: [
      { into: 3, out: 2, w: [1, -1, 0.5, -2, 0, 1], b: [0.25, 0] },
      { into: 2, out: 1, w: [2, 3], b: [-1] },
    ],
  };
  // First layer: 1 - 2 + 1.5 + 0.25 = 0.75, and -2 + 0 + 3 = 1; then 2 x 0.75 + 3 x 1 - 1.
  assert.equal(scoreOf(weights, [1, 2, 3]), 3.5);
  // What a layer makes of less than nothing is not passed on, but the last layer's own number is.
  assert.equal(scoreOf(weights, [0, 4, 0]), -1);
  assert.equal(scoreOf(weights, [1, 2, 3]), scoreOf(weights, Float64Array.from([1, 2, 3])));
  assert.equal(INPUT_SIZE, BASE_SIZE + CANDIDATE_SIZE);
  assert.equal(learnt({ trained: "", layers: [] }), false, "weights nobody trained are no network");
  assert.equal(learnt(always("dig")), true);
  assert.equal(learnt({ trained: "of another size", layers: [{ into: INPUT_SIZE + 1, out: 1, w: [], b: [0] }] }), false, "nor is one that is told other things than this commander tells");
});

test("a formation is offered only what it could really do this morning", () => {
  // Aland in the west, Borduria in the east; one of Borduria's stands in Aland's country.
  const kit = worldOf({ layout: ["AAABBB", "AAABBB"], legend, step: 1, wars: atWar });
  const mine = kit.stand("Aland", 0, 1, { mode: "defend" });
  kit.stand("Borduria", 0, 4, { mode: "defend" });
  const raider = kit.stand("Borduria", 1, 0, { mode: "conquer" });
  const run = kit.begin();
  const troop = run.troops.find((entry) => entry.id === mine.id);
  const look = lookOf(run, "Aland");
  const offered = candidatesOf(look, troop);
  const kinds = kindsOf(offered);
  assert.ok(kinds.every((kind) => CANDIDATES.includes(kind)));
  assert.equal(new Set(offered.map((candidate) => candidate.key)).size, offered.length, "nothing is offered twice");
  assert.deepEqual(kinds.slice(0, 2), ["keep", "dig"], "going on as it is, and digging in, are always its to do");
  for (const kind of ["line", "nearest", "ground", "front"]) assert.ok(kinds.includes(kind), `${kind} is there to do`);
  // The nearest of the enemy is the one that has broken in: it is offered once, as the nearest.
  assert.equal(offered.find((candidate) => candidate.kind === "nearest").prey.id, raider.id);
  assert.equal(kinds.includes("intruder"), false);
  // The broad front names both of Borduria's squares on the border; the nearest of them is the ground to take.
  assert.deepEqual([...offered.find((candidate) => candidate.kind === "front").regions].sort((a, b) => a - b), [kit.region(0, 3), kit.region(1, 3)].sort((a, b) => a - b));
  assert.deepEqual(offered.find((candidate) => candidate.kind === "ground").regions, [kit.region(0, 3)]);
  // No town is on this map: nobody's capital is known, so there is none to cover, to fall back on, or to
  // drive for by any way but the ground already offered. Nobody stands on the border to go round.
  for (const kind of ["cover", "fallback", "drive", "gap", "left", "right"]) assert.equal(kinds.includes(kind), false, `${kind} is not there to do`);
  assert.equal(kinds.includes("retake"), false, "nothing of its own ground is lost yet");
  // Told by the story to defend, it is offered nothing on the enemy's ground: the raider on its own, yes.
  assert.deepEqual(kindsOf(candidatesOf(lookOf(run, "Aland", "defend"), troop)), ["keep", "dig", "line", "nearest"]);
  // Each is told to the network as so many numbers, none of them out of bounds.
  const [entry] = decideAll(lookOf(run, "Aland"), always("dig"));
  assert.equal(entry.base.length, BASE_SIZE);
  assert.ok(entry.details.every((detail) => detail.length === CANDIDATE_SIZE));
  assert.ok([...entry.base, ...entry.details.flatMap((detail) => [...detail])].every((value) => Number.isFinite(value) && value >= -1 && value <= 1));
  assert.equal(inputOf(entry.base, entry.details[0]).length, INPUT_SIZE);
});

test("what the planner's plans order is something a formation can be sent to do", () => {
  // Three squares of border, Borduria standing on the middle one, both capitals on the map. Each of the
  // planner's offensives is given by a staff in a world of its own, and every stretch of ground it orders
  // taken is ground the commander offers a formation, region for region and in the same order.
  const world = () => {
    const shape = { layout: ["AAABBB", "AAABBB", "AAABBB"], legend, step: 1, wars: atWar };
    const at = worldOf(shape);
    const cities = [
      { name: "Alandia", lng: at.place(1, 0)[0], lat: at.place(1, 0)[1], population: 500000, capital: true },
      { name: "Bordurgrad", lng: at.place(1, 5)[0], lat: at.place(1, 5)[1], population: 500000, capital: true },
    ];
    const kit = worldOf({ ...shape, cities });
    for (let row = 0; row < 3; row += 1) for (const north of [-0.3, 0, 0.3]) kit.stand("Aland", row, 1, { north });
    kit.stand("Borduria", 1, 3, { mode: "defend" });
    return kit;
  };
  const kit = world();
  const run = kit.begin();
  const look = lookOf(run, "Aland");
  const offered = candidatesOf(look, look.war.free[0]);
  const kinds = kindsOf(offered);
  for (const kind of ["line", "front", "drive", "left", "right", "fallback"]) assert.ok(kinds.includes(kind), `${kind} is there to do`);
  // (All three borders cover the capital here, so the line nearest it is one of them: that is offered once.)
  assert.equal(look.cover.length, 3);
  assert.equal(kinds.includes("cover"), false);
  const drive = offered.find((candidate) => candidate.kind === "drive");
  assert.equal(drive.regions[drive.regions.length - 1], kit.region(1, 5), "the drive ends at his capital");
  assert.ok(drive.regions.length <= 6);
  // (A plan's formations are deployed in a formation, deploy.js: its parts each take a part of what the plan is after,
  // so what is asked is that every region a part takes is ground offered.)
  const ground = new Set(offered.filter((candidate) => candidate.regions).flatMap((candidate) => candidate.regions.map((region) => run.atlas.regions[region].id)));
  for (const name of ["advance", "thrust", "gap", "pincer"]) {
    const plan = PLANS.find((entry) => entry.name === name);
    const other = world().begin({ staff: createStaff({ players: ["Borduria"], command: (current, owner, posture) => plan.give(current, owner, readWar(current, owner), posture) }) });
    other.step();
    const takes = staffOrders(other).filter((order) => order.kind === "take");
    assert.ok(takes.length > 0, `${name} sends somebody to take ground`);
    for (const order of takes) assert.ok(order.regions.every((id) => ground.has(id)), `what ${name} orders taken (${order.regions.join(", ")}) is offered`);
  }
});

test("formations decide one after another, each told what those before it were sent to do", () => {
  const kit = worldOf({ layout: ["AAABBB", "AAABBB"], legend, step: 1, wars: atWar });
  for (const north of [0.2, 0, -0.2]) kit.stand("Aland", 0, 1, { north });
  kit.stand("Borduria", 0, 4, { mode: "defend" });
  const run = kit.begin();
  const look = lookOf(run, "Aland");
  const decisions = decideAll(look, always("ground"));
  assert.equal(decisions.length, 3);
  assert.ok(decisions.every((entry) => entry.candidates[entry.chosen].kind === "ground"));
  const sentAt = CANDIDATES.length + 6;
  const told = decisions.map((entry) => entry.details[entry.chosen][sentAt]);
  assert.deepEqual(told.map((value) => Math.round(value * 6)), [0, 1, 2], "the third is told two were sent there before it");
});

test("the commander gives its own formations orders, and never touches one somebody else has ordered", () => {
  const kit = worldOf({ layout: ["AAABBB", "AAABBB"], legend, step: 1, wars: atWar });
  const free = [kit.stand("Aland", 0, 1), kit.stand("Aland", 0, 1, { north: 0.2 })];
  const players = kit.stand("Aland", 0, 0);
  const storys = kit.stand("Aland", 1, 0);
  const moved = kit.order({ owner: "Aland", by: "player", kind: "move", units: [players.id], to: kit.place(0, 2) });
  const sent = kit.order({ owner: "Aland", by: "story", kind: "hold", units: [storys.id] });
  kit.stand("Borduria", 0, 4, { mode: "defend" });
  const seen = [];
  const run = kit.begin({ staff: createStaff({ players: ["Borduria"], command: createMindCommander({ weights: always("ground"), tell: (told) => seen.push(told) }) }) });
  run.step();
  const order = (formation) => run.troops.find((troop) => troop.id === formation.id).orderId;
  assert.equal(order(players), moved.id);
  assert.equal(order(storys), sent.id);
  // Its two free formations chose the same ground, and were sent to take it under one order.
  const given = staffOrders(run);
  assert.equal(given.length, 1);
  assert.deepEqual([given[0].kind, given[0].troops.length], ["take", 2]);
  assert.ok(free.every((formation) => order(formation) === given[0].id));
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].decisions.map((entry) => entry.troop.id).sort(), free.map((formation) => formation.id).sort(), "only the free ones were decided for");
});

test("what a formation is doing already it is not ordered to do again at every look", () => {
  // Told to dig in and left standing, two formations are under the one order after three looks.
  const still = worldOf({ layout: ["AAABBB", "AAABBB"], legend, step: 1, wars: atWar });
  still.stand("Aland", 0, 1);
  still.stand("Aland", 0, 1, { north: 0.2 });
  still.stand("Borduria", 0, 5, { mode: "defend" });
  const dug = still.begin({ staff: createStaff({ players: ["Borduria"], command: createMindCommander({ weights: always("dig") }) }) });
  for (let day = 0; day < 12; day += 1) dug.step();
  assert.deepEqual(staffOrders(dug).map((entry) => [entry.kind, entry.troops.length, entry.state]), [["dig", 2, "standing"]]);

  // A line is one order for all who hold it, and those in it are not offered it again: with one border to
  // hold, they stay where they were put however often the commander looks.
  const kit = worldOf({ layout: ["AAABBB"], legend, step: 1, wars: atWar });
  const holders = [kit.stand("Aland", 0, 1, { north: 0.2 }), kit.stand("Aland", 0, 1, { north: -0.2 })];
  kit.stand("Borduria", 0, 5, { mode: "defend" });
  const run = kit.begin({ staff: createStaff({ players: ["Borduria"], command: createMindCommander({ weights: always("line") }) }) });
  for (let day = 0; day < 12; day += 1) run.step();
  const lines = staffOrders(run);
  assert.equal(lines.length, 1, "one order, given once");
  assert.deepEqual([lines[0].kind, lines[0].troops.length, Array.isArray(lines[0].path)], ["dig", 2, true]);
  const look = lookOf(run, "Aland");
  for (const formation of holders) {
    const troop = run.troops.find((entry) => entry.id === formation.id);
    assert.equal(doingOf(look, troop), `line|${kit.region(0, 2)}`, "it is known to be holding that border");
    assert.equal(kindsOf(candidatesOf(look, troop)).includes("line"), false);
  }
});

test("with the weights the game ships the commander leads a country through a war, the same way every time", () => {
  const fight = () => {
    const kit = worldOf({ layout: ["AAABBB", "AAABBB", "AAABBB"], legend, step: 1, wars: atWar });
    for (let row = 0; row < 3; row += 1) for (const north of [-0.2, 0.2]) kit.stand("Aland", row, 1, { north, mode: "station" });
    for (let row = 0; row < 3; row += 1) for (const north of [-0.2, 0.2]) kit.stand("Borduria", row, 4, { north, mode: "station" });
    const run = kit.begin({ staff: createStaff({ command: createMindCommander() }) });
    for (let day = 0; day < 30; day += 1) run.step();
    return run;
  };
  const run = fight();
  assert.ok(run.orders.some((order) => order.by === "staff" && order.owner === "Aland"));
  assert.ok(run.orders.some((order) => order.by === "staff" && order.owner === "Borduria"));
  assert.deepEqual(fight().result().forces, run.result().forces);
  // (Whatever has been learnt so far is a network of the size the commander tells it, or none yet.)
  assert.ok(!MIND_WEIGHTS.trained || learnt(MIND_WEIGHTS));
});
