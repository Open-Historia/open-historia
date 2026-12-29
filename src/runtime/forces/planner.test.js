// Run: node --test src/runtime/forces/planner.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { STAFF_EVERY_DAYS, STALL_DAYS } from "./constants.js";
import { ORDER_REASON_TEXTS, orderWords } from "./orderWords.js";
import { DETAIL_NAMES, FEATURE_NAMES, HABITS, JOINT_NAMES, LAND_PLANS, PLANS, WEIGHT_NAMES, choosePlan, copyOf, createCommander, detailOf, rehearsePlans, shortlistOf, situationOf, standingOf, valueOf, worthOf } from "./planner.js";
import { PLANNER_POLICY } from "./plannerPolicy.js";
import { PLANNER_WEIGHTS } from "./plannerWeights.js";
import { createStaff, readWar } from "./staff.js";
import { normalizeForces } from "./state.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria" };
const atWar = [war("Aland", "Borduria")];

// Aland on the left with three formations on its border, Borduria on the right with one: in its capital's
// region, far from the border (`deep`), or in the region on the border.
const theatre = ({ deep = true } = {}) => {
  const kit = worldOf({ layout: ["AABB"], legend, step: 1, wars: atWar });
  const cities = [
    { name: "Alba", lng: kit.place(0, 0)[0], lat: kit.place(0, 0)[1], population: 500000, capital: true },
    { name: "Brod", lng: kit.place(0, 3)[0], lat: kit.place(0, 3)[1], population: 500000, capital: true },
  ];
  const own = [0.25, 0, -0.25].map((north) => kit.stand("Aland", 0, 1, { north }));
  const foe = kit.stand("Borduria", 0, deep ? 3 : 2);
  return { kit, own, foe, begin: (more = {}) => kit.begin({ cities, ...more }) };
};
const steps = (run, days) => {
  for (let day = 0; day < days; day += 1) run.step();
};
const feature = (features, name) => features[FEATURE_NAMES.indexOf(name)];
const openOrders = (run, owner) => run.orders.filter((order) => order.owner === owner && (order.state === "standing" || order.state === "under-way"));

test("how a war stands is numbers that can be compared, and a plan is worth what it changes of them", () => {
  const { begin } = theatre();
  const run = begin();
  const standing = standingOf(run, "Aland");
  assert.deepEqual(Object.keys(standing), [...WEIGHT_NAMES]);
  assert.deepEqual(standing, { home: 1, taken: 0, ownTowns: 1, foeTowns: 0, capital: 1, foeCapital: 0, strength: 0.75, numbers: 0.75, ownCut: 0, foeCut: 0 });
  // Borduria's reading of the same war is the other side of it.
  assert.equal(standingOf(run, "Borduria").strength, 0.25);
  const after = { ...standing, taken: 0.5, strength: 0.65 };
  assert.ok(Math.abs(valueOf([0, 30, 0, 0, 0, 0, 80], standing, after) - (30 * 0.5 - 80 * 0.1)) < 1e-9);
  assert.equal(valueOf(PLANNER_WEIGHTS, standing, standing), 0, "nothing changed is worth nothing");
  assert.equal(PLANNER_WEIGHTS.length, WEIGHT_NAMES.length);
});

test("a commander reads its war as so many numbers from 0 to 1, and they say what the enemy has left open", () => {
  const open = theatre();
  const read = situationOf(open.begin(), "Aland");
  assert.equal(read.length, FEATURE_NAMES.length);
  assert.ok(read.every((value) => Number.isFinite(value) && value >= 0 && value <= 1), JSON.stringify(read));
  assert.equal(feature(read, "bias"), 1);
  assert.equal(feature(read, "strength"), 0.75);
  // Nobody stands in the region on its border, and the way to his capital lies over ground with nobody in it.
  assert.equal(feature(read, "gaps"), 1);
  assert.equal(feature(read, "gapToSeat"), 1);
  assert.equal(feature(read, "frontOdds"), 1);
  assert.equal(feature(read, "massed"), 0);
  assert.equal(feature(read, "intruded"), 0);
  // With his formation standing on the border there is no gap, and all he has there is in one place.
  const shut = theatre({ deep: false });
  const held = situationOf(shut.begin(), "Aland");
  assert.equal(feature(held, "gaps"), 0);
  assert.equal(feature(held, "gapToSeat"), 0);
  assert.equal(feature(held, "massed"), 1);
  assert.equal(feature(held, "frontOdds"), 0.75);
  // The enemy nearer its capital reads as nearer.
  assert.ok(feature(held, "capitalNear") > feature(read, "capitalNear"));
});

