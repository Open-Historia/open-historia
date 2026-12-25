/*! Open Historia — the leaderboard's numbers, as the player writes them: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/account/public.test.js
//
// The board's and the profile's numbers are not translated (they are marked
// data-no-translate), so they have to be written in the player's language to
// begin with: a French player writes "12,3 k", not "12.3 k".

import assert from "node:assert/strict";
import test from "node:test";

import { compactNumber } from "./public.js";

test("small numbers whole, with the language's own grouping", () => {
  assert.equal(compactNumber(1234, "en"), "1,234");
  assert.equal(compactNumber(1234, "de"), "1.234");
  assert.equal(compactNumber(7, "fr"), "7");
  assert.equal(compactNumber("not a number", "en"), "0");
});

test("large numbers in the language's short form", () => {
  assert.equal(compactNumber(12_345, "en"), "12.3K");
  assert.equal(compactNumber(4_567_890, "en"), "4.6M");
  assert.equal(compactNumber(12_345, "fr").replace(/\s/g, " "), "12,3 k");
  assert.equal(compactNumber(4_567_890, "de").replace(/\s/g, " "), "4,6 Mio.");
});

test("a language Intl does not know is written as English writes it", () => {
  assert.equal(compactNumber(12_345, "not-a-language-tag!"), "12.3 k");
});

test("with no language stored, English", () => {
  assert.equal(compactNumber(1234), "1,234");
});
