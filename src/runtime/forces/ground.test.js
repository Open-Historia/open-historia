// Run: node --test src/runtime/forces/ground.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { samplesOf } from "./atlas.js";
import { CONTACT_KM, FINISH_SHARE, LINE_GAP, MOP_UP_DAYS, STOCK_DAYS, TAKE_KM } from "./constants.js";
import { kmBetween } from "./globe.js";
import { SPOTS_MOST, createGround } from "./ground.js";
import { holdersOf } from "./parties.js";
import { war, worldOf } from "./testKit.js";
import { readCells } from "./tree/painted.js";

const legend = { A: "Aland", B: "Borduria", N: "Neutralia" };
const atWar = [war("Aland", "Borduria")];
const troopOf = (run, formation) => run.troops.find((troop) => troop.id === formation.id);
const steps = (run, days) => {
  for (let day = 0; day < days; day += 1) run.step();
};
const share = (run, region, name) => run.ground.sharesOf(region).get(name.toLowerCase())?.share ?? 0;

test("the ground itself: a place is held by the leaf it lies in, painted by the newest band over it, else by its region's holder in the records", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 2 });
  const holders = holdersOf(kit.atlas, kit.input());
  const ground = createGround(kit.atlas, holders);
  const region = kit.region(0, 1);
  const [lng, lat] = kit.place(0, 1);
  assert.equal(ground.holderAt(lng, lat), "Borduria");
  assert.equal(ground.holderAt(10, 10), "", "the sea is nobody's");
  assert.equal(ground.has(region), false);
  // Aland takes a band 20 km to each side of a way through the middle of the region.
  ground.claim("Aland", [lng - 0.5, lat], [lng + 0.5, lat], 20, [region]);
  assert.equal(ground.holderAt(lng, lat), "Aland");
  assert.equal(ground.holderAt(lng, lat + 0.1), "Aland", "eleven kilometres off its middle line is inside it");
  assert.equal(ground.holderAt(lng, lat + 0.3), "Borduria", "thirty-three is not");
  assert.equal(ground.holderAt(lng + 0.7, lat), "Aland", "round its end as far as it is broad");
  assert.equal(ground.holderAt(lng + 0.9, lat), "Borduria");
  // How much of the region each holds is the area of its leaves, and adds up to all of it.
  const shares = ground.sharesOf(region);
  const aland = shares.get("aland").share;
  assert.ok(aland > 0.1 && aland < 0.4, `${aland}`);
  assert.ok(Math.abs(aland + shares.get("borduria").share - 1) < 1e-9);
  assert.ok(samplesOf(kit.atlas, region).length >= 48);
  // Borduria takes part of it back: the newer band holds where the two overlap.
  ground.tick();
  ground.claim("Borduria", [lng, lat - 0.3], [lng, lat + 0.3], 10, [region]);
  assert.equal(ground.holderAt(lng, lat), "Borduria");
  assert.equal(ground.holderAt(lng - 0.4, lat), "Aland");
  // Painted over, the ground under a newer band is the newer's, leaf by leaf, and what lay there is gone; the halves of
  // a holder's ground alike are joined again in the evening. Its own holder's ground painted is no ground taken.
  ground.claim("Aland", [lng - 0.5, lat], [lng + 0.5, lat], 60, [region]);
  const leaves = () => readCells(ground.write().tree.regions[kit.id(0, 1)], ground.write().tree.names);
  const painted = leaves().codes.length;
  ground.tick();
  assert.ok(leaves().codes.length < painted, `joined in the evening: ${leaves().codes.length} leaves of ${painted}`);
  assert.deepEqual([...new Set(leaves().names)], ["Aland"]);
  ground.claim("Aland", kit.place(0, 0), kit.place(0, 0), 20, [kit.region(0, 0)]);
  assert.equal(ground.has(kit.region(0, 0)), false);
  // Kept by a world and read again, it is the same ground.
  const kept = ground.write();
  assert.equal(kept.clock, 2);
  const again = createGround(kit.atlas, holders, JSON.parse(JSON.stringify(kept)));
  assert.equal(again.holderAt(lng, lat), "Aland");
  assert.deepEqual(again.write(), kept);
  // Let go, the region is its holder's in the records again, all of it.
  ground.drop(region);
  assert.equal(ground.holderAt(lng, lat), "Borduria");
});

