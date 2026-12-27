/*! Open Historia — a background worker given up while it has nothing to do: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/workerRest.test.js

import test from "node:test";
import assert from "node:assert/strict";
import { MEMORY_PRESSURE_EVENT } from "./memoryPressure.js";
import { createWorkerRest } from "./workerRest.js";

test("a worker is let go once its last piece of work has been over for a while, and not while any is under way", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let gone = 0;
  const rest = createWorkerRest({ letGo: () => { gone += 1; } });
  rest.begin();
  rest.begin();
  rest.end(1000);
  t.mock.timers.tick(5000);
  assert.equal(gone, 0, "another is under way");
  rest.end(1000);
  t.mock.timers.tick(999);
  assert.equal(gone, 0);
  // (Asked again before it was let go: it stays.)
  rest.begin();
  t.mock.timers.tick(5000);
  assert.equal(gone, 0);
  assert.equal(rest.busy(), true);
  rest.end(1000);
  t.mock.timers.tick(1000);
  assert.equal(gone, 1);
});

test("where memory is short an idle worker is let go at once, a working one is not", () => {
  const had = globalThis.window;
  globalThis.window = new EventTarget();
  try {
    let gone = 0;
    const rest = createWorkerRest({ letGo: () => { gone += 1; } });
    rest.begin();
    globalThis.window.dispatchEvent(new Event(MEMORY_PRESSURE_EVENT));
    assert.equal(gone, 0);
    rest.end(60000);
    globalThis.window.dispatchEvent(new Event(MEMORY_PRESSURE_EVENT));
    assert.equal(gone, 1);
  } finally {
    if (had === undefined) delete globalThis.window;
    else globalThis.window = had;
  }
});
