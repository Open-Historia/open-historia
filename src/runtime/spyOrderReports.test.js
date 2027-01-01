/*! Open Historia — operation results in continuous time. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dayPlan, clockPeriodEnd } from "./continuousDay.js";
import { addGameDays } from "./gameDates.js";
import { clockSpyReports, translatedSpyReport } from "./spyOrderReports.js";
import { mayReadEvent } from "./clockNews.js";
import { deploySpy, orderOperation, planCovertOperations, resolveEspionage, spyEventForLedger } from "./spycraft.js";
import { clockIntelligence } from "../Game/AI/clockDiplomacy.js";

const owner = "Portugal", target = "Spain", now = "2016-01-31";
const start = "2016-01-01";
const text = (key, vars) => key.replace(/\{\{(\w+)\}\}/g, (_, field) => vars[field]);
const nameOf = key => "Local " + key;
const assigned = () => {
  const spies = deploySpy({}, target, { playerPolity: owner, date: start });
  return { spies: orderOperation({ spies }, spies[0].id, { kind: "recruit", instructions: "An interpreter", date: start }) };
};

test("the operation date counts down to the actual period end and rolls over once through leap day", () => {
  const game = { country: owner, gameDate: start, round: 7 };
  let world = {};
  assert.equal(clockPeriodEnd(game, world), now);
  for (let d = 0; d < 30; d++) {
    assert.equal(clockPeriodEnd(game, world), now);
    const plan = dayPlan(game, world);
    game.gameDate = plan.to;
    game.round = plan.round;
    world = { simulationHistory: [{ mode: "clock", fromDate: start, toDate: game.gameDate, round: game.round }] };
  }
  assert.equal(game.gameDate, now);
  assert.equal(clockPeriodEnd(game, world), "2016-03-01");
  assert.equal(clockPeriodEnd({ ...game, gameDate: addGameDays(now, 2) }, world), "2016-03-03");
  assert.equal(clockPeriodEnd(undefined, {}), "");
});

test("one approved mission is planned and recorded once with the same odds and outcome as a skip", () => {
  const world = assigned();
  const game = { country: owner, gameDate: now, round: 7 };
  const expected = planCovertOperations(world, { round: game.round, playerPolity: owner });
  const result = clockIntelligence({ world, baseGame: game, game, events: [], resolve: request => {
    assert.deepEqual(request.result.covertOperations, expected);
    const settled = resolveEspionage(request.world, { round: game.round, date: now, playerPolity: owner, operations: request.result.covertOperations });
    return { world: { ...request.world, spies: settled.spies }, espionageRelationUpdates: [] };
  } });
  assert.equal(result.spies[0].mission, undefined);
  assert.equal(result.spies[0].operations.length, 1);
  assert.equal(result.spies[0].operations[0].outcome, expected[0].outcome);
  assert.equal(world.spies[0].mission.kind, "recruit", "a forecast has not changed the save");
  assert.deepEqual(planCovertOperations(result, { round: 8, playerPolity: owner }), []);
});

test("successful, lost, exposed and turned agents keep separate public and private records", () => {
  for (const [outcome, caught, identified] of [["success", false, false], ["failure", true, false], ["success", true, true], ["foiled", false, true]]) {
    const world = assigned();
    if (outcome === "foiled") world.spies[0].status = "turned";
    const [order] = planCovertOperations(world, { round: 8, playerPolity: owner });
    const settled = resolveEspionage(world, { playerPolity: owner, date: now, round: 8, operations: [{ ...order, outcome, caught, identified }] });
    const { events, notices } = clockSpyReports(settled, now, text, nameOf);
    const reports = events.map((e, i) => {
      const spy = settled.spies.find(row => row.id === notices[i].spyId);
      return spyEventForLedger(translatedSpyReport(e, notices[i], spy, text, nameOf), notices[i], spy, [owner]);
    });
    assert.equal(reports.length, 1 + Number(caught && identified));
    assert.deepEqual(reports[0].audience, [owner]);
    assert.ok(!mayReadEvent(reports[0], target));
    assert.doesNotMatch(JSON.stringify(reports), /interpreter|foiled|turned/i);
    assert.equal(settled.spies[0].assets?.length ?? 0, Number(outcome === "success" && !caught));
    if (caught && identified) {
      assert.ok(mayReadEvent(reports[1], "France"));
      assert.deepEqual(reports[1].concerns, [owner, target]);
      assert.match(reports[1].description, /Local Spain/);
    }
  }
});

test("each routine report has a translated template and a lost agent never reveals a sender", () => {
  for (const lang of ["da", "ru", "zh"]) {
    const pack = JSON.parse(readFileSync(new URL("../../public/lang/" + lang + ".json", import.meta.url), "utf8"));
    const t = (key, values) => {
      assert.ok(pack[key], lang + " " + key);
      return text(pack[key], values);
    };
    for (const kind of ["suspected", "lost", "discovered", "exposed"]) {
      const report = translatedSpyReport({}, { kind }, { owner, target }, t, nameOf);
      assert.ok(report.title && report.description);
      assert.doesNotMatch(JSON.stringify(report), /undefined|\{\{/);
      if (kind === "lost") assert.ok(!JSON.stringify(report).includes(owner));
    }
  }
});

test("legacy solo networks stay with the host without claiming another country's agents", () => {
  const { spies } = assigned();
  const world = { spies: [
    { ...spies[0], owner: "" },
    { id: "inbound", target: owner },
    { id: "third", owner: "Italy", target },
  ] };
  const options = { round: 1, date: now, playerPolity: owner };
  const operations = planCovertOperations(world, options);
  const settled = resolveEspionage(world, { ...options, operations });
  const result = clockSpyReports(settled, now, text, nameOf);
  const report = result.events.find((_, at) => result.notices[at].kind === "operation");
  assert.deepEqual(report.audience, [owner]);
  assert.equal(settled.spies[0].owner, owner);
  assert.equal(settled.spies[1].owner, "");
  assert.equal(settled.spies[2].owner, "Italy");
  const shared = resolveEspionage(world, { ...options, playerPolities: [owner, "France"] });
  assert.equal(shared.spies[0].owner, "");
});

test("a caught operation gives the receiving service its own private file until a public decision", () => {
  for (const identified of [true, false]) {
    const world = assigned();
    const [order] = planCovertOperations(world, { round: 8, playerPolity: owner });
    const result = resolveEspionage(world, { round: 8, date: now, playerPolity: target,
      operations: [{ ...order, outcome: "failure", caught: true, identified }] });
    const { events, notices } = clockSpyReports(result, now, text, nameOf, [target]);
    assert.deepEqual(notices.map(e => e.kind), ["operation", identified ? "discovered" : "lost"]);
    const spy = result.spies[0];
    const records = events.map((e, i) => spyEventForLedger(translatedSpyReport(e, notices[i], spy, text, nameOf),
      notices[i], spy, [target]));
    assert.equal(records.filter(e => mayReadEvent(e, target)).length, 1);
    assert.ok(records.every(e => !mayReadEvent(e, "France")));
    const report = records[1];
    assert.deepEqual(report.audience, [target]);
    assert.equal(JSON.stringify(report).includes(owner), identified);
    assert.doesNotMatch(JSON.stringify(report), /interpreter/i);
  }
});