test("it gives the plan worth most by what it has learnt, where that is worth more than leaving things as they are", () => {
  const policy = { plans: ["hold", "advance"], weights: [[0.2], [0, 1]], margin: 0.5 };
  assert.deepEqual(worthOf(policy, [1, 0.8]), [{ name: "hold", worth: 0.2 }, { name: "advance", worth: 0.8 }]);
  assert.equal(choosePlan(policy, [1, 0.8]), "advance");
  assert.equal(choosePlan(policy, [1, 0.4]), "keep", "nothing is worth the margin: things are left as they are");
  assert.equal(choosePlan(policy, [1, 0.8], (name) => name !== "advance"), "keep", "a plan it may not give is not given");
  assert.equal(choosePlan({ ...policy, margin: 0.1 }, [1, 0.8], (name) => name !== "advance"), "hold");
  assert.equal(choosePlan(null, [1]), "keep");
  // What a game ships with is of the shape the commander reads.
  const names = new Set(PLANS.map((plan) => plan.name));
  assert.ok(PLANNER_POLICY.plans.every((name) => names.has(name)), "every plan it has learnt is one the commander knows");
  assert.ok(Number.isFinite(PLANNER_POLICY.margin) && PLANNER_POLICY.margin >= 0);
  const finite = (row) => row.every((value) => Number.isFinite(value));
  if (PLANNER_POLICY.kind === "net") {
    // A network: from the summary and the detail together (and the joint reading after them, where it was taught on
    // it: planner.js), a layer, a worth a plan.
    const size = PLANNER_POLICY.mean.length;
    assert.ok([FEATURE_NAMES.length + DETAIL_NAMES.length, FEATURE_NAMES.length + DETAIL_NAMES.length + JOINT_NAMES.length].includes(size), `${size} readings`);
    assert.ok(PLANNER_POLICY.scale.length === size && PLANNER_POLICY.scale.every((value) => value > 0));
    assert.ok(PLANNER_POLICY.hidden.every((row) => row.length === size && finite(row)) && PLANNER_POLICY.hiddenBias.length === PLANNER_POLICY.hidden.length);
    assert.ok(PLANNER_POLICY.out.length === PLANNER_POLICY.plans.length && PLANNER_POLICY.out.every((row) => row.length === PLANNER_POLICY.hidden.length && finite(row)));
  } else {
    assert.equal(PLANNER_POLICY.plans.length, PLANNER_POLICY.weights.length);
    assert.ok(PLANNER_POLICY.weights.every((row) => row.length <= FEATURE_NAMES.length && finite(row)));
  }
});

test("in a game the commander decides and tries nothing out; its orders are those a player could give", () => {
  const { begin, own, kit } = theatre();
  const told = [];
  // (What it has learnt, here: a broad advance is always worth it.)
  const policy = { plans: ["advance"], weights: [[1]], margin: 0 };
  const run = begin({ staff: createStaff({ command: createCommander({ policy, tell: (entry) => told.push(entry) }) }) });
  run.step();
  const mine = told.find((entry) => entry.owner === "Aland");
  assert.deepEqual([mine.decided, mine.chosen, mine.values], ["advance", "advance", null], "one reading, one decision, no plan tried on a copy");
  assert.equal(mine.features.length, FEATURE_NAMES.length);
  const orders = openOrders(run, "Aland");
  assert.ok(orders.length > 0 && orders.every((order) => order.by === "staff"));
  const takes = orders.filter((order) => order.kind === "take");
  assert.equal(takes.length, 1);
  assert.deepEqual(takes[0].regions, [kit.id(0, 2)], "the region of his on its border");
  assert.ok(takes[0].troops.every((troop) => troop.mode === "conquer"), "sent to take ground, they are conquering");
  assert.ok(own.some((troop) => takes[0].troops.some((other) => other.id === troop.id)));
  // Told by the story to defend, it gives no plan that goes onto the enemy's ground.
  const quiet = theatre();
  const heard = [];
  const defending = quiet.begin({ staff: createStaff({ postureOf: () => "defend", command: createCommander({ policy, tell: (entry) => heard.push(entry) }) }) });
  defending.step();
  assert.equal(heard.find((entry) => entry.owner === "Aland").chosen, "keep");
  assert.equal(openOrders(defending, "Aland").filter((order) => order.kind === "take").length, 0);
  // The commander a game is given when nobody says otherwise is one that only decides.
  const plain = theatre();
  const seen = [];
  const game = plain.begin({ staff: createStaff({ command: createCommander({ tell: (entry) => seen.push(entry) }) }) });
  game.step();
  assert.ok(seen.length > 0 && seen.every((entry) => entry.values === null));
});

