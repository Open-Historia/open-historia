/*! Open Historia — nothing one project can do stops every later skip: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/runtime/projectSkipStoppers.test.js
import test from "node:test";
import assert from "node:assert/strict";

import { actorStamp } from "../../server/runtimeActorTransition.js";
import { applyProjectOps, refuseProjectTerritory } from "./gameState.js";
import { tickProjects } from "./projectEngine.js";
import { settleProjectTerritoryWorld } from "./projectTerritorySettlement.js";

test("a programme that has spent tens of billions goes on being paid (#1114)", () => {
  const world = { countryStats: { France: { stability: 50, economy: { gdp: 3e12 } } } };
  for (let step = 0; step < 400; step += 1) {
    const spent = 41_000_000_000 + step * 1_234_567.89;
    const project = {
      id: "fleet", name: "Fleet", ownerCode: "France", kind: "project", status: "active", startedAt: "2020-01-01",
      spent, spentRemainder: 0.004999999,
      plan: { durationDays: 9000, monthlyCost: 1_000_000 + step * 0.37 },
    };
    const tick = tickProjects({ projects: [project], world, fromDate: "2021-01-01", toDate: "2021-01-04", host: "France" });
    assert.ok(tick.projects[0].spent > spent);
    assert.ok(Math.abs(tick.projects[0].spentRemainder ?? 0) <= 0.005);
  }
});

test("a campaign with no round yet is in its first (#1108)", () => {
  assert.equal(actorStamp({ country: "France", gameDate: "2026-01-01" }).round, 1);
  assert.equal(actorStamp({ country: "France", gameDate: "2026-01-01", round: 7 }).round, 7);
  for (const round of [null, 0, -1, 1.5, "x"]) assert.throws(() => actorStamp({ country: "France", gameDate: "2026-01-01", round }), /campaign clock/);
});

test("work begun again under the words of an archived entry is a new entry (#1097)", () => {
  const op = { op: "create", project: { name: "Harbour works", summary: "New docks.", ownerCode: "France", plan: { durationDays: 100, monthlyCost: 1 } } };
  const [first] = applyProjectOps([], [op], { date: "1912-01-01" });
  const [second] = applyProjectOps([], [op], { date: "1913-01-01", archivedIds: [first.id] });
  assert.notEqual(second.id, first.id);
  assert.equal(second.name, first.name);
  const [third] = applyProjectOps([], [op], { date: "1914-01-01", archivedIds: [first.id, second.id] });
  assert.equal(new Set([first.id, second.id, third.id]).size, 3);
});

const entry = {
  projectId: "p", project: "Border settlement", owner: "France", date: "1912-01-01",
  regionTransfers: [{ regionId: "region: Nowhere", toCode: "France" }, { regionId: "A", toCode: "France" }],
  regionClaims: [{ regionId: "region: Lost", claimantCode: "France" }], polityChanges: [],
};
const resolver = async (containers) => {
  containers[0].impacts.regionTransfers = containers[0].impacts.regionTransfers.filter((item) => item.regionId === "A");
  containers[0].impacts.regionClaims = [];
  return [{ path: "projects[0]", transferIndex: 0, label: "region: Nowhere", unmatched: true }];
};

test("land that is not there is left out of a completion, and the rest is given (#1103)", async () => {
  const lost = [];
  const settled = await settleProjectTerritoryWorld({
    entries: [entry], world: {}, colors: {}, resolveTransfers: resolver,
    onUnresolved: ({ entry: from, claim, effectIndex }) => lost.push({ projectId: from.projectId, claim, effectIndex }),
    applyWorldImpacts: ({ events, colors }) => {
      assert.deepEqual(events[0].impacts.regionTransfers.map((item) => item.regionId), ["A"]);
      return { world: { regionSovereigntyOverrides: { A: "France" } }, colors, renamedPolities: [] };
    },
  });
  assert.equal(settled.world.regionSovereigntyOverrides.A, "France");
  assert.deepEqual(lost, [{ projectId: "p", claim: false, effectIndex: 0 }, { projectId: "p", claim: true, effectIndex: 0 }]);

  const territory = (region, claim = false) => ({ type: "territory", region, country: "France", ...(claim ? { claim: true } : {}) });
  const effects = [territory("Nowhere"), territory("Lost", true), territory("A")];
  const world = { projects: [{ id: "p", plan: { effects }, effectResults: effects.map((effect) => ({ status: "applied", effect })) }, { id: "q" }] };
  const marked = refuseProjectTerritory(world, lost);
  assert.deepEqual(marked.projects[0].effectResults.map((row) => [row.status, row.reason]), [["refused", "noRegion"], ["refused", "noRegion"], ["applied", undefined]]);
  assert.equal(marked.projects[1], world.projects[1]);
});

test("land that was found and then did not change hands still holds the turn", async () => {
  await assert.rejects(() => settleProjectTerritoryWorld({
    entries: [entry], world: {}, colors: {}, resolveTransfers: resolver, onUnresolved: () => {},
    applyWorldImpacts: ({ world, colors }) => ({ world, colors, renamedPolities: [] }),
  }), /did not transfer sovereignty/);
});
