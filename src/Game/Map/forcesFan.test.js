// Run: node --test src/Game/Map/forcesFan.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { spiralStep } from "../../runtime/forces/globe.js";
import { counterSpacingAt, fanPlaces, fannedTroops } from "./forcesFan.js";
import { replayFrame } from "./forcesMarchReplay.js";

const counter = (id, lng, lat) => ({ type: "Feature", geometry: { type: "Point", coordinates: [lng, lat] }, properties: { id } });
// A place as px of the world at a zoom (Web Mercator), as the map draws it.
const pxOf = ([lng, lat], zoom) => {
  const size = 512 * 2 ** zoom;
  return [((lng + 180) / 360) * size, (0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)) * size];
};
const drawnAt = (features, places) => features.map((feature) => places.get(feature.properties.id) ?? feature.geometry.coordinates);
const closestPx = (points, zoom) => {
  const px = points.map((point) => pxOf(point, zoom));
  let least = Infinity;
  for (let one = 0; one < px.length; one += 1) for (let other = one + 1; other < px.length; other += 1) least = Math.min(least, Math.hypot(px[one][0] - px[other][0], px[one][1] - px[other][1]));
  return least;
};

test("counters on one place are drawn apart on the golden spiral round it, a counter's breadth a step", () => {
  // A base of sixty formations all on one place, as an old save's coastal base stood.
  const features = Array.from({ length: 60 }, (_, at) => counter(`f${at}`, -98.49, 29.42));
  const zoom = 6;
  const spacing = counterSpacingAt(zoom);
  const places = fanPlaces(features, zoom);
  assert.equal(places.has("f0"), false, "the first where it stands");
  assert.equal(places.size, 59);
  const middle = pxOf([-98.49, 29.42], zoom);
  // Each on the spiral (globe.js spiralStep), in turn: the n-th the square root of n steps out, east and north.
  for (let at = 1; at < 60; at += 1) {
    const [x, y] = pxOf(places.get(`f${at}`), zoom);
    const [east, north] = spiralStep(at);
    assert.ok(Math.abs(x - (middle[0] + east * spacing)) < 0.01 && Math.abs(y - (middle[1] - north * spacing)) < 0.01, `counter ${at} at its place of the spiral`);
  }
  assert.ok(closestPx(drawnAt(features, places), zoom) >= spacing * 0.99, "none covers another");
});

test("the spirals close in as the map is zoomed in, until each counter is drawn where its formation stands", () => {
  // A line of formations two km apart: one heap from afar, each its own counter close in.
  const features = Array.from({ length: 12 }, (_, at) => counter(`f${at}`, 10 + at * 0.02, 50));
  const moved = [4, 6, 8, 10, 12, 14].map((zoom) => fanPlaces(features, zoom).size);
  assert.ok(moved.every((count, at) => at === 0 || count <= moved[at - 1]), `fewer drawn off their places the closer in (${moved})`);
  assert.equal(moved[0], 11, "from afar all but the first");
  assert.equal(moved[moved.length - 1], 0, "close in, none");
  for (const zoom of [4, 6, 8, 10]) assert.ok(closestPx(drawnAt(features, fanPlaces(features, zoom)), zoom) >= counterSpacingAt(zoom) * 0.9 - 1e-6, `at zoom ${zoom} none covers another`);
});

test("the counters are drawn apart the same way every time, and those that cover nobody are left where they are", () => {
  const features = [counter("a", 1, 1), counter("b", 1, 1), counter("c", 1.0001, 1), counter("far", 30, 30)];
  const once = fanPlaces(features, 7);
  assert.deepEqual(fanPlaces(features, 7), once);
  assert.equal(once.has("far"), false);
  assert.equal(once.has("a"), false);
  const drawn = fannedTroops({ type: "FeatureCollection", features }, once);
  assert.equal(drawn.features[3], features[3], "one not moved is the same counter");
  assert.deepEqual(drawn.features[1].geometry.coordinates, once.get("b"));
  assert.equal(fanPlaces([features[0]], 7).size, 0);
});

test("a counter on its way is drawn more off its way the further it has gone, and comes to where it is drawn at the end of it", () => {
  const ways = new Map([["m", [{ day: 0, lng: 0, lat: 0 }, { day: 10, lng: 1, lat: 0 }]]]);
  // Where it ends it would cover another, and is drawn a little to the north.
  const fan = new Map([["m", [1, 0.05]]]);
  const troops = { type: "FeatureCollection", features: [counter("m", 1, 0.05)] };
  const at = (day) => replayFrame(troops, ways, day, { fan }).features[0].geometry.coordinates;
  assert.deepEqual(at(0), [0, 0], "where it began, as it stood");
  const middle = at(5);
  assert.ok(Math.abs(middle[0] - 0.5) < 1e-9 && Math.abs(middle[1] - 0.025) < 1e-9, `half way, half as far off (${middle})`);
  const late = at(9.999);
  assert.ok(Math.abs(late[0] - 1) < 1e-3 && Math.abs(late[1] - 0.05) < 1e-3, "and at the end where it is drawn");
  assert.deepEqual(at(10), [1, 0.05]);
});
