// Run: node --test src/runtime/forces/strikeOrders.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { STRIKES_MOST, queueStrike, readStrike } from "./strikeOrders.js";
import { normalizeForces } from "./state.js";
import { worldOf } from "./testKit.js";
import { strikeNow } from "./strikeFire.js";

const legend = { A: "Aland", B: "Borduria" };
// Aland and Borduria at peace, a strip of sea to the south of them.
const layoutOf = () => ["AABB", "AABB", "~~~~"];
const queue = (world, order) => {
  const done = queueStrike(world.forces, order, { normalize: normalizeForces, measure: world.atlas.measure });
  if (done.forces) world.forces = done.forces;
  return done;
};
const lostBy = (result, owner) => result.losses.find((entry) => entry.owner === owner)?.strength ?? 0;

test("a strike order waits in the forces and is carried out on the next run's first morning: armies at the place lose strength", () => {
  const world = worldOf({ layout: layoutOf(), legend, step: 1 });
  const target = world.stand("Borduria", 0, 2);
  const far = world.stand("Borduria", 1, 3);
  const [lng, lat] = world.place(0, 2);
  assert.ok(queue(world, { ref: "Rockets", hits: "armies", power: 30, at: [lng, lat], km: 20 }).forces);
  assert.equal(world.forces.strikes.length, 1);
  const result = world.run(1);
  assert.ok(lostBy(result, "Borduria") >= 30, "the formation at the place lost what the strike took");
  assert.ok(result.at(far.id).strength === 100, "one beyond its reach is untouched");
  assert.ok(result.at(target.id).strength < 100);
  assert.ok(result.log.some((entry) => entry.k === "strike" && entry.ref === "Rockets" && entry.armies === 1 && entry.fleets === 0));
  assert.equal(result.forces.strikes, undefined, "carried out, it waits no more");
});

test("armies and fleets are both hit, each only by what the order names", () => {
  const world = worldOf({ layout: layoutOf(), legend, step: 1 });
  const army = world.stand("Borduria", 1, 2);
  const fleet = world.fleet("Borduria", 2, 2);
  const at = world.place(1, 2, 0, -0.5);
  queue(world, { hits: "fleets", power: 40, at, km: 150 });
  const onlyFleets = world.run(1);
  assert.equal(onlyFleets.at(army.id).strength, 100, "an order for fleets leaves the armies alone");
  assert.ok(onlyFleets.fleet(fleet.id).strength < 100, "the fleet was hit");

  const both = worldOf({ layout: layoutOf(), legend, step: 1 });
  const army2 = both.stand("Borduria", 1, 2);
  const fleet2 = both.fleet("Borduria", 2, 2);
  queue(both, { hits: "both", power: 40, at: both.place(1, 2, 0, -0.5), km: 150 });
  const result = both.run(1);
  assert.ok(lostBy(result, "Borduria") >= 40, "the army was hit");
  assert.ok(result.fleet(fleet2.id).strength < 100, "and the fleet");
  assert.ok(result.log.some((entry) => entry.k === "strike" && entry.armies === 1 && entry.fleets === 1));
  assert.ok(result.at(army2.id));
});

test("a strike names a country's units, or units by their ids, and never hits its striker's own", () => {
  const world = worldOf({ layout: layoutOf(), legend, step: 1 });
  const aland = world.stand("Aland", 0, 1);
  const bord = world.stand("Borduria", 0, 2);
  const other = world.stand("Borduria", 1, 3);
  queue(world, { by: "Aland", hits: "armies", power: 25, at: world.place(0, 1, 0.5), km: 300 });
  queue(world, { hits: "armies", power: 10, units: [other.id] });
  const result = world.run(1);
  assert.equal(lostBy(result, "Aland"), 0, "the striker's own formation is spared");
  assert.ok(result.at(aland.id));
  assert.ok(lostBy(result, "Borduria") >= 25 + 10);
  assert.ok(result.at(bord.id));
});

test("a strike on a place the map names hits the armies in its region, found by the run as it finds the story's places", () => {
  const world = worldOf({ layout: layoutOf(), legend, step: 1 });
  const inside = world.stand("Borduria", 0, 2);
  const next = world.stand("Borduria", 0, 3);
  queue(world, { hits: "armies", power: 30, place: world.id(0, 2) });
  queue(world, { hits: "armies", power: 30, place: "region: Atlantis" });
  const result = world.run(1);
  assert.ok(result.at(inside.id).strength < 100);
  assert.equal(result.at(next.id).strength, 100);
  assert.ok(result.log.some((entry) => entry.k === "strike refused" && entry.why === "no-place"), "a place the map has not got is told, not guessed");
});

