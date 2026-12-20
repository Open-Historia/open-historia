/*! Open Historia - the built-in map as the map editor starts on it © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs, { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import url from "node:url";
import { after, test } from "node:test";

const SERVER_DIR = path.dirname(url.fileURLToPath(import.meta.url));
const STORE_URL = url.pathToFileURL(path.join(SERVER_DIR, "libraryStore.js")).href;
const root = mkdtempSync(path.join(os.tmpdir(), "oh-built-in-map-"));
after(() => rmSync(root, { recursive: true, force: true }));

test("the map editor's world map is Modern Day's as it ships, with no Modern Day installed", () => {
  const script = `
    const { resolveBuiltInMap } = await import(${JSON.stringify(STORE_URL)});
    const fs = await import("node:fs");
    console.log(JSON.parse(fs.readFileSync(resolveBuiltInMap(), "utf8")).features.length);
  `;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: { ...process.env, OH_DATA_DIR: root },
  });
  assert.equal(out.trim().split("\n").pop(), "3662");
});

test("Modern Day's is the only world map in the seed", () => {
  assert.deepEqual(fs.readdirSync(path.join(SERVER_DIR, "seed")), ["default"]);
});
