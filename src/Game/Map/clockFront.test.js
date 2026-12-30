/*! Open Historia — hourly front and command display. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { groundAt } from "./forcesGroundJobs.js";
import { clockCounters, groundForHour, hourOrders, hourPositions, mapRecord, occupationHours } from "./clockFront.js";
import { holdMarch, marchTime, onHourFrame, readFraction, readHourFrame, readMarch, setMarch } from "./clockMarch.js";
import { placeOnWay, replayFrame } from "./forcesMarchReplay.js";

const time = (hour, minute = 0) => marchTime({ hour, minute });
const reset = () => { setMarch(null); time(0); };
test.beforeEach(reset);
test.afterEach(reset);

const preview = (before, after, campaignId = "one") => ({
  campaignId, base: { world: { forces: before }, game: { country: "Aland" } }, world: { forces: after },
});
const ordersFor = ({ id = "advance", arrows = false, end = 4 } = {}) => {
  const unit = { id: "a", lng: 0, lat: 0, owner: "Aland", order: id };
  const enemy = { id: "e", lng: 8, lat: 0, owner: "Borduria" };
  const turns = [[1, 0], [2, 0], [6, 0]];
  const order = { id, units: ["a"], ...(arrows ? { arrows: { a: [[0, 0], ...turns, [7, 0]] } } : { via: turns }) };
  const before = { clock: 10, formations: [unit, enemy], orders: [order] };
  const after = {
    clock: 11,
    formations: [{ ...unit, lng: end }, { ...enemy, lng: 7 }],
    orders: [{ ...order, passed: { a: 2 } }],
  };
  return preview(before, after);
};

test("the same source keeps friendly counters visible before, during and between forecasts", () => {
  const features = ["a", "reserve", "foreign", "fleet"].map(id => ({
    type: "Feature", properties: { id, mine: id !== "foreign", fleet: id === "fleet" },
    geometry: { type: "Point", coordinates: [0, 0] },
  }));
  const troops = { type: "FeatureCollection", features };
  const ids = source => source.features.map(f => f.properties.id);
  const counters = clockCounters(troops);
  assert.deepEqual(ids(counters.still), ["foreign", "fleet"]);
  assert.deepEqual(ids(counters.moving), ["a", "reserve"]);
  setMarch(ordersFor());
  for (const hour of [0, 11, 23]) {
    time(hour);
    const frame = replayFrame(counters.moving, readMarch().routes, readFraction());
    assert.deepEqual(ids(frame), ["a", "reserve"]);
  }
  setMarch(null);
  assert.deepEqual(ids(clockCounters(structuredClone(troops)).moving), ["a", "reserve"]);
});

test("a clock commit suppresses the recorded replay on the map only, ordinary skips still play", () => {
  const run = { tracks: { n: 2 }, days: { d: [{}, {}] }, filled: [{ id: "r1" }], formations: [{ id: "a" }] };
  const saved = structuredClone(run);
  for (const last of [null, {}, { mode: "skip" }, { mode: "clockwork" }]) assert.equal(mapRecord(run, last), run);
  assert.equal(mapRecord(null, { mode: "clock" }), null);
  const map = mapRecord(run, { mode: "clock" });
  assert.deepEqual(map, { ...run, tracks: null, days: null, filled: [] });
  assert.deepEqual(run, saved);
});

test("hit testing follows the hourly counter through a pause without moving enemy or saved positions", () => {
  const day = ordersFor();
  const saved = structuredClone(day);
  const before = day.base.world.forces;
  const seen = [];
  const stop = onHourFrame(() => seen.push(readHourFrame()?.hour));
  try {
    assert.equal(hourPositions(before.formations, null), before.formations);
    setMarch(day);
    time(12);
    const paused = readHourFrame();
    const [own, enemy] = hourPositions(before.formations, paused);
    assert.ok(Math.abs(own.lng - 2) < 1e-8);
    assert.equal(enemy, before.formations[1]);
    time(12);
    assert.equal(readHourFrame(), paused);
    time(12, 59);
    assert.equal(readHourFrame(), paused);
    time(13);
    assert.ok(hourPositions(before.formations, readHourFrame())[0].lng > own.lng);
    assert.deepEqual(seen, [0, 12, 13]);
    assert.deepEqual(day, saved);
  } finally { stop(); }
});

test("the first forecast arriving after dawn starts at the displayed time and reaches the day's endpoint", () => {
  time(9, 30);
  const day = ordersFor();
  setMarch(day);
  const frame = readHourFrame();
  assert.equal(frame.day.start, 9.5 / 24);
  assert.equal(frame.at, frame.day.start);
  const route = frame.day.routes.get("a");
  assert.deepEqual(placeOnWay(route, readFraction()), [0, 0]);
  assert.deepEqual(placeOnWay(route, 1), [4, 0]);
  time(12);
  assert.ok(hourPositions(day.base.world.forces.formations, readHourFrame())[0].lng > 0);
});

test("only crossed bends disappear from both shared paths and individual arrows", () => {
  for (const arrows of [false, true]) {
    reset();
    const day = ordersFor({ arrows });
    const before = day.base.world.forces;
    const saved = structuredClone(day);
    setMarch(day);
    for (const [hour, count] of [[4, 0], [8, 1], [16, 2]]) {
      time(hour);
      const displayed = hourOrders(before, readHourFrame()).orders[0];
      if (arrows) {
        assert.equal(displayed.passed?.a ?? 0, count);
        assert.deepEqual(displayed.arrows, before.orders[0].arrows);
      } else assert.deepEqual(displayed.via, before.orders[0].via.slice(count));
    }
    const tomorrow = day.world.forces;
    assert.equal(hourOrders(tomorrow, readHourFrame()), tomorrow);
    assert.deepEqual(day, saved);
  }
});

test("replanning holds the current counter and never restores crossed bends or carries them to a new campaign", () => {
  const day = ordersFor();
  const before = day.base.world.forces;
  setMarch(day);
  time(16);
  const held = readHourFrame();
  const coordinate = placeOnWay(held.day.routes.get("a"), readFraction());
  holdMarch();
  time(17);
  assert.equal(readHourFrame(), held);
  assert.equal(readFraction(), 16 / 24);
  setMarch(ordersFor({ end: 5 }));
  const replanned = readMarch().routes.get("a");
  assert.deepEqual(placeOnWay(replanned, readFraction()), coordinate);
  assert.deepEqual(placeOnWay(replanned, 1), [5, 0]);
  assert.deepEqual(hourOrders(before, readHourFrame()).orders[0].via, [[6, 0]]);
  setMarch({ ...day, campaignId: "another" });
  assert.deepEqual(placeOnWay(readMarch().routes.get("a"), readFraction()), [0, 0]);
  assert.deepEqual(hourOrders(before, readHourFrame()).orders[0].via, before.orders[0].via);
});

test("two consecutive clock days each show 24 front positions without replaying older ground", () => {
  const kit = worldOf({ layout: ["ABBB", "ABBB"], legend: { A: "Aland", B: "Borduria" },
    step: 0.5, wars: [war("Aland", "Borduria")] });
  const units = [0, 1].flatMap(row => [-0.2, 0.2].map(north =>
    kit.stand("Aland", row, 0, { east: 0.35, north, mode: "conquer" }).id));
  kit.order({ owner: "Aland", kind: "move", units, to: kit.place(1, 3, 0.3, 0) });
  const count = grid => [...grid.values()].reduce((sum, row) => sum + row.cells.codes.length, 0);
  let before = kit.forces;
  let previous = 0;
  for (const date of [1, 2]) {
    const after = kit.run(date, { recordTracks: true }).forces;
    setMarch(preview(before, after));
    const day = readMarch();
    assert.equal(after.days.d.length, date);
    assert.deepEqual(day.ground.d, [after.days.d.at(-1)]);
    const changes = occupationHours(day, before.formations, 3);
    const morning = groundAt({ tree: before.tree });
    const saved = structuredClone(morning);
    const at = hour => groundForHour(morning, changes, hour, () => "Borduria");
    assert.equal(at(0), morning);
    const samples = Array.from({ length: 24 }, (_, hour) => count(at(hour)));
    assert.ok(samples[0] >= previous);
    assert.equal(new Set(samples).size, 24);
    assert.equal(count(at(11)), samples[11]);
    time(11);
    holdMarch();
    setMarch(preview(before, after));
    const resumed = occupationHours(readMarch(), before.formations, 3);
    assert.deepEqual(groundForHour(morning, resumed, 11, () => "Borduria"), at(11));
    reset();
    // The defender sees the same loss of ground at the same hour without
    // receiving the attacker's movement orders or forecast counters.
    const defender = preview(before, after, "defence");
    defender.base.game.country = "Borduria";
    setMarch(defender);
    assert.equal(readMarch().routes.size, 0);
    const lost = occupationHours(readMarch(), before.formations, 3);
    assert.deepEqual(groundForHour(morning, lost, 11, () => "Borduria"), at(11));
    assert.deepEqual(morning, saved);
    previous = samples[23];
    before = after;
    setMarch(null);
  }
});

test("a country advance draws today's route and crosses each new bend exactly once", () => {
  const day = ordersFor({ arrows: true });
  const before = day.base.world.forces;
  const after = day.world.forces;
  const country = { owner: "Aland", by: "player", kind: "take", shape: "border", shapeAt: "Borduria", target: "Borduria" };
  Object.assign(before.orders[0], country, { passed: { a: 1 } });
  const arrow = [[0, 0], [1, 1], [6, 0]];
  Object.assign(after.orders[0], country, { arrows: { a: arrow }, passed: { a: 1 }, slots: { a: [6, 0] } });
  const saved = structuredClone(day);
  setMarch(day);
  assert.deepEqual(readMarch().routes.get("a").map(p => [p.lng, p.lat]), [[0, 0], [1, 1], [4, 0]]);
  const opening = hourOrders(before, readHourFrame()).orders[0];
  assert.deepEqual(opening.arrows.a, arrow);
  assert.equal(opening.passed.a, undefined);
  time(18);
  assert.equal(hourOrders(before, readHourFrame()).orders[0].passed.a, 1);
  assert.deepEqual(day, saved);
  reset();
  after.orders[0].passed = {};
  setMarch(day);
  assert.equal(readMarch().routes.get("a").length, 2, "stopping short cannot invent a turn");
});
