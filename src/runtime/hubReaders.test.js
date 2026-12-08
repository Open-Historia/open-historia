/*! Open Historia — the readers the community hub shares with the game: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/hubReaders.test.js
//
// Round two of the flag and hub review (2026-12-07), I3 and M3: the hub's gate
// had a reader of its own for a mod, looser than the game's in some places and
// stricter in others, so it released mods the game refused to install and
// refused mods the game takes. The hub now runs copies of the game's readers
// (scripts/hub-readers/readers.mjs says which files). This holds the game's
// half: the manifest that pins those files is current, and the game's readers
// give every shared sample the answer written on it. The hub's tests hold its
// half to the same manifest and the same samples.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { ENTRIES, MANIFEST_JSON, ROOT, SAMPLES_JSON, manifestText, samplesText, sharedFiles } from "../../scripts/hub-readers/readers.mjs";
import { readFlagFile } from "../../server/flagFile.js";
import { readModFileText } from "./mods/modFile.js";
import { readModFileText as readerTheGameUses } from "./mods/communityMods.js";

const lf = (text) => text.replace(/\r\n/g, "\n");
const AGAIN = "run node scripts/hub-readers/readers.mjs, then copy the readers into the hub (scripts/hub-readers/README.md)";

test("the manifest and the samples the hub is held to are current", () => {
  assert.equal(lf(fs.readFileSync(SAMPLES_JSON, "utf8")), samplesText(), `scripts/hub-readers/samples.json is out of date: ${AGAIN}`);
  assert.equal(lf(fs.readFileSync(MANIFEST_JSON, "utf8")), manifestText(), `a file the hub runs a copy of changed: ${AGAIN}`);
});

test("what the hub runs is the game's own readers, and nothing a browser alone has", () => {
  const files = sharedFiles();
  for (const entry of ENTRIES) assert.ok(files.includes(entry), entry);
  assert.ok(files.includes("src/runtime/language/mods.js"));
  assert.equal(readerTheGameUses, readModFileText, "the Modding tab and the hub's downloads read a mod file with the shared reader");
  for (const file of files) {
    const text = fs.readFileSync(path.join(ROOT, file), "utf8");
    assert.ok(!/\b(?:window|document|localStorage|navigator|fetch)\s*[.(]/.test(text.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "")), `${file} uses something only a browser has: the hub runs it in Node`);
  }
});

const SAMPLES = JSON.parse(fs.readFileSync(SAMPLES_JSON, "utf8"));
// A sample as the game reads a file (File.text(), Response.text()): its bytes as UTF-8, a byte order mark dropped.
const fileText = (sample) => new TextDecoder().decode(new TextEncoder().encode(sample.text));

test("the game's readers give every shared sample the answer written on it", () => {
  assert.ok(SAMPLES.length >= 40);
  assert.ok(SAMPLES.some((s) => s.kind === "flag" && s.accept) && SAMPLES.some((s) => s.kind === "mod" && s.accept));
  for (const sample of SAMPLES) {
    const read = sample.kind === "flag" ? readFlagFile(fileText(sample)) : readModFileText(fileText(sample));
    assert.equal(read.ok, sample.accept, `${sample.name}: ${JSON.stringify(read.problems ?? read.code ?? "").slice(0, 200)}`);
  }
});

test("a mod file too long to be a mod is refused before it is parsed", () => {
  const read = readModFileText(" ".repeat(24_000_001));
  assert.deepEqual([read.ok, read.problems[0].code], [false, "mod-too-large"]);
});
