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
  assert.match(shown, /const reports = useMemo\(\(\) => allReportsFor\(world, country\),/);
  assert.match(shown, /case "ring": return <>\{who\} closed a ring round ground of \{enemy\} near \{at\}, and it fell\.<\/>;/);
  // And written by the turn, kept by the world and seen by every player of a shared game.
  assert.match(fs.readFileSync(new URL("../../Game/AI/gameplay.js", import.meta.url), "utf8"), /forcesWarLog: logForcesWars\(baseWorld\?\.forcesWarLog, \{ wars: baseWorld\?\.wars, result: turnForces, date: nextGame\.gameDate \}\)/);
  assert.match(fs.readFileSync(new URL("../gameState.js", import.meta.url), "utf8"), /forcesWarLog: normalizeForcesWarLog\(nextWorld\.forcesWarLog\),/);
});
