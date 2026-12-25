// Run: node --test src/runtime/forces/jointPlans.test.js
// The joint plans (planner.js JOINT_PLANS, jointStaff.js): one commander plans the army, the fleets and the wings
// together. A land war is fought as it was; where its side has fleets or wings, a plan that can be carried out is
// offered, its army's part given by the commander and its sea and air part by the joint staff until the next look.
import test from "node:test";
import assert from "node:assert/strict";
import { DETAIL_NAMES, FEATURE_NAMES, JOINT_NAMES, JOINT_NEUTRAL, LAND_PLANS, PLANS, createCommander, rehearsePlans } from "./planner.js";
import { JOINT_PLAN_NAMES, jointReadingOf, landingGround } from "./jointStaff.js";
import { createStaff } from "./staff.js";
import { createForcesRun } from "./run.js";
import { normalizeUnitTypes } from "../unitTypes.js";
import { setTypes } from "../unitTypeSets.js";
import { war, worldOf } from "./testKit.js";

const carrierAge = setTypes("carrier-age");
const of = (name) => carrierAge.find((type) => type.name === name);
const size = FEATURE_NAMES.length + DETAIL_NAMES.length + JOINT_NAMES.length;
// A network that puts one plan first, whatever it reads (planner.test.js netPolicy), over every plan.
const favouring = (favourite) => ({
  kind: "net",
  plans: PLANS.map((plan) => plan.name),
  margin: 0,
  mean: Array.from({ length: size }, () => 0),
  scale: Array.from({ length: size }, () => 1),
  hidden: [Array.from({ length: size }, (_, at) => (at === 0 ? 1 : 0))],
  hiddenBias: [0],
  out: PLANS.map((plan) => [plan.name === favourite ? 3 : plan.name === "plain" ? 2 : plan.name === "keep" ? 0 : 1]),
  outBias: PLANS.map(() => 0),
});

test("the joint plans come after the land plans, each named in the joint staff, and the reading grows by appending", () => {
  assert.deepEqual(PLANS.slice(0, LAND_PLANS.length), LAND_PLANS);
  assert.deepEqual(PLANS.slice(LAND_PLANS.length).map((plan) => plan.name), [...JOINT_PLAN_NAMES]);
  assert.equal(JOINT_NEUTRAL.length, JOINT_NAMES.length);
});

// A land war: Aland and Borduria, no fleet nor wing on either side.
const landWar = () => {
  const world = worldOf({ layout: ["AAAABBBB", "AAAABBBB"], legend: { A: "Aland", B: "Borduria" }, step: 1, wars: [war("Aland", "Borduria")] });
  for (const row of [0, 1]) {
    world.stand("Aland", row, 2);
    world.stand("Borduria", row, 5);
  }
  return world;
};

test("in a land war no joint plan is offered, the joint reading is the neutral one at every look, and the commander gives a land plan", () => {
  const told = [];
  const run = landWar().begin({ staff: createStaff({ command: createCommander({ policy: favouring("cut-supply"), tell: (entry) => told.push(entry) }) }) });
  for (let day = 0; day < 11; day += 1) run.step();
  assert.ok(told.length > 0);
  for (const entry of told) {
    assert.deepEqual(entry.joint, [...JOINT_NEUTRAL]);
    assert.ok(!JOINT_PLAN_NAMES.includes(entry.chosen), entry.chosen);
  }
  assert.ok(![...run.staffs.values()].some((memory) => memory.joint), "no joint plan stands");
  // The teacher tries the land plans only.
  const tried = rehearsePlans(run, "Aland", "attack", { days: 2 });
  assert.deepEqual(tried.map((entry) => entry.name), LAND_PLANS.map((plan) => plan.name));
});

// The same land war with bombers on both sides: cutting supply is offered.
const airWar = () => {
  const types = normalizeUnitTypes([
    { name: "Fighter", base: "air", role: "fighter", range: 700, weapons: [{ hits: "aircraft", power: 1.2, reach: 0 }], sees: { aircraft: 150 } },
    { name: "Bomber", base: "air", role: "bomber", range: 900, weapons: [{ hits: "troops", power: 1, reach: 0 }, { hits: "bases", power: 1, reach: 0 }] },
  ]);
  const id = (name) => types.find((type) => type.name === name).id;
  const world = landWar();
  for (const [owner, col] of [["Aland", 0], ["Borduria", 7]]) {
    world.wing(owner, 0, col, { unitType: id("Bomber"), kind: "bomber" });
    world.wing(owner, 1, col, { unitType: id("Fighter"), kind: "fighter" });
  }
  return { world, more: { arms: false, unitTypes: types } };
};

