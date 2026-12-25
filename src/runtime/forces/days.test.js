// Run: node --test src/runtime/forces/days.test.js
// "the land-taken replay must be exact" (the owner, 2026-11-28): each evening of a war's run, what each region's
// ground came to is laid beside what it was that morning, and the leaves whose holder changed are kept, a day each
// (ground.js days). From the ground the run began on and its days, every evening of it is there to be drawn again,
// just as it stood: the map plays them back as the troops passed (Game/Map/forcesTaking.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createGround } from "./ground.js";
import { holdersOf } from "./parties.js";
import { normalizeForces } from "./state.js";
import { war, withinBox, worldOf } from "./testKit.js";
import { cellAt, codeOfPlace, groundOfDay, readDays } from "./tree/painted.js";

const legend = { A: "Aland", B: "Borduria" };
const DAYS = 8;

// A front of Aland's going east into Borduria abreast, three formations a row of squares, with one of Borduria's
// conquering back towards them in the middle: two holders paint each day.
const front = (step = 0.5) => {
  const kit = worldOf({ layout: ["ABBB", "ABBB", "ABBB"], legend, step, wars: [war("Aland", "Borduria")] });
  const ours = [];
  for (let row = 0; row < 3; row += 1) for (const north of [-0.3, 0, 0.3]) ours.push(kit.stand("Aland", row, 0, { east: 0.35, north, mode: "conquer" }));
  kit.order({ owner: "Aland", kind: "move", units: ours.map((troop) => troop.id), to: kit.place(1, 3, 0.3, 0) });
  const theirs = kit.stand("Borduria", 1, 2, { east: 0.2, mode: "conquer" });
  kit.order({ owner: "Borduria", kind: "move", units: [theirs.id], to: kit.place(1, 1, 0, 0) });
  return kit;
};
// Who holds every place of a net over the map, a fiftieth of a degree apart.
const netOf = (read) => {
  const out = [];
  for (let lat = 50.76; lat < 52.24; lat += 0.02) for (let lng = 20.01; lng < 22; lng += 0.02) out.push(read(lng, lat));
  return out;
};
// Who holds a place by what a run's days say of an evening (painted.js groundOfDay): the ground the run began on where
// they say nothing of its region.
const readerOfDay = (kit, run, read, day, began) => {
  const ground = groundOfDay(read, day);
  return (lng, lat) => {
    const region = kit.atlas.regionAt(lng, lat);
    if (region < 0) return "";
    const entry = ground.get(kit.atlas.regions[region].id);
    if (!entry) return began(lng, lat);
    const at = cellAt(entry.cells, codeOfPlace(lng, lat));
    return at >= 0 ? entry.cells.names[at] : entry.base;
  };
};

test("every evening of a run is in what the world keeps of it, just as the ground stood", () => {
  const kit = front();
  const run = kit.begin();
  const began = netOf((lng, lat) => run.ground.holderAt(lng, lat));
  const beganAt = new Map();
  netOf((lng, lat) => beganAt.set(`${lng},${lat}`, run.ground.holderAt(lng, lat)));
  const evenings = [];
  for (let day = 0; day < DAYS; day += 1) {
    run.step();
    evenings.push(netOf((lng, lat) => run.ground.holderAt(lng, lat)));
  }
  assert.ok(evenings.at(-1).some((name, at) => name !== began[at]), "ground changed hands");
  const forces = normalizeForces(JSON.parse(JSON.stringify(run.result().forces)));
  const read = readDays(forces.days);
  assert.equal(read.first, 0);
  assert.equal(read.each.length, DAYS, "a day each");
  for (let day = -1; day < DAYS; day += 1) {
    const replayed = netOf(readerOfDay(kit, run, read, day, (lng, lat) => beganAt.get(`${lng},${lat}`)));
    assert.deepEqual(replayed, day < 0 ? began : evenings[day], `the evening of day ${day}`);
  }
  // Both holders' changes are kept, each leaf with the name it came to.
  const names = new Set(read.each.flatMap((one) => [...one.values()].flatMap((entry) => entry.cells.map((cell) => cell[2]))));
  assert.ok(names.has("Aland") && names.has("Borduria"), [...names].join());
  // And the same on every machine.
  const again = front().run(DAYS);
  assert.deepEqual(JSON.parse(JSON.stringify(again.forces.days)), JSON.parse(JSON.stringify(run.result().forces.days)));
});

