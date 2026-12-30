// Run: node --test src/runtime/forces/sea.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { armsOfEra } from "./testKit.js";
import { kmBetween } from "./globe.js";
import { harboursOf, openWater, seaWay } from "./sealanes.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria", I: "Isla", N: "Neutralia" };

test("harbours are on the coasts, a lane is open water, and the way by sea goes round the land between", () => {
  // Aland in the west, Isla in the east, and a neck of Borduria's between them reaching down from the land to the north.
  const world = worldOf({ layout: ["NNNNN", "A~B~I", "A~B~I", "A~~~I"], legend, step: 1 });
  const sea = harboursOf(world.atlas);
  assert.ok(sea.byRegion.has(world.region(1, 0)));
  assert.ok(sea.byRegion.has(world.region(3, 4)));
  // Straight across the top the neck is in the way; along the bottom it is open. (Asked from a little off each coast:
  // a place on the shore itself is on no water.)
  assert.equal(openWater(world.atlas, world.place(1, 0, 0.6), world.place(1, 4, -0.6)), false);
  assert.equal(openWater(world.atlas, world.place(3, 0, 0.6), world.place(3, 4, -0.6)), true);
  assert.equal(openWater(world.atlas, world.place(3, 0, 0.5), world.place(3, 4, -0.5)), false, "from the shore itself");
  const way = seaWay(world.atlas, world.region(1, 0), world.region(1, 4));
  assert.ok(way);
  assert.ok(way.points.length >= 4, "it does not go straight through the neck");
  // It goes from the quay out to the place off it, sails, and comes in to the quay: every leg at sea is open water.
  const quays = sea.nodes.filter((node) => node.region >= 0);
  assert.ok(quays.some((node) => node.lng === way.points[0][0] && node.lat === way.points[0][1] && node.off[0] === way.points[1][0] && node.off[1] === way.points[1][1]));
  for (let leg = 1; leg + 2 < way.points.length; leg += 1) assert.ok(openWater(world.atlas, way.points[leg], way.points[leg + 1]), `leg ${leg}`);
  assert.ok(way.km > kmBetween(...world.place(1, 0, 0.5), ...world.place(1, 4, -0.5)));
  // The same voyage asked again is the same, and is kept.
  assert.equal(seaWay(world.atlas, world.region(1, 0), world.region(1, 4)), way);
});

test("water with no way out of it leads nowhere", () => {
  // A lake in the middle of Aland, and the sea outside.
  const world = worldOf({ layout: ["AAAAA~I", "A~~~A~I", "AAAAA~I"], legend, step: 1 });
  const way = seaWay(world.atlas, world.region(1, 0), world.region(1, 6));
  // The western region has coast on the lake and on the outer sea (the map's edge): by the outer sea there is a way.
  assert.ok(way === null || way.km > 0);
  // From a region whose only water is the lake there is none: its lake harbour is shut in.
  const inland = worldOf({ layout: ["NNNNNNN", "NAAAAAN", "NA~~~AN", "NAAAAAN", "NNNNN~I"], legend, step: 1 });
  assert.equal(seaWay(inland.atlas, inland.region(1, 2), inland.region(4, 6)), null);
});

test("with no way overland, troops march to a harbour, sail, and come ashore: an invasion across the sea", () => {
  // Aland and the island it is at war with, 200 km of sea between them. (Three formations: nothing brings them
  // supply once they are ashore, and the ground they take is the ground they walk before what they carry runs out.)
  const world = worldOf({ layout: ["AA~~~I", "AA~~~I"], legend, step: 1, wars: [war("Aland", "Isla")] });
  const troops = [world.stand("Aland", 0, 0), world.stand("Aland", 1, 0), world.stand("Aland", 0, 1)];
  const order = world.order({ owner: "Aland", kind: "take", units: troops.map((troop) => troop.id), regions: [world.id(0, 5)] });
  const run = world.begin();
  let sailed = -1;
  let landed = -1;
  let taken = -1;
  for (let day = 0; day < 60 && taken < 0; day += 1) {
    run.step();
    if (sailed < 0 && run.troops.some((troop) => troop.region < 0)) sailed = day;
    if (landed < 0 && run.log.some((entry) => entry.k === "landed")) landed = day;
    if (run.holders.holder(world.region(0, 5)) === "Aland") taken = day;
  }
  assert.ok(sailed >= 0, "they put to sea");
  assert.ok(landed > sailed, "and came ashore");
  assert.ok(taken >= landed, "and took the region they were sent to take");
  assert.ok(run.log.some((entry) => entry.k === "embarked"));
  assert.deepEqual(run.log.find((entry) => entry.k === "landed").on, "Isla");
  const result = run.result();
  assert.equal(result.forces.orders.find((entry) => entry.id === order.id).state === "stopped", false);
  // The sea is some 210 km wide: at 400 km a day it is a day or two's crossing, not a week's.
  assert.ok(landed - sailed <= Math.ceil(400 / armsOfEra(2).shipping.km) + 1, `${landed - sailed} days at sea`);
});

