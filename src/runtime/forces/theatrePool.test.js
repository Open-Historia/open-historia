/*! Open Historia — forces: the cores a war's theatres are fought on: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/forces/theatrePool.test.js

import test from "node:test";
import assert from "node:assert/strict";
import { THEATRE_CORES_MOST, createTheatrePool, theatreThreadsOf } from "./theatrePool.js";

// Workers of its own: each answers a theatre with its place, a little later; `cores` every one made.
const fakes = () => {
  const cores = [];
  const spawn = (index) => {
    const core = {
      index,
      postMessage(message) {
        if (message.kind === "theatre") setTimeout(() => core.onmessage({ data: { kind: "done", id: message.id, value: index } }), 5);
      },
      terminate() {
        core.ended = true;
      },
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
    await Promise.all([pool.run({ kind: "theatre" }), pool.run({ kind: "theatre" }), pool.run({ kind: "theatre" })]);
    assert.equal(pool.size, 3);
    refuse = true;
    cores[0].onerror(new Error("out of memory"));
    assert.equal(pool.size, 2);
  } finally {
    pool.close();
  }
});

// Eight workers were made at once for a world's two wars, each some hundreds of megabytes with the map alone, and kept a
// quarter of an hour ("peoples devices are crashing from insane ram usage", 2026-12-27).
test("only as many cores are made as there are theatres waiting to be fought, and they are ended when let go", async () => {
  const { cores, spawn } = fakes();
  const pool = createTheatrePool({ size: 4, spawn, map: { key: "k", regions: [] }, idleMs: 0 });
  try {
    await pool.run({ kind: "theatre" });
    await pool.run({ kind: "theatre" });
    assert.equal(cores.length, 1, "one after the other: one core");
    await Promise.all([pool.run({ kind: "theatre" }), pool.run({ kind: "theatre" })]);
    assert.equal(cores.length, 2, "two at once: two");
    await Promise.all(Array.from({ length: 7 }, () => pool.run({ kind: "theatre" })));
    assert.equal(cores.length, 4, "never more than its size");
    assert.equal(pool.size, 4);
    const under = pool.run({ kind: "theatre" });
    pool.letGo();
    assert.equal(cores.filter((core) => core.ended).length, 3, "those with nothing to do are ended");
    assert.equal(typeof (await under).value, "number", "the one at work finishes");
    assert.equal(pool.size, 4, "and they are made again when next needed");
  } finally {
    pool.close();
  }
  assert.ok(cores.every((core) => core.ended));
});

test("a run asked for by its core waits for that core, and no other is made for it", async () => {
  const { cores, spawn } = fakes();
  const pool = createTheatrePool({ size: 3, spawn, map: { key: "k", regions: [] }, idleMs: 0 });
  try {
    const { at } = await pool.run({ kind: "theatre" });
    const both = await Promise.all([pool.run({ kind: "theatre" }, { at }), pool.run({ kind: "theatre" }, { at })]);
    assert.deepEqual(both.map((entry) => entry.at), [at, at]);
    assert.equal(cores.length, 1);
  } finally {
    pool.close();
  }
});

test("no worker to be had: the run is refused and the pool is closed", async () => {
  const pool = createTheatrePool({ size: 3, spawn: () => {
    throw new Error("no workers here");
  }, map: { key: "k", regions: [] }, idleMs: 0 });
  await assert.rejects(pool.run({ kind: "theatre" }));
  assert.equal(pool.size, 0);
  await assert.rejects(pool.run({ kind: "theatre" }));
});

test("a war's theatres take a quarter of the device's memory at most, and none where it is not told", () => {
  assert.equal(theatreThreadsOf({ cores: 16, memoryGb: 4 }), 0);
  assert.equal(theatreThreadsOf({ cores: 16, memoryGb: 8 }), 2);
  assert.equal(theatreThreadsOf({ cores: 16, memoryGb: 16 }), 4);
  assert.equal(theatreThreadsOf({ cores: 16, memoryGb: 64 }), THEATRE_CORES_MOST);
  assert.equal(theatreThreadsOf({ cores: 16 }), 0, "not told: none is taken to be there");
  assert.equal(theatreThreadsOf({ cores: 2, memoryGb: 32 }), 0);
  assert.equal(theatreThreadsOf({ cores: 16, memoryGb: 32, theatres: 3 }), 3);
});
