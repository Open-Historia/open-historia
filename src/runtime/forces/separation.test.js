// Run: node --test src/runtime/forces/separation.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { beginForces } from "./begin.js";
import { ARRIVED_KM, BASE_WORKS_MOST } from "./constants.js";
import { kmBetween } from "./globe.js";
import { mayStand } from "./march.js";
import { baseSpiralStep } from "./muster.js";
import { sheetOf } from "./nearby.js";
import { keepApart, seatForces, separationKm } from "./separation.js";
import { SEATED, normalizeForces } from "./state.js";
import { war, worldOf } from "./testKit.js";

// "why tf when I zoom in and out do troops change position. it shouldnt display where troops are in places where
// they are not just so they arent on top of each other, they should be actually in different places so they can
// never be directly on top of each other" (the owner, 2026-11-27).

const legend = { A: "Aland", B: "Borduria", C: "Cisland" };
const ERA = 2;
const LEAST = separationKm(ERA);
// (A hair under: the places are worked out in floating point.)
const SLACK = 1e-6;

// The two of some formations ({ lng, lat }) nearest each other, and how far apart they are, in km.
const closest = (formations, measure) => {
  const sheet = sheetOf(measure);
  let least = Infinity;
  let pair = null;
  for (const one of formations) {
    for (const other of sheet.near(one.lng, one.lat, LEAST * 4)) {
      const km = kmBetween(one.lng, one.lat, other.lng, other.lat, measure);
      if (km < least) {
        least = km;
        pair = [other, one];
      }
    }
    sheet.add(one);
  }
  return { km: least, pair };
};
const assertApart = (formations, measure, what) => {
  const { km, pair } = closest(formations, measure);
  assert.ok(km >= LEAST - SLACK, `${what}: none within ${LEAST} km of another (${km.toFixed(3)} km: ${pair?.map((one) => one.id).join(" and ")})`);
};
const live = (run) => run.troops.filter((troop) => !troop.gone);

// A world of three countries, one of them with a coast, each with towns, as a game first has it.
const worldWithTowns = () => {
  const kit = worldOf({ layout: ["~~~~~~", "~AAABB", "~AAABB", "CCCCBB"], legend, step: 0.5 });
  const town = (name, row, col, east, north, population, capital = false) => {
    const [lng, lat] = kit.place(row, col, east, north);
    return { name, lng, lat, population, capital };
  };
  const cities = [
    // A port on the very edge of the land, the sea to the north and the west of it.
    town("Port Alba", 1, 1, -0.48, 0.48, 900000, true),
    town("Mid", 2, 2, 0, 0, 300000),
    town("Brod", 1, 4, 0, 0, 800000, true),
    // A town on the border with Borduria.
    town("Marchgate", 3, 3, 0.48, 0, 400000, true),
  ];
  const holderOf = (region) => kit.map.owners.get(kit.atlas.regions[region].id);
  return { kit, cities, holderOf };
};

test("a whole world raised: nobody within the least distance of another, each on its own country's ground", () => {
  const { kit, cities, holderOf } = worldWithTowns();
  const { forces } = beginForces({ world: {}, atlas: kit.atlas, cities, holderOf, weightOf: (name) => (name === "Aland" ? 40 : name === "Borduria" ? 25 : 12), era: ERA });
  assert.ok(forces.formations.length > 300, `a world's armies (${forces.formations.length})`);
  assertApart(forces.formations, kit.atlas.measure, "raised");
  for (const formation of forces.formations) {
    const region = kit.atlas.regionAt(formation.lng, formation.lat);
    assert.ok(region >= 0, `${formation.id} is not in the sea`);
    assert.equal(holderOf(region), formation.owner, `${formation.id} stands on its own country's ground`);
  }
  assert.equal(forces.seated, SEATED);
});

