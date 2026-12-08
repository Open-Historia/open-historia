/*! Open Historia — a block editor's change, reported once it settles: the tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Editor/achievements/pendingReport.test.js

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { createPendingReport } from "./pendingReport.js";

// Review 2026-12-03, M1: a change made just before Save or Close was dropped.
test("M1: a change waiting to be reported is reported when the editor is left, once", () => {
  const timers = new Map();
  let next = 0;
  let reports = 0;
  const pending = createPendingReport(() => { reports += 1; }, {
    setTimer: (fn) => { next += 1; timers.set(next, fn); return next; },
    clearTimer: (id) => timers.delete(id),
  });
  pending.schedule();
  pending.schedule();
  assert.equal(timers.size, 1, "changes in a row wait as one");
  assert.equal(pending.flush(), true);
  assert.equal(reports, 1);
  assert.equal(pending.flush(), false, "nothing left to report");
  assert.equal(reports, 1);
  pending.schedule();
  [...timers.values()][0]();
  assert.equal(reports, 2);
  assert.equal(pending.pending(), false);
});

test("M1: the block editor reports what waits when it is left or goes", () => {
  const text = fs.readFileSync(new URL("./AchievementBlockEditor.jsx", import.meta.url), "utf8");
  assert.match(text, /createPendingReport\(/);
  // Before its workspace is disposed.
  const cleanup = text.slice(text.indexOf("return () => {", text.indexOf("createPendingReport(")));
  assert.ok(cleanup.indexOf("flush()") >= 0 && cleanup.indexOf("flush()") < cleanup.indexOf(".dispose()"));
  // And as the author presses anything outside it (Save, Close).
  assert.match(text, /addEventListener\("pointerdown", leave, true\)/);
});