test("a band laid along a region's border paints both sides of it, where its brush lies over it", () => {
  // In a staged war the strokes of troops that went along a region's border were laid in the region their way lay
  // in and not in the one across it, where none of its measured places lay under them: a strip of the old
  // holder's ground was left all along the border, drawn with a border round it.
  const kit = worldOf({ layout: ["BB"], legend, step: 2 });
  const [west, east] = [kit.region(0, 0), kit.region(0, 1)];
  const ground = createGround(kit.atlas, holdersOf(kit.atlas, kit.input()), {});
  const { kx } = kit.atlas.regions[west];
  // A way 1.5 km inside the western region, 8 km along its border with the eastern, 4 km to each side, where none
  // of the eastern region's places lies under it.
  const { ky } = kit.atlas.regions[west];
  const border = kit.place(0, 0, 0.5, 0)[0];
  const places = samplesOf(kit.atlas, east);
  const clear = (lat) => {
    for (let at = 0; at < places.length; at += 2) {
      const x = (places[at] - border) * kx + 1.5;
      const y = Math.max(0, Math.abs(places[at + 1] - lat) * ky - 4);
      if (Math.sqrt(x * x + y * y) <= 4) return false;
    }
    return true;
  };
  let middle = null;
  for (let north = -0.4; north <= 0.4 && middle === null; north += 0.01) if (clear(kit.place(0, 0, 0, north)[1])) middle = kit.place(0, 0, 0, north)[1];
  assert.ok(middle !== null, "(a stretch of the border with no place of the eastern region near it)");
  const from = [border - 1.5 / kx, middle - 4 / ky];
  const to = [border - 1.5 / kx, middle + 4 / ky];
  assert.equal(ground.reaches(east, from, to, 4), true, "its brush lies 2.5 km over the border");
  assert.equal(ground.reaches(east, from, to, 1), false, "a narrower one stays on its side");
  ground.claim("Aland", from, to, 4, [west, east]);
  assert.equal(ground.holderAt(border + 1 / kx, middle, east), "Aland", "a kilometre across the border it is painted");
});

test("a border moves with the troops, inside a region: what they have covered is theirs and the rest is not", () => {
  // Borduria's first region is some 140 km across.
  const kit = worldOf({ layout: ["ABB"], legend, step: 2, wars: atWar });
  // (Conquering, it takes the ground it covers on its way to where it is sent.)
  const troop = kit.stand("Aland", 0, 0, { east: 0.45, mode: "conquer" });
  kit.order({ owner: "Aland", kind: "move", units: [troop.id], to: kit.place(0, 1, 0.3) });
  const run = kit.begin();
  steps(run, 6);
  const region = kit.region(0, 1);
  const here = troopOf(run, troop);
  assert.equal(run.holders.holder(region), "Borduria", "in the world's records the region is still Borduria's");
  assert.equal(run.flips.length, 0);
  assert.equal(run.ground.holderAt(here.lng, here.lat), "Aland", "the ground it stands on is its own");
  const border = kit.place(0, 1, -0.5);
  assert.equal(run.ground.holderAt((border[0] + here.lng) / 2, here.lat), "Aland", "and so is the way it came");
  assert.equal(run.ground.holderAt(...kit.place(0, 1, 0.45)), "Borduria", "the far side of the region it has not reached is not");
  assert.equal(run.ground.holderAt(here.lng, here.lat + 0.6), "Borduria", "nor is ground sixty kilometres off its way");
  const taken = share(run, region, "Aland");
  assert.ok(taken > 0.03 && taken < 0.6, `it holds part of the region (${taken})`);
  // The world keeps it.
  const kept = run.result().forces;
  assert.ok(kept.tree.regions[kit.id(0, 1)]?.c.length > 0);
  assert.equal(kept.clock, 6);
  // And a turn later it goes on from there: the border is where it was left.
  kit.forces = kept;
  const next = kit.begin();
  assert.equal(next.ground.holderAt((border[0] + here.lng) / 2, here.lat), "Aland");
  assert.equal(next.ground.clock(), 6);
});

test("a town is taken the day the ground it stands on is, not when its region is finished", () => {
  const kit = worldOf({ layout: ["ABB"], legend, step: 2, wars: atWar, cities: [] });
  const town = kit.place(0, 1, -0.2);
  const cities = [{ name: "Mid", lng: town[0], lat: town[1], population: 90000 }, { name: "Far", lng: kit.place(0, 1, 0.4)[0], lat: kit.place(0, 1, 0.4)[1], population: 50000 }];
  const troop = kit.stand("Aland", 0, 0, { east: 0.45, mode: "conquer" });
  kit.order({ owner: "Aland", kind: "move", units: [troop.id], to: town });
  const run = kit.begin({ cities });
  steps(run, 12);
  assert.deepEqual(run.captures.map((capture) => [capture.town, capture.from, capture.to]), [["Mid", "Borduria", "Aland"]]);
  assert.equal(run.holders.holder(kit.region(0, 1)), "Borduria", "its region is not finished");
  assert.equal(run.flips.length, 0);
  assert.ok(run.log.some((entry) => entry.k === "town" && entry.town === "Mid"));
  assert.ok(!run.captures.some((capture) => capture.town === "Far"));
});

test("two formations advancing abreast at a line's spacing leave no strip between them; one alone paints its own front and no more", () => {
  // As far apart as a line's formations stand (constants.js LINE_GAP), north and south of the middle parallel: the
  // north offset is in squares of two degrees.
  const half = (0.9 * LINE_GAP * TAKE_KM[2]) / 2 / (2 * 111.32);
  const taken = (count, off) => {
    const kit = worldOf({ layout: ["ABB"], legend, step: 2, wars: atWar });
    const troops = [half, -half].slice(0, count).map((north) => kit.stand("Aland", 0, 0, { east: 0.45, north, mode: "conquer" }));
    troops.forEach((troop, index) => kit.order({ owner: "Aland", kind: "move", units: [troop.id], to: kit.place(0, 1, 0.3, index === 0 ? half : -half) }));
    const run = kit.begin();
    steps(run, 6);
    const here = troopOf(run, troops[0]);
    return run.ground.holderAt(here.lng - 0.2, here.lat - off / 111.32);
  };
  const between = half * 2 * 111.32;
  assert.equal(taken(2, between), "Aland", "the ground between their two ways is taken: they are a line");
  assert.equal(taken(1, TAKE_KM[2] * 0.6), "Aland", "one alone holds the front a formation of its time can hold");
  assert.equal(taken(1, TAKE_KM[2] * 2), "Borduria", "and nothing beyond it");
});

