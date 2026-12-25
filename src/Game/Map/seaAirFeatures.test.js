// Run: node --test src/Game/Map/seaAirFeatures.test.js
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { formationFeatures } from "./forcesFeatures.js";
import { PATH_FADE_DAYS, baseMarkFeatures, pathFeatures, portStacks, wingFeatures } from "./seaAirFeatures.js";

const fleet = (id, owner, state, port, more = {}) => ({ id, owner, kind: "capital", strength: 100, lng: port[0] + 0.1, lat: port[1], port, state, ...more });

test("fleets in harbour lie stacked, one counter a harbour with no square round it; those at sea stand where they are", () => {
  const port = [10, 50];
  const forces = { formations: [], fleets: [fleet("f1", "Aland", "in-port", port), fleet("f2", "Aland", "in-port", port), fleet("f3", "Aland", "at-sea", port, { lng: 12, lat: 51 })] };
  assert.equal(portStacks(forces.fleets).length, 1);
  const counters = formationFeatures(forces).features.filter((feature) => feature.properties.fleet);
  assert.equal(counters.length, 2, "two in port as one counter, and the one at sea");
  const stack = counters.find((feature) => feature.properties.stack === 2);
  assert.deepEqual(stack.geometry.coordinates, port);
  assert.equal(stack.properties.label, "2");
  // A harbour with fleets lying in it shows only their counter; its square comes back once they are all at sea.
  assert.equal(baseMarkFeatures(forces).features.length, 0);
  const sailed = { formations: [], fleets: forces.fleets.map((one) => ({ ...one, state: "at-sea", lng: 12, lat: 51 })) };
  const marks = baseMarkFeatures(sailed).features;
  assert.equal(marks.length, 1);
  assert.equal(marks[0].properties.kind, "harbour");
  // Drawn as a stacked counter: the edge of another counter under it, and how many on its face, where neither its kind
  // nor its name is written.
  const layers = fs.readFileSync(new URL("./ForcesLayers.jsx", import.meta.url), "utf8");
  const marksJsx = fs.readFileSync(new URL("./SeaAirMarks.jsx", import.meta.url), "utf8");
  assert.match(layers, /id=\{`forces-fleets-stack\$\{suffix\}`\}[\s\S]*?filter=\{STACKED\}[\s\S]*?"circle-translate": \[3, -3\][\s\S]*?id=\{`forces-fleets\$\{suffix\}`\}[\s\S]*?id=\{`forces-fleets-count\$\{suffix\}`\}[\s\S]*?filter=\{STACKED\}[\s\S]*?"text-field": \["get", "label"\]/);
  assert.match(layers, /id=\{`forces-troops-kind\$\{suffix\}`\}[\s\S]*?filter=\{NOT_STACKED\}/);
  assert.match(marksJsx, /"icon-size": BASE_SIZE/);
  assert.match(marksJsx, /7, \["case", \["==", \["get", "kind"\], "harbour"\], 3\.6, 1\.5\]/);
});

test("wings are a counter at their field or carrier, never over a target", () => {
  const forces = {
    fleets: [fleet("c1", "Aland", "at-sea", [0, 0], { lng: 5, lat: 5 })],
    wings: [
      { id: "w1", owner: "Aland", base: [1, 1], strength: 80, mission: { kind: "strike", to: [3, 3] } },
      { id: "w2", owner: "Aland", base: [1, 1], strength: 60 },
      { id: "w3", owner: "Aland", base: [1, 1], deck: "c1", strength: 100 },
    ],
  };
  const counters = wingFeatures(forces).features;
  assert.equal(counters.length, 2);
  const field = counters.find((feature) => !feature.properties.deck);
  assert.deepEqual(field.geometry.coordinates, [1, 1]);
  assert.equal(field.properties.count, 2);
  assert.deepEqual(counters.find((feature) => feature.properties.deck).geometry.coordinates, [5, 5]);
  assert.equal(baseMarkFeatures(forces).features.filter((feature) => feature.properties.kind === "airfield").length, 1);
});

test("a path is drawn on its day as the run is played, with an arrowhead and what came of it, and fades after", () => {
  const paths = [{ d: 3, k: "bombard", o: "Aland", v: "Borduria", f: [0, 0], t: [1, 0], r: "hit" }, { d: 9, k: "strike", o: "Borduria", f: [2, 2], t: [1, 1], r: "missed" }];
  const tone = (owner) => (owner === "Aland" ? "own" : "enemy");
  assert.equal(pathFeatures(paths, { day: 2, tone }).lines.features.length, 0, "not before its day");
  const on = pathFeatures(paths, { day: 3, tone });
  assert.equal(on.lines.features.length, 1);
  assert.equal(on.lines.features[0].properties.shown, 1);
  assert.equal(on.heads.features[0].geometry.type, "Polygon");
  assert.equal(on.marks.features[0].properties.result, "hit");
  assert.equal(pathFeatures(paths, { day: 3 + PATH_FADE_DAYS + 1, tone }).lines.features.length, 0, "gone a few days after");
  assert.equal(pathFeatures(paths, { tone }).lines.features.length, 2, "with no run being played, the last run's are shown faint");
});

test("no range, radius or circle of reach is drawn by the sea and air marks", () => {
  const source = fs.readFileSync(new URL("./SeaAirMarks.jsx", import.meta.url), "utf8") + fs.readFileSync(new URL("./seaAirFeatures.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /circleOf|discOf|ORBIT|radiusKm|rangeRing/);
});