test("invalid orders and those past the cap are refused, and strengths are held to their bounds", () => {
  const world = worldOf({ layout: layoutOf(), legend, step: 1 });
  const unit = world.stand("Borduria", 0, 2);
  assert.equal(queue(world, { hits: "armies", power: 0, units: [unit.id] }).refused, "not-an-order");
  assert.equal(queue(world, { hits: "tanks", power: 20, units: [unit.id] }).refused, "not-an-order");
  assert.equal(queue(world, { hits: "armies", power: 20 }).refused, "not-an-order", "it names nothing to hit");
  assert.equal(queue(world, { hits: "armies", power: 20, units: ["no-such-unit"] }).refused, "no-units");
  assert.equal(queue(world, { hits: "armies", power: 20, of: "Aland" }).refused, "no-units", "Aland has no army");
  assert.equal(queue(world, { hits: "fleets", power: 20, units: [unit.id] }).refused, "no-units", "an army is no fleet");
  assert.equal(queue(world, { by: "Aland", hits: "armies", power: 20, fly: 3, place: "x" }).refused, "not-an-order", "a flown strike is the story's");
  assert.equal(readStrike({ hits: "armies", power: 900, km: 9999, day: 99, at: [20, 50] }).power, 100);
  assert.equal(readStrike({ hits: "armies", power: 900, km: 9999, day: 99, at: [20, 50] }).km, 500);
  assert.equal(readStrike({ hits: "armies", power: 900, km: 9999, day: 99, at: [20, 50] }).day, 30);
  for (let at = 0; at < STRIKES_MOST; at += 1) assert.ok(queue(world, { hits: "armies", power: 1, units: [unit.id] }).forces);
  assert.equal(queue(world, { hits: "armies", power: 1, units: [unit.id] }).refused, "too-many-strikes");
  assert.equal(world.forces.strikes.length, STRIKES_MOST);
  // (The forces read through their bounds keep no more than that, however they were written.)
  assert.equal(normalizeForces({ ...world.forces, strikes: [...world.forces.strikes, ...world.forces.strikes] }).strikes.length, STRIKES_MOST);
});

test("the same forces and the same orders give the same result, and an order for a later day waits for it", () => {
  const make = () => {
    const world = worldOf({ layout: layoutOf(), legend, step: 1 });
    world.stand("Borduria", 0, 2);
    world.stand("Borduria", 1, 2);
    world.fleet("Borduria", 2, 2);
    queue(world, { by: "Aland", ref: "Mod", hits: "both", power: 35, at: world.place(1, 2), km: 200 });
    queue(world, { hits: "armies", power: 15, of: "Borduria", day: 3 });
    return world;
  };
  const one = make().run(2);
  const two = make().run(2);
  assert.deepEqual(JSON.parse(JSON.stringify(one.forces)), JSON.parse(JSON.stringify(two.forces)));
  assert.deepEqual(one.log, two.log);
  assert.equal(one.forces.strikes.length, 1, "the later one waits");
  assert.equal(one.forces.strikes[0].day, 1, "its day counted from the day after this run");
});

test("with no orders nothing changes: the run is the run it always was", () => {
  const make = () => {
    const world = worldOf({ layout: layoutOf(), legend, step: 1 });
    world.stand("Borduria", 0, 2);
    world.fleet("Borduria", 2, 2);
    return world;
  };
  const plain = make().run(2);
  const given = make().run(2, { strikes: [] });
  assert.deepEqual(JSON.parse(JSON.stringify(plain.forces)), JSON.parse(JSON.stringify(given.forces)));
  assert.equal(plain.forces.strikes, undefined);
  assert.equal(lostBy(plain, "Borduria"), 0);
  assert.ok(!plain.log.some((entry) => entry.k === "strike"));
});

// An order that could not be carried out (a throw) took the whole morning with it, and with it the period's war; the
// story's bombing runs had been alone (Game/AI/forcesTurn.js alone) before they went through this door.
test("an order that cannot be carried out fails alone: the others are carried out and the run goes on", () => {
  const world = worldOf({ layout: layoutOf(), legend, step: 1 });
  const first = world.stand("Borduria", 0, 2);
  const second = world.stand("Borduria", 1, 3);
  queue(world, { ref: "Broken", hits: "armies", power: 30, units: [first.id] });
  queue(world, { ref: "Fine", hits: "armies", power: 30, units: [second.id] });
  let thrown = false;
  const warn = console.warn;
  console.warn = () => {};
  try {
    const result = world.run(2, {
      onDay: (run, day) => {
        if (day !== 0) return;
        const lose = run.lose;
        run.lose = (troop, ...rest) => {
          if (troop.id === first.id && !thrown) {
            thrown = true;
            throw new Error("boom");
          }
          return lose(troop, ...rest);
        };
      },
    });
    assert.ok(thrown);
    assert.ok(result.at(second.id).strength < 100, "the next order was carried out");
    assert.ok(result.log.some((entry) => entry.k === "strike" && entry.ref === "Fine"));
    assert.ok(!result.log.some((entry) => entry.k === "strike" && entry.ref === "Broken"));
  } finally {
    console.warn = warn;
  }
});

// The story's bombing runs were flown in their moment's turn among the day's moments (a war declared after one on the
// same day was not yet declared as it flew), and one on a place the map has not got was flown nowhere and told nowhere.
test("the story's strike by aircraft is flown at once, in its moment, and one on a place not there adds no line", () => {
  const world = worldOf({ layout: layoutOf(), legend, step: 1 });
  world.stand("Borduria", 0, 2);
  const wing = world.wing("Aland", 0, 1);
  const seen = [];
  const result = world.run(2, {
    onDay: (run, day) => {
      if (day !== 0) return;
      const before = run.log.length;
      strikeNow(run, { by: "Aland", place: "region: Atlantis", fly: 2, ref: "e0|1" });
      seen.push(run.log.length - before);
      strikeNow(run, { by: "Aland", place: world.id(0, 2), fly: 2, ref: "e1|1" });
      seen.push(run.wings.find((entry) => entry.id === wing.id)?.mission?.kind ?? null);
      seen.push(run.strikes.length);
    },
  });
  assert.deepEqual(seen, [0, "strike", 0], "nothing told of the place not there; the wing sent at once; nothing left waiting");
  assert.ok(!result.log.some((entry) => entry.k === "strike refused"));
  assert.equal(result.forces.strikes, undefined);
});
