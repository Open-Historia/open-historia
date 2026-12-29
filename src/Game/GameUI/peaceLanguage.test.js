/*! Open Historia — peace offer language checks. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { localConditions } from "./peaceLanguage.js";
import { peaceWording } from "./peaceDraft.js";

const language = code => {
  const pack = JSON.parse(readFileSync(new URL("../../../public/lang/" + code + ".json", import.meta.url), "utf8"));
  return (key, values = {}) => (pack[key] ?? key).replace(/{{(.*?)}}/g, (_, field) => values[field] ?? "");
};

test("a saved offer localizes whole clauses, including place names, without changing its terms", () => {
  const terms = { conditions: ["Portugal remains sovereign and not a puppet of Spain",
    "immediate ceasefire upon agreement; direct military communication mechanism for incident prevention",
    "separate security talks on Spain and Portugal without prejudice to status", "no reparations"] };
  const saved = structuredClone(terms);
  const words = peaceWording(terms, language("ru")).join(" ");
  assert.match(words, /Португалия/);
  assert.match(words, /Испания/);
  assert.doesNotMatch(words, /[a-z]/i);
  assert.doesNotMatch(peaceWording(terms, language("zh")).join(" "), /ceasefire|puppet|reparations/);
  assert.deepEqual(terms, saved);
});

test("negations and unknown conditions stay verbatim, including their spacing", () => {
  const custom = "No immediate ceasefire;  exchange subject to inspection;next year.";
  assert.equal(localConditions(custom, language("ru")), custom);
});
