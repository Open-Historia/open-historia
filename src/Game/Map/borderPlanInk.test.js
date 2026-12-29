/*! Open Historia — border plan preview tests. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { borderArrow, borderGesture, borderInk, borderPointerMode } from "./borderPlanInk.js";
import { nearLng } from "./mapScreen.js";

const screen = ([x, y]) => [x * 10, y * 10];

test("front tool separates choosing a country, panning and freehand fronts without changing tools", () => {
  const from = [3, 5], to = [4, 6];
  const draw = (button, type, span) => borderGesture(borderPointerMode("front", button, type), span, span, from, to);
  assert.deepEqual(draw(0, "mouse", 1), [to]);
  assert.deepEqual(draw(0, "mouse", 72), []);
  assert.deepEqual(draw(2, "mouse", 1), []);
  assert.deepEqual(draw(2, "mouse", 72), [from, to]);
  assert.deepEqual(draw(1, "mouse", 72), []);
  for (const type of ["touch", "pen"]) {
    assert.deepEqual(draw(0, type, 1), [to]);
    assert.deepEqual(draw(0, type, 72), [from, to]);
    assert.deepEqual(draw(0, type, 15), []);
  }
  for (const tool of ["draw", "objective"]) {
    assert.equal(borderPointerMode(tool, 0, "mouse"), tool === "objective" ? "pick" : tool);
    assert.equal(borderPointerMode(tool, 2, "mouse"), tool);
  }
});

test("a left click picks an enemy, only a deliberate right drag lays an offensive line", () => {
  const from = [3, 5], to = [4, 6];
  const draw = (button, type, span) => borderGesture(borderPointerMode("objective", button, type), span, span, from, to);
  assert.deepEqual(draw(0, "mouse", 1), [to]);
  assert.deepEqual(draw(0, "mouse", 70), []);
  assert.deepEqual(draw(2, "mouse", 2), []);
  assert.deepEqual(draw(2, "mouse", 70), [from, to]);
  for (const type of ["touch", "pen"]) {
    assert.deepEqual(draw(0, type, 1), [to]);
    assert.deepEqual(draw(0, type, 70), [from, to]);
    assert.deepEqual(draw(0, type, 13), []);
  }
});

test("a border tap names one place, a drag names a direction only during drawing", () => {
  const start = [179, 2];
  const end = [181, 3];
  assert.deepEqual(borderGesture("pick", 3, 2, end, end), [[-179, 3]]);
  assert.deepEqual(borderGesture("pick", 90, 90, start, end), []);
  assert.deepEqual(borderGesture("draw", 75, 55, start, end), [[179, 2], [-179, 3]]);
  assert.deepEqual(borderGesture("draw", 75, 4, start, end), [], "returned to start");
  assert.deepEqual(borderGesture("draw", 30, 30, start, [NaN, 2]), []);
  assert.deepEqual(borderGesture("", 90, 90, start, end), []);
});

test("a drawn front or advance follows the sampled bends and ends at the release point", () => {
  const start = [179, 2];
  const way = [start, [180, 5], [181, 7], [181, 7], [182, 6]];
  const end = [183, 3];
  for (const tool of ["front", "draw", "objective"]) {
    assert.deepEqual(borderGesture(tool, 80, 68, start, end, way), [
      [179, 2], [-180, 5], [-179, 7], [-178, 6], [-177, 3],
    ]);
    assert.deepEqual(borderGesture(tool, 2, 1, start, start), []);
    assert.deepEqual(borderGesture(tool, 80, 6, start, end, way), []);
    assert.deepEqual(borderGesture(tool, 80, 68, start, end, [[NaN, 5]]), []);
  }
  const long = Array.from({ length: 700 }, (_, i) => [i / 10, i / 20]);
  const sampled = borderGesture("front", 2500, 960, long[0], [70, 35], long);
  assert.equal(sampled.length, 128);
  assert.deepEqual(sampled[0], long[0]);
  assert.deepEqual(sampled.at(-1), [70, 35]);
  assert.ok(sampled[64][0] > 34 && sampled[64][0] < 36);
});

test("several curved advances stay on their own strokes without duplicating an older single arrow", () => {
  const first = [[1, 0], [3, 5], [5, 6], [8, 0]];
  const second = [[1, 9], [3, 12], [8, 11], [10, 10]];
  const curved = borderArrow(first, screen, 0);
  assert.match(curved, /^M80,0L.*Q.*Z$/);
  assert.notEqual(curved, borderArrow([first[0], first.at(-1)], screen, 0));
  const plan = { arrow: first, advances: [first, second] };
  const { arrows } = borderInk(plan, [], screen, 0);
  assert.deepEqual(arrows, [curved, borderArrow(second, screen, 0)]);
  assert.deepEqual(borderInk({ arrow: first }, [], screen, 0).arrows, [curved]);
  assert.deepEqual(borderInk({ ...plan, advances: [] }, [], screen, 0).arrows, []);
  assert.equal(borderArrow([[176, 1], [-178, 5], [170, 2]], screen, 0), "");
  assert.equal(borderArrow([[1, 2], [2, NaN], [8, 6]], screen, 0), "");
  assert.doesNotMatch(borderArrow([...first, first.at(-1)], screen, 0), /NaN|Infinity/);
});

test("the border preview keeps disjoint sections, friendly approaches and onward advances separate", () => {
  const own = [{ id: "ours", lng: 1, lat: 1 }, { id: "unpicked", lng: 2, lat: 2 }];
  const plan = {
    section: { lines: [[[0, 0], [1, 0]], [[2, 0], [3, 0]]] },
    stations: { ours: [3, 1], other: [5, 2] },
    slots: { ours: [4, 1] },
    arrows: { ours: [[1, 1], [3, 1], [4, 1]], other: [[5, 2], [6, 2]] },
  };
  const drawing = borderInk(plan, own, screen, 0);
  assert.equal(drawing.edge, "M0,0L10,0M20,0L30,0");
  assert.equal(drawing.approaches, "M10,10L30,10");
  assert.deepEqual(drawing.pins, [{ id: "ours", x: 30, y: 10 }]);
  assert.match(drawing.advances, /^M30,10.*L40,10$/);
  assert.doesNotMatch(drawing.advances, /M10,10/);
  const moved = borderInk(plan, own, ([x,y]) => [3 * x, 3 * y], 0);
  assert.equal(moved.edge, "M0,0L3,0M6,0L9,0");
  assert.deepEqual(moved.pins, [{ id: "ours", x: 9, y: 3 }]);
});

test("the offensive line shows individual directions and endpoints for each assigned division", () => {
  const objective = [[10, 0], [10, 6]];
  const own = ["a", "b", "c"].map((id, i) => ({ id, lng: 1, lat: 1 + 2 * i }));
  const plan = { objective, stations: { a: [2, 1], b: [2, 3], c: [2, 5] },
    arrows: { a: [[1, 1], [2, 1], [10, 1]], c: [[1, 5], [2, 5], [10, 5]] } };
  const preview = borderInk(plan, own, screen, 0);
  assert.equal(preview.advances, "M20,10L100,10M20,50L100,50");
  assert.deepEqual(preview.destinations, [{ id: "a", x: 100, y: 10, angle: 0 }, { id: "c", x: 100, y: 50, angle: 0 }]);
  own[2].order = "second";
  assert.deepEqual(borderInk({ ...plan, issued: "second" }, own, screen, 0).destinations, [preview.destinations[1]]);
});

test("the advance tip stays on the objective, without a stroke across the back of the map", () => {
  assert.match(borderArrow([[1, 2], [3, 2]], screen, 0), /^M30,20L.*Z$/);
  assert.equal(borderArrow([[1, 2], [1, 2]], screen, 0), "");
  assert.equal(borderArrow([], screen, 0), "");
  assert.equal(borderArrow([[1, 2], [null, 8]], screen, 0), "");
  const crossing = [[179, 5], [-179, 7]];
  const plan = { section: { lines: [crossing] } };
  assert.equal(borderArrow(crossing, screen, 0), "");
  assert.equal(borderInk(plan, [], screen, 0).edge, "");
  const pacific = ([x, y]) => screen([nearLng(x, 180), y]);
  assert.equal(borderInk(plan, [], pacific, 180).edge, "M1790,50L1810,70");
  assert.match(borderArrow(crossing, pacific, 180), /^M1810,70L/);
});

test("the offensive line shows the direction from a real station, omitting a unit that holds", () => {
  const objective = [[10, 0], [10, 10]];
  const own = [{ id: "a", lng: 0, lat: 1 }, { id: "b", lng: 0, lat: 9 }];
  const plan = { objective, stations: { a: [2, 1], b: [2, 9] },
    arrows: { a: [[0, 1], [2, 1], [10, 2]] } };
  const { arrows } = borderInk(plan, own, screen, 0);
  assert.deepEqual(arrows, [borderArrow([[2, 1], [10, 2]], screen, 0)]);
  assert.deepEqual(borderInk(plan, own.slice(1), screen, 0).arrows, []);
});

test("an issued front stays put on approach and advances only after the station is passed", () => {
  const section = { lines: [[[2, 0], [2, 3]]] };
  const objective = [[10, 0], [10, 3]];
  const plan = {
    issued: "o1", clock: 4, ids: ["a", "b"], section, objective,
    stations: { a: [2, 1], b: [2, 2] },
    arrows: { a: [[0, 1], [2, 1], [6, 1], [10, 1]], b: [[0, 2], [2, 2], [6, 2], [10, 2]] },
  };
  const own = plan.ids.map((id, i) => ({ id, order: "o1", lng: 0, lat: i + 1 }));
  const day = { clock: 4, routes: new Map(own.map(({ id, lat }) => [id, [
    { day: 0, lng: 0, lat }, { day: 0.25, lng: 2, lat, passed: 1 },
    { day: 0.75, lng: 6, lat, passed: 2 }, { day: 1, lng: 8, lat },
  ]])) };
  const before = JSON.stringify({ plan, own });
  const first = borderInk(plan, own, screen, 0, day, 0.125);
  assert.equal(first.edge, "M20,0L20,30");
  assert.equal(first.liveEdge, "");
  assert.equal(first.approaches, "M10,10L20,10M10,20L20,20");
  assert.deepEqual(first.pins[0], { id: "a", x: 20, y: 10 });
  const noon = borderInk(plan, own, screen, 0, day, 0.5);
  assert.equal(noon.liveEdge, "M40,10L40,20");
  assert.equal(noon.approaches, "");
  assert.equal(noon.advances, "M40,10L60,10L100,10M40,20L60,20L100,20");
  assert.deepEqual(noon.arrows, [borderArrow([[4, 2], [6, 2], [10, 2]], screen, 0)]);
  assert.deepEqual(noon.pins[0], { id: "a", x: 40, y: 10, advancing: true });
  const evening = borderInk(plan, own, screen, 0, day, 0.875);
  assert.equal(evening.advances, "M70,10L100,10M70,20L100,20");
  assert.equal(evening.liveEdge, "M70,10L70,20");
  const replaced = { ...day, orders: new Map(own.map(row => [row.id, "old"])) };
  assert.deepEqual(borderInk(plan, own, screen, 0, replaced, 0.875), borderInk(plan, own, screen, 0),
    "a replacement must ignore yesterday's route even while the clock is on the same day");
  const refreshed = { ...day, routes: new Map(own.map(({ id, lat }) => [id, [
    { day: 0.75, lng: 6, lat, passed: 2 }, { day: 1, lng: 8, lat },
  ]])) };
  assert.deepEqual(borderInk(plan, own, screen, 0, refreshed, 0.875), evening);
  const tomorrow = borderInk({ ...plan, passed: { a: 2, b: 2 }, clock: 5 }, own.map(row => ({ ...row, lng: 8 })), screen, 0, day, 0.5);
  assert.equal(tomorrow.liveEdge, "M80,10L80,20", "a forecast for a previous day cannot pull the front back");
  assert.equal(tomorrow.advances, "M80,10L100,10M80,20L100,20");
  assert.equal(JSON.stringify({ plan, own }), before);
});

test("issued routes never connect separate stretches or missing formations, and never drift a defensive slot", () => {
  const ids = ["a", "b", "c", "d", "e", "f"];
  const own = ids.map((id, lat) => ({ id, order: id === "d" ? "another" : "o1", lng: 2, lat }));
  const plan = {
    ids, issued: "o1", clock: 1, breaks: [2], advances: [[[0, 0], [10, 0]]],
    stations: Object.fromEntries(own.map(({ id, lat }) => [id, [0, lat]])),
    arrows: Object.fromEntries(own.slice(0, -1).map(({ id, lat }) => [id, [[0, lat], [10, lat]]])),
  };
  const day = { clock: 1, routes: new Map([["f", [{ day: 0, lng: 2, lat: 5 }, { day: 1, lng: 0, lat: 5 }]]]) };
  const ink = borderInk(plan, own, screen, 0, day, 0.5);
  assert.equal(ink.liveEdge, "M20,0L20,10");
  assert.deepEqual(ink.arrows, [borderArrow([[2, 0], [10, 0]], screen, 0)]);
  assert.deepEqual(ink.pins.at(-1), { id: "f", x: 0, y: 50 });
  assert.equal(ink.approaches, "M10,50L0,50");
  assert.ok(!ink.pins.some(pin => pin.id === "d"));
  const preview = { ...plan, issued: null };
  assert.deepEqual(borderInk(preview, own, screen, 0, day, 0.5), borderInk(preview, own, screen, 0));
});
