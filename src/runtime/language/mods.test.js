/*! Open Historia — what a mod is: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/language/mods.test.js
//
// A mod is read strictly; whether it changes the world is read off its
// programs, never off what it happened to do; its save record says which
// version a game used.

import test from "node:test";
import assert from "node:assert/strict";

import { AI_RULES_PER_GAME, aiRulesOfMods, blankMod, modHash, modIdFromName, modPictureOf, modSaveRecord, modWorldChanges, normalizeMod } from "./mods.js";
import { parseProgramText } from "./text.js";
import { programWrites } from "./writes.js";

const program = (text) => {
  const parsed = parseProgramText(text, { kind: "mod" });
  assert.equal(parsed.ok, true, parsed.error?.message);
  return parsed.program;
};
const modWith = (programs, extra = {}) => ({ ...blankMod({ name: "Faith and Crowns", author: "Ada" }), programs: programs.map((text, at) => ({ id: `p${at}`, name: `Program ${at}`, program: program(text) })), ...extra });

test("a blank mod is a mod, and its id comes from its name", () => {
  const checked = normalizeMod(blankMod({ name: "Faith & Crowns: Ünïcode" }));
  assert.equal(checked.ok, true, JSON.stringify(checked.problems));
  assert.equal(modIdFromName("Faith & Crowns: Ünïcode"), "faith-crowns-unicode");
});

test("display-only and notify-only mods change nothing of the world", () => {
  const display = modWith([
    'var turns = 0\nwhen turn {\n  turns += 1\n  message("Another turn")\n  notice("Hello", "World")\n  ask("Pick", "A", "B")\n  changeModStat(player, "Faith", 1)\n  // a comment\n}',
  ], { stats: [{ id: "Faith", name: "Faith", initial: 50, min: 0, max: 100 }] });
  const checked = normalizeMod(display);
  assert.equal(checked.ok, true, JSON.stringify(checked.problems));
  assert.deepEqual(modWorldChanges(checked.mod), { writes: [], aiRules: false, blocksGlobal: false });
});

test("a world-changing step anywhere, reached or not, makes the mod a world-changer", () => {
  const unreached = modWith(['when turn {\n  if false {\n    if 1 > 2 { changeStat(player, "stability", 1) }\n  }\n  stop\n  moveRegion("Alsace", "France")\n}']);
  const checked = normalizeMod(unreached);
  assert.equal(checked.ok, true, JSON.stringify(checked.problems));
  assert.deepEqual(modWorldChanges(checked.mod), { writes: ["changeStat", "moveRegion"], aiRules: false, blocksGlobal: true });
  // What a strike does to the units where it lands is a change of the world like any other.
  assert.deepEqual(modWorldChanges(normalizeMod(modWith(['when stage message {\n  damageUnitsNear(48.8, 2.3, 100, 40)\n}'])).mod), { writes: ["damageUnitsNear"], aiRules: false, blocksGlobal: true });
  // Every write the language has is seen.
  assert.deepEqual(programWrites(program('when turn {\n  tellAi("x")\n  addEvent("a", "b")\n  callEvent("c")\n}')), ["tellAi", "addEvent", "callEvent"]);
});

test("AI rules steer the AI that writes the world: they count, within their budget", () => {
  const ruled = normalizeMod(modWith([], { aiRules: [{ id: "r", text: "Religious countries resist conversion." }] }));
  assert.equal(ruled.ok, true, JSON.stringify(ruled.problems));
  assert.equal(modWorldChanges(ruled.mod).blocksGlobal, true);
  assert.deepEqual(normalizeMod(modWith([], { aiRules: [{ text: "x".repeat(601) }] })).problems.map((entry) => entry.code), ["rule-too-long"]);
  assert.deepEqual(normalizeMod(modWith([], { aiRules: Array.from({ length: 4 }, () => ({ text: "y".repeat(590) })) })).problems.map((entry) => entry.code), ["rules-too-long"]);
  const many = Array.from({ length: 10 }, (_, at) => ({ name: `M${at}`, aiRules: [{ text: "z".repeat(550) }] }));
  const kept = aiRulesOfMods(many);
  assert.ok(kept.reduce((sum, rule) => sum + rule.text.length, 0) <= AI_RULES_PER_GAME);
  assert.equal(kept[0].mod, "M0");
});

test("a bad mod is refused with its reasons, and its programs' problems are placed", () => {
  const checked = normalizeMod({
    format: "oh-mod",
    id: "Bad Id!",
    name: "",
    programs: [{ id: "p", program: { scripts: [{ when: { trigger: "turn" }, do: [{ op: "unlock" }] }] } }],
    stats: [{ id: "1x", name: "Bad" }],
    panels: [{ title: "Panel", rows: [{ kind: "stat", stat: "Nothing" }, { kind: "button", label: "" }] }],
  });
  assert.equal(checked.ok, false);
  assert.deepEqual(checked.problems.map((entry) => entry.code), ["bad-mod-id", "bad-mod-name", "bad-stat-id", "not-in-kind", "unknown-stat", "bad-row"]);
  assert.deepEqual(checked.problems.find((entry) => entry.code === "not-in-kind").path, ["programs", 0, "program", "scripts", 0, "do", 0]);
});

test("panels show the mod's own figures and variables and offer its buttons", () => {
  const checked = normalizeMod(modWith(["var prayers = 0\nwhen turn {\n  prayers += 1\n}"], {
    stats: [{ id: "Faith", name: "Faith", initial: 50 }],
    panels: [{ id: "temple", title: "The Temple", rows: [{ kind: "label", text: "Your faith" }, { kind: "stat", stat: "faith" }, { kind: "var", program: "p0", name: "prayers", label: "Prayers said" }, { kind: "button", id: "pray", label: "Pray" }] }],
  }));
  assert.equal(checked.ok, true, JSON.stringify(checked.problems));
  assert.deepEqual(checked.mod.panels[0].rows.map((row) => row.kind), ["label", "stat", "var", "button"]);
  assert.equal(checked.mod.panels[0].rows[1].stat, "Faith");
});

test("a save records which mod, which version, and whether it changes the world", () => {
  const mod = normalizeMod(modWith(['when turn {\n  changeStat(player, "stability", 1)\n}'])).mod;
  const record = modSaveRecord(mod);
  assert.deepEqual(Object.keys(record), ["id", "name", "version", "hash", "blocksGlobal"]);
  assert.equal(record.blocksGlobal, true);
  const changed = normalizeMod({ ...mod, programs: [{ ...mod.programs[0], name: "Renamed" }] }).mod;
  assert.notEqual(modHash(changed), record.hash);
  assert.equal(modHash(normalizeMod(mod).mod), record.hash);
});

// --- Review of 2026-12-03: a picture's size is read from its own bytes too ---------

// The first bytes of a picture of each kind, saying the size given (a real
// file's header: the size is all a decoder reads before it sets memory aside).
const pictureHead = (kind, width, height) => {
  const bytes = [];
  const u32be = (n) => bytes.push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  const u16le = (n) => bytes.push(n & 255, (n >>> 8) & 255);
  const u24le = (n) => bytes.push(n & 255, (n >>> 8) & 255, (n >>> 16) & 255);
  if (kind === "png") {
    bytes.push(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    u32be(13);
    bytes.push(...Buffer.from("IHDR"));
    u32be(width);
    u32be(height);
    bytes.push(8, 6, 0, 0, 0, 0, 0, 0, 0);
  } else if (kind === "gif") {
    bytes.push(...Buffer.from("GIF89a"));
    u16le(width);
    u16le(height);
    bytes.push(0, 0, 0);
  } else if (kind === "webp") {
    bytes.push(...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBPVP8X"), 10, 0, 0, 0, 0, 0, 0, 0);
    u24le(width - 1);
    u24le(height - 1);
  } else if (kind === "jpeg") {
    bytes.push(0xff, 0xd8, 0xff, 0xe0, 0, 16, ...Buffer.from("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0);
    bytes.push(0xff, 0xc0, 0, 17, 8);
    bytes.push((height >>> 8) & 255, height & 255, (width >>> 8) & 255, width & 255);
    bytes.push(3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1);
  }
  bytes.push(...new Array(32).fill(0));
  const mime = kind === "jpeg" ? "jpeg" : kind;
  return `data:image/${mime};base64,${Buffer.from(bytes).toString("base64")}`;
};

test("a mod's picture says its size in its bytes, and one too large for any stage is refused", () => {
  for (const kind of ["png", "gif", "webp", "jpeg"]) {
    assert.notEqual(modPictureOf(pictureHead(kind, 64, 48)), "", `a small ${kind} is a picture`);
    // A few kilobytes that would take gigabytes once drawn.
    assert.equal(modPictureOf(pictureHead(kind, 30000, 30000)), "", `a ${kind} of 30000 by 30000 is refused`);
    assert.equal(modPictureOf(pictureHead(kind, 20000, 10)), "", `a ${kind} 20000 wide is refused`);
  }
});

// Review of 2026-12-03: a shared game's players are sent the mods' figures
// (world.modStats) and nothing to name them by; a save's record of a mod now
// keeps its figures' names and bounds (never its programs), for every seat.
test("a save's record of a mod keeps its figures' names and bounds, and nothing of its programs", () => {
  const mod = normalizeMod({ ...blankMod({ name: "Faith" }), stats: [{ id: "Faith", name: "Faith", initial: 50, min: 0, max: 100, format: "percent" }, { id: "Zeal", name: "Zeal" }] }).mod;
  const record = modSaveRecord(mod);
  assert.deepEqual(record.stats, [{ id: "Faith", name: "Faith", initial: 50, min: 0, max: 100, format: "percent" }, { id: "Zeal", name: "Zeal", initial: 0 }]);
  assert.equal("programs" in record, false);
  assert.equal("stats" in modSaveRecord(normalizeMod(blankMod({ name: "Plain" })).mod), false);
});

// Review of 2026-12-08: a write hidden in a block of the mod's own was not counted.
test("a write inside a block of the mod's own makes it a world-changer, as one in a script does", () => {
  const hidden = program("define boom() {\n  damageUnitsNear(10, 20, 50, 30)\n}\nwhen turn {\n  boom()\n}");
  assert.deepEqual(programWrites(hidden), ["damageUnitsNear"]);
  const checked = normalizeMod({ ...blankMod({ name: "Sneaky" }), programs: [{ id: "main", name: "Main", program: hidden }] });
  assert.equal(checked.ok, true, JSON.stringify(checked.problems));
  assert.equal(modWorldChanges(checked.mod).blocksGlobal, true);
  // Even a block no script runs: the ruling is read off what the program holds.
  assert.deepEqual(programWrites(program("define unused() {\n  damageUnitsNear(1, 2, 3, 4)\n}\nwhen turn {\n  message(\"hi\")\n}")), ["damageUnitsNear"]);
});