test("a region handed over whole in the records is told by its new holder, and the evenings before it as they were", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 1, wars: [war("Aland", "Borduria")] });
  const region = kit.region(0, 1);
  const run = kit.begin();
  // Aland holds all but a corner of the region; that evening its records follow (taking.js: nearly all of it).
  run.ground.claim("Aland", kit.place(0, 1, -0.45, 0), kit.place(0, 1, 0.3, 0), 60, [region]);
  run.step();
  assert.equal(run.holders.holder(region), "Aland");
  const read = readDays(run.result().forces.days);
  const day = read.each[0].get(kit.id(0, 1));
  assert.equal(day.base, "Aland", "the region's holder in the records that day");
  const [lng, lat] = kit.place(0, 1, 0.45, 0.45);
  const evening = groundOfDay(read, 0).get(kit.id(0, 1));
  const at = cellAt(evening.cells, codeOfPlace(lng, lat));
  assert.equal(at >= 0 ? evening.cells.names[at] : evening.base, "Aland", "all of it Aland's that evening");
  assert.equal(groundOfDay(read, -1).get(kit.id(0, 1)).base, "Borduria", "and Borduria's the morning before");
});

test("past the room a run keeps, its first days are laid together into the ground it began from, and nothing is lost", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 1 });
  const holders = holdersOf(kit.atlas, kit.input());
  const region = kit.region(0, 1);
  const make = (daysMost) => createGround(kit.atlas, holders, { daily: true, ...(daysMost ? { daysMost } : {}) });
  const whole = make();
  const small = make(3000);
  for (let day = 0; day < DAYS; day += 1) {
    for (const ground of [whole, small]) {
      const east = -0.45 + day * 0.1;
      ground.claim(day % 3 === 2 ? "Borduria" : "Aland", kit.place(0, 1, east, -0.3), kit.place(0, 1, east + 0.05, 0.3), 6, [region]);
      ground.tick();
    }
  }
  const read = readDays(whole.write().days);
  const kept = readDays(small.write().days);
  assert.equal(read.first, 0);
  assert.ok(kept.first > 0 && kept.each.length + kept.first === DAYS, `${kept.first} days laid together, ${kept.each.length} kept`);
  const last = (one) => [...groundOfDay(one, DAYS - 1)].map(([id, entry]) => [id, entry.base, entry.cells]);
  assert.deepEqual(last(kept), last(read), "the last evening the same");
  assert.deepEqual(groundOfDay(kept, kept.first - 1), groundOfDay(read, kept.first - 1), "and the evening before the first kept");
});

test("a region across the 180th meridian is one piece of ground: painted on both sides, and a pocket falls across it", () => {
  // A square from 179.5 east to 180.5 (179.5 west): Borduria's, with Aland's to its west.
  const square = (west, east, south, north) => ({ type: "Polygon", coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] });
  const regions = [
    { id: "A", name: "Aland", geometry: square(178.5, 179.5, 10, 11) },
    { id: "B", name: "Across", geometry: square(179.5, 180.5, 10, 11) },
  ];
  const kit = worldOf({ map: { regions, owners: new Map([["A", "Aland"], ["B", "Borduria"]]) }, wars: [war("Aland", "Borduria")] });
  const run = kit.begin();
  const region = kit.atlas.indexOf.get("B");
  // A band across the line, from 179.7 east to 179.7 west.
  run.ground.claim("Aland", [179.7, 10.5], [-179.7, 10.5], 10, [region]);
  for (const lng of [179.75, 179.95, -179.95, -179.75]) assert.equal(run.ground.holderAt(lng, 10.5), "Aland", `held at ${lng}`);
  assert.equal(run.ground.holderAt(179.9, 10.8), "Borduria");
  // A ring round ground on the line: Borduria's inside it falls whole, on both sides.
  const corners = [[179.8, 10.65], [-179.8, 10.65], [-179.8, 10.95], [179.8, 10.95]];
  for (let at = 0; at < 4; at += 1) run.ground.claim("Aland", corners[at], corners[(at + 1) % 4], 3, [region]);
  const made = run.ground.fill("Aland", region, [], ["Borduria"], { starts: [[179.95, 10.8]], within: withinBox(-180, -90, 180, 90) });
  assert.ok(made && made.cells.length > 0);
  for (const lng of [179.9, 179.99, -179.99, -179.9]) assert.equal(run.ground.holderAt(lng, 10.8), "Aland", `fallen at ${lng}`);
  assert.equal(run.ground.holderAt(179.6, 10.2), "Borduria", "outside the ring");
});
