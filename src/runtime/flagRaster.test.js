/*! Open Historia — SVG flags as pictures for the map: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/flagRaster.test.js

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { FLAG_RASTER_WIDTH, flagRasterSize, svgFlagAsPng } from "./flagRaster.js";

test("an SVG flag is rasterised as wide as the built-in flags' PNGs, in its own shape", () => {
  assert.equal(FLAG_RASTER_WIDTH, 160, "the width of public/flags/w160");
  const svg = (attrs) => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}><rect/></svg>`;
  assert.deepEqual(flagRasterSize(svg('width="900" height="600" viewBox="0 0 900 600"')), { width: 160, height: 107 });
  assert.deepEqual(flagRasterSize(svg('viewBox="0 0 1200 600"')), { width: 160, height: 80 });
  assert.deepEqual(flagRasterSize(svg("viewBox='0,0,600,600'")), { width: 160, height: 160 });
  assert.deepEqual(flagRasterSize(svg('width="28px" height="37px"')), { width: 160, height: 211 });
  // No size at all: the usual 3:2. An absurd one: at most 4:1 either way.
  assert.deepEqual(flagRasterSize(svg("")), { width: 160, height: 107 });
  assert.deepEqual(flagRasterSize(svg('viewBox="0 0 10000 1"')), { width: 160, height: 40 });
  assert.deepEqual(flagRasterSize(svg('viewBox="0 0 1 10000"')), { width: 160, height: 640 });
  assert.deepEqual(flagRasterSize(svg('viewBox="0 0 -5 0"')), { width: 160, height: 107 });
  assert.deepEqual(flagRasterSize("not svg"), { width: 160, height: 107 });
  assert.deepEqual(flagRasterSize(svg('viewBox="0 0 900 600"'), 64), { width: 64, height: 43 });
});

test("anything that is not an SVG flag is passed through for the map to draw as before", async () => {
  for (const value of ["https://flagcdn.com/fr.svg", "data:image/png;base64,iVBORw0KGgo=", "/flags/w160/de.png"]) {
    assert.equal(await svgFlagAsPng(value), value);
  }
});

test("the map's counters take an SVG flag through the rasteriser", () => {
  const source = fs.readFileSync(new URL("../Game/Map/unitFlagIcons.js", import.meta.url), "utf8");
  assert.match(source, /svgFlagAsPng\(url\)\.then\(\(source\) =>/);
  assert.match(source, /image\.src = bundledFlagUrl\(source, \{ raster: true \}\)/);
});