test("a call-up: those that come in stand apart from those already there and from one another, on their own ground", () => {
  const { kit, cities, holderOf } = worldWithTowns();
  const { forces } = beginForces({ world: {}, atlas: kit.atlas, cities, holderOf, weightOf: () => 10, era: ERA });
  kit.forces = forces;
  const run = kit.begin({ cities, armySizeOf: () => 2000, menLeft: () => 1e9, musterOf: () => ({ table: [0.25, 0.5, 0.75, 1] }) });
  const before = live(run).length;
  assert.equal(run.callUp("Aland", 400), 400);
  for (let day = 0; day < 5; day += 1) {
    run.step();
    assertApart(live(run), kit.atlas.measure, `day ${day}`);
  }
  assert.equal(live(run).length, before + 400);
  for (const troop of live(run)) assert.equal(holderOf(kit.atlas.regionAt(troop.lng, troop.lat)), troop.owner, `${troop.id} on its own ground`);
});

test("a thirty-day war: at the end of every day nobody within the least distance of another, none in the sea, each on ground it may stand on", () => {
  const kit = worldOf({ layout: ["~~~~~~~~", "AAAABBBB", "AAAABBBB", "AAAABBBB"], legend, step: 0.5, wars: [war("Aland", "Borduria")] });
  const holderOf = (region) => kit.map.owners.get(kit.atlas.regions[region].id);
  const cities = [
    { name: "Alba", lng: kit.place(2, 0)[0], lat: kit.place(2, 0)[1], population: 900000, capital: true },
    { name: "Brod", lng: kit.place(2, 7)[0], lat: kit.place(2, 7)[1], population: 900000, capital: true },
  ];
  kit.forces = beginForces({ world: {}, atlas: kit.atlas, cities, holderOf, weightOf: () => 12, era: ERA }).forces;
  const alands = kit.forces.formations.filter((formation) => formation.owner === "Aland").map((formation) => formation.id);
  const bordurians = kit.forces.formations.filter((formation) => formation.owner === "Borduria").map((formation) => formation.id);
  kit.order({ owner: "Aland", kind: "take", units: alands, regions: [kit.id(1, 5), kit.id(2, 5), kit.id(3, 5)] });
  kit.order({ owner: "Borduria", kind: "hold", units: bordurians.slice(0, 40), to: kit.place(2, 4) });
  const run = kit.begin({ cities });
  for (let day = 0; day < 30; day += 1) {
    run.step();
    const now = live(run);
    assertApart(now, kit.atlas.measure, `day ${day}`);
    for (const troop of now) {
      const region = kit.atlas.regionAt(troop.lng, troop.lat);
      assert.ok(region >= 0, `day ${day}: ${troop.id} is not in the sea`);
      assert.equal(region, troop.region, `day ${day}: ${troop.id} is in the region it is counted in`);
      assert.ok(mayStand(run, troop, region), `day ${day}: ${troop.owner}'s ${troop.id} may stand where it is`);
    }
  }
  assert.ok(run.flips.length > 0 || run.battles.length > 0, "there was a war");
});

test("a big order to one place: those sent pass by one another on the way, and stand apart at the end of every day", () => {
  const kit = worldOf({ layout: ["AAAA", "AAAA"], legend, step: 0.5 });
  // A hundred and twenty in a few close columns, all sent to one place.
  const troops = Array.from({ length: 120 }, (_, at) => kit.stand("Aland", at % 2, 0, { east: ((at % 12) - 6) * 0.03, north: (Math.floor(at / 12) - 5) * 0.04 }));
  kit.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), to: kit.place(1, 3) });
  const run = kit.begin();
  assertApart(live(run), kit.atlas.measure, "as the run began");
  for (let day = 0; day < 30; day += 1) {
    run.step();
    assertApart(live(run), kit.atlas.measure, `day ${day}`);
  }
  // They got there: each to the place round the one named that it was given (tasks.js), never put off it again at
  // the end of a day, so the order is done.
  assert.deepEqual(run.orders.map((order) => order.state), ["done"]);
  const named = kit.place(1, 3);
  assert.ok(live(run).every((troop) => troop.apart && kmBetween(troop.lng, troop.lat, troop.apart.place[0], troop.apart.place[1]) <= ARRIVED_KM), "each at its place");
  assert.ok(live(run).some((troop) => kmBetween(troop.lng, troop.lat, named[0], named[1]) < 0.01), "one on the place named");
});

