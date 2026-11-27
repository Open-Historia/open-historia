// Run: node --test src/Game/Map/forcesArrows.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeForces } from "../../runtime/forces/state.js";
import { latToY, yToLat } from "../../runtime/fronts/frame.js";
import { createTrackRecorder, writeTracks } from "../../runtime/forces/tracks.js";
import { FORCES_ARROW_CELL, arrowColoursOf, forcesArrowFeatures, forcesArrowStage } from "./forcesArrows.js";
import { arrowDetailAt, frontArrowRgb } from "./frontGeometry.js";
import { counterPlace, replayFrame, waysOf } from "./forcesMarchReplay.js";

// A world's forces after a run in which each formation went as `go(formation, day)` moves it.
const forcesAfter = (formations, days, go) => {
  const recorder = createTrackRecorder();
  const troops = formations.map((formation) => ({ ...formation, out: false, gone: false }));
  const run = { troops, day: 0 };
  for (let day = 0; day < days; day += 1) {
    run.day = day;
    for (const troop of troops) {
      troop.fromLng = troop.lng;
      troop.fromLat = troop.lat;
      go(troop, day);
    }
    recorder.day(run);
  }
  return normalizeForces({
    formations: troops.map(({ id, owner, name, lng, lat }) => ({ id, owner, name, lng, lat, strength: 90 })),
    tracks: writeTracks(recorder, { days, ids: new Set(troops.map((troop) => troop.id)) }),
  });
};
const column = (owner, count, lng, lat, prefix = owner) => Array.from({ length: count }, (_, index) => ({ id: `${prefix}${index}`, owner, lng: lng + (index % 4) * 0.03, lat: lat + Math.floor(index / 4) * 0.03 }));
const arrowsOf = (collection) => collection.features.filter((feature) => !feature.properties.past);
const colours = arrowColoursOf(() => "rgb(40, 90, 200)");

test("formations of a country going one way together share one arrow, broader for the more of them", () => {
  // Thirty marching east together, five of the same country north on their own far off, and a neighbour's three east.
  const forces = forcesAfter([...column("Aland", 30, 10, 50), ...column("Aland", 5, 10, 56, "North"), ...column("Borduria", 3, 14, 50)], 12, (troop) => {
    if (troop.id.startsWith("North")) troop.lat += 0.12;
    else troop.lng += 0.15;
  });
  const stage = forcesArrowStage(forces);
  assert.deepEqual(stage.sides, ["Aland", "Borduria"]);
  assert.equal(forcesArrowStage(forces), stage, "readied once");
  const arrows = arrowsOf(forcesArrowFeatures(stage, 12, { zoom: 6, colorsOf: colours }));
  assert.ok(arrows.length >= 3 && arrows.length <= 4, `${arrows.length} arrows for 38 formations`);
  const counts = arrows.map((arrow) => arrow.properties.troops).sort((a, b) => b - a);
  assert.equal(counts[0], 30, "the thirty share one");
  // Wider for more: the widest across of the thirty's arrow and of the neighbour's three.
  const across = (arrow) => {
    const lats = arrow.geometry.coordinates[0].map(([, lat]) => lat);
    return Math.max(...lats) - Math.min(...lats);
  };
  const big = arrows.find((arrow) => arrow.properties.troops === 30);
  const small = arrows.find((arrow) => arrow.properties.side === 1);
  assert.ok(across(big) > across(small) * 1.3, "the thirty's arrow is the broader");
});

test("from close in each column has its own arrow; from far off the whole army is one or two", () => {
  // Three columns a degree apart, ten in each, all going east.
  const forces = forcesAfter([...column("Aland", 10, 10, 50, "a"), ...column("Aland", 10, 10, 51, "b"), ...column("Aland", 10, 10, 52, "c")], 10, (troop) => { troop.lng += 0.2; });
  const stage = forcesArrowStage(forces);
  const near = arrowsOf(forcesArrowFeatures(stage, 10, { zoom: 8, colorsOf: colours }));
  const far = arrowsOf(forcesArrowFeatures(stage, 10, { zoom: 4.5, colorsOf: colours }));
  assert.ok(near.length >= 3, `close in: ${near.length}`);
  assert.ok(far.length < near.length && far.length <= 2, `far off: ${far.length}`);
});

