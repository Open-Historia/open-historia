/*! Open Historia — border plan preview tests. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { borderArrow, borderGesture, borderInk } from "./borderPlanInk.js";
import { nearLng } from "./mapScreen.js";

const screen = ([x, y]) => [x * 10, y * 10];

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
