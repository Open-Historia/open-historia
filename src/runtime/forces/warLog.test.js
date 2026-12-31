/*! Open Historia — forces: what each war came to, for its after-action report: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/forces/warLog.test.js

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { WAR_LOG_MOMENTS_MOST, logForcesWars, normalizeForcesWarLog } from "./warLog.js";
import { allReportsFor, forcesReportsFor, turningPointsOf } from "../../Game/GameUI/afterActionData.js";

const war = { id: "w1", title: "The Alba War", status: "active", sideA: ["Aland"], sideB: ["Borduria", "Cordonia"], startedDate: "1941-06-01" };
const turn = {
  captures: [{ date: "1941-06-10", town: "Brod", capital: false, from: "Borduria", to: "Aland" }, { date: "1941-06-12", town: "Elsewhere", from: "Freedonia", to: "Aland" }],
  flips: [{ date: "1941-06-11", name: "Brod Vale", kind: "control", from: "Borduria", to: "Aland" }, { date: "1941-06-11", name: "Odd", kind: "groupRelease", from: "x", to: "Aland" }],
  log: [
    { date: "1941-06-13", k: "pocket", name: "Kessel", from: "Borduria", to: "Aland" },
    { date: "1941-06-14", k: "line-lost", name: "The Iron Line", owner: "Aland", to: "Cordonia" },
    { date: "1941-06-14", k: "order", name: "nothing" },
  ],
  battles: [
    { name: "Brod Vale", fromDate: "1941-06-08", days: 4, sides: [{ owner: "Aland", attacked: true, formations: 5, lost: 30 }, { owner: "Borduria", attacked: false, formations: 4, lost: 60 }] },
    { name: "A skirmish", fromDate: "1941-06-09", days: 1, sides: [{ owner: "Aland", attacked: true }, { owner: "Borduria" }] },
  ],
  losses: [{ owner: "Aland", men: 3000 }, { owner: "Borduria", men: 9000 }, { owner: "Cordonia", men: 1000 }],
  forces: { formations: [{ owner: "Aland", strength: 80 }, { owner: "Aland", strength: 60 }, { owner: "Borduria", strength: 50 }] },
};

test("each turn's run is kept war by war: towns, regions taken whole, rings closed, lines lost, fights, losses and strength", () => {
  const log = logForcesWars(null, { wars: [war], result: turn, date: "1941-06-15" });
  const entry = log.w1;
  assert.equal(entry.title, "The Alba War");
  assert.deepEqual(entry.sides, [["Aland"], ["Borduria", "Cordonia"]]);
  assert.deepEqual(entry.moments.map((moment) => [moment.k, moment.s, moment.at]), [
    ["city", 0, "Brod"],
    ["region", 0, "Brod Vale"],
    ["ring", 0, "Kessel"],
    ["breached", 1, "The Iron Line"],
    ["battle", 0, "Brod Vale"],
  ], "only what passed between the war's sides; a fight of one day is not a moment of it");
  assert.deepEqual(entry.lost, [3000, 10000]);
  assert.deepEqual(entry.regions, [1, 0]);
  assert.deepEqual(entry.strength, [["1941-06-15", 2, 1, 70, 50]]);
  // Another turn adds to it.
  const later = logForcesWars(log, { wars: [war], result: { ...turn, log: [], battles: [], flips: [] }, date: "1941-07-01" });
  assert.equal(later.w1.moments.length, 6);
  assert.deepEqual(later.w1.lost, [6000, 20000]);
  assert.equal(later.w1.strength.length, 2);
  // Ended: the day it ended, once a turn sees it.
  const ended = logForcesWars(later, { wars: [{ ...war, status: "ended", endedDate: "1941-07-20" }], date: "1941-08-01" });
  assert.equal(ended.w1.closed, "1941-07-20");
  // Kept within bounds.
  const many = { ...turn, captures: Array.from({ length: 300 }, (_, at) => ({ date: "1941-06-10", town: `T${at}`, from: "Borduria", to: "Aland" })) };
  assert.equal(logForcesWars(null, { wars: [war], result: many, date: "x" }).w1.moments.length, WAR_LOG_MOMENTS_MOST);
  assert.equal(normalizeForcesWarLog({ w: { sides: [["A"], []] } }), null, "a war of one side is none");
  assert.equal(logForcesWars(null, { wars: [], result: turn }), null);
});

// A place struck from the air is told on the day it was struck, by the result's own dates: it was dated by a way of
// asking the result carried, which the land war's worker could not send, and every strike of a skip fought there was
// dated its last day.
test("a place struck from the air is a moment on the day it was struck, wherever the war was fought", () => {
  const result = structuredClone({
    dates: ["1941-06-01", "1941-06-02", "1941-06-03", "1941-06-04"],
    forces: { paths: [{ d: 1, k: "strike", o: "Aland", v: "Borduria", r: "hit", p: "Brod" }, { d: 2, k: "bombard", o: "Borduria", v: "Aland", r: "hit", p: "Alna" }, { d: 2, k: "strike", o: "Aland", v: "Borduria", r: "missed", p: "Brod" }] },
  });
  const log = logForcesWars(null, { wars: [war], result, date: "1941-06-04" });
  assert.deepEqual(log.w1.moments.map((moment) => [moment.d, moment.k, moment.s, moment.at]), [["1941-06-02", "bombed", 0, "Brod"], ["1941-06-03", "bombed", 1, "Alna"]]);
});

test("a battle at sea won is a moment of the war it was fought in, by the side that won it, with the fleets it sank", () => {
  const battle = (over) => ({ id: "sea:1941-06-09:0", date: "1941-06-09", place: "in the Baltic", warId: "w1", sides: [["Borduria"], ["Aland"]], fleets: [[{ name: "B1", owner: "Borduria", sunk: true }], [{ name: "A1", owner: "Aland" }, { name: "A2", owner: "Aland", sunk: true }]], winner: 1, ...over });
  const seas = { battles: [
    battle(),
    battle({ id: "sea:1941-06-10:0", date: "1941-06-10", place: "off Brod", winner: 0, fleets: [[{ name: "B1", owner: "Borduria" }], [{ name: "A1", owner: "Aland" }]] }),
    battle({ id: "sea:1941-06-11:0", date: "1941-06-11", winner: -1 }),
    battle({ id: "sea:1941-06-12:0", date: "1941-06-12", warId: "", sides: [["Freedonia"], ["Aland"]] }),
  ] };
  const log = logForcesWars(null, { wars: [war], result: { seas }, date: "1941-06-15" });
  assert.deepEqual(log.w1.moments, [
    { d: "1941-06-09", k: "sea", s: 0, at: "in the Baltic", sunk: 1 },
    { d: "1941-06-10", k: "sea", s: 1, at: "off Brod" },
  ], "the side the war has the winner on; the losers' fleets sent down; one neither won, and one of another war, not told");
  assert.deepEqual(normalizeForcesWarLog(log).w1.moments[0], log.w1.moments[0], "kept as the world keeps it");
  assert.ok(turningPointsOf(log.w1).some((moment) => moment.k === "sea"));
  const shown = fs.readFileSync(new URL("../../Game/GameUI/afterAction.jsx", import.meta.url), "utf8");
  assert.match(shown, /case "sea": return/);
});

test("a forces war that has ended has its after-action report, shown once and kept in Diplomacy like the battlefields'", () => {
  const log = logForcesWars(null, { wars: [war], result: turn, date: "1941-06-15" });
  const world = { forcesWarLog: log, wars: [{ ...war, status: "ended", endedDate: "1941-07-20" }], battlefields: [] };
  const [report] = forcesReportsFor(world, "Aland");
  assert.equal(report.name, "The Alba War");
  assert.equal(report.closedDate, "1941-07-20");
  assert.equal(report.openedDate, "1941-06-01");
  assert.deepEqual(report.forces, { lost: [3000, 10000], regions: [1, 0] });
  assert.ok(turningPointsOf(report.chronicle).some((moment) => moment.k === "ring"), "the ring closed is a turning point");
  assert.deepEqual(forcesReportsFor(world, "Freedonia"), [], "only for a party to it");
  assert.deepEqual(forcesReportsFor({ ...world, wars: [war] }, "Aland"), [], "none while it goes on");
  assert.equal(allReportsFor(world, "Aland").length, 1);
  // Shown and listed through the same components as the battlefields' (afterAction.jsx), in words, by names.
  const shown = fs.readFileSync(new URL("../../Game/GameUI/afterAction.jsx", import.meta.url), "utf8");
  assert.match(shown, /const reports = useMemo\(\(\) => allReportsFor\(world, mine\),/);
  assert.match(shown, /const reports = useMemo\(\(\) => allReportsFor\(world, country, target\), \[world, country, target\]/);
  assert.match(shown, /case "ring": return <>\{who\} closed a ring round ground of \{enemy\} near \{at\}, and it fell\.<\/>;/);
  // And written by the turn, kept by the world and seen by every player of a shared game.
  assert.match(fs.readFileSync(new URL("../../Game/AI/gameplay.js", import.meta.url), "utf8"), /forcesWarLog: logForcesWars\(baseWorld\?\.forcesWarLog, \{ wars: baseWorld\?\.wars, result: turnForces, date: nextGame\.gameDate \}\)/);
  assert.match(fs.readFileSync(new URL("../gameState.js", import.meta.url), "utf8"), /const forcesWarLog = normalizeForcesWarLog\(nextWorld\.forcesWarLog, nextWorld\.wars\)/);
});

test("coalition casualties go to the war they were suffered in, including a separate peace in the same skip", () => {
  const east = { ...war, id: "e", sideA: ["Doria"], sideB: ["Aland"] };
  const old = { ...war, id: "old", status: "ended", endedDate: "1941-06-02" };
  const input = {
    fromDate: "1941-06-04", warsAfter: [old, { ...war, sideB: [...war.sideB, "Easton"], status: "ended", endedDate: "1941-06-10" }, east],
    losses: [{ owner: "Aland", men: 901, against: [{ owner: "Easton", strength: 3 }, { owner: "Doria", strength: 6 }] },
      { owner: "Easton", men: 399 }, { owner: "Doria", men: 83 }],
  };
  const next = logForcesWars(null, { wars: [war, east], result: input, date: "1941-06-15" });
  assert.deepEqual(next.w1.lost, [300, 399]);
  assert.deepEqual(next.e.lost, [83, 601]);
  assert.equal(next.w1.closed, "1941-06-10");
  assert.ok(next.w1.sides[1].includes("Easton"));
  assert.equal(next.old, undefined);
});

test("renewed hostilities against the same opponent keep separate costs and never double-charge attrition", () => {
  const later = { ...war, id: "w2", startedDate: "1941-06-11" };
  const result = {
    fromDate: "1941-06-01", warsAfter: [{ ...war, status: "ended", endedDate: "1941-06-08" }, later],
    losses: [{ owner: "Aland", men: 300, against: [{ owner: "Borduria", warId: "w1", strength: 1 },
      { owner: "Borduria", warId: "w2", strength: 2 }] }, { owner: "Borduria", men: 11 }],
  };
  const next = logForcesWars(null, { wars: [war], result, date: "1941-06-15" });
  assert.deepEqual(next.w1.lost, [100, 6]);
  assert.deepEqual(next.w2.lost, [200, 5]);
  const fresh = logForcesWars(null, { wars: [war, { ...later, status: "ceasefire" }],
    result: { losses: [{ owner: "Aland", men: 5 }] } });
  assert.deepEqual(fresh.w1.lost, [5, 0]);
  assert.equal(fresh.w2, undefined);
});

test("keeping recent histories never evicts an ongoing war, including a ceasefire", () => {
  const active = [{ ...war }, { ...war, id: "paused", status: "ceasefire" }];
  const record = { sides: [war.sideA, war.sideB], lost: [12, 35] };
  const log = { w1: record, paused: record };
  for (let i = 0; i < 47; i++) log["archive-" + i] = { ...record, closed: "1941-05-01" };
  const next = normalizeForcesWarLog(log, active);
  assert.equal(Object.keys(next).length, 26);
  assert.deepEqual(next.paused.lost, [12, 35]);
  assert.deepEqual(next.w1.lost, [12, 35]);
  assert.ok(next["archive-46"] && !next["archive-22"]);
  assert.deepEqual(normalizeForcesWarLog(next, active), next);
});

test("renewals with the same long prefix stay separate and old totals migrate only once", () => {
  const prefix = "x".repeat(64);
  const former = { ...war, id: prefix + "-old", status: "ended" };
  const second = { ...war, id: former.id + "-r2", startedDate: "1941-07-12" };
  const record = { sides: [war.sideA, war.sideB], opened: war.startedDate, lost: [241, 712] };
  const legacy = { [prefix]: record };
  const wars = [former, second];
  assert.deepEqual(normalizeForcesWarLog(legacy, wars)[former.id].lost, record.lost);
  const next = logForcesWars(legacy, { wars, result: { losses: [{ owner: "Aland", men: 130 }] }, date: "1941-07-19" });
  assert.deepEqual(next[former.id].lost, record.lost);
  assert.deepEqual(next[second.id].lost, [130, 0]);
  assert.deepEqual(Object.keys(next), [former.id, second.id]);
  assert.deepEqual(normalizeForcesWarLog(next, wars), next);
  const ambiguous = normalizeForcesWarLog({ [prefix]: { ...record, opened: "" } }, wars);
  assert.ok(!ambiguous[former.id] && !ambiguous[second.id]);
  assert.deepEqual(ambiguous[prefix].lost, record.lost);
});
