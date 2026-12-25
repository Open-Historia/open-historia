/*! Open Historia — paced world regression tests, AGPL-3.0-or-later (see LICENSE) */
import test from "node:test";
import assert from "node:assert/strict";
import { createRealtimeClock } from "./realtimeClock.js";

const harness = (advance) => {
  let time = 0;
  let timer = null;
  let calls = 0;
  let state = { campaignId: "first", blocked: false, stop: false };
  let shown;
  const clock = createRealtimeClock({
    now: () => time,
    readState: () => state,
    advance: () => { calls += 1; return advance ? advance() : Promise.resolve(true); },
    onChange: (value) => { shown = value; },
    setTimer: (fn) => { timer = fn; return fn; },
    clearTimer: () => { timer = null; },
  });
  return {
    clock,
    get calls() { return calls; },
    get shown() { return shown; },
    get scheduled() { return timer !== null; },
    state: (patch) => { state = { ...state, ...patch }; },
    elapse: async (ms) => { time += ms; const next = timer; timer = null; await next?.(); },
  };
};

test("the clock is opt-in and waits a full interval after each completed update", async () => {
  const h = harness();
  await h.elapse(3600000);
  assert.equal(h.calls, 0);
  assert.equal(h.clock.start(2), true);
  await h.elapse(119000);
  assert.equal(h.calls, 0);
  await h.elapse(1000);
  assert.equal(h.calls, 1);
  await h.elapse(119000);
  assert.equal(h.calls, 1);
  await h.elapse(1000);
  assert.equal(h.calls, 2);
});

test("hidden time, a menu and another request do not accumulate catch-up turns", async () => {
  const h = harness();
  h.clock.start(2);
  await h.elapse(119000);
  h.state({ blocked: true });
  h.clock.interrupt();
  await h.elapse(86400000);
  assert.equal(h.calls, 0);
  assert.equal(h.shown.status, "waiting");
  h.state({ blocked: false });
  await h.elapse(1000);
  assert.equal(h.calls, 0);
  await h.elapse(120000);
  assert.equal(h.calls, 1);
});

test("a slow update is never overlapped or counted as several elapsed intervals", async () => {
  let finish;
  const h = harness(() => new Promise((resolve) => { finish = resolve; }));
  h.clock.start(2);
  const pending = h.elapse(120000);
  assert.equal(h.calls, 1);
  assert.equal(h.shown.status, "updating");
  assert.equal(h.clock.start(2), false);
  await h.elapse(3600000);
  assert.equal(h.calls, 1);
  finish(true);
  await pending;
  assert.equal(h.shown.remainingMs, 120000);
});

test("pausing during a request lets it finish without scheduling another", async () => {
  let finish;
  const h = harness(() => new Promise((resolve) => { finish = resolve; }));
  h.clock.start(2);
  const pending = h.elapse(120000);
  h.clock.stop();
  assert.equal(h.clock.start(2), false);
  finish(true);
  await pending;
  assert.equal(h.shown.enabled, false);
  assert.equal(h.scheduled, false);
  assert.equal(h.clock.start(2), true);
});

test("a failed, cancelled or held update stops instead of retrying at a cost", async () => {
  for (const result of [false, undefined, "throw"]) {
    const h = harness(() => { if (result === "throw") throw new Error("Unavailable"); return result; });
    h.clock.start(2);
    await h.elapse(120000);
    assert.equal(h.shown.enabled, false);
    await h.elapse(3600000);
    assert.equal(h.calls, 1);
  }
});

test("campaign changes and pending decisions stop before asking for another turn", async () => {
  for (const patch of [{ campaignId: "second" }, { campaignId: "" }, { stop: true }]) {
    const h = harness();
    h.clock.start(2);
    h.state(patch);
    await h.elapse(120000);
    assert.equal(h.calls, 0);
    assert.equal(h.shown.enabled, false);
  }
});

test("switching campaigns while an update finishes never advances the new campaign", async () => {
  let finish;
  const h = harness(() => new Promise((resolve) => { finish = resolve; }));
  h.clock.start(2);
  const pending = h.elapse(120000);
  assert.equal(h.calls, 1);
  h.state({ campaignId: "second" });
  finish(true);
  await pending;
  await h.elapse(1000);
  assert.equal(h.shown.enabled, false);
  assert.equal(h.scheduled, false);
  await h.elapse(3600000);
  assert.equal(h.calls, 1);
  assert.equal(h.clock.start(2), true, "the player may explicitly start a clock for the new campaign");
});

test("disposal during an update prevents late notifications and another scheduled turn", async () => {
  let finish;
  const h = harness(() => new Promise((resolve) => { finish = resolve; }));
  h.clock.start(2);
  const pending = h.elapse(120000);
  const lastNotification = h.shown;
  h.clock.dispose();
  finish(true);
  await pending;
  assert.equal(h.shown, lastNotification, "an unmounted view must not receive the late result");
  assert.equal(h.scheduled, false);
  assert.equal(h.clock.start(2), false);
  await h.elapse(3600000);
  assert.equal(h.calls, 1);
});

test("invalid intervals cannot create a fast billing loop, and disposal is final", async () => {
  const h = harness();
  h.clock.start(-1);
  await h.elapse(299000);
  assert.equal(h.calls, 0);
  await h.elapse(1000);
  assert.equal(h.calls, 1);
  h.clock.dispose();
  assert.equal(h.clock.start(2), false);
  await h.elapse(3600000);
  assert.equal(h.calls, 1);
});
