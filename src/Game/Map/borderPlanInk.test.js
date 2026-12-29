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
    assert.equal(borderPointerMode(tool, 0, "mouse"), tool);
    assert.equal(borderPointerMode(tool, 2, "mouse"), tool);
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
