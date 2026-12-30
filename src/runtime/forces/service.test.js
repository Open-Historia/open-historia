/*! Open Historia — service rolls and mobilisation. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { menOfPeople } from "../../Game/AI/forcesTurn.js";
import { changeRoll, landService, lossReader, serviceRoll, serviceRollOf } from "./service.js";
import { reserveLeft } from "./ops.js";
import { normalizeForces, emptyForces } from "./state.js";

const owner = "Arden";
const roster = normalizeForces({ ...emptyForces(),
  formations: [100, 50, 90].map((strength, i) => ({ id: "c" + i, owner: i < 2 ? owner : "Vale",
    lng: 1, lat: 1, strength })),
  callups: [{ owner, want: 4, raised: 2 }],
});

test("duty, unfinished batches and past losses claim different people, even on a reload", () => {
  const peopleOf = () => 1_000_000;
  const roll = serviceRoll([{ owner, lost: 500 }, null, { owner, lost: -4 }],
    [{ owner: " ARDEN ", men: 5_000 }, { owner: "Vale", men: 1_000 }]);
  assert.deepEqual(serviceRoll(roll), [{ owner, lost: 5500 }, { owner: "Vale", lost: 1000 }]);
  const readers = { peopleOf, lostFromService: lossReader(JSON.parse(JSON.stringify(roll))),
    recruitmentAccess: () => 0.75 };
  const men = menOfPeople(readers, { share: 10 })(owner);
  assert.equal(men, 69_500);
  assert.equal(menOfPeople(readers, { share: 10, standing: true })(owner), 94_500);
  const service = landService(roster, owner, { men, era: 3, fieldable: 20 });
  assert.deepEqual(service, { units: 2, serving: 15_000, coming: 2, queued: 20_000,
    available: 34_500, places: 16, reserve: 3, size: 10_000 });
  assert.equal(reserveLeft(roster, owner, 20, { men, era: 3 }), 3);
  assert.equal(reserveLeft(roster, owner, 5, { men, era: 3 }), 1);
  assert.equal(reserveLeft(roster, owner, 20, { men: 11_000, era: 3 }), 0);
  assert.deepEqual(changeRoll(roll, "Arden", "Vale"), [{ owner: "Vale", lost: 6500 }]);
});

test("an unassessed population still respects the establishment and standing down frees survivors only", () => {
  const unknown = menOfPeople({})(owner);
  assert.equal(unknown, Infinity);
  assert.equal(reserveLeft(roster, owner, 6, { men: unknown, era: 3 }), 2);
  const released = { ...roster, formations: roster.formations.slice(1) };
  assert.equal(landService(released, owner, { men: 69_500, era: 3 }).available, 44_500);
});

test("old rolls carry known, ongoing losses once without assigning coalition or overlapping totals", () => {
  const war = { id: "w", sideA: [owner], sideB: ["North", "South"] };
  const world = { wars: [war], forcesWarLog: { w: { sides: [war.sideA, war.sideB], lost: [1400, 1700] } } };
  assert.deepEqual(serviceRollOf(world), [{ owner, lost: 1400 }]);
  assert.deepEqual(serviceRollOf({ ...world, serviceRoll: [] }), []);
  assert.deepEqual(serviceRollOf({ ...world, wars: [{ ...war, status: "ended" }] }), []);
  assert.deepEqual(serviceRollOf({ ...world, wars: [war, { ...war, id: "another" }] }), []);
  const after = serviceRoll(serviceRollOf(world), [{ owner, men: 180 }]);
  assert.deepEqual(serviceRollOf({ ...world, serviceRoll: after }), [{ owner, lost: 1580 }]);
});
