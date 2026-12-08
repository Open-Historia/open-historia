/*! Open Historia — what a finished project's effects came to, across a turn's two settlements: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/projectTurnEffectResults.test.js
//
// An accepted turn settles a finished project twice (gameState.js
// prepareProjectTurn): its stat effects on their day, in the turn's dated Stats
// pass, and the rest where the turn's other effects land. Each effect still
// ends with ONE result the project keeps (effectResults: applied, waiting or
// refused, projectEffectResults.test.js), whichever of the two carried it out,
// beside the benefit receipts of the stat effects (projectBenefitReceipts.js).
import test from "node:test";
import assert from "node:assert/strict";

import { applyEventImpactsToWorld, applyProjectOutcomesToWorld, normalizeWorldState, prepareProjectTurn } from "./gameState.js";

const fromDate = "1912-01-01";
const toDate = "1912-01-31";
const host = "France";
const round = 2;

const world = () => normalizeWorldState({
  countryStats: { France: { stability: 50 } },
  // Italy is a country the world knows, whose figures have not been read.
  polityOverrides: { Italy: { name: "Italy" } },
  projects: [{
    id: "academy",
    name: "Academy",
    ownerCode: host,
    status: "active",
    funding: "normal",
    spent: 0,
    progress: 99,
    plan: {
      durationDays: 30,
      monthlyCost: 0,
      milestones: [],
      effects: [
        { type: "stat", stat: "stability", change: 5 },
        { type: "stat", stat: "stability", change: 3, country: "Italy" },
        { type: "relation", country: "Germany", change: 10 },
        { type: "stat", stat: "indices.noSuchFigure", change: 4 },
      ],
    },
  }],
});

const turn = (base) => {
  const token = prepareProjectTurn({ baseWorld: base, fromDate, toDate, host, round });
  const eventWorld = applyEventImpactsToWorld({ world: base, events: [], motion: { originDate: fromDate, statsToDate: toDate, round }, projectTurn: token }).world;
  return token.finish(eventWorld, { events: [] }).released;
};

test("a turn's two settlements leave one result for each effect of a finished project", () => {
  const released = turn(world());
  const project = released.world.projects.find((entry) => entry.id === "academy");
  assert.equal(project.status, "complete");
  assert.ok(project.effectsAppliedAt);
  const told = project.effectResults.map((row) => `${row.effect.type}:${row.effect.stat ?? row.effect.country}:${row.effect.country ?? ""}:${row.status}${row.reason ? `:${row.reason}` : ""}`);
  assert.deepEqual([...told].sort(), [
    "relation:Germany:Germany:applied",
    "stat:indices.noSuchFigure::refused:noFigure",
    "stat:stability::applied",
    "stat:stability:Italy:waiting",
  ].sort());
  assert.equal(project.effectResults.length, 4, "no effect is told twice, by the dated pass and again by the late one");
  // What was done, to the world and to the caller.
  assert.equal(released.world.countryStats.France.stability, 55);
  assert.ok(released.world.relations.some((entry) => [entry.a, entry.b].includes("Germany") && entry.score === 10));
  assert.equal(released.applied.filter((entry) => entry.project === "Academy").length, 2);
  assert.deepEqual(released.refused.map((entry) => entry.reason), ["noFigure"]);
  // The stat that waits for Italy's figures, and the receipts of the stats moved on the day.
  assert.deepEqual(project.effectsWaiting.map((effect) => effect.country), ["Italy"]);
  assert.ok(project.benefitReceipts?.completion?.rows?.length >= 1);
});

test("an effect that waited is carried out by the first settlement that finds the country's figures read", () => {
  const after = turn(world()).world;
  const read = normalizeWorldState({ ...after, countryStats: { ...after.countryStats, Italy: { stability: 40 } } });
  const settled = applyProjectOutcomesToWorld({ world: read, outcomes: [], date: "1912-03-01", round: 3, host });
  const project = settled.world.projects.find((entry) => entry.id === "academy");
  assert.equal(settled.world.countryStats.Italy.stability, 43);
  assert.equal(project.effectsWaiting, undefined, "nothing waits any more");
  assert.equal(project.effectResults.filter((row) => row.status === "waiting").length, 0);
  assert.equal(project.effectResults.filter((row) => row.status === "applied" && row.effect.country === "Italy").length, 1);
  assert.equal(project.effectResults.length, 4);
  assert.equal(settled.applied.length, 1);
  // And once only.
  const again = applyProjectOutcomesToWorld({ world: settled.world, outcomes: [], date: "1912-04-01", round: 4, host });
  assert.equal(again.world.countryStats.Italy.stability, 43);
  assert.equal(again.applied.length, 0);
});
