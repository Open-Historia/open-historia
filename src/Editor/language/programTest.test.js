/*! Open Historia — trying a program out: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Editor/language/programTest.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { createProgramTest } from "./programTest.js";
import { programEntriesFor } from "../../runtime/language/programSession.js";
import { blankMod } from "../../runtime/language/mods.js";
import { parseProgramText } from "../../runtime/language/text.js";

const mod = {
  ...blankMod({ name: "Faith" }),
  stats: [{ id: "Faith", name: "Faith", initial: 50, min: 0, max: 100 }],
  panels: [{ id: "temple", title: "Temple", rows: [{ kind: "button", id: "pray", label: "Pray" }] }],
  programs: [{
    id: "main",
    name: "Main",
    program: parseProgramText([
      'when panel button (press) if press.button == "Pray" {',
      '  changeModStat(player, "Faith", 5)',
      '  ask("A miracle?", "Yes", "No")',
      '  if answer() == "Yes" { moveRegion("Bilbao", player) } else { moveRegion("Atlantis", player) }',
      "}",
      "when turn {",
      '  changeModStat(player, "Faith", -1)',
      "}",
    ].join("\n"), { kind: "mod" }).program,
  }],
};
const world = { regionOwnershipOverrides: { a: "France", b: "Spain" }, countryStats: { France: { stability: 50 } } };
const catalog = [{ id: "a", name: "Alsace", country: "France" }, { id: "b", name: "Bilbao", country: "Spain" }];

test("a test presses a button, answers, moves time on, and changes nothing outside itself", () => {
  const { entries } = programEntriesFor({ mods: [mod] });
  const before = JSON.stringify(world);
  const run = createProgramTest({ entries, world, country: "France", gameDate: "1900-01-01", catalog });
  const pressed = run.press("faith", "Temple", "Pray");
  assert.deepEqual(pressed.applied.map((entry) => entry.op), ["changeModStat"]);
  assert.equal(pressed.asks.length, 1);
  const [ask] = run.snapshot().asks;
  const answered = run.answer(ask.id, "Yes");
  assert.deepEqual(answered.applied.map((entry) => [entry.op, entry.args]), [["moveRegion", { region: "Bilbao", to: "France" }]]);
  const later = run.advance(30);
  assert.deepEqual(later.applied.map((entry) => entry.op), ["changeModStat"]);
  assert.equal(run.snapshot().modStats.faith.France.Faith, 54);
  // A refusal says why.
  run.press("faith", "Temple", "Pray");
  const no = run.answer(run.snapshot().asks[0].id, "No");
  assert.deepEqual(no.refused.map((entry) => [entry.op, entry.reason]), [["moveRegion", "no-region"]]);
  assert.equal(JSON.stringify(world), before);
});
