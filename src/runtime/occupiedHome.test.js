/*! Open Historia — occupation, recruitment and production. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { frontWorldReaders } from "../Game/AI/frontTurn.js";
import { forcesInput, menOfPeople } from "../Game/AI/forcesTurn.js";
import { reserveLeft } from "./forces/ops.js";
import { war, worldOf } from "./forces/testKit.js";
import { occupationShares, recruitmentAccess } from "./occupiedHome.js";

const a = "Aland", b = "Borduria", ally = "Cisland";
const start = () => ({
  builtInMap: "modern-day-world-2026-10-v1",
  wars: [war([a, ally], b)],
  countryStats: { [a]: { population: { total: 1e6 } }, [b]: { population: { total: 1e6 } } },
  regionOwnershipOverrides: { a1:a, a2:b, a3:a, a4:ally, b1:b, b2:a },
  regionSovereigntyOverrides: { a2:a, a4:a, b2:b },
  forces: {
    shares: { a3:{ [a]:.25, [b]:.5, [ally]:.25 }, b1:{ [b]:.75, [ally]:.25 } },
    bases: { a3:a, b1:b },
  },
});

test("recruitment follows hostile occupation, including split regions on both sides", () => {
  const world = start();
  const access = recruitmentAccess(world);
  assert.equal(access(a), 1 - 1.5 / 4, "an allied garrison does not take recruits away");
  assert.equal(access("  borduria "), 1 - 1.25 / 2);
  assert.equal(access(ally), 1);
  const production = occupationShares(world);
  assert.equal(production.get("aland"), 2.75 / 4, "production counts all territory outside domestic control");
  assert.equal(production.get("borduria"), 1.25 / 2);
  const readers = frontWorldReaders(world);
  assert.equal(menOfPeople(readers)(a), 75000);
  assert.equal(menOfPeople(readers, { share: 20 })(b), 75000);
  assert.equal(menOfPeople(readers, { standing: true })(b), 120000, "no reduction to the standing roster");
  assert.equal(readers.peopleOf(a), 1e6);
  assert.equal(readers.peopleOf(b), 1e6);
});

test("leaving a war, liberating a region and handing it over invalidate old losses", () => {
  const world = start();
  const occupied = recruitmentAccess(world);
  assert.equal(occupied(a), .625);
  const freed = { ...world, regionOwnershipOverrides: { ...world.regionOwnershipOverrides, a2:a } };
  assert.equal(recruitmentAccess(freed)(a), .875);
  const handed = { ...world, regionOwnershipOverrides: { ...world.regionOwnershipOverrides, a3:b },
    regionSovereigntyOverrides: { ...world.regionSovereigntyOverrides, a3:a } };
  assert.equal(recruitmentAccess(handed)(a), .5, "old shares no longer stand");
  for (const status of ["ceasefire","ended"]) {
    const peace = { ...world, wars: [{ ...world.wars[0], status }] };
    assert.equal(recruitmentAccess(peace)?.(a) ?? 1, 1);
    assert.equal(menOfPeople(frontWorldReaders(peace))(b), 120000);
  }
  assert.equal(occupied(a), .625, "each period retains its snapshot");
});

test("a full occupation stops replacements without disbanding orders or counting occupied land for the invader", () => {
  const world = start();
  const kit = worldOf({ layout:["AABB"], legend:{ A:a, B:b }, wars:world.wars, era:3 });
  const soldier = kit.stand(b, 0, 3);
  kit.order({ owner:b, units:[soldier.id], kind:"hold", by:"player" });
  world.forces = kit.forces;
  world.regionOwnershipOverrides = { a1:a, b1:a, b2:a };
  world.regionSovereigntyOverrides = { b1:b, b2:b };
  const make = state => forcesInput({ world:state, atlas:kit.atlas, readers:frontWorldReaders(state),
    fromDate:"2016-01-03", toDate:"2016-01-04", players:[b], era:3 });
  const before = structuredClone(world.forces);
  const input = make(world);
  assert.equal(input.menLeft(b), 0);
  assert.equal(input.menLeft(a), 120000);
  assert.equal(reserveLeft(world.forces, b, 40, {men:menOfPeople(frontWorldReaders(world))(b), era:3}), 0);
  assert.deepEqual(world.forces,before);
  const free = { ...world, regionOwnershipOverrides:{ a1:a, b1:b, b2:a } };
  const room = make(free).menLeft(b);
  assert.ok(room > 0 && room < 60000);
  assert.equal(reserveLeft(free.forces, b, 40, {men:menOfPeople(frontWorldReaders(free))(b), era:3}), Math.floor(room/10000));
});

test("other scenarios, missing maps and unknown populations keep their existing limits", () => {
  const world = start();
  for (const change of [{builtInMap:"custom"},{startingStatBaselines:{}},{regionOwnershipOverrides:null},{wars:[]}]) {
    const state = { ...world, ...change };
    assert.equal(menOfPeople(frontWorldReaders(state))(a),120000);
  }
  assert.equal(menOfPeople(frontWorldReaders(world))("unknown"), Infinity);
});