test("the teacher tries every plan on a copy of the war, which the war itself never feels; in a land war, every land plan (a joint plan is never offered)", () => {
  const { begin } = theatre();
  const run = begin();
  run.step();
  const before = JSON.stringify(run.troops.map((troop) => [troop.id, troop.lng, troop.lat, troop.strength, troop.stock, troop.mode, troop.orderId]));
  const orders = run.orders.length;
  const day = run.day;
  const tried = rehearsePlans(run, "Aland");
  assert.deepEqual(tried.map((entry) => entry.name), LAND_PLANS.map((plan) => plan.name));
  assert.ok(tried.every((entry) => Number.isFinite(entry.value)));
  const value = (name) => tried.find((entry) => entry.name === name).value;
  assert.ok(value("advance") > value("keep"), `going into ground he has left empty is worth more than standing (${value("advance")} against ${value("keep")})`);
  assert.equal(JSON.stringify(run.troops.map((troop) => [troop.id, troop.lng, troop.lat, troop.strength, troop.stock, troop.mode, troop.orderId])), before);
  assert.deepEqual([run.orders.length, run.day], [orders, day]);
  // Told to defend, no plan that attacks is tried.
  assert.deepEqual(rehearsePlans(run, "Aland", "defend").map((entry) => entry.name), LAND_PLANS.filter((plan) => !plan.attacks).map((plan) => plan.name));
  // The same question asked again has the same answer.
  assert.deepEqual(rehearsePlans(run, "Aland"), tried);
  // A copy stepped on its own leaves the war where it was, and nobody in a copy thinks twice.
  const copy = copyOf(run, new Map([["aland", "Aland"], ["borduria", "Borduria"]]), { staff: createStaff() });
  assert.equal(copy.copied, true);
  const heard = [];
  createCommander({ teacher: { days: 2 }, tell: (entry) => heard.push(entry) })(copy, "Aland");
  assert.deepEqual(heard, [], "in a copy the plain way of fighting is gone on with: no plan is tried inside a trial");
  steps(copy, 5);
  assert.equal(run.day, day);
  assert.equal(JSON.stringify(run.troops.map((troop) => [troop.id, troop.lng, troop.lat, troop.strength, troop.stock, troop.mode, troop.orderId])), before);
});

test("a copy of a war is told what the story has still to make happen, and what it has settled already", () => {
  const { kit, begin } = theatre();
  const run = begin({ script: [{ day: 2, regionId: kit.id(0, 0), land: "Aland" }, { day: 9, regionId: kit.id(0, 3), land: "Borduria" }] });
  steps(run, 4);
  assert.equal(run.driven.get(kit.region(0, 0)).settled, true);
  const copy = copyOf(run, new Map([["aland", "Aland"], ["borduria", "Borduria"]]), { staff: createStaff() });
  copy.step();
  assert.deepEqual(copy.driven.get(kit.region(0, 0)), { to: "Aland", settled: true }, "what was settled before the copy was made stands in it");
  assert.deepEqual(copy.driven.get(kit.region(0, 3)), { to: "Borduria", day: 5 }, "and what is still to come is to come in it, as many days on");
});

test("in training the commander can be made to give what the teacher found best, and says what it would have decided itself", () => {
  const { begin } = theatre();
  const told = [];
  const nothing = { plans: [], weights: [], margin: 0 };
  const run = begin({ staff: createStaff({ command: createCommander({ policy: nothing, teacher: { days: 4 }, follow: "teacher", tell: (entry) => told.push(entry) }) }) });
  run.step();
  const mine = told.find((entry) => entry.owner === "Aland");
  assert.equal(mine.decided, "keep", "what it has learnt so far says nothing");
  const best = [...mine.values].sort((one, other) => other.value - one.value)[0];
  assert.equal(mine.values.find((entry) => entry.name === mine.chosen).value, best.value);
  assert.equal(mine.values.length, LAND_PLANS.length);
});

