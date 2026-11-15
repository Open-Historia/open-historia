// Run: node --test src/Game/Map/forcesFilling.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { CLOSE_IN_MS, closedAt, closingAt, closingOf, fillingFeatures, fillingKey, fillingPockets, netsFor } from "./forcesFilling.js";

// A square pocket, 0.4 degrees a side, Borduria's until Aland took it.
const WEST = 20;
const SOUTH = 50;
const SIDE = 0.4;
const square = [[[WEST, SOUTH], [WEST + SIDE, SOUTH], [WEST + SIDE, SOUTH + SIDE], [WEST, SOUTH + SIDE], [WEST, SOUTH]]];
const pocket = { at: "1941-07-02", from: "Borduria", to: "Aland", regions: ["R1"], whole: ["R1"], shape: [square] };
const kx = 111.32 * Math.cos(((SOUTH + SIDE / 2) * Math.PI) / 180);
const ky = 111.32;
const areaOf = (polygons) => polygons.reduce((sum, polygon) => sum + polygon.reduce((inner, ring, at) => {
  let twice = 0;
  for (let one = 1; one < ring.length; one += 1) twice += ring[one - 1][0] * kx * ring[one][1] * ky - ring[one][0] * kx * ring[one - 1][1] * ky;
  return inner + (at === 0 ? 1 : -1) * (Math.abs(twice) / 2);
}, 0), 0);
const whole = SIDE * kx * SIDE * ky;

test("the pockets to close in are each told once, and only those with a shape", () => {
  const shapeless = { ...pocket, regions: ["R2"], shape: undefined };
  const found = fillingPockets([pocket, shapeless]);
  assert.equal(found.length, 1);
  assert.deepEqual([found[0].from, found[0].to], ["Borduria", "Aland"]);
  assert.equal(found[0].key, fillingKey(pocket));
  assert.equal(fillingPockets([pocket], { shown: new Set([fillingKey(pocket)]) }).length, 0, "shown once");
  assert.equal(closedAt(0), 0);
  assert.equal(closedAt(CLOSE_IN_MS), 1);
  assert.ok(closedAt(CLOSE_IN_MS / 4) < 0.25 && closedAt((3 * CLOSE_IN_MS) / 4) > 0.75, "slow, quick, slow");
});

test("the border moves in from the side that took it, straight across, and never from the coast", () => {
  // "just have it fill it in by making the borders move inward until the area is under full control" (the owner,
  // 2026-11-15). Aland holds the land to the west; the sea is all round the rest.
  const holderAt = (lng) => (lng < WEST ? "Aland" : "");
  const closing = closingOf(fillingPockets([pocket])[0], { holderAt, netMost: 20000 });
  assert.ok(Math.abs(closing.deepest - SIDE * kx) < 0.04 * SIDE * kx, `the farthest place is the far coast: ${closing.deepest} km`);
  const start = closingAt(closing, 0);
  assert.ok(Math.abs(areaOf(start.fills) - whole) < 0.01 * whole, "at first the old colour is all of it, edges and all");
  assert.equal(start.fronts.length, 0);
  const half = closingAt(closing, 0.5);
  const left = areaOf(half.fills);
  assert.ok(Math.abs(left - whole / 2) < 0.05 * whole, `half way, half of it is left: ${Math.round(left)} of ${Math.round(whole)} km2`);
  assert.ok(half.fronts.length >= 1);
  const middle = WEST + SIDE * ((0.5 * (closing.deepest + closing.cell)) / (SIDE * kx));
  for (const line of half.fronts) for (const [lng] of line) assert.ok(Math.abs(lng - middle) < 0.03 * SIDE, `the border runs north to south across it: ${lng} for ${middle}`);
  // What is left is what lies against the coast it is moving toward.
  assert.ok(half.fills.some((polygon) => polygon[0].some(([lng]) => Math.abs(lng - (WEST + SIDE)) < 1e-3)));
  assert.deepEqual(closingAt(closing, 1), { fills: [], fronts: [] }, "and at the end nothing is left of it");
});

test("taken from all round, it closes in from every side at once, into its corners", () => {
  const closing = closingOf(fillingPockets([pocket])[0], { holderAt: () => "Aland", netMost: 20000 });
  assert.ok(Math.abs(closing.deepest - (SIDE * Math.min(kx, ky)) / 2) < 0.05 * SIDE * kx, `the middle is farthest: ${closing.deepest} km`);
  const quarter = closingAt(closing, 0.5);
  const gone = 0.5 * (closing.deepest + closing.cell);
  const expected = (SIDE * kx - 2 * gone) * (SIDE * ky - 2 * gone);
  assert.ok(Math.abs(areaOf(quarter.fills) - expected) < 0.06 * whole, `${Math.round(areaOf(quarter.fills))} km2 for ${Math.round(expected)}`);
  assert.equal(quarter.fronts.length, 1, "one border, all the way round");
  assert.deepEqual(quarter.fronts[0][0], quarter.fronts[0].at(-1), "closed on itself");
});

test("it is drawn in the colour it had, with the border moving in drawn apart", () => {
  const closing = closingOf(fillingPockets([pocket])[0], { holderAt: () => "Aland", netMost: 8000 });
  const drawn = fillingFeatures([closing], 0.4, { colourOf: (name) => (name === "Borduria" ? "rgb(1, 2, 3)" : "rgb(9, 9, 9)") });
  const fills = drawn.features.filter((feature) => feature.properties.kind === "fill");
  const fronts = drawn.features.filter((feature) => feature.properties.kind === "front");
  assert.ok(fills.length >= 1 && fills.every((feature) => feature.properties.rgb === "rgb(1, 2, 3)" && feature.geometry.type === "Polygon"));
  assert.ok(fronts.length >= 1 && fronts.every((feature) => feature.geometry.type === "LineString"));
  assert.equal(fillingFeatures([closing], 1).features.length, 0);
  assert.equal(closingOf({ shape: [] }), null, "no shape, nothing to close");
});

test("the nets are shared out by how big the pockets are, and a pocket off the screen is not worked out", () => {
  const small = { ...pocket, shape: [[[[WEST, SOUTH], [WEST + 0.1, SOUTH], [WEST + 0.1, SOUTH + 0.1], [WEST, SOUTH + 0.1], [WEST, SOUTH]]]] };
  const [big, little] = netsFor([pocket, small], 34000, { least: 100 });
  assert.ok(Math.abs(big / little - 16) < 0.5, `sixteen times the ground, sixteen times the points: ${big} and ${little}`);
  const closing = closingOf(fillingPockets([pocket])[0], { holderAt: () => "Aland", netMost: 4000 });
  assert.ok(fillingFeatures([closing], 0.3, { seen: [WEST - 1, SOUTH - 1, WEST + 1, SOUTH + 1] }).features.length > 0);
  assert.equal(fillingFeatures([closing], 0.3, { seen: [WEST + 5, SOUTH, WEST + 6, SOUTH + 1] }).features.length, 0);
});
