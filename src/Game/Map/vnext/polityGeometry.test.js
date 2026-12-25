/*! Open Historia — worker-safe polity geometry regression tests © 2026 Open Historia contributors, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";

import { aggregatePolityGeometry, aggregatePolityGeometryForOwners } from "./polityGeometry.js";

const region = (id, owner, x) => ({
  type: "Feature",
  properties: { id, owner, GID_0: owner.slice(0, 3).toUpperCase() },
  geometry: { type: "Polygon", coordinates: [[[x, 0], [x + 1, 0], [x + 1, 1], [x, 1], [x, 0]]] },
});

test("label geometry aggregation groups canonical ownership without polygon union", () => {
  const source = { type: "FeatureCollection", features: [region("a", "Alpha", 0), region("b", "Beta", 1)] };
  const result = aggregatePolityGeometry(source, { b: "Alpha" });
  assert.equal(result.features.length, 1);
  assert.equal(result.features[0].properties.owner, "Alpha");
  assert.equal(result.features[0].properties.regionCount, 2);
  assert.equal(result.features[0].properties.polygonCount, 2);
  assert.equal(result.features[0].properties.vertexCount, 10);
  assert.equal(result.features[0].geometry.coordinates.length, 2);
});

test("affected-owner aggregation ignores unrelated polity geometry", () => {
  const source = { type: "FeatureCollection", features: [region("a", "Alpha", 0), region("b", "Beta", 1), region("c", "Gamma", 2)] };
  const result = aggregatePolityGeometryForOwners(source, { b: "Alpha" }, ["Alpha"]);
  assert.deepEqual(result.features.map((feature) => feature.properties.owner), ["Alpha"]);
  assert.equal(result.features[0].properties.regionCount, 2);
});

test("a region with ground taken inside it gives each piece to the country holding it, not the whole to its holder in the records", () => {
  // "POLAND" was written across the ground Germany's troops had taken of Polish regions: a name lay on whole
  // regions by their holder in the records (the owner, 2026-11-15: "yes do that").
  const source = { type: "FeatureCollection", features: [region("west", "Poland", 0), region("east", "Poland", 1), region("de", "Germany", -1)] };
  const square = (x0, x1) => [[[x0, 0], [x1, 0], [x1, 1], [x0, 1], [x0, 0]]];
  const parts = new Map([["west", [{ owner: "Germany", polygons: [square(0, 0.8)] }, { owner: "Poland", polygons: [square(0.8, 1)] }]]]);
  const result = aggregatePolityGeometry(source, {}, parts);
  const byOwner = new Map(result.features.map((feature) => [feature.properties.owner, feature]));
  assert.deepEqual(byOwner.get("Poland").geometry.coordinates, [square(0.8, 1), source.features[1].geometry.coordinates]);
  assert.deepEqual(byOwner.get("Germany").geometry.coordinates, [square(0, 0.8), source.features[2].geometry.coordinates]);
  // The pieces' own country stays the region's: the name keeps to its home ground.
  assert.deepEqual(byOwner.get("Germany").properties.polygonGadm0, ["POL", "GER"]);
  // Only the owners asked for, pieces and all.
  const germany = aggregatePolityGeometryForOwners(source, {}, ["Germany"], parts);
  assert.deepEqual(germany.features.map((feature) => feature.properties.owner), ["Germany"]);
  assert.equal(germany.features[0].geometry.coordinates.length, 2);
});