test("a crowded drive opens supporting sectors only on the chosen enemy's permitted frontier", () => {
  const kit = worldOf({ layout: ["AAB", "AAB", "AAB", "AAC", "AAD"],
    legend: { ...legend, C: "Calida", D: "Doria" }, wars: [...atWar, war("Aland", "Calida")] });
  for (let i = 0; i < 120; i++) kit.stand("Aland", i % 3, 1, { north: (i % 7 - 3) * .03 });
  const run = kit.begin();
  const reading = readWar(run, "Aland");
  const targets = reading.targets.filter(t => !t.lawful);
  assert.equal(targets.length, 4);
  const primary = run.holders.holder(targets.sort((a, b) => a.region - b.region)[0].region);
  assert.equal(primary, "Borduria");
  PLANS.find(p => p.name === "thrust").give(run, "Aland", reading);
  const orders = openOrders(run, "Aland").filter(o => o.kind === "take");
  const aims = new Set(orders.flatMap(o => o.regions));
  assert.deepEqual(aims, new Set([0, 1, 2].map(row => kit.id(row, 2))));
  const units = orders.flatMap(o => o.troops.map(t => t.id));
  assert.equal(new Set(units).size, units.length);
  assert.ok(units.length > 60);
  assert.equal(reading.free.length, 0);
});

test("the basic strategies it is measured against each always do their one thing", () => {
  assert.deepEqual(Object.keys(HABITS), ["advance", "dig", "encircle", "straight", "plain"]);
  const kinds = (habit) => {
    const { begin } = theatre({ deep: false });
    const run = begin({ staff: createStaff({ players: ["Borduria"], command: habit }) });
    run.step();
    return openOrders(run, "Aland").map((order) => `${order.kind}:${order.troops.length}`);
  };
  // Always advancing: a screen on the border and the rest forward. Always digging in: a line and nothing else.
  assert.ok(kinds(HABITS.advance).some((entry) => entry.startsWith("take:")));
  const dug = kinds(HABITS.dig);
  assert.ok(dug.length > 0 && dug.every((entry) => entry.startsWith("dig:") || entry.startsWith("attack:")), JSON.stringify(dug));
  // A path straight into the enemy: everything it has, in one column.
  assert.deepEqual(kinds(HABITS.straight), ["take:3"]);
});

// "Both" (the owner, 2026-11-18): the commander reads the war in detail and decides with a small network; in a game
// it tries the few plans its network puts first on a copy of the war before it gives one.
const netPolicy = (plans, size, favourite) => ({
  kind: "net",
  plans,
  margin: 0,
  mean: Array.from({ length: size }, () => 0),
  scale: Array.from({ length: size }, () => 1),
  // One unit that is the bias reading itself: each plan worth as much as its own weight on it.
  hidden: [Array.from({ length: size }, (_, at) => (at === 0 ? 1 : 0))],
  hiddenBias: [0],
  out: plans.map((name) => [name === favourite ? 2 : name === "keep" ? 0 : 1]),
  outBias: plans.map(() => 0),
});

test("the commander reads its war in detail too: so many numbers, each of them in its range", () => {
  const { begin } = theatre({ deep: false });
  const told = [];
  const run = begin({ staff: createStaff({ command: createCommander({ tell: (entry) => told.push(entry) }) }) });
  run.step();
  const mine = told.find((entry) => entry.owner === "Aland");
  assert.equal(mine.detail.length, DETAIL_NAMES.length);
  const named = (name) => mine.detail[DETAIL_NAMES.indexOf(name)];
  assert.ok(mine.detail.every((value) => Number.isFinite(value) && value >= -1 && value <= 1), JSON.stringify(mine.detail));
  // Borduria's formation stands on the border, beside Aland's three: its most threatened border has him beside it.
  assert.ok(named("border1Foe") > 0);
  assert.ok(named("ownNearSeat600") > 0, "its own troops are near its capital");
  assert.equal(named("homeMoved"), 0, "at its first look nothing has moved since");
  // The same reading the same way twice.
  assert.deepEqual(detailOf(run, "Aland"), detailOf(run, "Aland"));
});

