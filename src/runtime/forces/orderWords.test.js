// Run: node --test src/runtime/forces/orderWords.test.js
//
// The war room showed why an order ended and what its formations turned aside for in the engine's English, inside a
// mark that keeps the translator off it ("called off", "not at war with X, who holds Y", "Pressed Mexico's formation
// near Reynosa"). Each is now a whole sentence of orderWords.js's tables, which the language packs carry, and the war
// room lets the translator read it by its pattern.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { extractFromSource } from "../../../scripts/i18n/extractStrings.mjs";
import { ORDER_NOTE_TEXTS, ORDER_REASON_TEXTS, ORDER_REFUSAL_TEXTS, orderWords } from "./orderWords.js";

const source = (file) => readFileSync(new URL(file, import.meta.url), "utf8");

test("an order's reasons and notes are sentences of the tables the language packs carry, never English written in place", () => {
  assert.equal(orderWords(ORDER_REASON_TEXTS.notAtWar, { holder: "Borduria", region: "Brod" }), "not at war with Borduria, who holds Brod");
  assert.equal(orderWords(ORDER_NOTE_TEXTS.pressedNear, { owner: "Mexico", place: "Reynosa" }), "Pressed Mexico's formation near Reynosa");
  // The extractor reads both tables whole, so the catalogue (and every pack made from it) has each sentence.
  const { exact, patterns } = extractFromSource(source("./orderWords.js"), "src/runtime/forces/orderWords.js", { jsx: false, catchAll: false });
  const read = new Set([...exact.keys(), ...patterns.keys()]);
  for (const text of [...Object.values(ORDER_REASON_TEXTS), ...Object.values(ORDER_NOTE_TEXTS), ...Object.values(ORDER_REFUSAL_TEXTS)].filter((entry) => entry.includes(" "))) assert.ok(read.has(text), text);
  // No order's reason or note is written as an English literal in the engine any more.
  for (const file of ["./tasks.js", "./front.js", "./run.js", "./ops.js", "./operations.js", "./state.js", "./march.js", "./intent.js", "./naval.js", "./fires.js", "./air.js"]) {
    const code = source(file);
    assert.doesNotMatch(code, /close\(run, order, "(?:stopped|done)", ["`]/, file);
    assert.doesNotMatch(code, /(?:order|other)\.reason = ["`]/, file);
    assert.doesNotMatch(code, /reason: "[a-z]/, file);
    assert.doesNotMatch(code, /troop\.stuck = "[a-z]/, file);
    assert.doesNotMatch(code, /note\(run, order, `/, file);
    // (A fleet's order, and an airlift's refusal: naval.js, fires.js, air.js.)
    assert.doesNotMatch(code, /turnBack\(run, ship, ["`]/, file);
    assert.doesNotMatch(code, /reason: `/, file);
  }
  // A formation stuck at the quay is given its reason from the table (air.js embarkRefusal); nor is a refusal of an order the player asked for that the engine words itself (ops.js): a sentence of the table.
  assert.match(source("./air.js"), /return ORDER_REASON_TEXTS\.seaNotHeld;[\s\S]*return ORDER_REASON_TEXTS\.noShips;/);
  assert.match(source("./ops.js"), /return \{ error: ORDER_REFUSAL_TEXTS\.garrison \};/);
  // The war room shows them where the translator reads them.
  const room = source("../../Game/GameUI/forcesRoom.jsx");
  assert.match(room, /<span>\{order\.notes\[order\.notes\.length - 1\]\.text\}<\/span>/);
  assert.match(room, /\{order\.reason && <>: <span>\{order\.reason\}<\/span><\/>\}/);
});