test("troops at sea are kept as such between turns and sail on; with nowhere to go they make for home", () => {
  const world = worldOf({ layout: ["AA~~~~~~~~~~I", "AA~~~~~~~~~~I"], legend, step: 1, era: 1 });
  const troop = world.stand("Aland", 0, 1);
  world.order({ owner: "Aland", kind: "move", units: [troop.id], to: world.place(0, 12), trespass: true });
  // Under sail it is a few days' crossing: stop the turn half way.
  const first = world.run(4);
  const afloat = first.at(troop.id);
  assert.equal(afloat.state, "at-sea");
  assert.equal(world.atlas.regionAt(afloat.lng, afloat.lat), -1);
  // The next turn begins from what was kept, and it lands where it was going.
  world.forces = first.forces;
  const second = world.run(12);
  const ashore = second.at(troop.id);
  assert.equal(world.atlas.regionAt(ashore.lng, ashore.lat), world.region(0, 12));
  assert.ok(second.incidents.some((entry) => entry.on === "Isla"), "it landed on a country that gave it no leave, and that is told");
  // Left at sea under no order at all, it makes for its own coast.
  world.forces = { ...first.forces, orders: [], formations: first.forces.formations.map((formation) => ({ ...formation, order: "" })) };
  const home = world.run(12).at(troop.id);
  assert.equal(world.map.owners.get(world.atlas.regions[world.atlas.regionAt(home.lng, home.lat)]?.id), "Aland");
});

test("a country that gives no leave is not landed on by troops that were not told to trespass", () => {
  const world = worldOf({ layout: ["A~~N"], legend, step: 1 });
  const troop = world.stand("Aland", 0, 0);
  const order = world.order({ owner: "Aland", kind: "move", units: [troop.id], to: world.place(0, 3) });
  const result = world.run(10);
  assert.equal(result.order(order.id).state, "stopped");
  assert.equal(world.atlas.regionAt(result.at(troop.id).lng, result.at(troop.id).lat), world.region(0, 0));
  assert.deepEqual(result.incidents, []);
});

test("a voyage lands where it was asked to land near, whoever asked for one between the same two regions before", () => {
  // Two coasts facing each other across a strait, the far one with a cape at either end: a landing on the western cape
  // and one on the eastern.
  const shape = (id, points) => ({ id, name: id, geometry: { type: "Polygon", coordinates: [[...points, points[0]]] } });
  const map = () => ({
    regions: [shape("A1", [[20, 48], [30, 48], [30, 49], [20, 49]]), shape("B1", [[20, 44], [30, 44], [30, 46], [28, 46], [28, 45], [22, 45], [22, 46], [20, 46]])],
    owners: new Map([["A1", "Aland"], ["B1", "Borduria"]]),
  });
  const atlasOf = () => worldOf({ map: map(), legend }).atlas;
  const [west, east] = [[21, 45.5], [29, 45.5]];
  const ask = (atlas, toward) => seaWay(atlas, atlas.indexOf.get("A1"), atlas.indexOf.get("B1"), { near: [25, 48.5], toward });
  const alone = ask(atlasOf(), east);
  const atlas = atlasOf();
  const first = ask(atlas, west);
  const after = ask(atlas, east);
  assert.ok(first && alone, "there are both ways");
  assert.ok(kmBetween(...alone.points.at(-1), ...east) < kmBetween(...first.points.at(-1), ...east), "the one asked to land in the east lands nearer it than the one asked to land in the west");
  assert.deepEqual(after.points, alone.points, "the one asked to land in the east lands there, as it would have with nobody asking before");
});

// The ways out of a harbour are worked out once and kept (sea.rs ways_out): what was asked before must not show in them.
test("every way by sea is the same whatever was asked before it, and by whom", () => {
  const layout = ["NNNNNNN", "A~B~~~I", "A~B~I~I", "A~~~I~~", "AA~BB~I"];
  const ways = (backwards) => {
    const world = worldOf({ layout, legend, step: 1 });
    const pairs = [];
    const regions = world.atlas.regions.length;
    for (let from = 0; from < regions; from += 1) for (let to = 0; to < regions; to += 1) if (from !== to) pairs.push([from, to]);
    if (backwards) pairs.reverse();
    const found = new Map(pairs.map(([from, to]) => [`${from}-${to}`, JSON.stringify(seaWay(world.atlas, from, to))]));
    return [...found].sort(([a], [b]) => (a < b ? -1 : 1));
  };
  const forward = ways(false);
  assert.ok(forward.filter(([, way]) => way !== "null").length > 40, "there are ways to compare");
  assert.deepEqual(ways(true), forward);
});

test("a cancelled crossing sails home round a neutral cape, even after reloading mid-voyage", () => {
  const world = worldOf({ layout: ["NNNNNNNN", "A~~B~~~I", "A~~B~~~I", "A~~B~~~I", "A~~~~~~I", "A~~~~~~I"], legend, step: 1 });
  const unit = world.stand("Aland", 1, 5, { mode: "defend" });
  const day = world.run(1);
  const sailing = day.at(unit.id);
  assert.equal(sailing.state, "at-sea");
  assert.ok(kmBetween(unit.lng, unit.lat, sailing.lng, sailing.lat, world.atlas.measure) > 0);
  world.forces = day.forces;
  const sailed = world.run(18);
  const home = sailed.at(unit.id);
  assert.equal(world.map.owners.get(world.atlas.regions[world.atlas.regionAt(home.lng, home.lat)]?.id), "Aland");
  assert.deepEqual(sailed.incidents, []);
});

test("returning divisions cannot cross land between a closed lake and the home coast", () => {
  const world = worldOf({ layout: ["~~~~~~~~~~~~", "~ANNNNNNNNN~",
    "~ANN~~~~NNN~", "~ANN~~~~NNN~", "~ANNNNNNNNN~", "~~~~~~~~~~~~"], legend, step: 1 });
  const unit = world.stand("Aland", 2, 5, { mode: "defend" });
  const result = world.run(10);
  const stayed = result.at(unit.id);
  assert.equal(stayed.state, "at-sea");
  assert.equal(stayed.lng, unit.lng);
  assert.equal(stayed.lat, unit.lat);
  assert.deepEqual(result.incidents, []);
});
