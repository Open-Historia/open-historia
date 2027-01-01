/*! Open Historia — campaign clock tests. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { clockReasons, createCampaignClock, DAY_MS } from "./continuousClock.js";
import { changesBetween, clockPatch, dayPlan } from "./continuousDay.js";
import { addGameDays } from "./gameDates.js";

const flush = () => new Promise(resolve => setImmediate(resolve));
const today = "2024-02-28";
const tomorrow = "2024-02-29";
const fixture = (extra = {}) => {
  let time = 0;
  let prefs;
  const dates = [];
  const clock = createCampaignClock({
    now: () => time, publish() {}, release() {}, save: (id, value) => { prefs = value; }, blocked: () => "",
    prepare: async ({ date }) => ({ date: addGameDays(date, 1) }),
    commit: async (day, current) => { if (current()) dates.push(day.date); return day; },
    ...extra,
  });
  const wait = async ms => {
    while (ms > 0) {
      const elapsed = Math.min(250, ms);
      time += elapsed;
      ms -= elapsed;
      clock.tick();
      await flush();
    }
  };
  clock.open("first", today);
  return { clock, wait, dates, prefs: () => prefs, sleep: ms => { time += ms; } };
};

test("a day takes 60 seconds at normal speed and scales exactly at 2×, 3× and 4×", async () => {
  for (const [speed, seconds] of [[1, 60], [2, 30], [3, 20], [4, 15]]) {
    const { clock, wait, dates } = fixture();
    clock.play();
    await wait(1000);
    assert.deepEqual(dates, []);
    clock.enable(today);
    assert.equal(clock.snapshot().running, false);
    clock.setSpeed(speed);
    clock.play();
    await wait(DAY_MS[speed] / 2);
    assert.equal(clock.snapshot().hour, 12);
    clock.pause();
    await wait(3000);
    assert.deepEqual(dates, []);
    clock.play();
    await wait(seconds * 500 - 1);
    assert.equal(clock.snapshot().hour, 23);
    assert.equal(clock.snapshot().minute, 59);
    assert.deepEqual(dates, []);
    await wait(1);
    assert.deepEqual(dates, [tomorrow]);
    clock.disable();
    await wait(2000);
    assert.equal(clock.snapshot().hour, 0);
    assert.equal(dates.length, 1);
  }
});

test("an existing 1× save resumes its current hour at the new 60-second pace", async () => {
  const { clock, wait, dates } = fixture();
  clock.open("first", today, { date: today, enabled: true, speed: 1, fraction: 0.25 });
  assert.equal(clock.snapshot().hour, 6);
  assert.equal(clock.snapshot().running, false);
  clock.play();
  await wait(44_999);
  assert.deepEqual(dates, []);
  await wait(1);
  assert.deepEqual(dates, [tomorrow]);
});

test("speed changes and reloads keep the fraction, never advance time while closed", async () => {
  const { clock, wait, prefs, dates, sleep } = fixture();
  clock.enable(today);
  clock.play();
  await wait(DAY_MS[1] / 2);
  clock.setSpeed(4);
  await wait(DAY_MS[4] / 4);
  clock.close();
  sleep(86400000);
  clock.open("first", today, prefs());
  assert.equal(clock.snapshot().running, false);
  assert.equal(clock.snapshot().hour, 18);
  assert.equal(clock.snapshot().speed, 4);
  clock.play();
  await wait(DAY_MS[4] / 4);
  assert.deepEqual(dates, [tomorrow]);
  clock.close();
  clock.open("first", today, prefs());
  assert.equal(clock.snapshot().hour, 0);
});

test("background ticks run at 4× but a suspended timer cannot burst through days", async () => {
  const { clock, dates, sleep, wait } = fixture();
  clock.enable(today);
  clock.setSpeed(4);
  clock.play();
  // A background timer may fire just once a second.
  for (let second = 0; second < 5; second++) {
    sleep(1000);
    clock.tick();
    await flush();
  }
  await wait(2_500);
  assert.equal(clock.snapshot().hour, 12);
  sleep(120_000);
  for (let i = 0; i < 50; i++) clock.tick();
  await flush();
  assert.deepEqual(dates, []);
  assert.equal(clock.snapshot().hour, 14);
  assert.equal(clock.snapshot().minute, 24);
  await wait(6_000);
  assert.deepEqual(dates, [tomorrow]);
  await wait(14_999);
  assert.deepEqual(dates, [tomorrow]);
  await wait(1);
  assert.deepEqual(dates, [tomorrow, "2024-03-01"]);
});

test("a delayed forecast cannot pile up days, move a paused game or follow a switched campaign", async () => {
  let finish;
  let prepared = 0;
  const { clock, wait, dates } = fixture({ prepare: () => {
    prepared++;
    return new Promise(resolve => { finish = resolve; });
  } });
  clock.enable(today);
  clock.play();
  await wait(2 * DAY_MS[1]);
  assert.equal(clock.snapshot().waiting, true);
  assert.equal(prepared, 1);
  clock.pause();
  finish({ date: tomorrow });
  await flush();
  assert.deepEqual(dates, []);
  clock.play();
  await wait(100);
  assert.deepEqual(dates, [tomorrow]);
  clock.close();
  clock.open("other", today);
  finish({ date: tomorrow });
  await flush();
  assert.equal(clock.snapshot().enabled, false);
  assert.deepEqual(dates, [tomorrow]);
});

test("a slow save runs once, cannot race a skip and the pause survives it", async () => {
  let finish, saves = 0;
  const { clock, wait } = fixture({ commit: () => {
    saves++;
    return new Promise(resolve => { finish = resolve; });
  } });
  clock.enable(today);
  clock.play();
  await wait(2 * DAY_MS[1]);
  assert.equal(saves, 1);
  clock.pause();
  clock.disable();
  assert.equal(clock.snapshot().enabled, true);
  finish({ date: tomorrow });
  await flush();
  assert.equal(clock.snapshot().running, false);
  assert.equal(clock.snapshot().hour, 0);
  assert.equal(clock.snapshot().committing, false);
});

test("the clock stops safely for a busy simulation, a failed forecast or a failed save", async () => {
  for (const reason of ["busy", "compute", "save"]) {
    const fail = async () => { throw Error("offline"); };
    const { clock, wait, prefs } = fixture(reason === "busy"
      ? { blocked: () => clockReasons.busy } : reason === "compute" ? { prepare: fail } : { commit: fail });
    clock.enable(today);
    clock.play();
    await wait(DAY_MS[1]);
    assert.equal(clock.snapshot().reason, clockReasons[reason]);
    assert.equal(clock.snapshot().running, false);
    assert.equal(prefs().date, today);
  }
});

const base = {
  game: { gameDate: today, round: 7, country: "A" },
  world: { forces: { clock: 10 }, projects: [], wars: [], simulationHistory: [] },
  events: [], chats: [], actions: [], colors: {},
};
const prepare = (input = base) => {
  const plan = dayPlan(input.game, input.world);
  const world = { ...input.world, forces: { clock: input.world.forces.clock + 1 } };
  return { base: input, plan, world, colors: {}, changes: changesBetween(input.world, world),
    events: [{ id: "event-" + plan.to }] };
};
test("an order issued during calculation invalidates that day, a letter or queued action survives", () => {
  const day = prepare();
  const live = structuredClone(base);
  live.world.forces.order = "stop";
  assert.equal(clockPatch(live, day).retry, true);
  delete live.world.forces.order;
  live.chats.push({ id: 8 });
  live.actions.push({ id: 3 });
  live.world.bookmark = "read";
  live.events.push({ id: "other" });
  const result = { ...live, ...clockPatch(live, day).patch };
  assert.deepEqual(result.actions, live.actions);
  assert.deepEqual(result.chats, live.chats);
  assert.equal(result.world.bookmark, "read");
  assert.equal(result.events[0].id, "other");
  assert.equal(result.world.forces.clock, 11);
  assert.equal(base.world.forces.clock, 10);
});
test("an incoming peace offer or a new war pauses time before overwriting diplomacy", () => {
  const day = prepare();
  const current = structuredClone(base);
  current.world.peaceOffers = [{ id: "terms", to: "A", status: "open" }];
  assert.deepEqual(clockPatch(current, day), { reason: clockReasons.peace });
  current.world.wars.push({ id: "war", status: "active" });
  assert.deepEqual(clockPatch(current, day), { reason: clockReasons.war });
  current.game.country = "B";
  assert.deepEqual(clockPatch(current, day), { reason: clockReasons.changed });
});
test("recording a report is preserved without resetting the front; changing instructions replans", () => {
  const prior = { ...base, game: { ...base.game, advisorAutopilot: { on: true, round: 7 } } };
  const day = prepare(prior);
  const current = structuredClone(prior);
  current.game.advisorAutopilot.round++;
  assert.equal(clockPatch(current, day).patch.game.advisorAutopilot.round, 8);
  current.game.advisorAutopilot.on = false;
  assert.equal(clockPatch(current, day).retry, true);
});

test("the clock groups days into 30-day rounds without duplicating history or skipping leap day", () => {
  let state = base;
  for (let i = 1; i <= 63; i++) {
    state = { ...state, ...clockPatch(state, prepare(state)).patch };
    assert.equal(state.game.gameDate, addGameDays(today, i));
    assert.equal(state.game.round, 7 + Math.ceil(i / 30));
    assert.equal(state.world.forces.clock, 10 + i);
  }
  assert.deepEqual(state.world.simulationHistory.map(entry => entry.eventIds.length), [3, 30, 30]);
  assert.equal(new Set(state.events.map(entry => entry.id)).size, 63);
});

test("new orders discard the old march, retain the hour and can wait on pause", async () => {
  const signals = [];
  const { clock, wait, dates } = fixture({ prepare: async ({ date, signal }) => {
    signals.push(signal);
    return { date: addGameDays(date, 1) };
  } });
  clock.enable(today);
  clock.setSpeed(4);
  clock.play();
  await wait(DAY_MS[4] / 4);
  clock.replan();
  await flush();
  assert.equal(signals[0].aborted, true);
  assert.equal(clock.snapshot().hour, 6);
  clock.pause();
  clock.replan();
  assert.equal(signals.length, 2);
  assert.equal(signals[1].aborted, true);
  clock.play();
  await wait(DAY_MS[4] * 3 / 4);
  assert.deepEqual(dates, [addGameDays(today, 1)]);
});

test("the event horizon belongs to the campaign and changing it discards a pending day, even while paused", async () => {
  const calls = [];
  const { clock, prefs, wait } = fixture({ prepare: async ({ eventMonths, signal }) => {
    calls.push({ eventMonths, signal });
    return { date: tomorrow };
  } });
  clock.enable(today);
  clock.play();
  await wait(30000);
  assert.equal(calls[0].eventMonths, 1);
  clock.pause();
  clock.setEventMonths(3);
  assert.ok(calls[0].signal.aborted);
  assert.equal(prefs().eventMonths, 3);
  clock.open("first", today, prefs());
  assert.equal(clock.snapshot().eventMonths, 3);
  clock.play();
  await wait(100);
  assert.equal(calls[1].eventMonths, 3);
  clock.setEventMonths(0);
  await wait(100);
  assert.equal(calls[2].eventMonths, 0);
  assert.equal(clock.snapshot().hour, 12);
  clock.open("second", today, { eventMonths: 999 });
  assert.equal(clock.snapshot().eventMonths, 1);
});
