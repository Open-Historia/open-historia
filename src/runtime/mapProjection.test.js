/*! Open Historia — which projection the map is on: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/mapProjection.test.js
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { projectionOf } from "./mapProjection.js";
import { mapScreenStore } from "../Game/Map/mapScreen.js";

const src = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// A map as MapLibre is: its projection is its style's, and it has no style while its graphics context is lost.
const mapLike = (type) => ({
  style: { getProjection: () => ({ type }) },
  getProjection() { return this.style.getProjection(); },
  getCenter: () => ({ lng: 10, lat: 50 }),
  getZoom: () => 4,
  project: () => ({ x: 1, y: 2 }),
});

test("a map whose graphics context is lost is on the projection it was last seen on", () => {
  const map = mapLike("globe");
  assert.equal(projectionOf(map), "globe");
  map.style = null;
  assert.throws(() => map.getProjection(), "MapLibre itself throws");
  assert.equal(projectionOf(map), "globe");
  map.style = { getProjection: () => ({ type: "mercator" }) };
  assert.equal(projectionOf(map), "mercator");
});

test("a map that has never said, and no map, are on none", () => {
  const map = mapLike("globe");
  map.style = null;
  assert.equal(projectionOf(map), "");
  assert.equal(projectionOf(null), "");
  assert.equal(projectionOf({}), "");
});

test("the map as React has it and the map itself are one map", () => {
  const map = mapLike("globe");
  const ref = { getMap: () => map, getProjection: () => map.getProjection() };
  assert.equal(projectionOf(ref), "globe");
  map.style = null;
  assert.equal(projectionOf(map), "globe");
  assert.equal(projectionOf(ref), "globe");
});

test("what is drawn over the map goes on being drawn while the context is lost, and is not drawn anew for it", () => {
  const map = mapLike("mercator");
  const store = mapScreenStore(map);
  const before = store.read();
  map.style = null;
  assert.equal(store.read(), before);
  assert.deepEqual(store.read()([10, 50]), [1, 2]);
});

test("nothing else in the game asks MapLibre for its projection", () => {
  const asking = fs.readdirSync(src, { recursive: true })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => /\.jsx?$/.test(name) && !name.includes(".test.") && !name.startsWith("Editor/") && name !== "runtime/mapProjection.js")
    .filter((name) => /\.getProjection\b(?!Data)/.test(fs.readFileSync(path.join(src, name), "utf8")));
  assert.deepEqual(asking, [], "use projectionOf (runtime/mapProjection.js): getProjection() throws while the context is lost");
});