test("in contact with the enemy a formation holds only half way to him", () => {
  const kit = worldOf({ layout: ["ABB"], legend, step: 2, wars: atWar });
  const defender = kit.stand("Borduria", 0, 1, { east: -0.2 });
  kit.order({ owner: "Borduria", kind: "hold", units: [defender.id] });
  const troop = kit.stand("Aland", 0, 0, { east: 0.45 });
  kit.order({ owner: "Aland", kind: "take", units: [troop.id], regions: [kit.id(0, 1)] });
  const run = kit.begin();
  steps(run, 14);
  const here = troopOf(run, troop);
  const there = troopOf(run, defender);
  const apart = kmBetween(here.lng, here.lat, there.lng, there.lat);
  assert.ok(apart <= CONTACT_KM[2] + 1, `they are in contact (${apart} km)`);
  assert.equal(run.ground.holderAt(here.lng, here.lat), "Aland");
  assert.equal(run.ground.holderAt(there.lng, there.lat), "Borduria", "the ground the defender stands on is still his");
  assert.equal(run.ground.holderAt(here.lng + (there.lng - here.lng) * 0.8, here.lat), "Borduria");
  assert.equal(run.holders.holder(kit.region(0, 1)), "Borduria");
});

test("a region is handed over when its taker holds nearly all of it and nobody of the enemy's stands in it", () => {
  const finished = (defended) => {
    const kit = worldOf({ layout: ["ABB"], legend, wars: atWar });
    const troops = [0.2, -0.2].map((north) => kit.stand("Aland", 0, 0, { north }));
    kit.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [kit.id(0, 1)] });
    // A garrison that cannot move or be driven off stands in a corner of it, told to stand to the last.
    const garrison = defended ? kit.stand("Borduria", 0, 1, { east: 0.4, north: 0.4, kind: "garrison" }) : null;
    if (garrison) kit.order({ owner: "Borduria", kind: "hold", units: [garrison.id], stand: true });
    const run = kit.begin();
    let day = -1;
    for (let at = 0; at < 20 && day < 0; at += 1) {
      run.step();
      if (run.holders.holder(kit.region(0, 1)) === "Aland") day = at;
    }
    return { run, day, kit };
  };
  const empty = finished(false);
  assert.ok(empty.day >= 0, "with nobody in it, it is handed over");
  assert.deepEqual(empty.run.flips.map((flip) => [flip.kind, flip.from, flip.to, flip.how]), [["control", "Borduria", "Aland", "taken"]]);
  assert.equal(empty.run.ground.has(empty.kit.region(0, 1)), false, "and its bands are let go: all of it is Aland's in the records");
  const held = finished(true);
  if (held.day < 0) {
    // While the garrison stands, the region is not handed over however much of it is taken.
    assert.ok(share(held.run, held.kit.region(0, 1), "Aland") < 1);
    assert.equal(held.run.holders.holder(held.kit.region(0, 1)), "Borduria");
  } else assert.ok(held.run.troops.every((troop) => troop.owner !== "Borduria" || troop.gone || troop.out), "it fell only once the garrison was beaten");
  assert.ok(FINISH_SHARE < 1);
});

test("ground is taken back by covering it again, and forgotten once the enemy is driven off it", () => {
  const kit = worldOf({ layout: ["ABB"], legend, step: 2, wars: atWar });
  const raider = kit.stand("Aland", 0, 0, { east: 0.45, mode: "conquer" });
  kit.order({ owner: "Aland", kind: "move", units: [raider.id], to: kit.place(0, 1, -0.2) });
  const home = kit.stand("Borduria", 0, 2);
  const region = kit.region(0, 1);
  const run = kit.begin({
    onDay: (current, day) => {
      if (day !== 8) return;
      // Aland's formation goes home, and Borduria's is sent to take its own region back.
      current.give({ owner: "Aland", kind: "withdraw", units: [raider.id], to: kit.place(0, 0) });
      current.give({ owner: "Borduria", kind: "take", units: [home.id], regions: [kit.id(0, 1)] });
    },
  });
  steps(run, 8);
  // (One formation alone paints a strip as broad as a column's: a little of a region thirty thousand square
  // kilometres large.)
  const lost = share(run, region, "Aland");
  assert.ok(lost > 0.015, `Aland holds some of it (${lost})`);
  let cleared = -1;
  for (let day = 8; day < 70 && cleared < 0; day += 1) {
    run.step();
    if (!run.ground.has(region)) cleared = day;
  }
  assert.ok(cleared > 8, "Borduria's troops covered it again and the region is whole");
  run.step();
  assert.equal(run.holders.holder(region), "Borduria");
  assert.equal(run.flips.length, 0, "it never changed hands in the records");
  assert.equal(share(run, region, "Borduria"), 1);
  assert.equal(run.orders.find((order) => order.owner === "Borduria" && order.kind === "take").state, "done");
});

