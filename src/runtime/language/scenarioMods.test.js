/*! Open Historia — a scenario's own mods: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/language/scenarioMods.test.js
//
// What the owner asked of scenario mods (2026-12-03): kept in the scenario's
// world with a format and its version, an old scenario unchanged, loaded into
// every game of it under ids of their own, run before the general mods, the
// achievements ruling the same, and a game's record of them.

import test from "node:test";
import assert from "node:assert/strict";

import {
  MAX_SCENARIO_MODS,
  SCENARIO_MODS_FORMAT,
  SCENARIO_MODS_VERSION,
  normalizeScenarioMods,
  scenarioModRecords,
  scenarioModsChangeWorld,
  scenarioModsForGame,
  scenarioModsRecord,
} from "./scenarioMods.js";
import { blankMod, modWorldChanges, normalizeMod } from "./mods.js";
import { createProgramSession, programEntriesFor } from "./programSession.js";
import { parseProgramText } from "./text.js";

const program = (text) => {
  const parsed = parseProgramText(text, { kind: "mod" });
  assert.equal(parsed.ok, true, parsed.error?.message);
  return parsed.program;
};
const modOf = (name, text, extra = {}) => normalizeMod({ ...blankMod({ name }), ...extra, programs: [{ id: "main", name: "Main", program: program(text) }] }).mod;

const counter = modOf("Counter", "var turns = 0\nwhen turn {\n  turns += 1\n}");
const changer = modOf("Changer", 'when turn {\n  changeStat(player, "stability", 1)\n}');

test("a scenario made before mods has none, and gains no key when saved", () => {
  assert.deepEqual(normalizeScenarioMods(undefined), { list: [], rejected: [] });
  assert.deepEqual(normalizeScenarioMods(null), { list: [], rejected: [] });
  assert.equal(scenarioModsRecord([]), null);
  assert.deepEqual(scenarioModsForGame(undefined), []);
  assert.deepEqual(scenarioModRecords(undefined), []);
});

test("the record carries the format and its version, and reads back the same mods", () => {
  const record = scenarioModsRecord([counter, changer]);
  assert.equal(record.format, SCENARIO_MODS_FORMAT);
  assert.equal(record.version, SCENARIO_MODS_VERSION);
  const back = normalizeScenarioMods(JSON.parse(JSON.stringify(record)));
  assert.deepEqual(back.rejected, []);
  assert.deepEqual(back.list.map((mod) => mod.id), ["counter", "changer"]);
});

test("a newer format version, a wrong format, a broken mod, a duplicate and too many are refused with reasons; the rest are kept", () => {
  assert.equal(normalizeScenarioMods({ format: SCENARIO_MODS_FORMAT, version: SCENARIO_MODS_VERSION + 1, list: [counter] }).rejected[0].problems[0].code, "newer-version");
  assert.equal(normalizeScenarioMods({ format: "something-else", list: [counter] }).rejected[0].problems[0].code, "wrong-format");
  const broken = { ...counter, id: "broken", programs: [{ id: "main", name: "Main", program: { scripts: [{ when: { trigger: "turn" }, do: [{ op: "unlock" }] }] } }] };
  const mixed = normalizeScenarioMods({ format: SCENARIO_MODS_FORMAT, version: 1, list: [counter, broken, counter] });
  assert.deepEqual(mixed.list.map((mod) => mod.id), ["counter"]);
  assert.deepEqual(mixed.rejected.map((entry) => entry.index), [1, 2]);
  assert.equal(mixed.rejected[1].problems[0].code, "duplicate-mod");
  const many = Array.from({ length: MAX_SCENARIO_MODS + 2 }, (_, index) => ({ ...counter, id: `m${index}` }));
  const capped = normalizeScenarioMods({ format: SCENARIO_MODS_FORMAT, version: 1, list: many });
  assert.equal(capped.list.length, MAX_SCENARIO_MODS);
  assert.deepEqual(capped.rejected.map((entry) => entry.problems[0].code), ["too-many-mods", "too-many-mods"]);
});

test("in a game, a scenario mod runs under an id of its own, apart from a general mod of the same id", () => {
  const record = scenarioModsRecord([counter]);
  const fromScenario = scenarioModsForGame(record);
  assert.equal(fromScenario[0].id, "scenario--counter");
  assert.equal(fromScenario[0].fromScenario, true);
  const entries = programEntriesFor({ mods: [...fromScenario, counter] });
  const keys = entries.entries.map((entry) => entry.key);
  assert.deepEqual(keys, ["mod:scenario--counter:main", "mod:counter:main"]);
});

test("on the same hook the scenario's mods run first, then the general mods in their order", () => {
  const scenarioSays = modOf("Herald", 'when turn {\n  message("scenario")\n}');
  const generalSays = modOf("Crier", 'when turn {\n  message("general")\n}');
  const session = createProgramSession({ game: { id: "order" }, mods: [...scenarioModsForGame(scenarioModsRecord([scenarioSays])), generalSays] });
  const world = { countryStats: { France: { stability: 50 } } };
  const docs = (date, round) => ({ world, game: { country: "France", gameDate: date, startDate: "1900-01-01", round }, events: [], chats: [] });
  session.begin(docs("1900-01-01", 1), { catalog: [] });
  const plan = session.apply(world, session.read(docs("1900-02-01", 2)), { date: "1900-02-01", round: 2 });
  assert.deepEqual(plan.messages.map((message) => message.text), ["scenario", "general"]);
});

test("the achievements ruling: a scenario mod that changes the world is named; one that only shows is not", () => {
  assert.equal(modWorldChanges(counter).blocksGlobal, false);
  assert.equal(modWorldChanges(changer).blocksGlobal, true);
  assert.deepEqual(scenarioModsChangeWorld(scenarioModsRecord([counter, changer])).map((mod) => mod.name), ["Changer"]);
  assert.deepEqual(scenarioModRecords(scenarioModsRecord([counter, changer])).map((record) => [record.id, record.blocksGlobal]), [["counter", false], ["changer", true]]);
});

// Review of 2026-12-03: a mod's id may be 48 characters, and "scenario--" before
// it was cut back to 48, so two long ids could become one (and the engine kept
// only the first of the two).
test("two scenario mods with long ids keep ids of their own in a game, and both run", () => {
  const stem = "a".repeat(38);
  const one = { ...blankMod({ name: "One" }), id: `${stem}-one`.slice(0, 41) };
  const two = { ...blankMod({ name: "Two" }), id: `${stem}-two`.slice(0, 41) };
  assert.notEqual(one.id, two.id);
  const ids = scenarioModsForGame(scenarioModsRecord([one, two])).map((mod) => mod.id);
  assert.equal(new Set(ids).size, 2, ids.join(" / "));
  assert.ok(ids.every((id) => /^[a-z0-9][a-z0-9-]{0,47}$/.test(id) && id.startsWith("scenario--")), ids.join(" / "));
  const { entries } = programEntriesFor({ mods: scenarioModsForGame(scenarioModsRecord([one, two])) });
  assert.equal(new Set(entries.map((entry) => entry.key)).size, 2);
  // A short id is as it was.
  assert.equal(scenarioModsForGame(scenarioModsRecord([{ ...blankMod({ name: "Short" }), id: "short" }]))[0].id, "scenario--short");
});
