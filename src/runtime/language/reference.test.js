/*! Open Historia — the language reference: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/language/reference.test.js
//
// The reference is made from the tables, names every word of its kind and
// none of another's, its examples read and pass the checker, and the docs'
// copy is the one the script writes.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { checkProgram } from "./check.js";
import { KIND_EXAMPLES, languageReference, languageReferenceDocument } from "./reference.js";
import { CALLABLE_STATEMENTS, CALLABLE_VALUES, parseProgramText, triggerWords } from "./text.js";
import { KINDS } from "./vocabulary.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

test("each kind's reference names every word it may use, and none it may not", () => {
  for (const [kind, vocabulary] of Object.entries(KINDS)) {
    const text = languageReference(kind);
    for (const op of CALLABLE_VALUES) assert.equal(text.includes(`  ${op}(`), vocabulary.values.has(op), `${kind} ${op}`);
    for (const op of CALLABLE_STATEMENTS) assert.equal(text.includes(`  ${op}(`), vocabulary.statements.has(op), `${kind} ${op}`);
    for (const trigger of vocabulary.triggers) assert.ok(text.includes(`  ${triggerWords(trigger)}`), `${kind} ${trigger}`);
  }
});

test("every kind's example is a program that reads and passes the checker", () => {
  for (const kind of Object.keys(KINDS)) {
    const parsed = parseProgramText(KIND_EXAMPLES[kind], { kind });
    assert.equal(parsed.ok, true, `${kind}: ${parsed.error?.message}`);
    const result = checkProgram(parsed.program, { kind });
    assert.equal(result.ok, true, `${kind}: ${JSON.stringify(result.problems)}`);
  }
});

test("the scenario's names are offered as names, each once, and capped", () => {
  const text = languageReference("mod", { names: { countries: ["France", "France", "Côte d'Ivoire"], regions: Array.from({ length: 12 }, (_, at) => `Region ${at}`), modStats: ["Faith"] }, most: 10 });
  assert.match(text, /countries: "France", "Côte d'Ivoire"/);
  assert.match(text, /\(and 2 more\)/);
  assert.match(text, /this mod's figures \(modStat\): "Faith"/);
  assert.doesNotMatch(languageReference("achievement", { names: { modStats: ["Faith"] } }), /Faith/);
});

test("docs/language-reference.md is the reference the script writes (run scripts/build-language-reference.mjs)", () => {
  const current = fs.readFileSync(path.join(root, "docs", "language-reference.md"), "utf8").replace(/\r\n/g, "\n");
  assert.equal(current, `${languageReferenceDocument().trimEnd()}\n`);
});
