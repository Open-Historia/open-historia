/*! Open Historia — forces: the cores a war's theatres are fought on: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/forces/theatrePool.test.js

import test from "node:test";
import assert from "node:assert/strict";
import { createTheatrePool } from "./theatrePool.js";

// Workers of its own: each answers a theatre with its place, a little later; `cores` every one made.
const fakes = () => {
  const cores = [];
  const spawn = (index) => {
    const core = {
      index,
      postMessage(message) {
        if (message.kind === "theatre") setTimeout(() => core.onmessage({ data: { kind: "done", id: message.id, value: index } }), 5);
      },
      terminate() {},
    };
    cores.push(core);
    return core;
  };
  return { cores, spawn };
};

// A core lost (out of memory, most likely) was not made again until every one was gone, and the pool still said it
// had all of them: a turn's war was split into theatres for two cores and fought one theatre after another on one.
test("a core lost is made again, and the pool's size is the cores it has", async () => {
  const { cores, spawn } = fakes();
  const pool = createTheatrePool({ size: 2, spawn, map: { key: "k", regions: [] }, idleMs: 0 });
  try {
    const first = [pool.start({ kind: "theatre" }), pool.start({ kind: "theatre" })];
    cores[1].onerror(new Error("out of memory"));
    const settled = await Promise.allSettled(first.map((job) => job.done));
    assert.deepEqual(settled.map((entry) => entry.status), ["fulfilled", "rejected"], "the lost core's theatre is the caller's to fight");
    assert.equal(cores.length, 3, "another made in its place");
    assert.equal(pool.size, 2);
    // (Two theatres at once, on two cores: the one left and the one made.)
    const later = await Promise.all([pool.run({ kind: "theatre" }), pool.run({ kind: "theatre" })]);
    assert.deepEqual(later.map((entry) => entry.value).sort(), [0, 2]);
    // Lost too often: closed, and the caller fights the war as one run.
    cores[0].onerror(new Error("out of memory"));
    cores[2].onerror(new Error("out of memory"));
    assert.equal(pool.size, 0);
  } finally {
    pool.close();
  }
});

test("a core that cannot be made again leaves the pool the size of those left", async () => {
  const { cores, spawn } = fakes();
  let refuse = false;
  const pool = createTheatrePool({ size: 3, spawn: (index) => {
    if (refuse) throw new Error("no more workers");
    return spawn(index);
  }, map: { key: "k", regions: [] }, idleMs: 0 });
  try {
    await pool.run({ kind: "theatre" });
    assert.equal(pool.size, 3);
    refuse = true;
    cores[0].onerror(new Error("out of memory"));
    assert.equal(pool.size, 2);
  } finally {
    pool.close();
  }
});