// A save from before formations were kept apart: a base of many formations heaped on its station's one place, dug in.
const stackedSave = () => {
  const kit = worldOf({ layout: ["~~~~", "~AAB", "~AAB"], legend, step: 0.5 });
  const [lng, lat] = kit.place(1, 1, -0.45, 0.45);
  const heap = Array.from({ length: 60 }, (_, at) => kit.stand("Aland", 1, 1, { lng, lat, mode: "station", works: BASE_WORKS_MOST - (at % 3) * 0.5, kind: at % 5 === 0 ? "armor" : "infantry" }));
  // And one under an order, and one across the border on Borduria's ground, both heaped on the others.
  const ordered = kit.stand("Aland", 1, 1, { lng, lat, mode: "defend", works: 1.5 });
  kit.order({ owner: "Aland", kind: "hold", units: [ordered.id], to: [lng, lat] });
  const [bLng, bLat] = kit.place(1, 3);
  const theirs = [kit.stand("Borduria", 1, 3, { lng: bLng, lat: bLat, mode: "station", works: 2 }), kit.stand("Borduria", 1, 3, { lng: bLng, lat: bLat, mode: "station", works: 2 })];
  const forces = { ...normalizeForces(kit.forces) };
  delete forces.seated;
  const holderOf = (region) => kit.map.owners.get(kit.atlas.regions[region].id);
  return { kit, forces, holderOf, heap, ordered, theirs, at: [lng, lat] };
};

test("an old save's heaped bases are re-seated once round where they stood, each with its works, mode and order", () => {
  const { kit, forces, holderOf, at } = stackedSave();
  const old = normalizeForces(forces);
  assert.notEqual(old.seated, SEATED, "a save from before formations were kept apart says so");
  const seated = seatForces(old, { atlas: kit.atlas, holderOf, era: ERA });
  assert.equal(seated.seated, SEATED);
  assertApart(seated.formations, kit.atlas.measure, "re-seated");
  const before = new Map(old.formations.map((formation) => [formation.id, formation]));
  for (const formation of seated.formations) {
    const was = before.get(formation.id);
    for (const field of ["works", "mode", "order", "strength", "stock", "kind", "owner"]) assert.deepEqual(formation[field], was[field], `${formation.id} keeps its ${field}`);
    const region = kit.atlas.regionAt(formation.lng, formation.lat);
    assert.ok(region >= 0, `${formation.id} not put in the sea`);
    assert.equal(holderOf(region), formation.owner, `${formation.id} not put across the border`);
  }
  // Round the base: the heap is a base again, none of it further from where it stood than a base of so many on a
  // quarter of its spiral (the sea and the border round the rest) reaches.
  const aland = seated.formations.filter((formation) => formation.owner === "Aland");
  const reach = Math.sqrt(4 * aland.length) * baseSpiralStep(ERA);
  assert.ok(aland.every((formation) => kmBetween(formation.lng, formation.lat, at[0], at[1]) < reach), `round where they stood, within ${reach.toFixed(1)} km`);
  assert.equal(aland.filter((formation) => formation.lng === at[0] && formation.lat === at[1]).length, 1, "one still on the station itself");
  // Once: asked again it is the same record, nobody moved.
  assert.equal(seatForces(seated, { atlas: kit.atlas, holderOf, era: ERA }), seated);
  // ... and it is so in what a save writes down and reads back.
  assert.equal(normalizeForces(JSON.parse(JSON.stringify(seated))).seated, SEATED);
});

test("a heaped save handed straight to a run is kept apart from its first day, the works dug kept", () => {
  const { kit, forces, heap } = stackedSave();
  kit.forces = forces;
  const run = kit.begin();
  assertApart(live(run), kit.atlas.measure, "as the run began");
  const works = new Map(heap.map((formation) => [formation.id, formation.works]));
  for (const troop of live(run)) if (works.has(troop.id)) assert.equal(troop.works, works.get(troop.id), `${troop.id} keeps its works`);
  run.step();
  assertApart(live(run), kit.atlas.measure, "after a day");
  // Standing in its base, re-seated, it is still dug in: being set apart is not a march.
  for (const troop of live(run)) if (works.has(troop.id)) assert.ok(troop.works >= works.get(troop.id), `${troop.id} dug in as it was (${troop.works})`);
  assert.equal(run.result().forces.seated, SEATED);
});

