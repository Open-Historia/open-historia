// Run: node --test src/runtime/forces/engineer.test.js
//
// "Make it also be able to control and understand fortifications" (the owner, 2026-10-14): a country nobody plays that
// is outmatched has its staff ask for a fortified line behind its most threatened border, and the turn builds it.
import test from "node:test";
import assert from "node:assert/strict";
import { ENGINEER_DAYS_MOST, ENGINEER_LEVEL_MOST } from "./constants.js";
import { buildStaffLines } from "./engineer.js";
import { createStaff } from "./staff.js";
import { war, worldOf } from "./testKit.js";
import { lineNameOf } from "../../Game/Map/warRoomMarks.js";

const legend = { A: "Aland", B: "Borduria" };

test("an outmatched country's staff asks for a line behind its most threatened border, and it is built on its own ground, once", () => {
  const kit = worldOf({ layout: ["AAAABBBB", "AAAABBBB", "AAAABBBB"], legend, wars: [war("Borduria", "Aland")], step: 0.5 });
  for (let at = 0; at < 3; at += 1) kit.stand("Aland", at, 1);
  for (let at = 0; at < 10; at += 1) kit.stand("Borduria", at % 3, 5 + (at % 3), { north: ((at % 4) - 1.5) * 0.08 });
  const run = kit.begin({ staff: createStaff({ command: () => {} }) });
  run.step();
  const asked = run.result().fortify;
  assert.equal(asked.length, 1, "Aland, outmatched, asks; Borduria does not");
  assert.equal(asked[0].owner, "Aland");
  // Its facts, not English words: the place it stands before, by name; the game names it in the player's language.
  assert.equal(asked[0].name, undefined);
  assert.ok(asked[0].before && !asked[0].before.includes("line"), asked[0].before);
  assert.equal(lineNameOf({ before: asked[0].before }), `Line before ${asked[0].before}`);
  assert.equal(lineNameOf({ name: "The Mid Line", before: asked[0].before }), "The Mid Line", "a line its owner named keeps its name");
  const onAland = (lng, lat) => run.holders.holder(run.atlas.regionAt(lng, lat)) === "Aland";
  assert.ok(asked[0].points.every(([lng, lat]) => onAland(lng, lat)), "behind its border, on its own ground");
  run.step();
  assert.equal(run.result().fortify.length, 1, "once a run");
  // Built by the war room's own op, on ground the chart says is its own.
  const chart = { holds: (owner, lng, lat) => (run.atlas.regionAt(lng, lat) < 0 ? null : run.holders.holder(run.atlas.regionAt(lng, lat)) === owner) };
  const world = { fortifications: [], countryStats: { Aland: { population: { total: 2e7 } }, Borduria: { population: { total: 6e7 } } } };
  const { world: built, built: told } = buildStaffLines(world, asked, { date: "2024-03-15", chart });
  assert.equal(told.length, 1);
  assert.ok(told[0].level >= 3 && told[0].level <= ENGINEER_LEVEL_MOST && told[0].days <= ENGINEER_DAYS_MOST, JSON.stringify(told[0]));
  assert.equal(built.fortifications.length, 1);
  assert.equal(built.fortifications[0].owner, "Aland");
  assert.deepEqual([built.fortifications[0].name, built.fortifications[0].before], ["", asked[0].before], "kept as facts with the world");
  assert.ok(built.fortifications[0].building, "being built from the turn's date");
  assert.deepEqual(buildStaffLines(built, asked, { date: "2024-03-20", chart }).built, [], "nobody builds two at once");
  assert.deepEqual(buildStaffLines(world, asked, { date: "2024-03-15", chart, players: ["Aland"] }).built, [], "a played country draws its own");
});

test("where the scenario's lines count for nothing (its walls switch off), no staff asks for one", () => {
  const kit = worldOf({ layout: ["AAAABBBB", "AAAABBBB", "AAAABBBB"], legend, wars: [war("Borduria", "Aland")], step: 0.5 });
  for (let at = 0; at < 3; at += 1) kit.stand("Aland", at, 1);
  for (let at = 0; at < 10; at += 1) kit.stand("Borduria", at % 3, 5 + (at % 3), { north: ((at % 4) - 1.5) * 0.08 });
  const run = kit.begin({ staff: createStaff({ command: () => {} }), walls: false });
  run.step();
  assert.deepEqual(run.result().fortify, []);
});