test("with bombers, cutting supply is offered: its bombers are sent to his supply lines, its fighters over them, and the plan stands until the commander next looks", () => {
  const { world, more } = airWar();
  const told = [];
  const run = world.begin({ ...more, staff: createStaff({ players: ["Borduria"], command: createCommander({ policy: favouring("cut-supply"), tell: (entry) => told.push(entry) }) }) });
  // (On the first morning nobody has yet found where the other's troops face it: nothing to cut is known. Its next look.)
  for (let day = 0; day <= 5; day += 1) run.step();
  const first = told.filter((entry) => entry.owner === "Aland").at(-1);
  assert.equal(first.chosen, "cut-supply");
  assert.notDeepEqual(first.joint, [...JOINT_NEUTRAL], "it reads the war in the air");
  assert.deepEqual(run.staffs.get("aland").joint, { plan: "cut-supply", at: -1 });
  const wings = run.wings.filter((wing) => wing.owner === "Aland");
  const bomber = wings.find((wing) => wing.kind === "bomber");
  assert.equal(bomber.mission?.kind, "supply", "its bomber was sent to cut supply");
  assert.equal(run.holders.holder(run.atlas.regionAt(...bomber.mission.to)), "Borduria", "on the enemy's ground");
  assert.equal(wings.find((wing) => wing.kind === "fighter").mission?.kind, "patrol");
  for (let day = 0; day < 3; day += 1) run.step();
  assert.ok(run.airPaths.some((path) => path.k === "supply" && path.o === "Aland"), "and it flew it");
  // What the run keeps of it, and reads back.
  const kept = run.result().forces.staffs.find((entry) => entry.owner === "Aland");
  assert.deepEqual(kept.joint, { plan: "cut-supply" });
  const again = createForcesRun({ ...world.input({ ...more, players: ["Borduria"] }), forces: run.result().forces });
  assert.deepEqual(again.staffs.get("aland").joint, { plan: "cut-supply", at: -1 });
});

test("a land plan given after a joint plan ends it: the joint staff's own rules command the fleets and wings again", () => {
  const { world, more } = airWar();
  let favourite = "cut-supply";
  const command = createCommander({ policy: favouring("cut-supply") });
  const other = createCommander({ policy: favouring("hold") });
  const run = world.begin({ ...more, staff: createStaff({ players: ["Borduria"], command: (r, owner, posture) => (favourite === "cut-supply" ? command : other)(r, owner, posture) }) });
  for (let day = 0; day <= 5; day += 1) run.step();
  assert.equal(run.staffs.get("aland").joint?.plan, "cut-supply");
  favourite = "hold";
  for (let day = 0; day < 5; day += 1) run.step();
  assert.equal(run.staffs.get("aland").joint, undefined);
});

test("the teacher tries the joint plans that can be carried out, on copies that carry the joint plans standing in the war", () => {
  const { world, more } = airWar();
  const run = world.begin({ ...more, staff: createStaff({ players: ["Borduria"], command: createCommander({ policy: favouring("cut-supply") }) }) });
  for (let day = 0; day <= 5; day += 1) run.step();
  assert.equal(run.staffs.get("aland").joint?.plan, "cut-supply");
  const tried = rehearsePlans(run, "Aland", "attack", { days: 2 });
  const names = tried.map((entry) => entry.name);
  assert.ok(names.includes("cut-supply") && names.includes("air-thrust"), names.join(", "));
  assert.ok(!names.includes("landing") && !names.includes("blockade") && !names.includes("sea-battle"), "nothing at sea where it has no fleet");
  assert.ok(tried.every((entry) => Number.isFinite(entry.value)));
  assert.deepEqual(rehearsePlans(run, "Aland", "attack", { days: 2 }), tried, "the same question, the same answer");
});

// Aland across a strait from Isla, with carrier-age landing ships, a battleship and fighters.
const strait = () => {
  const world = worldOf({ layout: ["AA~~~~~~~~II", "AA~~~~~~~~II", "AA~~~~~~~~II"], legend: { A: "Aland", I: "Isla" }, step: 1, wars: [war("Aland", "Isla")] });
  for (const row of [0, 1, 2]) world.stand("Aland", row, 1);
  world.stand("Isla", 1, 11);
  const port = world.place(1, 2);
  world.fleet("Aland", 1, 2, { unitType: of("Landing ships").id, kind: "transport", port });
  world.fleet("Aland", 0, 2, { unitType: of("Landing ships").id, kind: "transport", port });
  world.fleet("Aland", 2, 2, { unitType: of("Battleship").id, kind: "capital", port });
  world.wing("Aland", 1, 0, { unitType: of("Fighter wing").id });
  return world;
};

test("across the sea a landing is offered and given as one: a force carried to his coast off the front, its warships with it and its fighters over the landing ground", () => {
  const world = strait();
  const more = { arms: false, unitTypes: carrierAge, navies: true };
  const probe = world.begin(more);
  const ground = landingGround(probe, "Aland");
  assert.ok(ground && probe.holders.holder(ground.region) === "Isla", "it finds a landing ground on Isla's coast");
  const told = [];
  const run = world.begin({ ...more, staff: createStaff({ players: ["Isla"], command: createCommander({ policy: favouring("landing"), tell: (entry) => told.push(entry) }) }) });
  run.step();
  assert.equal(told.find((entry) => entry.owner === "Aland")?.chosen, "landing");
  const joint = run.staffs.get("aland").joint;
  assert.equal(joint.plan, "landing");
  assert.ok(run.fleets.some((ship) => ship.order?.kind === "transport" && ship.order.landing === run.atlas.regions[joint.at].id), "its transports carry the landing force");
  assert.ok(["bombard", "escort"].includes(run.fleets.find((ship) => ship.kind === "capital").order?.kind), "its battleship shells the landing ground or escorts the landing force");
  for (let day = 1; day < 30 && !run.troops.some((troop) => troop.owner === "Aland" && !troop.gone && run.holders.holder(troop.region) === "Isla"); day += 1) run.step();
  assert.ok(run.troops.some((troop) => troop.owner === "Aland" && !troop.gone && troop.region >= 0 && run.atlas.regions[troop.region].id === run.atlas.regions[joint.at].id), "they came ashore");
  assert.ok(jointReadingOf(run, "Aland").every((value) => value >= 0 && value <= 1), "every joint reading in its range");
});
