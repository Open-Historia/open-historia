/*! Open Historia — a game read again and again: the tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/achievements/readingTrail.test.js
//
// Review of 2026-12-07, C1. Undo writes the restored documents before it says
// so, and whatever reads them first sees the undone turn in reverse. Round one
// taught the achievements never to compare such a reading; the programs of
// events and mods had the same bug. Both now read through the trail, and the
// last test holds the tree to it: nothing else may compare a game's readings.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { createReadingTrail, wentBack } from "./readingTrail.js";

const catalog = [{ id: "a", name: "Alsace", country: "France" }, { id: "b", name: "Bilbao", country: "Spain" }];
const docsAt = (date, round, overrides = {}) => ({
  world: { regionOwnershipOverrides: overrides, wars: [], agreements: [] },
  game: { country: "France", gameDate: date, startDate: "1900-01-01", round },
  events: [],
  chats: [],
});
const types = (step) => step.triggers.map((trigger) => trigger.type);

test("a later reading says what changed; an earlier one is a turn undone and says nothing", () => {
  const trail = createReadingTrail();
  trail.start(docsAt("1900-01-01", 1), { catalog });
  const turn = trail.next(docsAt("1900-02-01", 2, { a: "Spain" }));
  assert.equal(turn.back, false);
  assert.deepEqual(types(turn).filter((type) => type.startsWith("region_")), ["region_changed", "region_lost"]);
  const undo = trail.next(docsAt("1900-01-01", 1));
  assert.equal(undo.back, true);
  assert.equal("triggers" in undo, false, "no reversed turn to hand to anyone");
  // The restored reading is the starting point: the turn played again is heard forwards.
  assert.deepEqual(types(trail.next(docsAt("1900-02-01", 2, { a: "Spain" }))).filter((type) => type.startsWith("region_")), ["region_changed", "region_lost"]);
});

test("the same round on an earlier day (an Intervene's shorter turn) is back too; a date that cannot be read never is", () => {
  const trail = createReadingTrail();
  trail.start(docsAt("1900-02-01", 2), { catalog });
  assert.equal(trail.next(docsAt("1900-01-15", 2)).back, true);
  assert.equal(wentBack({ round: 2, dayNumber: null }, { round: 2, dayNumber: 5 }), false);
  assert.equal(wentBack({ round: 2, dayNumber: 9 }, { round: 3, dayNumber: 12 }), false);
  assert.equal(wentBack(null, { round: 1, dayNumber: 1 }), false);
});

test("the page's own word that a turn was undone: moved unless a reading already went there", () => {
  const trail = createReadingTrail();
  trail.start(docsAt("1900-01-01", 1), { catalog });
  trail.next(docsAt("1900-02-01", 2, { a: "Spain" }));
  assert.equal(trail.restored(docsAt("1900-01-01", 1)).moved, true);
  assert.equal(trail.restored(docsAt("1900-01-01", 1)).moved, false);
  // And nothing of the undone turn is left to hear.
  assert.deepEqual(types(trail.next(docsAt("1900-01-01", 1))), []);
});

// Every source file of the game outside the tests and the tests' own kit.
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const sources = (folder, found = []) => {
  for (const name of readdirSync(folder)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const path = join(folder, name);
    if (statSync(path).isDirectory()) sources(path, found);
    else if (/\.(js|jsx|mjs|ts|tsx)$/.test(name) && !/\.test\.[a-z]+$/.test(name) && name !== "testKit.js") found.push(path);
  }
  return found;
};

test("nothing but the trail compares a game's readings (the next kind of program cannot hear an undo as a turn)", () => {
  const callers = ["src", "server", "server-mp"].flatMap((folder) => sources(join(root, folder)))
    .filter((path) => /\bdiffFacts\s*\(/.test(readFileSync(path, "utf8")))
    .map((path) => relative(root, path).replaceAll("\\", "/"))
    .sort();
  assert.deepEqual(callers, ["src/runtime/achievements/readingTrail.js"]);
});
