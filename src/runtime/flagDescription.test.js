/*! Open Historia — a flag's design, said in words: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/flagDescription.test.js
//
// The describer (flagDescription.js describeFlagPixels) on flags drawn here
// pixel by pixel, and the built-in flags' table it wrote
// (generated/bundledFlagDescriptions.js): known flags read as they look, and
// the table is the describer's output for every shipped flag.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import BUNDLED_FLAG_CODES from "./generated/bundledFlagCodes.js";
import TABLE from "./generated/bundledFlagDescriptions.js";
import { FLAG_COLOURS, builtInFlagDescription, describeFlagPixels, describeFlagValue } from "./flagDescription.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const rgb = (name) => FLAG_COLOURS.find(([n]) => n === name).slice(1);

// A flag w x h painted by `paint(x, y)` -> a colour name.
const draw = (w, h, paint) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const [r, g, b] = rgb(paint(x, y));
      data.set([r, g, b, 255], (y * w + x) * 4);
    }
  }
  return { width: w, height: h, data };
};

test("three vertical bands, in order from the hoist", () => {
  const flag = draw(150, 100, (x) => (x < 50 ? "navy" : x < 100 ? "white" : "red"));
  const { colours, text } = describeFlagPixels(flag);
  assert.deepEqual([...colours].sort(), ["navy", "red", "white"], "three equal shares, in any order");
  assert.match(text, /; 3 vertical bands: navy, white, red$/);
});

test("a disc on a field is a disc, not three bands", () => {
  const flag = draw(150, 100, (x, y) => ((x - 75) ** 2 + (y - 50) ** 2 < 30 ** 2 ? "red" : "white"));
  const { colours, text } = describeFlagPixels(flag);
  assert.deepEqual(colours, ["white", "red"]);
  assert.equal(text, "white, red; a white field; a red disc in the centre");
});

test("stripes with a block in the canton", () => {
  const flag = draw(190, 100, (x, y) => (x < 76 && y < 54 ? "navy" : Math.floor(y / (100 / 13)) % 2 ? "white" : "red"));
  const { text } = describeFlagPixels(flag);
  assert.match(text, /^red, white, navy; 13 horizontal stripes of red and white; a navy block in the canton/);
});

test("a cross off the centre is a Nordic cross", () => {
  const flag = draw(148, 100, (x, y) => ((x >= 40 && x < 58) || (y >= 41 && y < 59) ? "yellow" : "blue"));
  assert.equal(describeFlagPixels(flag).text, "blue, yellow; a blue field; a yellow Nordic cross");
});

test("blank pixels and nothing at all say nothing", () => {
  assert.deepEqual(describeFlagPixels({ width: 2, height: 2, data: new Uint8ClampedArray(16) }), { colours: [], text: "" });
  assert.deepEqual(describeFlagPixels({}), { colours: [], text: "" });
});

test("the built-in flags read as they look", async () => {
  for (const [code, text] of [
    ["fr", /3 vertical bands: navy, white, red$/],
    ["jp", /^white, red; a white field; a red disc in the centre$/],
    ["de", /^black, red, yellow; 3 horizontal stripes: black, red, yellow$/],
    ["us", /13 horizontal stripes of red and white; a navy block in the canton/],
    ["dk", /a white Nordic cross$/],
    ["ch", /a red field; a white cross in the centre$/],
  ]) {
    assert.match((await builtInFlagDescription(code)).text, text, code);
  }
  assert.equal((await describeFlagValue("https://flagcdn.com/jp.svg")).colours.join(), "white,red");
  assert.equal(await describeFlagValue("data:image/png;base64,AAAA"), null, "with no browser to draw in, a picture is not described");
});

test("every shipped flag is in the table", () => {
  const shipped = BUNDLED_FLAG_CODES.filter((code) => fs.existsSync(path.join(HERE, "../../public/flags", `${code}.svg`)));
  assert.deepEqual(Object.keys(TABLE).sort(), [...shipped].sort());
  for (const [code, entry] of Object.entries(TABLE)) assert.ok(entry.text && entry.colours.length, code);
});

// The table is what the describer makes of each flag now: it needs sharp to
// draw them, as the script does, and is skipped where sharp is not installed.
test("the table is the describer's, for a sample of the shipped flags", async (t) => {
  let script;
  try {
    script = await import("../../scripts/generate-flag-descriptions.mjs");
  } catch {
    t.skip("sharp is not installed here");
    return;
  }
  for (const code of ["fr", "us", "gb", "br", "jp", "za", "np", "kr"]) {
    const made = await script.describeBuiltInFlag(path.join(HERE, "../../public/flags", `${code}.svg`));
    assert.deepEqual(made, TABLE[code], `${code}: run node scripts/generate-flag-descriptions.mjs`);
  }
});
