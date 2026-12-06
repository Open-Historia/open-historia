import test from "node:test";
import assert from "node:assert/strict";

import {
  buildPoliticalClockPlan,
  MAX_POLITICAL_RESPONSE_TICKS_PER_ADVANCE,
  normalizePoliticalSimulationClock,
  politicalDaysBetween,
} from "./politicalClock.js";

test("political clock accumulates short jumps until a monthly response tick is due", () => {
  const first = buildPoliticalClockPlan({
    clock: {},
    fromDate: "2014-03-22",
    toDate: "2014-04-05",
    round: 2,
  });
  assert.equal(first.responseTicks, 0);
  assert.ok(first.nextClock.responseRemainderMonths > 0);

  const second = buildPoliticalClockPlan({
    clock: first.nextClock,
    fromDate: "2014-04-05",
    toDate: "2014-04-25",
    round: 3,
  });
  assert.equal(second.responseTicks, 1);
  assert.ok(second.nextClock.responseRemainderMonths < 1);
});

test("political clock catches up from the last successful processed date", () => {
  const plan = buildPoliticalClockPlan({
    clock: { lastProcessedDate: "2014-01-01", responseRemainderMonths: 0 },
    fromDate: "2014-03-01",
    toDate: "2014-04-01",
    round: 5,
  });
  assert.equal(plan.effectiveFromDate, "2014-01-01");
  assert.ok(plan.elapsedMonths > 2.9);
  assert.ok(plan.responseTicks >= 2);
});

test("political clock bounds response work on very large scenario jumps", () => {
  const plan = buildPoliticalClockPlan({
    clock: {},
    fromDate: "1867-01-01",
    toDate: "2067-01-01",
    round: 2,
  });
  assert.equal(plan.responseTicks, MAX_POLITICAL_RESPONSE_TICKS_PER_ADVANCE);
  assert.ok(plan.droppedResponseTicks > 1000);
  assert.equal(plan.nextClock.lastProcessedDate, "2067-01-01");
});

test("political date math works for historical and future four-digit scenario years", () => {
  assert.equal(politicalDaysBetween("1066-01-01", "1066-02-01"), 31);
  assert.equal(politicalDaysBetween("2067-01-01", "2067-02-01"), 31);
  assert.deepEqual(normalizePoliticalSimulationClock({ responseRemainderMonths: 42 }), {
    schemaVersion: 1,
    responseRemainderMonths: 0.9999,
  });
});

test("the political clock runs in BC scenarios, across the missing year zero", () => {
  const plan = buildPoliticalClockPlan({
    clock: {},
    fromDate: "-0218-03-01",
    toDate: "-0218-06-01",
    round: 2,
  });
  assert.equal(plan.elapsedDays, 92);
  assert.equal(plan.responseTicks, 3);
  assert.equal(plan.nextClock.lastProcessedDate, "-0218-06-01");
  assert.equal(politicalDaysBetween("-0218-12-01", "-0217-01-01"), 31, "217 BC comes after 218 BC");
  assert.equal(politicalDaysBetween("-0001-12-31", "0001-01-01"), 1, "1 BC runs straight into AD 1");
  assert.equal(normalizePoliticalSimulationClock({ lastProcessedDate: "-0218-06-01" }).lastProcessedDate, "-0218-06-01");
});

test("the clock keeps the held-region snapshot and drops malformed counts", () => {
  assert.deepEqual(
    normalizePoliticalSimulationClock({ heldRegions: { A: 6, "  B ": 3, C: 0, D: -2, E: 1.5, F: "x", "": 4 } }).heldRegions,
    { A: 6, B: 3 },
  );
  assert.equal(normalizePoliticalSimulationClock({ heldRegions: {} }).heldRegions, undefined);
  assert.equal(normalizePoliticalSimulationClock({ heldRegions: ["A"] }).heldRegions, undefined);
});

test("B2 held-region snapshot basis survives save normalization only when valid", () => {
  const state={heldRegions:{A:4},heldRegionBasis:"catalog:5:123abc"};
  assert.equal(normalizePoliticalSimulationClock(state).heldRegionBasis,state.heldRegionBasis);
  assert.equal(normalizePoliticalSimulationClock({...state,heldRegionBasis:"overrides"}).heldRegionBasis,undefined);
  assert.equal(normalizePoliticalSimulationClock({...state,heldRegionBasis:[state.heldRegionBasis]}).heldRegionBasis,undefined);
  assert.equal(normalizePoliticalSimulationClock({...state,heldRegions:{}}).heldRegionBasis,undefined);
});