test("an arrow is thin where the formations walked longest ago, widens over the last days and has its head where they stand", () => {
  const forces = forcesAfter(column("Aland", 1, 10, 50), 10, (troop) => { troop.lng += 0.2; });
  const stage = forcesArrowStage(forces);
  const [arrow] = arrowsOf(forcesArrowFeatures(stage, 10, { zoom: 7, colorsOf: colours }));
  const ring = arrow.geometry.coordinates[0];
  // The ring goes up one side to the head's barb, the tip, the other barb, and back down the other side.
  let at = 0;
  for (let index = 1; index < ring.length; index += 1) if (ring[index][0] > ring[at][0]) at = index;
  const tip = ring[at];
  assert.ok(Math.abs(tip[0] - 12) < 0.01 && Math.abs(tip[1] - 50) < 0.01, `the head is at where it stands (${tip})`);
  const tail = Math.abs(ring[0][1] - ring[ring.length - 2][1]);
  const neck = Math.abs(ring[at - 2][1] - ring[at + 2][1]);
  const barbs = Math.abs(ring[at - 1][1] - ring[at + 1][1]);
  assert.ok(tail < neck, `thin at its tail (${tail}), broader at its neck (${neck})`);
  assert.ok(barbs > neck, "and its head broader still");
  assert.equal(arrow.properties.rgb, colours("Aland").top);
});

test("on a day of the run the arrow reaches only as far as the formations had come", () => {
  const forces = forcesAfter(column("Aland", 1, 10, 50), 10, (troop) => { troop.lng += 0.2; });
  const stage = forcesArrowStage(forces);
  const [midway] = arrowsOf(forcesArrowFeatures(stage, 5, { zoom: 7, colorsOf: colours }));
  const east = Math.max(...midway.geometry.coordinates[0].map(([lng]) => lng));
  assert.ok(Math.abs(east - 11) < 0.01, `on day 5 its head is a degree on (${east})`);
  assert.equal(arrowsOf(forcesArrowFeatures(stage, 0, { zoom: 7, colorsOf: colours })).length, 0, "on the first day there is none");
});

// The point of a ring nearest a place, and how far from it (degrees).
const nearestOf = (ring, [lng, lat]) => ring.reduce((best, point) => Math.min(best, Math.hypot(point[0] - lng, point[1] - lat)), Infinity);
// One formation that marches east for five days and then north for five: a corner on day 5.
const cornerForces = () => forcesAfter([{ id: "f1", owner: "Aland", lng: 10, lat: 50 }], 10, (troop, day) => {
  if (day < 5) troop.lng += 0.2;
  else troop.lat += 0.15;
});

test("at a fraction of a day the arrow ends exactly where the counter is then, and grows smoothly frame by frame", () => {
  const forces = cornerForces();
  const stage = forcesArrowStage(forces);
  const way = waysOf(forces.tracks).get("f1");
  for (const day of [1.37, 3.5, 4.98, 5.02, 5.3, 6.81, 9.99]) {
    const [arrow] = arrowsOf(forcesArrowFeatures(stage, day, { zoom: 7, colorsOf: colours }));
    const head = counterPlace(way, day);
    assert.ok(nearestOf(arrow.geometry.coordinates[0], head) < 1e-7, `on day ${day} its head is on the counter (${head})`);
  }
  // From one frame to the next its head goes no further than the counter does.
  const tipOf = (day) => {
    const ring = arrowsOf(forcesArrowFeatures(stage, day, { zoom: 7, colorsOf: colours }))[0].geometry.coordinates[0];
    const head = counterPlace(way, day);
    return ring.find((point) => Math.hypot(point[0] - head[0], point[1] - head[1]) < 1e-7);
  };
  for (let day = 4.9; day < 5.2; day += 0.01) {
    const one = tipOf(day);
    const next = tipOf(day + 0.01);
    assert.ok(Math.hypot(next[0] - one[0], next[1] - one[1]) < 0.0025, `no jump from day ${day.toFixed(2)}`);
  }
});

test("an arrow's head is on its counter where the counter is drawn apart from others, and its way follows the counter", () => {
  const forces = cornerForces();
  const stage = forcesArrowStage(forces);
  const way = waysOf(forces.tracks).get("f1");
  const end = way[way.length - 1];
  const drawn = [end.lng + 0.3, end.lat - 0.2];
  const fan = new Map([["f1", drawn]]);
  for (const day of [2.25, 7.5, 10]) {
    const [arrow] = arrowsOf(forcesArrowFeatures(stage, day, { zoom: 7, colorsOf: colours, fan }));
    const head = counterPlace(way, day, drawn);
    assert.ok(nearestOf(arrow.geometry.coordinates[0], head) < 1e-7, `on day ${day} its head is on the counter drawn apart (${head})`);
    // ... which the counters are drawn by.
    const troops = { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: drawn }, properties: { id: "f1" } }] };
    const counter = replayFrame(troops, waysOf(forces.tracks), day, { fan }).features[0].geometry.coordinates;
    assert.ok(Math.hypot(counter[0] - head[0], counter[1] - head[1]) < 1e-9, "the counter is drawn there");
  }
  const atEnd = arrowsOf(forcesArrowFeatures(stage, 10, { zoom: 7, colorsOf: colours, fan }))[0];
  assert.ok(nearestOf(atEnd.geometry.coordinates[0], drawn) < 1e-7, "at the end of its way, on where its counter is drawn");
});

