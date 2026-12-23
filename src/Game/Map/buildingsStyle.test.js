import test from "node:test";
import assert from "node:assert/strict";
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { FLAT_BELOW_M, MODERN, SHOWN_3D, decimalYearOf, extrusionPaint, flatPaint, lowOnly, tallOnly } from "./buildingsStyle.js";

const styleFor = (spec, filter) => ({
  version: 8,
  sources: { b: { type: "vector", url: spec.url } },
  layers: [
    { id: "flat", type: "fill", source: "b", "source-layer": spec.sourceLayer, minzoom: spec.minZoom, filter: lowOnly(filter, spec.height), paint: flatPaint(0.35, spec.minZoom) },
    { id: "3d", type: "fill-extrusion", source: "b", "source-layer": spec.sourceLayer, minzoom: spec.minZoom, filter: tallOnly(filter, spec.height), paint: extrusionPaint(spec.height, spec.base, spec.minZoom) },
  ],
});

test("the building layers are valid MapLibre style", () => {
  assert.deepEqual(validateStyleMin(styleFor(MODERN, SHOWN_3D)), []);
});

test("a game date or a bare year becomes a decimal year", () => {
  assert.equal(decimalYearOf("1850"), 1850);
  assert.equal(decimalYearOf("-300"), -300);
  assert.ok(Object.is(decimalYearOf("0"), 0) && Object.is(decimalYearOf("-0"), 0));
  assert.equal(decimalYearOf("1850-01-01"), 1850);
  assert.ok(Math.abs(decimalYearOf("1850-07-01") - 1850.5) < 0.01);
  assert.equal(decimalYearOf(""), null);
  assert.equal(decimalYearOf("soon"), null);
});

test("a building is either flat or 3D, split at one height", () => {
  const height = ["get", "h"];
  assert.deepEqual(lowOnly(SHOWN_3D, height), ["all", SHOWN_3D, ["<", height, FLAT_BELOW_M]]);
  assert.deepEqual(tallOnly(SHOWN_3D, height), ["all", SHOWN_3D, [">=", height, FLAT_BELOW_M]]);
  // Faded in from where they first show, to their lightness.
  assert.deepEqual(flatPaint(0.35, 14)["fill-opacity"].slice(-4), [14, 0, 14.2, 0.35]);
});
