/*! Open Historia — the lobby's copies of the game's wire rules stay the game's © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test cloud/test/lobbyValidateParity.test.js
//
// The cloud Worker carries copies of two things from the game rather than
// importing them (it is deployed on its own, from cloud/):
//   - src/lobby/validate.js, a byte-for-byte copy of src/multiplayer/protocol/validate.js;
//   - the signaling payload schemas in src/lobby/schemas.js, copied line for
//     line from src/multiplayer/session/messages.js between two marker comments.
// A copy that drifts from the game's would let the lobby pass what the game
// refuses, or refuse what it sends, so each is checked against the original.
// (The same checks as server-mp/test/validateParity.test.js.)
//
// Line endings are compared as LF: git stores the files with LF and writes
// them out alike on checkout, so a CRLF-only difference is a checkout
// setting, not drift. Where the game's files are not beside this copy, the
// checks are skipped (with the reason shown).

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const GAME_VALIDATE = here("../../src/multiplayer/protocol/validate.js");
const GAME_MESSAGES = here("../../src/multiplayer/session/messages.js");
const LOBBY_VALIDATE = here("../src/lobby/validate.js");
const LOBBY_SCHEMAS = here("../src/lobby/schemas.js");

const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const outsideRepo = (path) => (existsSync(path) ? false : `the game's source is not beside this copy (${path})`);

test("src/lobby/validate.js is the game's validate.js, byte for byte", { skip: outsideRepo(GAME_VALIDATE) }, () => {
  const game = read(GAME_VALIDATE);
  const lobby = read(LOBBY_VALIDATE);
  if (lobby !== game) {
    const lobbyLines = lobby.split("\n");
    const gameLines = game.split("\n");
    const differs = lobbyLines.findIndex((line, index) => line !== gameLines[index]);
    const first = differs === -1 ? lobbyLines.length : differs;
    assert.fail(`cloud/src/lobby/validate.js differs from src/multiplayer/protocol/validate.js from line ${first + 1}: copy the game's file over it.`);
  }
});

// The variants of `export const SIGNAL = union("t", { … });` in `lines`, by
// name, each as its line; null if there is no such union.
const signalVariants = (lines) => {
  const start = lines.findIndex((line) => line.trim() === 'export const SIGNAL = union("t", {');
  if (start < 0) return null;
  const variants = new Map();
  for (const raw of lines.slice(start + 1)) {
    const line = raw.trim();
    if (line === "});") return variants;
    const match = /^(\w+):/.exec(line);
    if (match) variants.set(match[1], line);
  }
  return null;
};

// Every `const NAME = …` / `export const NAME = …` in `lines`, by name.
const constants = (lines) => {
  const found = new Map();
  for (const raw of lines) {
    const match = /^(?:export )?const (\w+) = /.exec(raw.trim());
    if (match) found.set(match[1], raw.trim());
  }
  return found;
};

// Compared both ways, so a change on either side fails: a field or a variant
// the game adds (the lobby would refuse what the game sends), one the lobby
// has that the game dropped, and any constant the copy defines differently.
test("the signaling schemas in src/lobby/schemas.js are the game's messages.js, variant for variant", { skip: outsideRepo(GAME_MESSAGES) }, () => {
  const lines = read(LOBBY_SCHEMAS).split("\n");
  const begin = lines.indexOf("// copy of messages.js: begin");
  const end = lines.indexOf("// copy of messages.js: end");
  assert.ok(begin >= 0 && end > begin, "the copy markers are missing from src/lobby/schemas.js");
  const copy = lines.slice(begin + 1, end);
  const game = read(GAME_MESSAGES).split("\n");

  const relayed = signalVariants(copy);
  const theGame = signalVariants(game);
  assert.ok(relayed, "no SIGNAL union between the copy markers in src/lobby/schemas.js");
  assert.ok(theGame, "no SIGNAL union in src/multiplayer/session/messages.js");
  // The beacon is the one variant the lobby leaves out: a public room is
  // found through the listing.
  theGame.delete("beacon");
  assert.deepEqual([...relayed.keys()].sort(), [...theGame.keys()].sort(), "the game's SIGNAL variants and the lobby's differ");
  for (const [name, line] of theGame) assert.equal(relayed.get(name), line, `the ${name} variant differs from the game's`);

  const gameConstants = constants(game);
  const copied = constants(copy);
  assert.ok(copied.size >= 8, "the copy is unexpectedly short");
  for (const [name, line] of copied) assert.equal(gameConstants.get(name), line, `${name} differs from the game's`);
});