test("an arrow widens over the days before the moment it is drawn at, its tail that many days back along the way", () => {
  const forces = forcesAfter([{ id: "f1", owner: "Aland", lng: 10, lat: 50 }], 12, (troop) => { troop.lng += 0.2; });
  const stage = forcesArrowStage(forces);
  const way = waysOf(forces.tracks).get("f1");
  const { days } = arrowDetailAt(7);
  for (const day of [8.25, 9.6, 11.4]) {
    const features = forcesArrowFeatures(stage, day, { zoom: 7, colorsOf: colours }).features;
    const ring = arrowsOf({ features })[0].geometry.coordinates[0];
    // Its tail: the middle of the ring's first point and its last before it closes.
    const tail = [(ring[0][0] + ring[ring.length - 2][0]) / 2, (ring[0][1] + ring[ring.length - 2][1]) / 2];
    const back = counterPlace(way, day - days);
    assert.ok(Math.abs(tail[0] - back[0]) < 1e-6, `on day ${day} its tail is ${days} days back (${tail[0]} for ${back[0]})`);
    // And what was walked before that is a line, up to the tail.
    const past = features.find((feature) => feature.properties.past).geometry.coordinates;
    assert.ok(Math.abs(past[past.length - 1][0] - back[0]) < 1e-6, "the line of the way before ends at its tail");
    // Widest at its neck, the width taken from the moment drawn: the same spot of the way is broader the nearer it was walked.
    const across = (at) => {
      const lats = ring.filter(([lng]) => Math.abs(lng - at) < 1e-6).map(([, lat]) => lat);
      return lats.length >= 2 ? Math.max(...lats) - Math.min(...lats) : null;
    };
    const tailWidth = Math.abs(ring[0][1] - ring[ring.length - 2][1]);
    const spot = way[0].lng + 0.2 * Math.ceil(day - 2);
    const near = across(spot);
    if (near !== null) assert.ok(near > tailWidth, `broader near the head (${near}) than at the tail (${tailWidth})`);
  }
});

test("formations sharing an arrow have its head at the middle of their counters at that moment", () => {
  const forces = forcesAfter(column("Aland", 8, 10, 50), 10, (troop) => { troop.lng += 0.2; });
  const stage = forcesArrowStage(forces);
  const ways = waysOf(forces.tracks);
  const fan = new Map([["Aland0", [12.5, 50.4]]]);
  for (const day of [6.3, 8.75]) {
    const arrows = arrowsOf(forcesArrowFeatures(stage, day, { zoom: 6, colorsOf: colours, fan }));
    assert.equal(arrows.length, 1);
    assert.equal(arrows[0].properties.troops, 8);
    // (The middle taken as the map draws it, Web Mercator.)
    let lng = 0;
    let y = 0;
    for (const [id, way] of ways) {
      const [x, lat] = counterPlace(way, day, fan.get(id) ?? null);
      lng += x / ways.size;
      y += latToY(lat) / ways.size;
    }
    const middle = [lng, yToLat(y)];
    assert.ok(nearestOf(arrows[0].geometry.coordinates[0], middle) < 1e-7, `on day ${day} its head is at the middle of the counters (${middle})`);
  }
});

test("formations marching together across the date line share one arrow that goes on past it", () => {
  const forces = forcesAfter(column("Aland", 12, 179.6, -17), 8, (troop) => {
    troop.lng += 0.15;
    if (troop.lng > 180) troop.lng -= 360;
  });
  const stage = forcesArrowStage(forces);
  const arrows = arrowsOf(forcesArrowFeatures(stage, 8, { zoom: 6, colorsOf: colours }));
  assert.equal(arrows.length, 1);
  assert.equal(arrows[0].properties.troops, 12);
  const lngs = arrows[0].geometry.coordinates[0].map(([lng]) => lng);
  assert.ok(Math.max(...lngs) > 180 && Math.min(...lngs) > 179, `one shape over the line (${Math.min(...lngs)} to ${Math.max(...lngs)})`);
});

test("from far off an arrow is drawn only for a fair part of a country's army, counting those that stood still", () => {
  // Two that march, among three hundred that stand.
  const stand = column("Aland", 300, 0, 40, "s");
  const forces = forcesAfter([...column("Aland", 2, 10, 50), ...stand], 10, (troop) => {
    if (!troop.id.startsWith("s")) troop.lng += 0.2;
  });
  const stage = forcesArrowStage(forces);
  assert.equal(stage.troops[0].length, 2, "only those that went somewhere are readied");
  assert.equal(arrowsOf(forcesArrowFeatures(stage, 10, { zoom: 5, colorsOf: colours })).length, 0, "two of three hundred and two are too few from far off");
  assert.ok(arrowsOf(forcesArrowFeatures(stage, 10, { zoom: 8, colorsOf: colours })).length >= 1, "and are drawn from close in");
});

