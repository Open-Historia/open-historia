/*! Open Historia — forces: fortified lines worn through, tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/forces/works.test.js
//
// How long a line holds, and what breaking it costs: "level 9 should take about a year to breach" (the owner,
// 2026-11-26).

import test from "node:test";
import assert from "node:assert/strict";

import { ASSAULT_COST, FRONTAGE, LINE_DAYS, SIEGE_TRAIN, UNMANNED_SHARE, assaultLossPerDay } from "./constants.js";
import { siegeWorth, wearLines } from "./works.js";

// One stretch of a line of a level, manned or not, under as many fresh attackers as can come at it, day after day:
// the day it is worn through, or -1.
const daysToBreach = (level, { manned = true, most = 1000 } = {}) => {
  const attackers = Array.from({ length: FRONTAGE }, (_, index) => ({ id: `a${index}` }));
  const line = { id: "wall", name: "The Wall", owner: "Borduria", level, count: 1, assault: [attackers], garrison: [manned ? [{ id: "g" }] : []], worn: [0], open: [0] };
  for (let day = 1; day <= most; day += 1) {
    wearLines([line], { bearing: () => 1, pressed: () => true, tell: () => {} });
    if (line.open[0] === 1) return day;
  }
  return -1;
};

test("a level 9 line stands about a year against as many fresh attackers as can come at it, and level 10 never falls", () => {
  assert.equal(LINE_DAYS[9], 365);
  const year = daysToBreach(9);
  assert.ok(Math.abs(year - 365) <= 1, `level 9: ${year} days`);
  assert.ok(Math.abs(daysToBreach(9, { manned: false }) - 365 * UNMANNED_SHARE) <= 1);
  assert.equal(daysToBreach(10, { most: 2000 }), -1);
  // Every level holds longer than the one below it.
  for (let level = 4; level <= 9; level += 1) assert.ok(daysToBreach(level) > daysToBreach(level - 1), `level ${level}`);
});

test("breaking a line through costs each attacker what its level asks, spread over the days it holds", () => {
  for (let level = 3; level <= 9; level += 1) {
    const paid = assaultLossPerDay(level) * LINE_DAYS[level];
    assert.ok(Math.abs(paid - ASSAULT_COST[level]) < 1e-9, `level ${level}: ${paid}`);
  }
  // A year at a level 9 line costs each formation that keeps at it the whole way about a formation and a third.
  assert.ok(ASSAULT_COST[9] < 150);
  assert.ok(assaultLossPerDay(10) > 0, "a line never broken still costs those who throw themselves at it");
});

test("artillery is a siege train: guns brought up to a line wear it three times as fast, and more guns than can bear do not", () => {
  const breach = (kinds) => {
    const attackers = kinds.map((kind, index) => ({ id: `a${index}`, kind }));
    const line = { id: "wall", name: "The Wall", owner: "Borduria", level: 9, count: 1, assault: [attackers], garrison: [[{ id: "g" }]], worn: [0], open: [0] };
    for (let day = 1; day <= 1000; day += 1) {
      wearLines([line], { bearing: (troop) => siegeWorth(troop), pressed: () => true, tell: () => {} });
      if (line.open[0] === 1) return day;
    }
    return -1;
  };
  const infantry = breach(["infantry", "infantry", "infantry"]);
  const guns = breach(["artillery", "artillery", "artillery"]);
  assert.ok(Math.abs(infantry - LINE_DAYS[9]) <= 1);
  assert.ok(Math.abs(guns - LINE_DAYS[9] / SIEGE_TRAIN) <= 1, `level 9 to three batteries: ${guns} days`);
  assert.ok(Math.abs(breach(["artillery", "infantry", "infantry"]) - LINE_DAYS[9] / ((SIEGE_TRAIN + 2) / 3)) <= 1, "one battery among them: a share of it");
  assert.equal(breach(Array(9).fill("artillery")), guns, "only a frontage bears");
});

test("artillery breaks an unmanned line in a third of the days infantry take, in a run", async () => {
  const { war, worldOf } = await import("./testKit.js");
  const breached = (kind) => {
    const world = worldOf({ layout: ["ABB"], legend: { A: "Aland", B: "Borduria" }, wars: [war("Aland", "Borduria")] });
    world.fortifications = [{ id: "wall-1", name: "the Line", owner: "Borduria", level: 5, points: [[world.place(0, 1)[0] - 0.05, 52.2], [world.place(0, 1)[0] - 0.05, 51.3]], breaches: [], wear: [] }];
    const troops = Array.from({ length: FRONTAGE }, (_, index) => world.stand("Aland", 0, 0, { kind, east: 0.3, north: (index - 1) * 0.02, mode: "attack" }));
    world.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), to: world.place(0, 2) });
    const run = world.begin();
    for (let day = 0; day < 200; day += 1) {
      run.step();
      if (run.lines[0].open.some((open) => open === 1)) return day;
    }
    return -1;
  };
  const infantry = breached("infantry");
  const artillery = breached("artillery");
  assert.ok(infantry > 0 && artillery > 0);
  assert.ok(artillery < infantry * 0.45, `artillery ${artillery} days, infantry ${infantry}`);
});