test("how the war stood at a commander's last look is kept with the world, so the next turn's first look reads how it moved, as training does", () => {
  const { kit, begin } = theatre({ deep: false });
  const first = begin({ staff: createStaff({ command: createCommander() }) });
  steps(first, 12);
  const kept = first.result().forces;
  const saved = kept.staffs.find((entry) => entry.owner === "Aland");
  assert.deepEqual(Object.keys(saved.last ?? {}), ["home", "taken", "strength"], "kept with its staff");
  // The world as the turn writes it, read back: the next turn's run.
  kit.forces = normalizeForces(JSON.parse(JSON.stringify(kept)));
  assert.deepEqual(kit.forces.staffs.find((entry) => entry.owner === "Aland").last, saved.last);
  const told = [];
  let next = null;
  const learnt = createCommander({ tell: (entry) => told.push({ ...entry, standing: standingOf(next, entry.owner) }) });
  next = begin({ staff: createStaff({ command: learnt, every: 1 }) });
  next.step();
  const look = told.find((entry) => entry.owner === "Aland");
  assert.ok(look, "Aland looked on the next turn's first day");
  const clamp = (value) => Math.max(-1, Math.min(1, value));
  for (const name of ["home", "taken", "strength"]) {
    assert.equal(look.detail[DETAIL_NAMES.indexOf(`${name}Moved`)], clamp(look.standing[name] - saved.last[name]), `${name}Moved read against the last turn's look`);
  }
  assert.ok(["home", "taken", "strength"].some((name) => look.standing[name] !== saved.last[name]), "the war had moved since: the reading is not a first look's zero");
});

test("a commander that has learnt a network decides by it, and its worth is the sums the trainer makes", async () => {
  const names = LAND_PLANS.map((plan) => plan.name);
  const size = FEATURE_NAMES.length + DETAIL_NAMES.length;
  const policy = netPolicy(names, size, "hold");
  const features = Array.from({ length: FEATURE_NAMES.length }, (_, at) => (at === 0 ? 1 : 0.3));
  const detail = Array.from({ length: DETAIL_NAMES.length }, () => 0.2);
  assert.equal(choosePlan(policy, features, () => true, detail), "hold");
  assert.deepEqual(shortlistOf(policy, features, (name) => name !== "keep", 3, detail), ["hold", "advance", "counter"], "the worth most first, by name where equal");
  // The tool that teaches it works the same sums.
  const { forward } = await import("../../../tools/forces-arena/plan-net.mjs");
  const worth = worthOf(policy, features, detail).map((entry) => entry.worth);
  assert.deepEqual(forward(policy, [...features, ...detail]), worth);
});

test("in a game it tries the plans its network puts first on a copy of the war, and gives the best of them", () => {
  const names = LAND_PLANS.map((plan) => plan.name);
  const size = FEATURE_NAMES.length + DETAIL_NAMES.length;
  const policy = netPolicy(names, size, "advance");
  const decide = () => {
    const { begin } = theatre();
    const told = [];
    const run = begin({ staff: createStaff({ command: createCommander({ policy, search: { shortlist: 3, days: 2 }, tell: (entry) => told.push(entry) }) }) });
    run.step();
    return told.find((entry) => entry.owner === "Aland");
  };
  const first = decide();
  // One of the three its network put first, not necessarily the first of them; and the same every time.
  assert.ok(["advance", "counter", "gap"].includes(first.decided), first.decided);
  assert.equal(decide().decided, first.decided);
  // Without a search it gives what its network puts first.
  const { begin } = theatre();
  const told = [];
  begin({ staff: createStaff({ command: createCommander({ policy, tell: (entry) => told.push(entry) }) }) }).step();
  assert.equal(told.find((entry) => entry.owner === "Aland").decided, "advance");
});

test("a copy of a war is fought under the war's own switches: where nobody tires, nobody tires in the copy either", () => {
  const { begin } = theatre();
  const both = new Map([["aland", "Aland"], ["borduria", "Borduria"]]);
  const tiring = begin();
  assert.notEqual(copyOf(tiring, both, { staff: createStaff() }).input.fatigue, false);
  const fresh = begin({ fatigue: false });
  const copy = copyOf(fresh, both, { staff: createStaff() });
  assert.equal(copy.input.fatigue, false);
  steps(copy, 3);
  assert.ok(copy.troops.every((troop) => troop.tired === 0));
});

