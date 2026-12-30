// Run: node --test src/Game/AI/forcesPrethink.test.js
import test from "node:test";
import assert from "node:assert/strict";

import { FORCES_PRETHINK_DAYS, mayPrethinkForces, scheduleForcesPrethink, setForcesForesee, stopForcesPrethink } from "./forcesPrethink.js";
import { reserveFrontsForClock, scheduleFrontsPrethink, stopFrontsPrethink } from "./frontPrethink.js";

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

// A desktop page as the game runs in: a window, workers, a visible document, the forces engine switched on (and the
// old engine's own thinking ahead, which is not this file's, switched off).
const desktop = () => {
  const stored = new Map([["oh:forces-engine", "on"], ["oh:strategyNet", "0"]]);
  globalThis.window = { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
  globalThis.Worker = class {};
  globalThis.document = { visibilityState: "visible" };
  globalThis.localStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, String(value)), removeItem: (key) => stored.delete(key) };
  return () => {
    delete globalThis.window;
    delete globalThis.Worker;
    delete globalThis.document;
    delete globalThis.localStorage;
  };
};

test("outside a page nothing is fought ahead", async () => {
  let asked = 0;
  setForcesForesee(async () => {
    asked += 1;
  });
  assert.equal(mayPrethinkForces(), false);
  scheduleForcesPrethink({ delay: 0 });
  await settle();
  assert.equal(asked, 0);
  setForcesForesee(null);
});

test("on a desktop page the next period is fought ahead, as long as the last skip, and called off when a skip begins", async () => {
  const done = desktop();
  try {
    assert.equal(mayPrethinkForces(), true);
    const asked = [];
    setForcesForesee(async ({ days, signal }) => {
      asked.push({ days, signal });
      await new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(Object.assign(new Error("called off"), { name: "AbortError" })));
      });
    });
    scheduleForcesPrethink({ delay: 0, days: 14 });
    await settle();
    assert.equal(asked.length, 1);
    assert.equal(asked[0].days, 14);
    // A skip begins (time.jsx stops the old engine's thinking ahead, and with it this).
    stopFrontsPrethink();
    assert.equal(asked[0].signal.aborted, true);
    // Started where the old engine's is (a turn landed, the war room's orders changed): as long as the last skip made
    // on this device, a month where none was.
    scheduleFrontsPrethink({ delay: 0 });
    await settle();
    assert.equal(asked.at(-1).days, FORCES_PRETHINK_DAYS);
    globalThis.localStorage.setItem("oh:lastSkipDays", "90");
    scheduleFrontsPrethink({ delay: 0 });
    await settle();
    assert.equal(asked.at(-1).days, 90);
    // Hidden, or on a touch screen, it waits.
    stopForcesPrethink();
    globalThis.document.visibilityState = "hidden";
    assert.equal(mayPrethinkForces(), false);
  } finally {
    stopForcesPrethink();
    setForcesForesee(null);
    done();
  }
});

test("switching to continuous time cancels skip previews and keeps later army edits from starting another", async () => {
  const done = desktop();
  const calls = [];
  try {
    setForcesForesee(({ signal }) => new Promise(resolve => {
      calls.push(signal);
      signal.addEventListener("abort", () => resolve());
    }));
    scheduleFrontsPrethink({ delay: 0 });
    await settle();
    assert.equal(calls.length, 1);
    reserveFrontsForClock(true);
    assert.ok(calls[0].aborted);
    scheduleFrontsPrethink({ delay: 0 });
    await settle();
    assert.equal(calls.length, 1);
    reserveFrontsForClock(false);
    scheduleFrontsPrethink({ delay: 0 });
    await settle();
    assert.equal(calls.length, 2);
  } finally {
    reserveFrontsForClock(false);
    stopFrontsPrethink();
    setForcesForesee(null);
    done();
  }
});