test("supply comes over ground its side holds: taking the ground behind a spearhead cuts it off", () => {
  const kit = worldOf({ layout: ["ABB"], legend, step: 2, wars: atWar });
  const spear = kit.stand("Aland", 0, 0, { east: 0.45, mode: "conquer" });
  kit.order({ owner: "Aland", kind: "move", units: [spear.id], to: kit.place(0, 1, 0.3) });
  // Borduria's formation waits north of the way the spearhead will take, well clear of it.
  const cutter = kit.stand("Borduria", 0, 1, { east: -0.3, north: 0.42 });
  const run = kit.begin({
    onDay: (current, day) => {
      // Once it has gone by, the ground behind it is taken: across its way, from north to south.
      if (day !== 14) return;
      current.setMode("Borduria", [cutter.id], "conquer");
      current.give({ owner: "Borduria", kind: "move", units: [cutter.id], to: kit.place(0, 1, -0.3, -0.42) });
    },
  });
  steps(run, 14);
  const before = troopOf(run, spear);
  assert.ok(before.feed > 0.3, `while the ground behind it is its own it is supplied (${before.feed})`);
  assert.ok(before.lng > kit.place(0, 1, -0.1)[0], "it is well into the region");
  steps(run, 16);
  const after = troopOf(run, spear);
  assert.equal(run.ground.holderAt(...kit.place(0, 1, -0.3)), "Borduria", "the ground behind it has been taken back");
  assert.equal(after.feed, 0, "and nothing reaches it");
  assert.ok(after.stock < STOCK_DAYS[2], "it is living on what it carries");
});

test("troops sent to fight without taking ground are supplied close to their own ground, and not deep beyond it", () => {
  const kit = worldOf({ layout: ["ABB"], legend, step: 2, wars: atWar });
  const near = kit.stand("Aland", 0, 0, { east: 0.45 });
  kit.order({ owner: "Aland", kind: "move", units: [near.id], to: kit.place(0, 1, -0.4) });
  const deep = kit.stand("Aland", 0, 0, { east: 0.45, north: 0.2 });
  kit.order({ owner: "Aland", kind: "move", units: [deep.id], to: kit.place(0, 1, 0.3, 0.2) });
  const run = kit.begin();
  steps(run, 25);
  assert.ok(troopOf(run, near).feed > 0, "fourteen kilometres over the border it is still reached");
  assert.equal(troopOf(run, near).stock, STOCK_DAYS[2]);
  assert.equal(troopOf(run, deep).feed, 0, "a hundred kilometres in, on ground nobody has taken, it is not");
  assert.ok(troopOf(run, deep).stock < STOCK_DAYS[2] / 2);
  assert.deepEqual(run.result().forces.tree.regions, {}, "and neither took anything: they were only told to move");
});

test("a base in a country that gives leave is fed by its host; with no leave it is not", () => {
  const based = (access) => {
    const kit = worldOf({ layout: ["ANN"], legend, step: 2, access });
    const guest = kit.stand("Aland", 0, 2, { stock: 4 });
    const run = kit.begin();
    steps(run, 12);
    return troopOf(run, guest);
  };
  assert.equal(based((owner, host) => owner === "Aland" && host === "Neutralia").stock, STOCK_DAYS[2]);
  assert.equal(based(null).stock, 0);
});

test("a region cut off from its holder's country, with none of its troops in it, falls", () => {
  // Borduria's land in the west, and one region of it far off with Aland's ground all round it.
  const kit = worldOf({ layout: ["BBAAA", "BBABA", "BBAAA"], legend, wars: atWar });
  const pocket = kit.region(1, 3);
  const run = kit.begin();
  steps(run, MOP_UP_DAYS - 1);
  assert.equal(run.holders.holder(pocket), "Borduria");
  run.step();
  assert.equal(run.holders.holder(pocket), "Aland");
  assert.deepEqual(run.flips.map((flip) => [flip.regionId, flip.from, flip.to, flip.how]), [[kit.id(1, 3), "Borduria", "Aland", "fell"]]);
  // With a formation of its own standing in it, it does not fall: it is a pocket, and holds while its troops do.
  const held = worldOf({ layout: ["BBAAA", "BBABA", "BBAAA"], legend, wars: atWar });
  const garrison = held.stand("Borduria", 1, 3);
  const standing = held.begin();
  steps(standing, MOP_UP_DAYS + 3);
  assert.equal(standing.holders.holder(held.region(1, 3)), "Borduria");
  assert.equal(troopOf(standing, garrison).feed, 0, "though nothing reaches its troops there");
  // The rest of Borduria, joined to itself, is in no danger of it.
  assert.equal(run.holders.holder(kit.region(0, 0)), "Borduria");
  assert.ok(TAKE_KM[2] > 0);
});