test("a copy of a war whose lines count for nothing has none", () => {
  const { kit, begin } = theatre();
  const both = new Map([["aland", "Aland"], ["borduria", "Borduria"]]);
  const fortifications = [{ id: "wall-1", name: "the Line", owner: "Borduria", level: 10, points: [[kit.place(0, 2)[0] - 0.2, 52.2], [kit.place(0, 2)[0] - 0.2, 51.3]], breaches: [], wear: [] }];
  assert.equal(copyOf(begin({ fortifications }), both, { staff: createStaff() }).lines.length, 1);
  const copy = copyOf(begin({ fortifications, walls: false }), both, { staff: createStaff() });
  assert.equal(copy.input.walls, false);
  assert.equal(copy.lines.length, 0);
});

test("the commander skips impossible manoeuvres and uses its next eligible plan", () => {
  const { begin } = theatre({ deep: false });
  const policy = { plans: ["pincer", "gap", "advance", "hold"], weights: [[4], [3], [2], [1]] };
  const heard = [];
  const run = begin();
  createCommander({ policy, tell: (entry) => heard.push(entry) })(run, "Aland");
  assert.equal(heard[0].chosen, "advance", "one occupied target offers neither two sides nor an opening");
  assert.ok(openOrders(run, "Aland").some((order) => order.kind === "take"));
});

test("one formation can hold a border even where all six proportional shares would round down", () => {
  const kit = worldOf({ layout: Array(6).fill("AABB"), legend, wars: atWar });
  const own = kit.stand("Aland", 0, 1);
  kit.stand("Borduria", 0, 2);
  const run = kit.begin();
  createCommander({ policy: { plans: ["hold"], weights: [[1]] } })(run, "Aland");
  const orders = openOrders(run, "Aland");
  assert.equal(orders.length, 1);
  assert.equal(orders[0].kind, "dig");
  assert.deepEqual(orders[0].units, [own.id]);
});

test("spent formations regroup, a fresh one can carry out the plan and hand-written orders stay in force", () => {
  const kit = worldOf({ layout: ["AABB"], legend, wars: atWar });
  const spent = [{ stock: 0 }, { strength: 50 }, { tired: 1 }].map((fields) => kit.stand("Aland", 0, 0, fields).id);
  const ready = kit.stand("Aland", 0, 1);
  const held = kit.stand("Aland", 0, 1);
  const manual = kit.order({ owner: "Aland", by: "player", kind: "hold", units: [held.id] });
  kit.stand("Borduria", 0, 3);
  const run = kit.begin();
  const command = createCommander({ policy: { plans: ["advance", "hold"], weights: [[2], [1]] } });
  command(run, "Aland");
  const orders = openOrders(run, "Aland");
  assert.deepEqual(orders.find((order) => order.kind === "dig").units, spent);
  assert.deepEqual(orders.find((order) => order.kind === "take").units, [ready.id]);
  assert.equal(run.troops.find((troop) => troop.id === held.id).orderId, manual.id);
  for (const troop of run.troops.filter((entry) => spent.includes(entry.id))) {
    troop.stock = 10;
    troop.strength = 100;
    troop.tired = 0;
  }
  command(run, "Aland");
  assert.ok(openOrders(run, "Aland").some((order) => order.kind === "take" && order.units.some((id) => spent.includes(id))));
});

test("a recently stalled staff advance changes objective across a save, then can try again", () => {
  const decide = (age) => {
    const { kit, begin } = theatre();
    kit.order({ owner: "Aland", by: "staff", kind: "take", units: [kit.forces.formations[0].id], regions: [kit.id(0, 2)] });
    kit.forces = JSON.parse(JSON.stringify(kit.forces));
    Object.assign(kit.forces.orders[0], { state: "stopped", closed: "d0", reason: orderWords(ORDER_REASON_TEXTS.stalled, { days: STALL_DAYS }) });
    const run = begin({ daysSince: () => age });
    const heard = [];
    createCommander({ policy: { plans: ["advance", "hold"], weights: [[2], [1]] }, tell: (entry) => heard.push(entry) })(run, "Aland");
    return heard[0].chosen;
  };
  assert.equal(decide(1), "hold");
  assert.equal(decide(STAFF_EVERY_DAYS + 1), "advance");
});
