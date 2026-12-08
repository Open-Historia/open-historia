import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..", "..");
const { flagFile, saveFlagToLibrary, storableFlag } = await import(pathToFileURL(path.join(here, "..", "handlers", "country.mjs")).href);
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

test("a flag file the app draws holds the cleaned SVG, and none is written for one the cleaner refuses", () => {
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "oh-flag-files-"));
  try {
    const drawn = flagFile({ ...ctx, repo, cacheDir }, svgValue(designed));
    assert.ok(drawn.endsWith(".svg"));
    const text = fs.readFileSync(drawn, "utf8");
    assert.ok(!text.includes("script") && !text.includes("onclick"), text);
    let bomb = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 900 600'><defs><rect id='a0' width='1' height='1'/>";
    for (let i = 1; i <= 30; i += 1) bomb += `<g id='a${i}'><use href='#a${i - 1}'/><use href='#a${i - 1}' x='1'/></g>`;
    bomb += "</defs><use href='#a30'/></svg>";
    assert.equal(flagFile({ ...ctx, repo, cacheDir }, svgValue(bomb)), "");
    assert.equal(fs.readdirSync(path.join(cacheDir, "flags")).length, 1, "only the cleaned flag was written");
  } finally {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

// Round two of the flag review (2026-12-07): four handlers each turned a flag value into a file
// their own way, and Projects fetched whatever address a flag was. One door now (flagFiles.mjs).
test("every sidecar handler that shows a flag takes its file from the one door", () => {
  for (const name of ["country.mjs", "chat.mjs", "warmap.mjs", "projects.mjs"]) {
    const source = fs.readFileSync(path.join(here, "..", "handlers", name), "utf8");
    assert.match(source, /import \{ flagFileOf(?: as flagDoor)? \} from "\.\/lib\/flagFiles\.mjs";/, name);
    assert.doesNotMatch(source, /flagFileBytes\(|data:image\\\/|flagcdn/, `${name} reads a flag value itself`);
  }
  const projects = fs.readFileSync(path.join(here, "..", "handlers", "projects.mjs"), "utf8");
  assert.doesNotMatch(projects, /fetch\(source\)/, "nothing is fetched for a flag");
});

test("the door draws a built-in flag from the file that shipped, and no other address at all", async () => {
  const { flagFileOf } = await import(pathToFileURL(path.join(here, "..", "handlers", "lib", "flagFiles.mjs")).href);
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "oh-flag-door-"));
  const door = { ...ctx, repo, cacheDir };
  const fetched = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    fetched.push(String(url));
    throw new Error("no fetch");
  };
  try {
    const france = path.join(repo, "public", "flags", "fr.svg");
    for (const value of ["https://flagcdn.com/fr.svg", "https://flagcdn.com/w160/fr.png", " https://flagcdn.com/fr.svg ", "/flags/fr.svg", "flags/fr.svg"]) assert.equal(flagFileOf(door, value), france, value);
    for (const value of [
      "https://e.example/x.svg", "http://127.0.0.1:8080/x.png", "//e.example/x.svg", "file:///c:/x.svg", "javascript:alert(1)", "https://e.example/flags/fr.svg",
      "https://flagcdn.com/zz.svg", "https://flagcdn.com/fr.svg?x=1", "data:text/html,<p>x</p>", "data:image/gif;base64,R0lG", "", null,
    ]) assert.equal(flagFileOf(door, value), "", String(value));
    assert.deepEqual(fetched, [], "nothing was fetched");
    assert.equal(fs.existsSync(path.join(cacheDir, "flags")), false, "and nothing was written");
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const file = flagFileOf(door, png);
    assert.ok(file.endsWith(".png"));
    assert.deepEqual(fs.readFileSync(file), Buffer.from(png.slice(png.indexOf(",") + 1), "base64"));
    assert.equal(flagFileOf({ engine: {}, repo, cacheDir }, png), "", "an engine without the cleaner draws nothing");
  } finally {
    globalThis.fetch = realFetch;
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test("round two: neither spelling of the bomb is ever written for ThorVG to draw", async () => {
  const { flagFileOf } = await import(pathToFileURL(path.join(here, "..", "handlers", "lib", "flagFiles.mjs")).href);
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "oh-flag-bombs-"));
  const door = { ...ctx, repo, cacheDir };
  const chain = (id, ref) => {
    let s = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 900 600'><defs><rect id='" + id(0) + "' width='1' height='1'/>";
    for (let i = 1; i <= 30; i += 1) s += `<g id='${id(i)}'><use href='#${ref(i - 1)}'/><use href='#${ref(i - 1)}' x='1'/></g>`;
    return `${s}</defs><use href='#a30'/></svg>`;
  };
  try {
    // C2: a control character after every id. The first clean used to write a live 30-level chain.
    assert.equal(flagFileOf(door, svgValue(chain((i) => `a${i}\u007F`, (i) => `a${i}`))), "");
    assert.equal(flagFileOf(door, svgValue(chain((i) => `a${i}&#127;`, (i) => `a${i}`))), "");
    assert.equal(fs.existsSync(path.join(cacheDir, "flags")), false);
    // C1: %61 for a. Written, with not one of those references in it.
    const written = flagFileOf(door, svgValue(chain((i) => `a${i}`, (i) => `%61${i}`)));
    assert.ok(written.endsWith(".svg"));
    const text = fs.readFileSync(written, "utf8");
    assert.ok(!text.includes("%61"), "no percent-encoded reference");
    assert.equal(text.split("href=").length - 1, 1, "only the plain reference at the end, to a group of empty <use>");
    assert.equal(fcFlagSvg.sanitizeFlagSvg(text).svg, text, "and cleaning the file again changes nothing");
  } finally {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});
