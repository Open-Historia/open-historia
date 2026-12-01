/*! Open Historia — what a time skip is asked of ground taken in peace: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/incursionsPrompt.test.js
//
// "annexing a region or taking territory shouldnt by default start war, that should be something the ai is asked if
// they declare war because of it" (the owner, 2026-11-26).
//
// Needs node_modules: gameState.js reaches assets.js.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { normalizeWorldState } from "../../runtime/gameState.js";
import { INCURSIONS_BLOCK_HEADING, buildIncursionsBlock } from "./incursionsPrompt.js";
import { applyWarUpdates } from "./nativeWarLedger.js";
import { turnWarAndPeace } from "./warAndPeace.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.join(here, relative), "utf8").split("\r\n").join("\n");

const TAKEN = { by: "Canada", on: "Neutralia", how: "troops", regions: ["Ontario"], taken: ["Ontario"], date: "2026-03-01", round: 5 };
const worldWith = (incursions, extra = {}) => ({ wars: [], incursions, ...extra });

test("only when the last turn took ground in peace is the skip asked, for each country it was taken from, whether it goes to war", () => {
  assert.equal(buildIncursionsBlock({ world: worldWith([]), game: { round: 5 } }), "");
  assert.equal(buildIncursionsBlock({ world: worldWith([TAKEN]), game: { round: 6 } }), "", "told once, by the skip after it");
  const block = buildIncursionsBlock({ world: worldWith([TAKEN, { by: "Aland", on: "Borduria", how: "annexed", regions: ["The March"], taken: ["The March"], date: "2026-03-30", round: 5 }]), game: { round: 5 }, players: ["Aland"] });
  const lines = block.split("\n");
  assert.equal(lines[0], INCURSIONS_BLOCK_HEADING);
  assert.match(block, /That began no war: a war exists only in the war ledger\./);
  assert.match(block, /decide as its government whether it goes to war over it/);
  // The war, where one comes, is begun as every war is: a start record of the answer's own war ledger.
  assert.match(block, /write that war's start record in warUpdates as for any war, the country that took the ground on the side that began it and the country it was taken from on the other/);
  assert.ok(lines.includes("- From 2026-03-01, Canada's troops went against Neutralia in Ontario and took Ontario whole."));
  assert.ok(lines.includes("- Aland annexed Borduria's The March (2026-03-30)."));
  // Names, never ids.
  assert.doesNotMatch(block, /war-|#|\bid\b/);
});

test("a country a player leads answers for itself: the skip is told what was taken of it and writes nothing in its name", () => {
  const block = buildIncursionsBlock({ world: worldWith([TAKEN]), game: { round: 5 }, players: ["Neutralia"] });
  assert.match(block, /Ground taken from a country a player leads: that player answers for it\. Tell what was taken, and write no war, no protest and no demand in its name\./);
  assert.doesNotMatch(block, /decide as its government/);
  // Two already at war: it is the war's, and nothing is asked.
  assert.equal(buildIncursionsBlock({ world: worldWith([TAKEN], { wars: [{ id: "w", status: "active", sideA: ["Canada"], sideB: ["Neutralia"] }] }), game: { round: 5 } }), "");
});

test("the war the story begins over it is begun through the ledger's own door, and the allies bound to the country it was taken from are called", () => {
  const before = normalizeWorldState({
    wars: [],
    agreements: [{ id: "pact", title: "The Pact", type: "mutual_defense", status: "active", parties: ["Neutralia", "Cisland"], startedDate: "2026-01-01", lastUpdatedDate: "2026-01-01" }],
    incursions: [TAKEN],
  });
  // The start record the block asks for: the taker on the side that began it.
  const started = applyWarUpdates({ world: before, updates: ["war-canada-neutralia~start~Canada~Neutralia~~Title: The Ontario War; Canada's troops took Ontario"], events: [], stopDate: "2026-03-20", round: 6 }).world;
  const after = turnWarAndPeace({ world: started, baseWorld: before, days: 30, date: "2026-04-01", round: 6, players: [] });
  const war = after.wars.find((entry) => entry.title === "The Ontario War");
  assert.deepEqual([war.status, war.sideA, war.sideB], ["active", ["Canada"], ["Neutralia", "Cisland"]]);
});

test("the turn keeps the ground taken in peace and the skip asks of it, with no war of the game's own and no request more", () => {
  const gameplay = read("gameplay.js");
  const turn = gameplay.slice(gameplay.indexOf("worldWithImpacts = turnWarAndPeace({"), gameplay.indexOf("// The player's offers the skip's end accepted"));
  assert.match(turn, /const byTroops = incursionsFromForces\(turnForces\?\.incursions, \{ round \}\);/);
  assert.match(turn, /const annexed = annexationsOf\(\{/);
  assert.match(turn, /worldWithImpacts = withIncursions\(worldWithImpacts, \[\.\.\.byTroops, \.\.\.annexed\]\);/);
  assert.doesNotMatch(turn.slice(turn.indexOf("const byTroops")), /applyWarUpdates|callAI|runJsonTask/);
  assert.match(gameplay, /const incursions = buildIncursionsBlock\(\{ world, game, players: humanCountriesOf\(game\) \}\);\s*if \(incursions\) blocks\.push\(incursions\);/);
  assert.ok(gameplay.indexOf("const incursions = buildIncursionsBlock(") > gameplay.indexOf("const peace = buildPeaceBlock({ world, game, players: humanCountriesOf(game) });"));
  // And the period's own, as the engine fought it before the story was asked: told in [Forces] as it happened.
  assert.match(read("forcesTurnCore.js"), /Troops sent against a country at peace with their own, which began no war/);
});
