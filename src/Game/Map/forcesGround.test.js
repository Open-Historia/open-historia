/*! Open Historia — the shapes the map is drawing of the ground taken: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/Map/forcesGround.test.js
//
// Under plain node there is no worker: the shapes are worked out on the page (forcesGround.js workHere), one request
// at a time, on the page's own map, as the worker works them out.

import test from "node:test";
import assert from "node:assert/strict";

import { createGround } from "../../runtime/forces/ground.js";
import { holdersOf } from "../../runtime/forces/parties.js";
import { worldOf } from "../../runtime/forces/testKit.js";
import { forcesGroundSettled, getForcesGround, resetForcesGroundForTest, setForcesGroundJobs, subscribeForcesGround } from "./forcesGround.js";
import { groundAt, groundJobs } from "./forcesGroundJobs.js";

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
