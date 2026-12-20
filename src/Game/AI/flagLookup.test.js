/*! Open Historia — the list_flags lookup: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/flagLookup.test.js
//
// list_flags (flagLookup.js): what it lists, by name and with what each flag
// looks like; how it filters and pages; that every name it gives is one flagOf
// takes (runtime/aiFlags.js); and that it is declared like the other lookups.

import assert from "node:assert/strict";
import test from "node:test";

import { FLAG_LOOKUP_FUNCTION, FLAG_LOOKUP_PAGE, FLAG_LOOKUP_TOOL, answerFlagLookup, offersFlagLookup, withFlagLookup } from "./flagLookup.js";
import { flagCatalog, withAiFlags } from "../../runtime/aiFlags.js";
import { toGeminiSchema } from "./geminiSchema.js";

const RURITANIAN = "data:image/png;base64,UlVSSVRBTklB";
const WORLD = {
  polityOverrides: { Ruritania: { name: "Ruritania" }, Freedonia: { name: "Freedonia" } },
  regionOwnershipOverrides: { "region-1": "France" },
};
const SAVED = [{ name: "Old Banner", dataUrl: "data:image/png;base64,QkFOTkVS" }];
const SOURCE = { world: WORLD, flags: { Ruritania: RURITANIAN }, saved: SAVED };
// The pictures here cannot be drawn without a browser: they are described as these.
const LOOKS = { [RURITANIAN]: { colours: ["green", "white"], text: "green, white; a green field" } };
const describe = async (value) => LOOKS[value] ?? (await import("../../runtime/flagDescription.js")).describeFlagValue(value);

test("it lists the countries of this game, the built-in flags and the saved flags, each with its look", async () => {
  const catalog = flagCatalog(SOURCE);
  const countries = await answerFlagLookup({ source: "country" }, { catalog, describe });
  assert.deepEqual(countries.flags.map(({ name }) => name), ["France", "Ruritania"], "Freedonia has no flag to list");
  assert.deepEqual(countries.flags[1], { name: "Ruritania", from: "country", looks: "green, white; a green field" });
  assert.match(countries.flags[0].looks, /3 vertical bands: navy, white, red/);

  const saved = await answerFlagLookup({ source: "saved" }, { catalog, describe });
  assert.deepEqual(saved.flags, [{ name: "Old Banner", from: "saved" }]);

  const builtIn = await answerFlagLookup({ source: "built-in", name: "japan" }, { catalog, describe });
  assert.deepEqual(builtIn.flags, [{ name: "Japan", from: "built-in", looks: "white, red; a white field; a red disc in the centre" }]);
  const france = await answerFlagLookup({ name: "France" }, { catalog, describe });
  assert.equal(france.flags.filter(({ name }) => name === "France").length, 1, "a country of this game is not listed again as built-in");
});

test("it filters by colour and pages, never handing back hundreds", async () => {
  const catalog = flagCatalog(SOURCE);
  const all = await answerFlagLookup({}, { catalog, describe });
  assert.ok(all.total > 200);
  assert.equal(all.flags.length, FLAG_LOOKUP_PAGE);
  assert.equal(all.next, FLAG_LOOKUP_PAGE);
  const second = await answerFlagLookup({ offset: all.next }, { catalog, describe });
  assert.equal(second.offset, FLAG_LOOKUP_PAGE);
  assert.notEqual(second.flags[0].name, all.flags[0].name);

  const green = await answerFlagLookup({ colour: "Green", source: "country" }, { catalog, describe });
  assert.deepEqual(green.flags.map(({ name }) => name), ["Ruritania"]);
  const gold = await answerFlagLookup({ colour: "gold", name: "germany" }, { catalog, describe });
  assert.deepEqual(gold.flags.map(({ name }) => name), ["Germany"], "gold is read as yellow");
  assert.match((await answerFlagLookup({ colour: "chartreuse" }, { catalog, describe })).error, /The colours are: white, black/);
  assert.match((await answerFlagLookup({ source: "mine" }, { catalog, describe })).error, /country, built-in, saved/);
});

test("every name it gives is a name flagOf takes", async () => {
  const catalog = flagCatalog(SOURCE);
  const listed = [];
  for (let offset = 0; offset !== undefined;) {
    const page = await answerFlagLookup({ offset }, { catalog, describe: async () => null });
    listed.push(...page.flags.map(({ name }) => name));
    offset = page.next;
  }
  assert.equal(listed.length, catalog.length);
  for (const name of [...listed.slice(0, 5), "Ruritania", "Old Banner", "Japan"]) {
    const out = withAiFlags({ ...SOURCE, work: [{ polity: "Freedonia", flagOf: name, design: "" }], log: () => {} });
    assert.equal(out.applied.length, 1, name);
  }
});

test("it is added beside the other lookups and answers from what the game holds", async () => {
  let reads = 0;
  const base = { tools: [{ name: "list_powers" }], execute: async (name) => ({ answered: name }) };
  const lookups = withFlagLookup(base, () => {
    reads += 1;
    return SOURCE;
  });
  assert.equal(offersFlagLookup(lookups), true);
  assert.equal(offersFlagLookup(base), false);
  assert.deepEqual(await lookups.execute("list_powers", {}), { answered: "list_powers" });
  const answer = await lookups.execute(FLAG_LOOKUP_FUNCTION, { name: "old banner" });
  assert.deepEqual(answer.flags, [{ name: "Old Banner", from: "saved" }]);
  await lookups.execute(FLAG_LOOKUP_FUNCTION, { name: "ruri" });
  assert.equal(reads, 1, "the game is read once per task");
  assert.equal(withFlagLookup(null, () => SOURCE), null, "no lookups, none added");
});

test("its declaration is small and takes only optional filters", () => {
  const declared = JSON.stringify(toGeminiSchema(FLAG_LOOKUP_TOOL.schema)).length + FLAG_LOOKUP_TOOL.description.length;
  assert.ok(declared < 700, `${declared} characters`);
  assert.deepEqual(FLAG_LOOKUP_TOOL.schema.required, []);
});