test("the same world gives the same places on every machine", () => {
  const once = () => {
    const { kit, forces, holderOf } = stackedSave();
    const seated = seatForces(forces, { atlas: kit.atlas, holderOf, era: ERA });
    kit.forces = seated;
    const ids = seated.formations.filter((formation) => formation.owner === "Aland").map((formation) => formation.id);
    kit.order({ owner: "Aland", kind: "move", units: ids.slice(0, 30), to: kit.place(2, 2) });
    const result = kit.run(8);
    return [seated.formations.map((formation) => [formation.id, formation.lng, formation.lat]), result.forces.formations.map((formation) => [formation.id, formation.lng, formation.lat])];
  };
  assert.deepEqual(once(), once());
});

test("where the ground has no room at the least distance, they stand closer, but never on one another's place", () => {
  // A rock of an island a few hundred metres across, and fifty to stand on it.
  const kit = worldOf({ layout: ["~~~", "~A~", "~~~"], legend, step: 0.004 });
  const [lng, lat] = kit.place(1, 1);
  const things = Array.from({ length: 50 }, (_, at) => ({ id: `t${at}`, lng, lat }));
  const keep = () => keepApart(things, {
    measure: kit.atlas.measure,
    regionAt: (x, y) => kit.atlas.regionAt(x, y),
    apartKm: LEAST,
    stepsOf: () => [LEAST],
    fitsOf: () => [(place, region) => region >= 0],
    move: (thing, place) => {
      thing.lng = place[0];
      thing.lat = place[1];
    },
  });
  assert.equal(keep(), 49);
  assert.equal(new Set(things.map((thing) => `${thing.lng},${thing.lat}`)).size, 50, "fifty places");
  assert.ok(things.every((thing) => kit.atlas.regionAt(thing.lng, thing.lat) >= 0), "every one on the rock");
  // Kept apart again (the next day), nobody is moved: each stands as well as the rock has room for.
  const before = things.map((thing) => [thing.lng, thing.lat]);
  assert.equal(keep(), 0);
  assert.deepEqual(things.map((thing) => [thing.lng, thing.lat]), before);
});

test("one at sea is kept apart at sea, and one ashore never put in it", () => {
  const kit = worldOf({ layout: ["~~~~", "~AA~", "~~~~"], legend, step: 0.5 });
  const shore = kit.place(1, 1, -0.49, 0);
  const sea = kit.place(0, 0);
  const things = [
    ...Array.from({ length: 12 }, (_, at) => ({ id: `land${at}`, lng: shore[0], lat: shore[1], region: 0 })),
    ...Array.from({ length: 12 }, (_, at) => ({ id: `sea${at}`, lng: sea[0], lat: sea[1], region: -1 })),
  ];
  keepApart(things, {
    measure: kit.atlas.measure,
    regionAt: (x, y) => kit.atlas.regionAt(x, y),
    apartKm: LEAST,
    stepsOf: () => [LEAST],
    fitsOf: (thing) => [thing.region < 0 ? (place, region) => region < 0 : (place, region) => region >= 0],
    groundOf: (thing) => (thing.region < 0 ? "sea" : "land"),
    move: (thing, place) => {
      thing.lng = place[0];
      thing.lat = place[1];
    },
  });
  assertApart(things, kit.atlas.measure, "kept apart");
  for (const thing of things) assert.equal(kit.atlas.regionAt(thing.lng, thing.lat) >= 0, thing.region >= 0, `${thing.id} where it was: ashore or at sea`);
});

test("the least distance is a share of the engine's spacing, wider in each later age", () => {
  const all = [0, 1, 2, 3].map(separationKm);
  assert.ok(all.every((km, era) => km > 0 && (era === 0 || km >= all[era - 1])));
  assert.equal(separationKm(2), 1);
});