test("a war ends with the ground as the troops left it: settled, owned, and read back the same in the next turn", () => {
  // "make sure things are designed so there can be persistant dynamic borders meaning that a war can end or
  // territory can be taken without having full ownership of all the land in a region ... so the drawn territory is
  // ACTUALLY owned by that country and not just a visual thing" (the owner, 2026-11-16).
  const kit = worldOf({ layout: ["AB"], legend, step: 2, wars: atWar });
  const id = kit.id(0, 1);
  const region = kit.region(0, 1);
  const run = kit.begin();
  // Aland has taken the western three fifths of Borduria's region.
  for (const north of [-0.4, -0.2, 0, 0.2, 0.4]) run.ground.claim("Aland", kit.place(0, 1, -0.45, north), kit.place(0, 1, 0.05, north), 30, [region]);
  const west = kit.place(0, 1, -0.3, 0);
  const east = kit.place(0, 1, 0.4, 0);
  assert.equal(run.ground.holderAt(...west), "Aland");
  assert.equal(run.ground.holderAt(...east), "Borduria");
  // Peace, and an evening: nothing is given back.
  run.setWars([]);
  run.step();
  assert.equal(run.ground.holderAt(...west), "Aland", "what Aland's troops took is Aland's");
  assert.equal(run.ground.holderAt(...east), "Borduria", "and what they did not, Borduria's");
  // Settled: the records follow the most of it, and its leaves are kept as they are: Aland's are the region's own in the
  // records now, Borduria's are Borduria's.
  assert.equal(run.holders.holder(region), "Aland", "the region is Aland's in the records: it holds the most of it");
  const forces = run.result().forces;
  assert.deepEqual([...new Set(readCells(forces.tree.regions[id], forces.tree.names).names)], ["Borduria"], "kept as the leaves it holds");
  assert.equal(forces.bases[id], "Aland");
  assert.ok(forces.shares[id].Aland > 0.5 && forces.shares[id].Borduria > 0.2, JSON.stringify(forces.shares[id]));
  // Another evening changes nothing: settled ground stays as it is.
  run.step();
  assert.deepEqual(run.result().forces.tree.regions[id], forces.tree.regions[id]);
  // The next turn, the world's records as this one left them: the same border.
  const next = worldOf({ layout: ["AB"], legend, step: 2, control: { [id]: "Aland" } });
  next.forces = forces;
  const later = next.begin();
  for (let day = 0; day < 3; day += 1) later.step();
  assert.equal(later.ground.holderAt(...east), "Borduria");
  assert.equal(later.ground.holderAt(...west), "Aland");
  assert.equal(later.holders.holder(region), "Aland");
  // And a region handed over whole in the records since (a treaty giving it all back to Borduria): all of it is
  // Borduria's, and its parts are let go.
  const given = worldOf({ layout: ["AB"], legend, step: 2 });
  given.forces = forces;
  const back = given.begin();
  assert.equal(back.ground.holderAt(...west), "Borduria");
  assert.equal(back.ground.has(region), false);
});

// "regions with dual ownership ... told whole number percentages like Ohio 64% United states 36% Canada and then the
// placement of things and everything" (the owner, 2026-11-16): of a region held in parts the engine marks a few
// places deep inside each holder's ground, where a thing put in that part stands (runtime/dividedRegions.js).
test("a region held in parts has places marked deep inside each holder's ground", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 2, wars: atWar });
  const id = kit.id(0, 1);
  const region = kit.region(0, 1);
  const run = kit.begin();
  for (const north of [-0.4, -0.2, 0, 0.2, 0.4]) run.ground.claim("Aland", kit.place(0, 1, -0.45, north), kit.place(0, 1, 0.05, north), 30, [region]);
  const spots = run.ground.spots();
  assert.deepEqual(Object.keys(spots[id]).sort(), ["Aland", "Borduria"]);
  for (const [holder, points] of Object.entries(spots[id])) {
    assert.ok(points.length >= 2 && points.length <= SPOTS_MOST, `${holder}: ${points.length}`);
    for (const point of points) assert.equal(run.ground.holderAt(point[0], point[1], region), holder, `${holder} ${point}`);
    assert.equal(new Set(points.map((point) => point.join())).size, points.length, "spread, never twice the same place");
  }
  // The deepest first: Aland's first is further from Borduria's ground than its others.
  const fromBorder = (point) => Math.abs(point[0] - kit.place(0, 1, 0.05, 0)[0]);
  assert.ok(spots[id].Aland.slice(1).every((point) => fromBorder(spots[id].Aland[0]) >= fromBorder(point) - 0.25), JSON.stringify(spots[id].Aland));
  // Written with the forces; a region one holder has all of has none.
  assert.deepEqual(run.result().forces.spots[id], spots[id]);
  assert.equal(spots[kit.id(0, 0)], undefined);
});

