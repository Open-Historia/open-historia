/*! Open Historia — a turn's land war leaves nothing behind in the engine's core: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/forcesMemory.test.js
//
// "peoples devices are crashing from insane ram usage" (the owner, 2026-12-27). What the engine's core keeps of a war
// lies in WebAssembly's memory, which only grows: a turn's war not let go there is there until the worker ends. Every
// turn left its formations and its ground, tens of megabytes of a big war. Each thing the core makes is counted here as
// it is made and as it is let go.

import test from "node:test";
import assert from "node:assert/strict";
import v8 from "node:v8";
import vm from "node:vm";

const MAKES = { fc_ground_new: "ground", fc_ground_clone: "ground", fc_ground_copy_tree: "ground", fc_ground_read: "ground", fc_forces_new: "forces", fc_rules_new: "rules" };
const FREES = { fc_ground_free: "ground", fc_forces_free: "forces", fc_rules_free: "rules" };
const alive = { ground: 0, forces: 0, rules: 0 };
const made = { ground: 0, forces: 0, rules: 0 };
const Instance = WebAssembly.Instance;
WebAssembly.Instance = class {
  constructor(...args) {
    const { exports } = new Instance(...args);
    const counted = { ...exports };
    for (const [name, kind] of Object.entries(MAKES)) {
      counted[name] = (...given) => {
        alive[kind] += 1;
        made[kind] += 1;
        return exports[name](...given);
      };
    }
    for (const [name, kind] of Object.entries(FREES)) {
      counted[name] = (...given) => {
        alive[kind] -= 1;
        return exports[name](...given);
      };
    }
    this.exports = counted;
  }
};

const { war, worldOf } = await import("../../runtime/forces/testKit.js");
const { applyTurn, forecastTurn, forgetForecast, rehearseTurn } = await import("./forcesTurnCore.js");
const { createStore } = await import("../../runtime/forces/store.js");
const { runForces } = await import("../../runtime/forces/run.js");

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc");
// What nothing points at any more collected, and what a FinalizationRegistry lets go then let go.
const collected = async () => {
  for (let round = 0; round < 4; round += 1) {
    gc();
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

const FROM = "1941-06-22";
const TO = "1941-06-26";
const setup = () => {
  const wars = [war("Aland", "Borduria", { startedDate: FROM })];
  const kit = worldOf({ layout: ["AAABBB", "AAABBB"], legend: { A: "Aland", B: "Borduria" }, wars });
  for (const [owner, cols] of [["Aland", [1, 2]], ["Borduria", [3, 4]]]) for (const row of [0, 1]) for (const col of cols) kit.stand(owner, row, col);
  return { world: { forces: kit.forces, wars, fortifications: [], unitTypes: [], countryStats: {} }, game: { gameDate: FROM, round: 1 }, campaignId: "c", toDate: TO, requestedDays: 4, front: { baseOwners: kit.map.owners, map: { key: "kit", cities: [] } }, atlas: kit.atlas, mapKey: "kit", players: [] };
};

test("a turn's war is let go of the engine's core as it ends: its formations and rules at once, its ground with nothing left to point at it", async () => {
  const turn = setup();
  forgetForecast();
  await collected();
  const before = { ...alive };
  const wasMade = { ...made };
  for (let round = 0; round < 4; round += 1) {
    await forecastTurn(turn);
    await applyTurn({ ...turn, round: 2 });
    await rehearseTurn({ ...turn, days: 2 });
    assert.equal(alive.forces, before.forces, `turn ${round + 1}: every run's formations let go`);
    assert.equal(alive.rules, before.rules, `turn ${round + 1}: and its rules`);
  }
  assert.ok(made.forces - wasMade.forces >= 8 && made.ground - wasMade.ground >= 8, "runs were made");
  await collected();
  assert.equal(alive.ground, before.ground, "and every ground");
});

test("a war called off, or that fails, is let go too", async () => {
  const turn = setup();
  forgetForecast();
  await collected();
  const before = { ...alive };
  let days = 0;
  await assert.rejects(forecastTurn({ ...turn, toDate: "1941-07-22", requestedDays: 30, pause: async () => {
    days += 1;
    throw Object.assign(new Error("called off"), { aborted: true });
  } }), /called off/);
  assert.equal(days, 1);
  assert.throws(() => runForces({ atlas: turn.atlas, forces: turn.world.forces, wars: turn.world.wars, days: 3, controllerOf: (id) => turn.front.baseOwners.get?.(id) ?? "", staff: () => {
    throw new Error("a staff that fails");
  } }), /a staff that fails/);
  assert.equal(alive.forces, before.forces);
  assert.equal(alive.rules, before.rules);
  await collected();
  assert.equal(alive.ground, before.ground);
});

test("a run's store nobody lets go is let go when nothing points at it any more, though it has seen its run's ground", async () => {
  await collected();
  const before = alive.forces;
  const ids = new Map();
  (() => {
    const store = createStore();
    // (The ground it numbered its owners by was what kept it: one that points back at it, as a run's does.)
    const run = { troops: [], ground: { ownerOf: () => 1, store }, ids };
    store.sync(run, true);
    assert.equal(alive.forces, before + 1);
  })();
  await collected();
  assert.equal(alive.forces, before);
});