test("what lies nowhere near the part of the map seen is not worked out, and the rest is drawn as it would be", () => {
  // A column of twelve in Europe, and one of twelve of the same country's in the Pacific, across the date line.
  const forces = forcesAfter([...column("Aland", 12, 10, 50, "e"), ...column("Aland", 12, 179.6, -17, "p")], 8, (troop) => {
    troop.lng += 0.15;
    if (troop.lng > 180) troop.lng -= 360;
  });
  const stage = forcesArrowStage(forces);
  const everything = arrowsOf(forcesArrowFeatures(stage, 8, { zoom: 6, colorsOf: colours }));
  const europe = arrowsOf(forcesArrowFeatures(stage, 8, { zoom: 6, colorsOf: colours, bounds: { west: 5, east: 15, south: 46, north: 54 } }));
  assert.equal(everything.length, 2);
  assert.equal(europe.length, 1);
  assert.deepEqual(europe[0].geometry, everything.find((arrow) => arrow.geometry.coordinates[0][0][0] < 20).geometry);
  // Seen from the far side of the line, on the map's next copy of the world, the Pacific column is there.
  const pacific = arrowsOf(forcesArrowFeatures(stage, 8, { zoom: 6, colorsOf: colours, bounds: { west: -185, east: -175, south: -21, north: -13 } }));
  assert.equal(pacific.length, 1);
  assert.equal(pacific[0].properties.troops, 12);
});

test("a formation falling back has no way drawn while it falls back", () => {
  const recorder = createTrackRecorder();
  const troop = { id: "f1", owner: "Aland", lng: 10, lat: 50, out: false, gone: false };
  const run = { troops: [troop], day: 0 };
  for (let day = 0; day < 10; day += 1) {
    run.day = day;
    troop.fromLng = troop.lng;
    troop.fromLat = troop.lat;
    troop.out = day >= 6;
    troop.lng += troop.out ? -0.2 : 0.2;
    recorder.day(run);
  }
  const forces = normalizeForces({ formations: [{ id: "f1", owner: "Aland", lng: troop.lng, lat: 50 }], tracks: writeTracks(recorder, { days: 10 }) });
  const stage = forcesArrowStage(forces);
  assert.equal(arrowsOf(forcesArrowFeatures(stage, 5, { zoom: 7, colorsOf: colours })).length, 1, "going forward it has its arrow");
  assert.equal(arrowsOf(forcesArrowFeatures(stage, 9, { zoom: 7, colorsOf: colours })).length, 0, "falling back it has none");
});

test("no ways, no arrows; and an arrow's colour is its country's hue made strong", () => {
  assert.equal(forcesArrowStage(normalizeForces({ formations: [{ id: "f1", owner: "Aland", lng: 1, lat: 1 }] })), null);
  assert.deepEqual(forcesArrowFeatures(null, 3).features, []);
  assert.equal(colours("Aland").top, `rgb(${frontArrowRgb([40, 90, 200]).join(", ")})`);
  assert.equal(colours("Aland").side, `rgb(${frontArrowRgb([40, 90, 200]).map((part) => Math.round(part * 0.5)).join(", ")})`);
  assert.ok(FORCES_ARROW_CELL > 0);
});

test("a long run of thousands of formations is readied and drawn quickly", () => {
  const formations = Array.from({ length: 3000 }, (_, index) => ({ id: `f${index}`, owner: `C${index % 12}`, lng: -20 + (index % 60) * 0.5, lat: 30 + Math.floor(index / 60) * 0.4 }));
  const forces = forcesAfter(formations, 120, (troop, day) => {
    troop.lng += 0.1;
    troop.lat += day % 30 < 15 ? 0.03 : -0.03;
  });
  const began = performance.now();
  const stage = forcesArrowStage(forces);
  let features = 0;
  for (const day of [30, 60, 90, 120]) features += forcesArrowFeatures(stage, day, { zoom: 5.5, colorsOf: colours }).features.length;
  const frame = performance.now();
  forcesArrowFeatures(stage, 120, { zoom: 5.5, colorsOf: colours });
  const one = performance.now() - frame;
  assert.ok(features > 0);
  assert.ok(stage.troops.reduce((sum, ways) => sum + ways.length, 0) > 1000);
  assert.ok(one < 250, `a drawing took ${Math.round(one)} ms (everything, ${Math.round(frame - began)} ms)`);
});