// The story hands one holder's part of a region to another (director.js, a `heldBy` line of the script): that part
// is the other's on the date, and the rest of the region stays as it was.
test("the story hands one holder's part of a region to another, and the rest stays as it was", () => {
  const settledKit = () => {
    const kit = worldOf({ layout: ["ABN"], legend, step: 2 });
    const run = kit.begin();
    for (const north of [-0.4, -0.2, 0, 0.2, 0.4]) run.ground.claim("Aland", kit.place(0, 1, -0.45, north), kit.place(0, 1, 0.05, north), 30, [kit.region(0, 1)]);
    run.step();
    return { kit, forces: run.result().forces };
  };
  const { kit, forces } = settledKit();
  const id = kit.id(0, 1);
  const region = kit.region(0, 1);
  const west = kit.place(0, 1, -0.3, 0);
  const east = kit.place(0, 1, 0.4, 0);
  assert.equal(forces.bases[id], "Aland", "settled at peace: the records follow the most of it");
  // Borduria's part (not the region's holder in the records) to Neutralia on the second day.
  const again = worldOf({ layout: ["ABN"], legend, step: 2, control: { [id]: "Aland" } });
  again.forces = forces;
  const run = again.begin({ script: [{ day: 2, regionId: id, land: "Neutralia", heldBy: "Borduria" }] });
  run.step();
  assert.equal(run.ground.holderAt(...east, region), "Borduria", "not before its date");
  run.step();
  run.step();
  assert.equal(run.ground.holderAt(...east, region), "Neutralia");
  assert.equal(run.ground.holderAt(...west, region), "Aland", "the rest of the region as it was");
  assert.equal(run.holders.holder(region), "Aland", "and the records with it");
  assert.equal(run.flips.length, 0);
  // Aland's part, which is the region's in the records, to Neutralia: the records follow, and Borduria keeps its part.
  const third = worldOf({ layout: ["ABN"], legend, step: 2, control: { [id]: "Aland" } });
  third.forces = forces;
  const other = third.begin({ script: [{ day: 1, regionId: id, land: "Neutralia", heldBy: "Aland" }] });
  other.step();
  other.step();
  assert.equal(other.holders.holder(region), "Neutralia");
  assert.equal(other.ground.holderAt(...west, region), "Neutralia");
  assert.equal(other.ground.holderAt(...east, region), "Borduria", "Borduria's part stays Borduria's");
  const shares = other.result().forces.shares[id];
  assert.ok(shares.Neutralia > 0.5 && shares.Borduria > 0.2, JSON.stringify(shares));
});

test("quiet ground: a band with nothing to take under it is not worked out, and what is said of a square is what the tree says", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 2 });
  const holders = holdersOf(kit.atlas, kit.input());
  const ground = createGround(kit.atlas, holders);
  const quiet = createGround(kit.atlas, holders);
  const region = kit.region(0, 1);
  const [lng, lat] = kit.place(0, 1);
  const box = [lng - 0.2, lat - 0.2, lng + 0.2, lat + 0.2];
  const held = (name) => ground.noneHeld(...box, (other) => other === name) === false;
  // (Before its region is first painted the tree is not cut there, and nothing is said of it: not known is not quiet.)
  assert.equal(ground.noneHeld(...box, () => false), false);
  ground.claim("Aland", [lng - 0.5, lat], [lng + 0.5, lat], 60, [region]);
  quiet.claim("Aland", [lng - 0.5, lat], [lng + 0.5, lat], 60, [region]);
  ground.tick();
  quiet.tick();
  ground.quietLook();
  assert.equal(held("Aland"), true);
  assert.equal(ground.noneHeld(...box, (other) => other === "Borduria"), true, "all of it is Aland's now");
  // The same band again takes nothing: it is answered by the squares, and the ground is as it was, leaf for leaf.
  const before = JSON.stringify(ground.write());
  const asked = ground.quietStats();
  ground.claim("Aland", [lng - 0.2, lat], [lng + 0.2, lat], 10, [region]);
  const after = ground.quietStats();
  assert.equal(after.quiet, asked.quiet + 1, "found quiet");
  assert.equal(after.now, asked.now, "and no leaf was given anybody");
  assert.equal(JSON.stringify(ground.write()), before);
  // A band of the other side's is worked out, the squares under it are read again, and they say what the tree says.
  ground.claim("Borduria", [lng, lat - 0.05], [lng, lat + 0.05], 10, [region]);
  quiet.claim("Borduria", [lng, lat - 0.05], [lng, lat + 0.05], 10, [region]);
  assert.equal(ground.holderAt(lng, lat), "Borduria");
  ground.quietLook();
  assert.equal(held("Borduria"), true);
  assert.equal(held("Aland"), true);
  assert.equal(JSON.stringify(ground.write()), JSON.stringify(quiet.write()), "the same ground with the band left out as without");
});

// "a 10 km brush, as the engine means it, paints out to 6.2 km on a factor-0.6 projection, 19.1 km on a 111 km/deg flat
// sheet at 60°N, and 3.4 km on a 20 km/deg sheet" (review, 2026-12-08): a band is as broad as every other distance the
// engine takes on its map, the map's own kilometres, not the globe's.
test("a band is painted in the map's own kilometres: on a scaled projection and on flat sheets as on the globe", async () => {
  const { buildAtlas } = await import("./atlas.js");
  const { squareMap } = await import("./testMap.js");
  for (const [label, measure] of [["globe", null], ["a projection's scale line, 0.6", { factor: 0.6 }], ["a flat sheet, 111 km a degree", { flat: true, scale: 111.32 }], ["a flat sheet, 20 km a degree", { flat: true, scale: 20 }]]) {
    const made = squareMap({ layout: ["AAA", "ABA", "AAA"], legend, step: 3, west: 20, north: 62 });
    const atlas = buildAtlas(made.regions, { map: measure });
    const ground = createGround(atlas, holdersOf(atlas, { controllerOf: (id) => made.owners.get(id) }));
    const region = atlas.indexOf.get(made.idAt(1, 1));
    const [lng, lat] = made.centreOf(1, 1);
    ground.claim("Aland", [lng, lat - 1], [lng, lat + 1], 10, [region]);
    let edge = 0;
    for (let d = 0; d < 3; d += 0.001) {
      if (ground.holderAt(lng + d, lat, region) !== "Aland") {
        edge = d;
        break;
      }
    }
    const km = kmBetween(lng, lat, lng + edge, lat, atlas.measure);
    assert.ok(Math.abs(km - 10) < 0.6, `${label}: a 10 km brush painted out to ${km.toFixed(2)} km`);
  }
});

