/*! Open Historia — mods on the community hub: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/mods/communityMods.test.js
//
// A mod post's "Mod-Changes-World" line is its author's word, written by the
// game when the mod is published, and nobody checks it on the way: what the
// game tells a player is read from the mod itself, once it has it.

import test from "node:test";
import assert from "node:assert/strict";

import { modChangesOf, parseModPost } from "./communityMods.js";
import { blankMod, normalizeMod } from "../language/mods.js";
import { parseProgramText } from "../language/text.js";

const program = (text) => parseProgramText(text, { kind: "mod" }).program;
const FILE = "https://github.com/user-attachments/files/123/faith.ohmod.json";
const index = { listed: true, files: { [FILE]: "https://github.com/x/y/releases/download/mods-1/p1-faith.json" }, imports: {}, posts: [], suggestions: {}, updates: {}, pictures: {} };
const post = (claim) => parseModPost({ number: 1, title: "[Mod] Faith", body: `### Mod name\n\nFaith\n\n### Technical\n\nMod-Id: faith\nMod-Version: 1.0\nMod-Changes-World: ${claim}\n\n${FILE}`, user: { login: "a" } }, index);

test("a post's word on whether its mod changes the world is checked against the mod itself", () => {
  const changer = normalizeMod({ ...blankMod({ name: "Faith" }), id: "faith", programs: [{ id: "main", name: "Main", program: program('when war started {\n  changeStat(player, "stability", -5)\n}') }] }).mod;
  const quiet = normalizeMod({ ...blankMod({ name: "Faith" }), id: "faith" }).mod;
  assert.equal(post("no").changesWorld, false, "the card shows the post's word until the mod is here");
  assert.deepEqual(modChangesOf(post("no"), changer), { changesWorld: true, asPosted: false });
  assert.deepEqual(modChangesOf(post("yes"), changer), { changesWorld: true, asPosted: true });
  assert.deepEqual(modChangesOf(post("yes"), quiet), { changesWorld: false, asPosted: false });
  assert.deepEqual(modChangesOf(post("no"), quiet), { changesWorld: false, asPosted: true });
});
