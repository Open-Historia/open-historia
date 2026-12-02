import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..", "..");
const { saveFlagToLibrary, storableFlag } = await import(pathToFileURL(path.join(here, "..", "handlers", "country.mjs")).href);
const fcFlagSvg = await import(pathToFileURL(path.join(repo, "server", "flagSvg.js")).href);

const saved = [];
const ctx = { engine: { fcFlagSvg, wsFlagLibrary: { saveFlag: async (flag) => saved.push(flag) } } };
const svgValue = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
const svgOf = (value) => Buffer.from(value.slice(value.indexOf(",") + 1), "base64").toString("utf8");
const designed = "<svg xmlns='http://www.w3.org/2000/svg' width='900' height='600' viewBox='0 0 900 600'><metadata id='oh-flag'>{}</metadata><script>alert(1)</script><rect width='900' height='600' fill='#ce1126' onclick='alert(2)'/></svg>";

test("a picture flag is stored as it came", () => {
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  assert.equal(storableFlag(ctx, png), png);
  assert.equal(storableFlag(ctx, ""), "");
});

test("an SVG flag is cleaned before it is stored, and cleaning it again changes nothing", () => {
  const stored = storableFlag(ctx, svgValue(designed));
  assert.match(stored, /^data:image\/svg\+xml;base64,/);
  const svg = svgOf(stored);
  assert.ok(!svg.includes("<script") && !svg.includes("onclick"), svg);
  assert.ok(svg.includes("<rect") && svg.includes("oh-flag"), svg);
  assert.equal(storableFlag(ctx, stored), stored);
  assert.equal(storableFlag(ctx, `data:image/svg+xml,${encodeURIComponent(designed)}`), stored);
});

test("an SVG flag that cannot be used is refused, not stored", async () => {
  assert.throws(() => storableFlag(ctx, svgValue("<html><body/></html>")), /cannot be used/);
  assert.throws(() => storableFlag(ctx, "data:image/svg+xml;base64,%%%"), /could not be read|cannot be used/);
  saved.length = 0;
  await assert.rejects(saveFlagToLibrary(ctx, { name: "Bad", dataUrl: svgValue("<!DOCTYPE svg><svg/>") }));
  assert.equal(saved.length, 0);
});

test("the flag library is handed the cleaned flag", async () => {
  saved.length = 0;
  await saveFlagToLibrary(ctx, { name: "Designed", code: "X", dataUrl: svgValue(designed) });
  assert.equal(saved.length, 1);
  assert.equal(saved[0].name, "Designed");
  assert.equal(saved[0].dataUrl, storableFlag(ctx, svgValue(designed)));
});

test("an engine bundle without the flag cleaner refuses rather than storing raw SVG", () => {
  assert.throws(() => storableFlag({ engine: {} }, svgValue(designed)), /missing part of the game engine/);
});
