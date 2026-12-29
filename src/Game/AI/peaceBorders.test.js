/*! Open Historia — the first morning after a peace. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { war, worldOf } from "../../runtime/forces/testKit.js";
import { normalizeWorldState, withPeaceBorders } from "../../runtime/gameState.js";
import { occupationShares } from "../../runtime/occupiedHome.js";
import { heldByTreaty, separatePeaceBorders } from "../../runtime/peaceBorders.js";
import { clockDayResult } from "./continuousForces.js";
import { applyTurn, clockTurn, forecastTurn, forgetForecast, releaseClockRun } from "./forcesTurnCore.js";
import { makePeace } from "./warAndPeace.js";

const a = "Aland", b = "Borduria", ally = "Cisland";
const date = "2016-06-05";
const sides = [[a, ally], [b]];
const treaty = { sides, date, terms: { territory: "as held" } };
const change = { kind:"control", how:"settled", day:0, regionId:"bay", from:b, to:a };
const seed = () => ({
  peaceTreaties: [treaty], wars: [war(...sides, { status:"ended", endedDate:date })],
  regionOwnershipOverrides: { bay:b }, forces:{ bases:{ bay:b }, shares:{ bay:{ [a]:.6, [b]:.4 } } },
});

test("only a settlement agreed by these parties can change the record without a battle", () => {
  const ordinary = [{ ...change, how:"taken" }, { ...change, how:"surrounded" }, { ...change, day:1 },
    { ...change, kind:"groupTake" }, { ...change, to:"Elsewhere" }];
  const result = { flips: [change, ...ordinary] };
  separatePeaceBorders(result, seed(), date);
  assert.deepEqual(result.flips, ordinary);
  assert.deepEqual(result.peaceBorders, [{ regionId:"bay", from:b, to:a }]);
  for (const extra of [
    { peaceTreaties:[] }, { peaceTreaties:[{ ...treaty, left:[ally] }] },
    { peaceTreaties:[{ ...treaty, date:"2016-05-01" }] },
    { peaceTreaties:[treaty, { ...treaty, terms:{ territory:"restored" } }] },
    { wars:[war(a, b)] }, { wars:[war(a, b, { status:"ceasefire", lastUpdatedDate:"2016-06-06" })] },
    { regionOwnershipOverrides:{ bay:ally } }, { regionSovereigntyOverrides:{ bay:ally } },
    { groupAreas:{ bay:"Army" } }, { forces:{ shares:{ bay:{ [b]:1 } } } },
  ]) {
    const raw = { flips:[change] };
    separatePeaceBorders(raw, { ...seed(), ...extra }, date);
    assert.deepEqual(raw, { flips:[change] });
  }
});

test("an agreed division is not an occupation or a penalty to production", () => {
  const world = seed();
  assert.equal(occupationShares(world).size, 0);
  assert.equal(occupationShares({ ...world, wars:[war(a, b)] }).get("borduria"), .6);
  assert.equal(occupationShares({ ...world, peaceTreaties:[] }).get("borduria"), .6);
  assert.equal(heldByTreaty(world)(ally,b), true);
  const leaving = heldByTreaty({ ...world, peaceTreaties:[{ ...treaty, left:[ally] }] });
  assert.equal(leaving(a,b), false);
  assert.equal(leaving(b,ally), true);
  const proper = withPeaceBorders({ ...world, regionClaimants:{ bay:[a,b,ally] } }, [change]);
  assert.deepEqual(proper.regionClaimants.bay, [ally]);
  assert.deepEqual(world.regionOwnershipOverrides, { bay:b });
  assert.equal(proper.regionOwnershipOverrides.bay, a);
  assert.deepEqual(proper.regionSovereigntyOverrides, {});
});

function divided() {
  const conflict = war(a, b, { startedDate:"2016-06-01", title:"Border" });
  const kit = worldOf({ layout:["AABB"], legend:{ A:a, B:b }, wars:[conflict], era:3, step:1 });
  kit.stand(a, 0, 0);
  kit.stand(b, 0, 3);
  const ground = kit.begin().ground;
  const region = kit.id(0, 2);
  ground.claim(a, kit.place(0,2,-.18,-.48), kit.place(0,2,-.18,.48), 26, [kit.region(0,2)]);
  const before = normalizeWorldState({
    wars:[conflict], forces:{ ...kit.forces, ...ground.write() },
    regionOwnershipOverrides:Object.fromEntries(kit.map.owners),
  });
  const world = makePeace(before, { warId:conflict.id, from:a, to:b, date, round:2, terms:treaty.terms });
  assert.ok(world.forces.shares[region][a] > .5 && world.forces.shares[region][b] > 0);
  const args = { game:{ country:a, gameDate:date, round:2 }, world, atlas:kit.atlas, campaignId:"campaign",
    mapKey:"test", front:{ baseOwners:kit.map.owners, map:{ key:"test", cities:[] } }, players:[a], player:a };
  return { region, args };
}

test("the clock keeps each side's ground without reporting a new conquest on the first peaceful day", async t => {
  const { region, args } = divided();
  const state = {};
  t.after(() => releaseClockRun(state));
  const old = JSON.stringify(args.world);
  const next = clockDayResult({ ...args, ...await clockTurn(args, state) });
  assert.equal(next.world.regionOwnershipOverrides[region], a);
  assert.equal(next.world.regionSovereigntyOverrides[region], undefined);
  assert.deepEqual(next.world.forces.shares[region], args.world.forces.shares[region]);
  assert.equal(next.events.length, 0);
  assert.equal(next.fronts.flips.length, 0);
  assert.equal(occupationShares(next.world).size, 0);
  assert.equal(JSON.stringify(args.world), old);
  const reloaded = { ...args, game:{ ...args.game, gameDate:next.toDate }, world:JSON.parse(JSON.stringify(next.world)) };
  const again = await clockTurn(reloaded,state);
  assert.equal(again.result.peaceBorders, undefined);
  assert.equal(again.result.flips.length, 0);
});

test("the skip forecast and the applied skip agree on a divided peace", async t => {
  const { region, args } = divided();
  t.after(forgetForecast);
  const request = { ...args, toDate:"2016-06-08", requestedDays:3 };
  const forecast = await forecastTurn(request);
  const applied = await applyTurn(request);
  const borders = [{ regionId:region, from:b, to:a }];
  for (const result of [forecast.result, applied.result]) {
    assert.deepEqual(result.peaceBorders, borders);
    assert.deepEqual(result.flips, []);
    assert.deepEqual(result.forces.shares[region], args.world.forces.shares[region]);
    const updated = withPeaceBorders(args.world, result.peaceBorders);
    assert.equal(updated.regionOwnershipOverrides[region], a);
  }
});
