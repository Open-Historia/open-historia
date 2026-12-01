/*! Open Historia — the shapes the map is drawing of the ground taken: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/Map/forcesGround.test.js
//
// Under plain node there is no worker: the shapes are worked out on the page (forcesGround.js workHere), one request
// at a time, as the worker works them out.

import test from "node:test";
import assert from "node:assert/strict";

import { forcesGroundSettled, getForcesGround, resetForcesGroundForTest, setForcesGroundJobs, subscribeForcesGround } from "./forcesGround.js";

const job = (id, key) => ({ id, key, job: { id, polygons: [] } });
const until = async (done) => {
  for (let tries = 0; tries < 400; tries += 1) {
    if (done()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error("never came");
};

test("an answer that comes after the ground has changed again is drawn all the same, as of its own day, until the newer one is in", async () => {
  resetForcesGroundForTest();
  const drawn = [];
  subscribeForcesGround((shown) => drawn.push(shown.map((entry) => [entry.key, entry.day])));
  // The first evening is asked for; before its answer is in, the next evening is wanted.
  setForcesGroundJobs([job("r1", "r1@1")], 1);
  setForcesGroundJobs([job("r1", "r1@2")], 2);
  await until(() => forcesGroundSettled() && getForcesGround()[0]?.key === "r1@2");
  // The first answer was out of date as it landed: it was thrown away, and the region stood undrawn until the clock
  // stopped. It is drawn, as of the day it was asked for, and then the newer one takes its place.
  assert.deepEqual(drawn, [[["r1@1", 1]], [["r1@2", 2]]]);
  resetForcesGroundForTest();
});

test("a region's piece of work is known by its rows: the same rows the same key, a row more or another row a new one", async () => {
  const { worldOf } = await import("../../runtime/forces/testKit.js");
  const { groundJobs } = await import("./forcesGroundJobs.js");
  const kit = worldOf({ layout: ["AB"], legend: { A: "Aland", B: "Borduria" }, step: 2 });
  const landOf = (id) => kit.map.owners.get(id) ?? "";
  const id = kit.id(0, 1);
  const [lng, lat] = kit.place(0, 1);
  const first = ["Aland", lng - 0.5, lat, lng, lat, 20, 3];
  const second = ["Aland", lng, lat, lng + 0.5, lat, 20, 4];
  const keyOf = (rows) => groundJobs({ atlas: kit.atlas, claims: { [id]: rows }, landOf }).find((entry) => entry.id === id).key;
  assert.equal(keyOf([first, second]), keyOf([first, second]), "the same rows, as another evening's list of them");
  assert.equal(keyOf([first, second]), keyOf([[...first], [...second]]), "rows written alike are alike");
  assert.notEqual(keyOf([first]), keyOf([first, second]), "a row more");
  assert.notEqual(keyOf([first, second]), keyOf([second, first]), "in their order");
  assert.notEqual(keyOf([first]), keyOf([["Aland", lng - 0.5, lat, lng, lat, 25, 3]]), "another row");
});

test("a region no longer wanted is let go, and an answer for it that comes late is not drawn", async () => {
  resetForcesGroundForTest();
  setForcesGroundJobs([job("r1", "r1@1"), job("r2", "r2@1")], 1);
  setForcesGroundJobs([job("r2", "r2@1")], 1);
  await until(() => forcesGroundSettled() && getForcesGround().length > 0);
  assert.deepEqual(getForcesGround().map((entry) => entry.id), ["r2"]);
  resetForcesGroundForTest();
});
