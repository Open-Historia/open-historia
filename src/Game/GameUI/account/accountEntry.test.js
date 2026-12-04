/*! Open Historia — the menu's Account entry: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/account/accountEntry.test.js
//
// The sync dot's pulse needs keyframes in the page. They were written into
// <head> while the mark rendered; a render has to be pure (React may render
// and throw away), so they go in from an insertion effect.

import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const source = fs.readFileSync(new URL("./AccountEntry.jsx", import.meta.url), "utf8");

test("the pulse's style is written from an insertion effect, never during render", () => {
  assert.match(source, /useInsertionEffect\(\(\) => \{\s+if \(pulsing\) ensureStyle\(\);\s+\}, \[pulsing\]\);/);
  const calls = source.match(/ensureStyle\(\)/g) ?? [];
  assert.equal(calls.length, 1, "called in one place: the effect");
  // Its CSS still honours Reduce motion.
  assert.match(source, /@media \(prefers-reduced-motion: reduce\) \{ \.oh-sync-pulse \{ animation: none !important; \} \}/);
});
