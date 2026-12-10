// Run: node --test src/Game/Map/forcesCounterLook.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { ARMY_RADII, BASE_RADII, FLEET_RADII, TROOP_RADII, WING_RADII, armyRadius, armyRadiusAt, radiusAt, strengthOpacity, zoomRadius } from "./forcesCounterLook.js";

test("the game's counters are sized by the shared look, as they were drawn before it was shared", () => {
  assert.deepEqual(zoomRadius(TROOP_RADII), [
    "interpolate", ["linear"], ["zoom"],
    2.5, ["case", ["get", "named"], 2.6, 2],
    4.75, ["case", ["get", "named"], 4.2, 3.1],
    7, ["case", ["get", "named"], 7.2, 5.6],
    10, ["case", ["get", "named"], 11, 9],
  ]);
  assert.deepEqual(zoomRadius(FLEET_RADII).slice(3, 5), [2.5, ["case", ["get", "named"], 4, 3.4]]);
  assert.deepEqual(zoomRadius(BASE_RADII), ["interpolate", ["linear"], ["zoom"], 2.5, 3.5, 5.5, 8]);
  assert.deepEqual(zoomRadius(WING_RADII), ["interpolate", ["linear"], ["zoom"], 3, 4, 7, 8]);
  assert.deepEqual(armyRadius(), ["interpolate", ["linear"], ["zoom"], 0, ["min", 7, ["+", 3, ["*", 0.6, ["sqrt", ["get", "count"]]]]], 5.5, ["min", 13, ["+", 6, ["*", 0.9, ["sqrt", ["get", "count"]]]]]]);
});

test("a map that draws the counters itself gets the same sizes at a zoom: straight between the stops, held at the ends", () => {
  assert.equal(radiusAt(TROOP_RADII, 1), 2);
  assert.equal(radiusAt(TROOP_RADII, 2.5, true), 2.6);
  assert.equal(radiusAt(TROOP_RADII, 7), 5.6);
  assert.ok(Math.abs(radiusAt(TROOP_RADII, 8.5) - 7.3) < 1e-9);
  assert.equal(radiusAt(TROOP_RADII, 20, true), 11);
  assert.equal(armyRadiusAt(0, 100), 7, "held at its most");
  assert.equal(armyRadiusAt(5.5, 4), 6 + 0.9 * 2);
  assert.equal(ARMY_RADII.length, 2);
  assert.equal(strengthOpacity(0), 0.5);
  assert.equal(strengthOpacity(30), 0.725);
  assert.equal(strengthOpacity(100), 0.95);
});
