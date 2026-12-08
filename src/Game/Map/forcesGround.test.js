/*! Open Historia — the shapes the map is drawing of the ground taken: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/Map/forcesGround.test.js
//
// Under plain node there is no worker: the shapes are worked out on the page (forcesGround.js workHere), one request
// at a time, on the page's own map, as the worker works them out. Where a worker is wanted, one is stood in for here
// that answers as forcesGroundWorker.js does (word that it is at work on a request, each region as it is drawn, then
// done), or fails to as a test says.

import test from "node:test";
import assert from "node:assert/strict";

import { createGround } from "../../runtime/forces/ground.js";
import { holdersOf } from "../../runtime/forces/parties.js";
import { worldOf } from "../../runtime/forces/testKit.js";
import clip from "polygon-clipping";
import { ATTEMPTS_MOST, CHUNK_MOST, WORKER_FAILS_MOST, forcesGroundSettled, getForcesGround, resetForcesGroundForTest, setForcesGroundFocus, setForcesGroundJobs, subscribeForcesGround } from "./forcesGround.js";
import { groundAt, groundJobs } from "./forcesGroundJobs.js";
import { drawRegion } from "./forcesGroundTree.js";

const kit = worldOf({ layout: ["ABB"], legend: { A: "Aland", B: "Borduria" }, step: 2 });
const holders = holdersOf(kit.atlas, kit.input());
const landOf = (id) => kit.map.owners.get(id) ?? "";
// The jobs for ground Aland painted with some bands ([[col, east, north, km], ...]), as the map is told them.
const jobsOf = (bands) => {
  const ground = createGround(kit.atlas, holders);
  for (const [col, east, north, km] of bands) ground.claim("Aland", kit.place(0, col, -0.45, north), kit.place(0, col, east, north), km, [kit.region(0, col)]);
  return groundJobs({ atlas: kit.atlas, ground: groundAt({ tree: ground.write().tree }), landOf });
};
const map = { key: "test", atlas: kit.atlas };
const until = async (done) => {
  for (let tries = 0; tries < 2000; tries += 1) {
    if (done()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("never came");
};

test("an answer that comes after the ground has changed again is drawn all the same, as of its own day, until the newer one is in", async () => {
  resetForcesGroundForTest();
  const drawn = [];
  subscribeForcesGround((shown) => drawn.push(shown.map((entry) => [entry.key, entry.day])));
  // The first evening is asked for; before its answer is in, the next evening is wanted.
  const one = jobsOf([[1, 0, 0, 10]]);
  const two = jobsOf([[1, 0.2, 0, 10]]);
  setForcesGroundJobs(one, 1, map);
  setForcesGroundJobs(two, 2, map);
  await until(() => forcesGroundSettled() && getForcesGround()[0]?.key === two[0].key);
  // The first answer was out of date as it landed: it is drawn, as of the day it was asked for, and then the newer one
  // takes its place.
  assert.deepEqual(drawn, [[[one[0].key, 1]], [[two[0].key, 2]]]);
  resetForcesGroundForTest();
});

test("a region's piece of work is known by its leaves: the same leaves the same key, others a new one", () => {
  const keyOf = (bands) => jobsOf(bands).find((entry) => entry.id === kit.id(0, 1)).key;
  assert.equal(keyOf([[1, 0, 0, 10]]), keyOf([[1, 0, 0, 10]]), "the same ground, as another evening's");
  assert.notEqual(keyOf([[1, 0, 0, 10]]), keyOf([[1, 0, 0, 10], [1, 0, 0.3, 10]]), "more of it");
  assert.notEqual(keyOf([[1, 0, 0, 10]]), keyOf([[1, 0, 0, 14]]), "other ground");
});

test("a region no longer wanted is let go, and an answer for it that comes late is not drawn", async () => {
  resetForcesGroundForTest();
  const both = jobsOf([[1, 0, 0, 10], [2, 0, 0, 10]]);
  setForcesGroundJobs(both, 1, map);
  setForcesGroundJobs(both.filter((entry) => entry.id === kit.id(0, 2)), 1, map);
  await until(() => forcesGroundSettled() && getForcesGround().length > 0);
  assert.deepEqual(getForcesGround().map((entry) => entry.id), [kit.id(0, 2)]);
  resetForcesGroundForTest();
});

// ---- a worker that fails ----------------------------------------------------------------------------------------

// The engine's map as the page holds it where a worker draws on it: what it was built from goes with it.
const workerMap = { key: "test", atlas: Object.assign(Object.create(kit.atlas), { madeFrom: { key: "test", regions: [], options: {} } }) };
const later = () => new Promise((resolve) => setTimeout(resolve, 0));
// A stand-in for the ground worker: `behave(worker, request)` decides what it does with each request (none: answers
// it as the real one does). Every one made is kept in `made`, with the keys of each request it was sent.
const standIn = (behave = null, atlas = kit.atlas) => {
  const made = [];
  globalThis.Worker = class {
    constructor() {
      this.requests = [];
      this.terminated = false;
      made.push(this);
    }
    postMessage(message) {
      if (message.kind === "map") return;
      this.requests.push(message.jobs.map((entry) => entry.key));
      (behave ?? ((worker, request) => worker.answer(request)))(this, message);
    }
    terminate() {
      this.terminated = true;
    }
    tell(data) {
      if (!this.terminated) this.onmessage?.({ data });
    }
    // As forcesGroundWorker.js answers, a message at a time; `hang`: the job it never finishes.
    async answer(request, { hang = () => false } = {}) {
      await later();
      this.tell({ requestId: request.requestId, started: true });
      for (const entry of request.jobs) {
        await later();
        if (hang(entry)) return;
        this.tell({ requestId: request.requestId, results: [{ id: entry.id, key: entry.key, shapes: drawRegion(clip, atlas, entry.job) }] });
      }
      await later();
      this.tell({ requestId: request.requestId, results: [], done: true });
    }
  };
  return made;
};
const noWorker = () => {
  delete globalThis.Worker;
  resetForcesGroundForTest();
};

test("a request the worker never answers is asked again of a new worker: the ground goes on being drawn, with no reload", async () => {
  // "captured ground does not show in the replay until the game is reloaded": one request that never came back held
  // every one after it, and only a reload made a new worker.
  resetForcesGroundForTest({ mapMs: 40, jobMs: 40 });
  const made = standIn((worker, request) => (worker === made[0] ? undefined : worker.answer(request)));
  const evenings = [10, 14, 18].map((km) => jobsOf([[1, 0, 0, km]]));
  setForcesGroundJobs(evenings[0], 1, workerMap);
  setForcesGroundJobs(evenings[1], 2, workerMap);
  setForcesGroundJobs(evenings[2], Infinity, workerMap);
  await until(() => forcesGroundSettled() && getForcesGround().length === 1);
  assert.equal(getForcesGround()[0].key, evenings[2][0].key, "the ground as it now stands is drawn");
  assert.ok(made.length >= 2 && made[0].terminated, "the worker that never answered was let go, and another made");
  noWorker();
});

test("a worker that fails is let go and another made; one that keeps failing gives way to the page, which draws it", async () => {
  resetForcesGroundForTest({ mapMs: 40, jobMs: 40 });
  const made = standIn((worker) => setTimeout(() => worker.onerror?.(new Error("gone")), 0));
  const jobs = jobsOf([[1, 0, 0, 10]]);
  setForcesGroundJobs(jobs, Infinity, workerMap);
  await until(() => forcesGroundSettled() && getForcesGround().length === 1);
  assert.equal(made.length, WORKER_FAILS_MOST, "so many workers tried");
  assert.ok(made.every((worker) => worker.terminated));
  assert.equal(getForcesGround()[0].key, jobs[0].key, "drawn on the page");
  noWorker();
});

test("a region whose drawing never finishes is given up by itself after its tries; the regions asked with it are drawn", async () => {
  resetForcesGroundForTest({ mapMs: 40, jobMs: 40 });
  const jobs = jobsOf([[1, 0, 0, 10], [2, 0, 0, 10]]);
  const stuck = jobs.find((entry) => entry.id === kit.id(0, 1)).key;
  const made = standIn((worker, request) => worker.answer(request, { hang: (entry) => entry.key === stuck }));
  setForcesGroundJobs(jobs, Infinity, workerMap);
  await until(() => forcesGroundSettled());
  assert.deepEqual(getForcesGround().map((entry) => entry.key), [jobs.find((entry) => entry.id === kit.id(0, 2)).key], "the other region is drawn");
  const asked = made.flatMap((worker) => worker.requests);
  assert.equal(asked.filter((keys) => keys.includes(stuck)).length, ATTEMPTS_MOST, "the stuck one asked so many times");
  assert.ok(asked.filter((keys) => keys.includes(stuck)).slice(1).every((keys) => keys.length === 1), "after the first, by itself");
  // Wanted again the same, it is not asked for again: it keeps what it was drawn as before.
  setForcesGroundJobs(jobs, 3, workerMap);
  await later();
  assert.equal(made.flatMap((worker) => worker.requests).length, asked.length);
  noWorker();
});

test("an answer for an evening the clock has left never takes the place of the ground wanted since", async () => {
  resetForcesGroundForTest({ mapMs: 1000, jobMs: 1000 });
  const held = [];
  const made = standIn((worker, request) => held.push(() => worker.answer(request)));
  const two = jobsOf([[1, 0, 0, 10]]);
  const three = jobsOf([[1, 0, 0, 14]]);
  setForcesGroundJobs(two, 2, workerMap);
  held.shift()();
  await until(() => forcesGroundSettled() && getForcesGround().length === 1);
  // On to evening 3, its request under way; back to evening 2 (the player going back an event) before it answers.
  setForcesGroundJobs(three, 3, workerMap);
  setForcesGroundJobs(two, 2, workerMap);
  assert.deepEqual(getForcesGround().map((entry) => [entry.key, entry.day]), [[two[0].key, 2]], "evening 2 is drawn, nothing asked for it");
  held.shift()();
  await until(() => made[0].requests.length === 2 && forcesGroundSettled());
  await later();
  await later();
  assert.deepEqual(getForcesGround().map((entry) => [entry.key, entry.day]), [[two[0].key, 2]], "evening 3's answer, come late, is not drawn");
  noWorker();
});

test("when a run comes in, the regions it is to take ground in are drawn as it begins: at once where nothing is taken in them yet, and never as its end", () => {
  resetForcesGroundForTest();
  // The run before, shown as it stands, had ground taken in one region; the shapes are held.
  const before = jobsOf([[1, 0, 0, 10]]);
  setForcesGroundJobs(before, Infinity, map, "run 1");
  return until(() => forcesGroundSettled() && getForcesGround().length === 1).then(() => {
    // The next run comes in and is played from its first day: the region held is the same ground on its morning, and
    // the region beside it, which its troops will enter, has nothing taken in it yet.
    const entered = groundJobs({ atlas: kit.atlas, ground: new Map(), landOf, also: new Set([kit.id(0, 2)]) });
    setForcesGroundJobs([...before, ...entered], 0, map, "run 2");
    assert.deepEqual(getForcesGround().map((entry) => [entry.id, entry.day]), [[kit.id(0, 1), 0], [kit.id(0, 2), 0]], "both drawn at once, as of the run's first day");
    assert.ok(forcesGroundSettled(), "nothing to wait for");
    // A run come in whose morning differs from what is held: what is held is drawn as the ground it began on, until
    // its morning is in.
    const changed = jobsOf([[1, 0, 0, 14]]);
    setForcesGroundJobs(changed, 0, map, "run 3");
    assert.deepEqual(getForcesGround().map((entry) => [entry.key, entry.day]), [[before[0].key, 0]]);
    resetForcesGroundForTest();
  });
});

test("the regions on the screen are asked for first, a few at a time, and an evening the clock has passed is not worked out", async () => {
  const wide = worldOf({ layout: ["ABBBBBBBBBB"], legend: { A: "Aland", B: "Borduria" }, step: 2 });
  const wideHolders = holdersOf(wide.atlas, wide.input());
  const wideJobs = (km) => {
    const ground = createGround(wide.atlas, wideHolders);
    for (let col = 1; col <= 10; col += 1) ground.claim("Aland", wide.place(0, col, -0.45, 0), wide.place(0, col, 0, 0), km, [wide.region(0, col)]);
    return groundJobs({ atlas: wide.atlas, ground: groundAt({ tree: ground.write().tree }), landOf: (id) => wide.map.owners.get(id) ?? "" });
  };
  const wideMap = { key: "wide", atlas: Object.assign(Object.create(wide.atlas), { madeFrom: { key: "wide", regions: [], options: {} } }) };
  resetForcesGroundForTest({ mapMs: 1000, jobMs: 1000 });
  const waiting = [];
  const made = standIn((worker, request) => waiting.push(request), wide.atlas);
  const box = wide.atlas.regions[wide.region(0, 9)].shapes[0];
  setForcesGroundFocus([box.west, box.south, box.east, box.north]);
  setForcesGroundJobs(wideJobs(10), 1, wideMap);
  const first = made[0].requests[0];
  assert.ok(first.length <= CHUNK_MOST, `a few at a time: ${first.length}`);
  assert.equal(first[0].split("|")[0], wide.id(0, 9), "the region on the screen first");
  // Evenings 2 and 3 are wanted while the first is worked out: only evening 3's is asked for after it.
  setForcesGroundJobs(wideJobs(14), 2, wideMap);
  const three = wideJobs(18);
  setForcesGroundJobs(three, 3, wideMap);
  made[0].answer(waiting.shift());
  await until(() => made[0].requests.length === 2);
  const wantedNow = new Set(three.map((entry) => entry.key));
  assert.ok(made[0].requests[1].every((key) => wantedNow.has(key)), "evening 2 is never asked for");
  noWorker();
});