// "Aland paints 13% of Borduria's region R. Between turns the story hands R whole to Cland ... The next run's
// createGround calls readTree, which ignores `bases` and puts Aland's leaves back" (review, 2026-12-08): the engine
// reads a world's ground through the same door as the map and the reports, and a region handed over whole is all its
// new holder's to every one of them.
test("a region handed over whole in the records since its ground was painted is all its new holder's, to the engine as to the map", async () => {
  const { savedGround } = await import("./tree/saved.js");
  const kit = worldOf({ layout: ["AB"], legend: { ...legend, C: "Cland" }, step: 2 });
  const region = kit.region(0, 1);
  const id = kit.id(0, 1);
  const [lng, lat] = kit.place(0, 1);
  const ground = createGround(kit.atlas, holdersOf(kit.atlas, kit.input()));
  ground.claim("Aland", [lng - 0.5, lat], [lng + 0.5, lat], 20, [region]);
  ground.tick();
  const kept = JSON.parse(JSON.stringify(ground.write()));
  assert.equal(kept.bases[id], "Borduria");
  // The story hands the region whole to Cland.
  const after = holdersOf(kit.atlas, kit.input({ controllerOf: (each) => (each === id ? "Cland" : each.startsWith("A") ? "Aland" : "Borduria") }));
  const map = savedGround(kit.atlas, after, kept);
  const engine = createGround(kit.atlas, after, { clock: kept.clock, tree: kept.tree, bases: kept.bases, daily: true });
  for (const asked of [map, engine]) {
    assert.equal(asked.holderAt(lng, lat), "Cland");
    assert.deepEqual([...asked.sharesOf(region).values()].map((entry) => [entry.owner, entry.share]), [["Cland", 1]]);
    assert.equal(asked.has(region), false);
  }
  assert.deepEqual(engine.regions(), map.regions());
  // Written again, nothing of Aland's painting is laid over the new holder.
  const again = engine.write();
  assert.equal(again.tree.regions[id], undefined);
  assert.equal(again.shares[id], undefined);
  assert.equal(savedGround(kit.atlas, after, again).holderAt(lng, lat), "Cland");
});

// "A room's leaves that a region border runs through are given only their own region's ground; the old holder keeps a
// sliver of the other region inside the closed room" (review, 2026-12-08).
test("a room closed round a border falls whole: of its leaves a border runs through, the ground across the border falls too", async () => {
  const { toLat, toLng } = await import("./tree/project.js");
  const { worldOf: coreWorldOf } = await import("./core/worlds.js");
  const { forcesCore } = await import("./core/forcesCoreReady.js");
  const kit = worldOf({ layout: ["BB"], legend, step: 1 });
  const holders = holdersOf(kit.atlas, kit.input());
  const [west, east] = [kit.region(0, 0), kit.region(0, 1)];
  const made = (may) => {
    const ground = createGround(kit.atlas, holders, { daily: true });
    // (Both regions cut as the war reaches them.)
    ground.claim("Aland", kit.place(0, 0), kit.place(0, 0), 0.001, [west, east]);
    const { tree } = ground.core();
    const flag = tree.field("flag").slice();
    const depth = tree.field("depth").slice();
    // A leaf the border between them runs through, with a place of it in each region.
    let leaf = -1;
    let places = null;
    for (const n of tree.leavesIn(...coreWorldOf(kit.atlas).regionBox(west))) {
      if (leaf >= 0 || !(flag[n] & 1) || !tree.regionsIn(n).includes(east)) continue;
      const v = forcesCore().cornersOfCode(tree.codeOf(n), depth[n]);
      const found = {};
      for (let i = 1; i < 20; i += 1) {
        for (let j = 1; i + j < 20; j += 1) {
          const place = [toLng(v[0] + (i / 20) * (v[2] - v[0]) + (j / 20) * (v[4] - v[0])), toLat(v[1] + (i / 20) * (v[3] - v[1]) + (j / 20) * (v[5] - v[1]))];
          found[kit.atlas.regionAt(...place)] ??= place;
        }
      }
      if (found[west] && found[east]) {
        leaf = n;
        places = found;
      }
    }
    assert.ok(leaf >= 0, "(a leaf the border runs through)");
    const own = ground.leafRegion(leaf);
    const fell = ground.fillRoom("Aland", [leaf], may(own), (name) => name === "Borduria");
    return { ground, fell, own: places[own], across: places[own === west ? east : west] };
  };
  const all = made(() => () => true);
  assert.deepEqual(all.fell.regions, [west, east]);
  assert.equal(all.ground.holderAt(...all.own), "Aland");
  assert.equal(all.ground.holderAt(...all.across), "Aland", "no sliver of the room left the old holder's across the border");
  // Only where he may take it.
  const some = made((own) => (region) => region === own);
  assert.equal(some.ground.holderAt(...some.own), "Aland");
  assert.equal(some.ground.holderAt(...some.across), "Borduria");
});

