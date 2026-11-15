// Run: node --test src/Game/Map/forcesFilling.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { CLOSE_IN_MS, closedAt, fillingFeatures, fillingKey, fillingShapes, middleOf } from "./forcesFilling.js";

const square = [[[20, 50], [21, 50], [21, 51], [20, 51], [20, 50]]];
const regionOf = (id) => (id === "R1" ? { polygons: [square], kx: 70, ky: 111 } : null);

test("ground that fell for being surrounded is drawn closing in once: a whole region by its outline, a part by its corners", () => {
  const filled = [
    { at: "1941-07-01", from: "Borduria", to: "Aland", region: "R1", whole: true },
    { at: "1941-07-02", from: "Borduria", to: "Aland", region: "R1", whole: false, corners: [[20.2, 50.2], [20.8, 50.2], [20.5, 50.8]], km: 4 },
    { at: "1941-07-02", from: "Borduria", to: "Aland", region: "nowhere", whole: true },
  ];
  const shapes = fillingShapes(filled, { regionOf });
  assert.equal(shapes.length, 2, "a region the map does not know is left out");
  assert.deepEqual(shapes[0].polygons, [square]);
  assert.deepEqual(shapes[0].middle.map((value) => Math.round(value * 100) / 100), [20.4, 50.4]);
  assert.ok(shapes[1].polygons[0][0].length > 3, "a part is drawn as the shape its corners make, and a little beyond");
  // Each once: what has been shown is not shown again.
  const shown = new Set(shapes.map((shape) => shape.key));
  assert.equal(fillingShapes(filled, { regionOf, shown }).length, 0);
  assert.equal(fillingKey(filled[0]), shapes[0].key);
});

test("it closes in toward its middle, slow, quick, slow, in the colour it had, with its edge in the new holder's", () => {
  assert.equal(closedAt(0), 0);
  assert.equal(closedAt(CLOSE_IN_MS), 1);
  assert.ok(closedAt(CLOSE_IN_MS / 4) < 0.25 && closedAt((3 * CLOSE_IN_MS) / 4) > 0.75);
  const [shape] = fillingShapes([{ at: "d1", from: "Borduria", to: "Aland", region: "R1", whole: true }], { regionOf });
  const paint = { colourOf: (name) => (name === "Borduria" ? "rgb(1, 2, 3)" : "rgb(9, 9, 9)"), rimOf: () => "#ffffff" };
  const half = fillingFeatures([shape], 0.5, paint);
  assert.equal(half.features.length, 1);
  assert.equal(half.features[0].properties.rgb, "rgb(1, 2, 3)", "the colour it had");
  // Half closed: every corner half way to the middle.
  const [mx, my] = shape.middle;
  for (const [lng, lat] of half.features[0].geometry.coordinates[0]) assert.ok(Math.abs(lng - mx) <= 0.5 * 0.61 && Math.abs(lat - my) <= 0.5 * 0.61);
  assert.equal(fillingFeatures([shape], 1, paint).features.length, 0, "closed, nothing is left of it");
  assert.equal(middleOf([]), null);
});