// "A 76-79 km² region with every place painted, or filled as a pocket, reports Borduria 100% ... That evening
// settleGround sees present.every(holder) and drops it all"; "With factor 0.6, a band over 18% of the region reads 50%
// ... On a flat sheet at 111 km/deg (lat 59-62), a region painted whole reads 29%" (review, 2026-12-08). A region's
// shares are what each holds of it against all of it, both as the tree measures them.
test("a region painted whole is its painter's whole, however small, and its shares are the tree's own measure on any map", async () => {
  const { buildAtlas, inRegion } = await import("./atlas.js");
  const { squareMap } = await import("./testMap.js");
  const own = (ground, region) => ground.sharesOf(region).get("aland")?.share ?? 0;
  for (const step of [0.1, 0.2, 0.5, 1]) {
    // Covered by a band far broader than it, and filled as a pocket from all its places.
    const kit = worldOf({ layout: ["BBB", "BBB", "BBB"], legend, step, west: 20.013, north: 50.37 });
    const holders = holdersOf(kit.atlas, kit.input());
    const region = kit.region(1, 1);
    const covered = createGround(kit.atlas, holders);
    covered.claim("Aland", kit.place(1, 1), kit.place(1, 1), step * 111 * 3, [region]);
    assert.equal(own(covered, region), 1, `a region ${step} degrees across, covered`);
    const filled = createGround(kit.atlas, holders);
    filled.fill("Aland", region, Array.from({ length: samplesOf(kit.atlas, region).length / 2 }, (_, at) => at), ["Borduria"]);
    assert.equal(own(filled, region), 1, `a region ${step} degrees across, filled`);
  }
  // Taken whole in a war's run, the evening keeps it so.
  const small = worldOf({ layout: ["BBB", "BBB", "BBB"], legend, step: 0.1, wars: atWar });
  const run = small.begin();
  run.ground.claim("Aland", small.place(1, 1), small.place(1, 1), 30, [small.region(1, 1)]);
  run.step();
  assert.deepEqual([...new Set(run.ground.namesOf(small.region(1, 1)))], ["Aland"]);
  // On a world projection's scale line and on flat sheets: painted whole is whole, and a band's share is the share of
  // the region's places under it.
  for (const measure of [null, { factor: 0.6 }, { flat: true, scale: 111.32 }, { flat: true, scale: 20 }]) {
    const made = squareMap({ layout: ["AAA", "ABA", "AAA"], legend, step: 3, west: 20, north: 62 });
    const atlas = buildAtlas(made.regions, { map: measure });
    const holders = holdersOf(atlas, { controllerOf: (id) => made.owners.get(id) });
    const region = atlas.indexOf.get(made.idAt(1, 1));
    const [lng, lat] = made.centreOf(1, 1);
    const whole = createGround(atlas, holders);
    whole.claim("Aland", [lng, lat], [lng, lat], 5000, [region]);
    assert.equal(own(whole, region), 1, JSON.stringify(measure));
    const band = createGround(atlas, holders);
    band.claim("Aland", [lng - 1.5, lat], [lng + 1.5, lat], 30, [region]);
    let under = 0;
    let all = 0;
    for (let x = 0.5; x < 60; x += 1) {
      for (let y = 0.5; y < 60; y += 1) {
        const [px, py] = [lng - 1.5 + (3 * x) / 60, lat - 1.5 + (3 * y) / 60];
        if (!inRegion(atlas, region, px, py)) continue;
        all += 1;
        if (band.holderAt(px, py, region) === "Aland") under += 1;
      }
    }
    assert.ok(Math.abs(own(band, region) - under / all) < 0.02, `${JSON.stringify(measure)}: shares ${own(band, region).toFixed(3)}, places ${(under / all).toFixed(3)}`);
  }
});

// (A world's ground kept without its shares is measured the engine's way too: each leaf's ground of the region, its own
// and its side across the border, against all of it on the tree's flat world, never against the atlas's area.)
test("ground kept without its shares is measured as the engine measures it", async () => {
  const { buildAtlas } = await import("./atlas.js");
  const { squareMap } = await import("./testMap.js");
  const { savedGround } = await import("./tree/saved.js");
  for (const measure of [null, { factor: 0.6 }, { flat: true, scale: 111.32 }]) {
    const made = squareMap({ layout: ["AAA", "ABA", "AAA"], legend, step: 0.2, west: 20, north: 62 });
    const atlas = buildAtlas(made.regions, { map: measure });
    const holders = holdersOf(atlas, { controllerOf: (id) => made.owners.get(id) });
    const region = atlas.indexOf.get(made.idAt(1, 1));
    const [lng, lat] = made.centreOf(1, 1);
    for (const km of [3, 200]) {
      const ground = createGround(atlas, holders);
      ground.claim("Aland", [lng - 0.1, lat], [lng + 0.1, lat], km, [region]);
      const { tree } = ground.write();
      const read = savedGround(atlas, holders, { tree }).shareOf(region, (name) => name === "Aland");
      const engine = ground.shareOf(region, (name) => name === "Aland");
      assert.ok(Math.abs(read - engine) < 1e-3, `${JSON.stringify(measure)} ${km} km: kept ${read}, engine ${engine}`);
      if (km === 200) assert.ok(read > 0.9999, `${JSON.stringify(measure)}: painted whole, kept ${read}`);
    }
  }
});
