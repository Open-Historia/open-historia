/*! Open Historia — the forces engine's troops and ground, as the map's features: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/Map/forcesFeatures.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { emptyForces, withFormations, withOrder } from "../../runtime/forces/state.js";
import { readFileSync } from "node:fs";
import { FORMATION_GLYPH, ORDER_COLOURS, advanceFeatures, armyFeatures, formationFeatures, groundFeatures, orderFeatures, skyFeatures, supplyFeatures } from "./forcesFeatures.js";
import { forcesGroundSettled, getForcesGround, resetForcesGroundForTest, setForcesGroundJobs, subscribeForcesGround } from "./forcesGround.js";
import { getForcesGroundIds, getGroundWantedIds, resetFrontGroundForTest, setForcesGroundIds, setGroundWantedIds, subscribeForcesGroundIds } from "./frontGround.js";
import { MAP_LAYER_ORDER } from "./mapLayerOrder.js";
import { groundAt, groundJobs } from "./forcesGroundJobs.js";
import { worldOf } from "../../runtime/forces/testKit.js";
import { createGround } from "../../runtime/forces/ground.js";
import { holdersOf } from "../../runtime/forces/parties.js";

const army = () => {
  const [forces, made] = withFormations(emptyForces(), [
    { owner: "Aland", kind: "infantry", lng: 10, lat: 50, strength: 100 },
    { owner: "Aland", kind: "armor", lng: 12, lat: 50, strength: 40, name: "1st Armoured", works: 1 },
    { owner: "Borduria", kind: "artillery", lng: 20, lat: 51, strength: 80, dry: 2 },
    { owner: "Borduria", kind: "garrison", lng: 21, lat: 51, strength: 80, state: "cut-off" },
  ]);
  return { forces, ids: made.map((formation) => formation.id) };
};

test("a counter a formation: in its country's colour, with its kind, its name, and what state it is in", () => {
  const { forces, ids } = army();
  const data = formationFeatures(forces, { colorOf: (owner) => (owner === "Aland" ? "rgb(1, 2, 3)" : "rgb(9, 9, 9)"), player: " aland " });
  assert.equal(data.features.length, 4);
  const [first, armour, guns, garrison] = data.features.map((feature) => feature.properties);
  assert.deepEqual(data.features[0].geometry, { type: "Point", coordinates: [10, 50] });
  assert.equal(first.id, ids[0]);
  assert.equal(first.rgb, "rgb(1, 2, 3)");
  assert.equal(first.mine, true);
  assert.equal(guns.mine, false);
  assert.deepEqual([first.glyph, armour.glyph, guns.glyph, garrison.glyph], ["I", "A", "G", "F"]);
  assert.equal(FORMATION_GLYPH.infantry, "I");
  assert.equal(armour.named, true);
  assert.equal(armour.label, "1st Armoured");
  assert.equal(first.named, false);
  assert.equal(armour.dug, true, "one that has dug in carries its rampart");
  assert.equal(first.dug, false);
  assert.equal(guns.dry, true, "with nothing left to eat");
  assert.equal(garrison.dry, true, "or cut off from its country");
  assert.equal(first.dry, false);
  assert.equal(formationFeatures(null).features.length, 0);
  assert.equal(formationFeatures(forces, { player: "" }).features.every((feature) => feature.properties.mine === false), true, "with nobody playing, none is the player's");
});

test("what the player has ordered is drawn from the middle of the formations under it to where it sends them", () => {
  const { forces, ids } = army();
  const [moved] = withOrder(forces, { owner: "Aland", kind: "move", units: ids.slice(0, 2), to: [15, 52] }, { date: "d0" });
  const [taking, order] = withOrder(moved, { owner: "Aland", kind: "take", units: [ids[1]], regions: ["r7"] }, { date: "d1" });
  const [all] = withOrder(taking, { owner: "Borduria", kind: "move", units: [ids[2]], to: [1, 1] }, { date: "d1" });
  const data = orderFeatures(all, { player: "Aland", placeOf: (id) => (id === "r7" ? [13, 49] : null) });
  const lines = data.features.filter((feature) => feature.geometry.type === "LineString");
  const marks = data.features.filter((feature) => feature.geometry.type === "Point");
  assert.equal(lines.length, 2, "its own two orders, and nothing of Borduria's");
  assert.equal(marks.length, 2, "a mark where each sends them");
  const move = lines.find((feature) => feature.properties.kind === "move");
  assert.deepEqual(move.geometry.coordinates, [[10, 50], [15, 52]], "from the one formation still under it");
  assert.equal(move.properties.colour, ORDER_COLOURS.move);
  const take = lines.find((feature) => feature.properties.kind === "take");
  assert.equal(take.properties.id, order.id);
  assert.deepEqual(take.geometry.coordinates, [[12, 50], [13, 49]], "to a place inside the region it names");
  assert.equal(take.properties.colour, ORDER_COLOURS.take);
  // An order to hold has nowhere to point, and one whose place the map does not know is not drawn.
  const [held] = withOrder(forces, { owner: "Aland", kind: "hold", units: ids.slice(0, 2) }, { date: "d0" });
  assert.equal(orderFeatures(held, { player: "Aland" }).features.length, 0);
  assert.equal(orderFeatures(taking, { player: "Aland", placeOf: () => null }).features.length, 2, "only the move, which names its own place");
  assert.equal(orderFeatures(all, { player: "" }).features.length, 0);
  // A body astride the date line has its middle on it, and its line goes the short way round.
  const [far, farIds] = withFormations(emptyForces(), [{ owner: "Aland", kind: "infantry", lng: 179, lat: 0, strength: 100 }, { owner: "Aland", kind: "infantry", lng: -179, lat: 0, strength: 100 }]);
  const [farOrder] = withOrder(far, { owner: "Aland", kind: "move", units: farIds.map((formation) => formation.id), to: [-178, 0] }, { date: "d0" });
  const [farLine] = orderFeatures(farOrder, { player: "Aland" }).features;
  assert.deepEqual(farLine.geometry.coordinates, [[180, 0], [182, 0]]);
  // Sent along a way drawn, the line goes by each place on it in turn, each the short way round from the last.
  const [routed] = withOrder(far, { owner: "Aland", kind: "move", units: farIds.map((formation) => formation.id), to: [-170, 5], via: [[-178, 2], [175, 4]] }, { date: "d0" });
  const [routeLine, routeEnd] = orderFeatures(routed, { player: "Aland" }).features;
  assert.deepEqual(routeLine.geometry.coordinates, [[180, 0], [182, 2], [175, 4], [190, 5]]);
  assert.deepEqual(routeEnd.geometry, { type: "Point", coordinates: [190, 5] }, "and its mark where it ends");
});

test("an advance is drawn an arrow a formation, from where each stands now by what is left of its own arrow, its head solid", () => {
  const [forces, made] = withFormations(emptyForces(), [
    { owner: "Aland", kind: "infantry", lng: 10, lat: 50, strength: 100 },
    { owner: "Aland", kind: "infantry", lng: 11, lat: 50, strength: 100 },
  ]);
  const [first, second] = made.map((formation) => formation.id);
  const arrows = { [first]: [[10, 50], [10.5, 50.5], [11, 50.5]], [second]: [[11, 50], [11.7, 50]] };
  const [ordered, order] = withOrder(forces, { owner: "Aland", kind: "move", units: [first, second], slots: { [first]: [11, 50.5], [second]: [11.7, 50] }, arrows }, { date: "d0" });
  // The first has got past its turn and stands beyond it.
  const moved = { ...ordered, formations: ordered.formations.map((formation) => (formation.id === first ? { ...formation, lng: 10.7, lat: 50.5 } : formation)), orders: ordered.orders.map((entry) => (entry.id === order.id ? { ...entry, passed: { [first]: 1 } } : entry)) };
  const data = orderFeatures(moved, { player: "Aland" });
  const ways = data.features.filter((feature) => !feature.properties.head);
  const heads = data.features.filter((feature) => feature.properties.head);
  assert.equal(ways.length, 2, "an arrow each, and no line from their middle");
  assert.equal(heads.length, 2);
  assert.equal(data.features.filter((feature) => feature.geometry.type === "Point").length, 0, "no mark: the heads say where each ends");
  assert.deepEqual(ways[0].geometry.coordinates, [[10.7, 50.5], [11, 50.5]], "what is left of it, from where it stands");
  assert.deepEqual(ways[1].geometry.coordinates, [[11, 50], [11.7, 50]]);
  assert.ok(ways.every((feature) => feature.properties.id === order.id && !feature.properties.drawn), "drawn as an order's line is");
  assert.ok(heads.every((feature) => feature.properties.drawn === true && feature.geometry.coordinates.length === 3));
  // The head points back from the end, either side of the arrow.
  const [left, tip, right] = heads[1].geometry.coordinates;
  assert.deepEqual(tip, [11.7, 50]);
  assert.ok(left[0] < tip[0] && right[0] < tip[0] && (left[1] - 50) * (right[1] - 50) < 0);
  // An advance being drawn: each one's arrow, whatever it is.
  const plan = { arrows: [{ unit: first, way: [[10, 50], [10.4, 50]] }, { unit: second, way: [[11, 50]] }] };
  assert.equal(advanceFeatures(plan).features.length, 2, "an arrow and its head; a way of one place is none");
  assert.equal(advanceFeatures(null).features.length, 0);
});

test("the ground taken is drawn part by part: filled only where the map has hidden its own fill, bordered and outlined always", () => {
  const ground = [
    { id: "r1", key: "r1|a", shapes: {
      fills: [{ land: "Aland", group: "", polygons: [[[[0, 0], [1, 0], [1, 1], [0, 0]]]] }, { land: "Borduria", group: "The Rising", polygons: [[[[2, 0], [3, 0], [3, 1], [2, 0]]]] }],
      borders: [[[0, 0], [1, 1]], [[5, 5]]],
      outlines: [{ group: "The Rising", lines: [[[2, 0], [3, 1]]] }],
    } },
    { id: "r2", key: "r2|a", shapes: { fills: [{ land: "Aland", group: "", polygons: [[[[4, 0], [5, 0], [5, 1], [4, 0]]]] }], borders: [[[4, 0], [5, 1]]], outlines: [{ group: "the rising", lines: [[[6, 0], [7, 1]]] }] } },
  ];
  const paint = { landColor: (name) => `land:${name}`, groupColor: (name) => `group:${name}` };
  const none = groundFeatures(ground, { ...paint, hidden: new Set() });
  assert.equal(none.fills.features.length, 0, "a region whose own fill still shows is not drawn over it");
  assert.equal(none.borders.features[0].geometry.coordinates.length, 2, "the borders are drawn all the same (a line of one point is none)");
  // A border told with the two countries either side of it is drawn with their pair, as the map's own borders are
  // (ownerKey, the names sorted and joined by U+001F; ownerList): the diplomatic map lights it by the pair.
  const owned = groundFeatures([{ id: "r3", shapes: { fills: [], borders: [[[0, 0], [1, 1]], [[1, 1], [2, 2]], [[3, 3], [4, 4]]], borderOwners: [["Borduria", "Aland"], ["Aland", "Borduria"], ["Aland", "Carpathia"]], outlines: [] } }], paint);
  assert.deepEqual(owned.borders.features.map((feature) => [feature.properties.ownerKey, feature.properties.ownerList, feature.geometry.coordinates.length]), [
    ["Aland\u001fBorduria", ["Aland", "Borduria"], 2],
    ["Aland\u001fCarpathia", ["Aland", "Carpathia"], 1],
  ]);
  const some = groundFeatures(ground, { ...paint, hidden: new Set(["r1"]) });
  assert.deepEqual(some.fills.features.map((feature) => feature.properties), [
    { region: "r1", color: "land:Aland", tint: "" },
    { region: "r1", color: "land:Borduria", tint: "group:The Rising" },
  ], "a group's ground keeps the land's colour and carries the group's tint");
  assert.equal(some.outlines.features.length, 1, "one outline a group, whichever regions it runs through");
  assert.deepEqual(some.outlines.features[0].properties, { group: "The Rising", color: "group:The Rising" });
  assert.equal(some.outlines.features[0].geometry.coordinates.length, 2);
  assert.equal(groundFeatures([]).fills.features.length, 0);
});

test("the player's ground with no supply line laid in full is shaded, a region each", () => {
  const data = supplyFeatures({ r1: 0.25, r2: 0, r3: 0.9 }, { holds: (id) => id !== "r3", polygonsOf: (id) => (id === "r2" ? null : [[[[0, 0], [1, 0], [1, 1], [0, 0]]]]) });
  assert.deepEqual(data.features.map((feature) => feature.properties), [{ region: "r1", level: 0.25 }], "its own, and only where the map has the shape");
  assert.equal(supplyFeatures(null).features.length, 0);
});

test("the regions drawn here are told to the political map beside the battlefields', and their shapes worked out once", async () => {
  resetFrontGroundForTest();
  resetForcesGroundForTest();
  const heard = [];
  const stop = subscribeForcesGroundIds((ids) => heard.push([...ids].sort()));
  assert.equal(setForcesGroundIds(["r1", "r2"]), true);
  assert.equal(setForcesGroundIds(["r2", "r1"]), false, "the same again tells nobody");
  setGroundWantedIds(["b1"]);
  assert.deepEqual([...getForcesGroundIds()].sort(), ["r1", "r2"]);
  assert.deepEqual([...getGroundWantedIds()], ["b1"], "a battlefield's regions are its own list");
  assert.deepEqual(heard, [["r1", "r2"]]);
  stop();
  resetFrontGroundForTest();
  assert.equal(getForcesGroundIds().size, 0);

  // (With no worker under node, the shapes are worked out here.)
  const kit = worldOf({ layout: ["AB"], legend: { A: "Aland", B: "Borduria" }, step: 2 });
  const id = kit.id(0, 1);
  const [lng, lat] = kit.place(0, 1);
  const landOf = (region) => kit.map.owners.get(region) ?? "";
  // (The ground as the engine paints it: tree/painted.js leaves, as the world keeps them.)
  const jobs = (bands) => {
    const ground = createGround(kit.atlas, holdersOf(kit.atlas, kit.input()));
    for (const [from, to] of bands) ground.claim("Aland", from, to, 10, [kit.region(0, 1)]);
    return groundJobs({ atlas: kit.atlas, ground: groundAt({ tree: ground.write().tree }), landOf });
  };
  const map = { key: "test", atlas: kit.atlas };
  const shown = [];
  const unsubscribe = subscribeForcesGround((regions) => shown.push(regions.map((region) => region.key)));
  const settled = async () => {
    for (let tries = 0; tries < 400 && !forcesGroundSettled(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  };
  setForcesGroundJobs(jobs([[[lng, lat], [lng + 0.3, lat]]]), Infinity, map);
  assert.equal(getForcesGround().length, 0, "nothing is drawn of a region until its shapes are in");
  await settled();
  assert.equal(getForcesGround().length, 1);
  assert.deepEqual(getForcesGround()[0].shapes.fills.map((fill) => fill.land).sort(), ["Aland", "Borduria"]);
  const first = getForcesGround()[0];
  assert.equal(first.day, Infinity, "drawn as the ground stands where no day of a run is asked for");
  setForcesGroundJobs(jobs([[[lng, lat], [lng + 0.3, lat]]]), Infinity, map);
  await settled();
  assert.equal(getForcesGround()[0], first, "the same ground is not worked out again");
  setForcesGroundJobs(jobs([[[lng, lat], [lng + 0.3, lat]], [[lng, lat], [lng, lat + 0.3]]]), 4, map);
  assert.equal(getForcesGround()[0], first, "it goes on being drawn as it was until its new shapes are in");
  await settled();
  assert.notEqual(getForcesGround()[0].key, first.key);
  assert.equal(getForcesGround()[0].day, 4, "the shapes carry the day of the run they were drawn as of");
  // A region the run takes ground in later is drawn here from the first, whole, with nothing taken in it yet.
  const later = groundJobs({ atlas: kit.atlas, ground: new Map(), landOf, also: new Set([id]) });
  assert.deepEqual(later.map((entry) => [entry.id, entry.job.painted.codes.length]), [[id, 0]]);
  assert.equal(groundJobs({ atlas: kit.atlas, ground: new Map(), landOf }).length, 0);
  setForcesGroundJobs([]);
  assert.equal(getForcesGround().length, 0, "a region with no ground taken in it any more is let go at once");
  assert.equal(shown.length, 3);
  unsubscribe();
  resetForcesGroundForTest();
});

test("the forces engine's layers have their place on the map", () => {
  const index = (id) => MAP_LAYER_ORDER.indexOf(id);
  const all = ["forces-ground-fill", "forces-ground-tint", "forces-supply-fill", "forces-border-shadow", "forces-border", "forces-outline-casing", "forces-outline", "forces-orders-casing", "forces-orders", "forces-orders-target", "forces-troops-lit", "forces-troops-dug", "forces-troops", "forces-troops-picked", "forces-troops-kind", "forces-troops-name"];
  for (const id of all) assert.ok(index(id) >= 0, `${id} is missing from the map's order`);
  // The ground with the fills, under the hairlines and the stripes of a dispute; its tint with the groups' tint.
  assert.ok(index("forces-ground-fill") > index("custom-regions-fill") && index("forces-ground-fill") < index("custom-regions-local-outline"));
  assert.ok(index("forces-ground-tint") > index("group-areas-tint") && index("forces-ground-tint") < index("polity-boundaries-shadow"));
  // Its border is the map's own border carried on: right over it, under the groups' outlines and every name.
  assert.ok(index("forces-border") > index("polity-boundaries") && index("forces-border") < index("group-areas-outline-casing"));
  assert.ok(index("forces-outline") > index("group-areas-outline") && index("forces-outline") < index("country-curved-labels"));
  assert.ok(index("forces-supply-fill") < index("polity-boundaries-shadow"));
  // The troops over the cities, under the unit counters; what is ordered of them under them; the ring over the counter.
  assert.ok(index("forces-troops") > index("cities-labels") && index("forces-troops") < index("units-fill"));
  assert.ok(index("forces-orders") < index("forces-troops"));
  assert.ok(index("forces-troops-lit") < index("forces-troops") && index("forces-troops-picked") > index("forces-troops"));
});

test("wings circling are drawn: an orbit round each area a country's wings flew over, its aircraft going round it, two countries apart", () => {
  const forces = { skies: [["Aland", 20, 50, 2, "strike"], ["Borduria", 20, 50, 6, "support"], ["Aland", 30, 50, 0, "support"]] };
  const at = (turn) => skyFeatures(forces, { colorOf: (owner) => (owner === "Aland" ? "rgb(1, 2, 3)" : "rgb(4, 5, 6)"), turn });
  const still = at(0);
  assert.equal(still.orbits.features.length, 2);
  assert.deepEqual(still.orbits.features.map((feature) => [feature.properties.owner, feature.properties.mission]), [["Aland", "strike"], ["Borduria", "support"]]);
  // As many aircraft as wings, four at most, each on its orbit.
  assert.deepEqual(still.planes.features.map((feature) => feature.properties.owner), ["Aland", "Aland", "Borduria", "Borduria", "Borduria", "Borduria"]);
  // The second country's orbit is the wider, and its aircraft go round the other way.
  const span = (feature) => Math.max(...feature.geometry.coordinates.map((point) => point[1])) - 50;
  assert.ok(span(still.orbits.features[1]) > span(still.orbits.features[0]));
  const later = at(0.25);
  assert.notDeepEqual(later.planes.features[0].geometry.coordinates, still.planes.features[0].geometry.coordinates);
  assert.deepEqual(skyFeatures({}).orbits.features, []);
});

test("those carried by sea or air wear a hull round their counter, under it", () => {
  const layers = readFileSync(new URL("./ForcesLayers.jsx", import.meta.url), "utf8");
  // (Among the counters' layers, which are drawn twice: those standing still in a run being played, and those moving.)
  assert.match(layers, /id=\{`forces-carriers\$\{suffix\}`\}[\s\S]*?filter=\{\["any", \["==", \["get", "state"\], "at-sea"\], \["==", \["get", "state"\], "flying"\]\]\}[\s\S]*?id=\{`forces-troops\$\{suffix\}`\}[\s\S]*?filter=\{\["!", \["has", "fleet"\]\]\}[\s\S]*?id=\{`forces-fleets\$\{suffix\}`\}[\s\S]*?filter=\{\["has", "fleet"\]\}/);
  assert.match(layers, /id="forces-sky-orbits"[\s\S]*?id="forces-sky-planes"/);
  assert.match(layers, /motionReduced\("troops"\)/);
});

test("the fleets, the water they command and the wings circling have their place on the map, still and moving", () => {
  const index = (id) => MAP_LAYER_ORDER.indexOf(id);
  for (const id of ["forces-sea", "forces-sea-edge", "forces-sky-orbits", "forces-sky-planes", "forces-carriers", "forces-fleets", "forces-carriers-moving", "forces-fleets-moving"]) {
    assert.ok(index(id) >= 0, `${id} is missing from the map's order`);
  }
  // The water under every name; the wings under the counters; each hull under its counter, a fleet's over the formations'.
  assert.ok(index("forces-sea-edge") > index("forces-sea") && index("forces-sea-edge") < index("country-curved-labels"));
  assert.ok(index("forces-sky-planes") > index("forces-sky-orbits") && index("forces-sky-planes") < index("forces-troops"));
  for (const suffix of ["", "-moving"]) {
    assert.ok(index(`forces-carriers${suffix}`) < index(`forces-troops${suffix}`));
    assert.ok(index(`forces-fleets${suffix}`) > index(`forces-troops${suffix}`) && index(`forces-fleets${suffix}`) < index(`forces-troops-mode${suffix}`));
  }
  assert.ok(index("forces-fleets") < index("forces-carriers-moving"), "the moving over all of those standing still");
});

test("a line to form up along astride the date line is drawn the short way round, point to point", () => {
  const [forces, made] = withFormations(emptyForces(), [{ owner: "Aland", kind: "infantry", lng: 178, lat: 60, strength: 100 }]);
  const [ordered] = withOrder(forces, { owner: "Aland", kind: "hold", units: [made[0].id], path: [[179, 60], [-179, 61], [-177, 62]] });
  const line = orderFeatures(ordered, { player: "Aland" }).features.find((feature) => feature.properties.drawn);
  const lngs = line.geometry.coordinates.map(([lng]) => lng);
  for (let at = 1; at < lngs.length; at += 1) assert.ok(Math.abs(lngs[at] - lngs[at - 1]) < 5, `no stretch round the world: ${lngs}`);
});

test("a pocket closing in across the date line from what is on the screen is still worked out", async () => {
  const { fillingFeatures } = await import("./forcesFilling.js");
  const closing = { box: [-179.5, 10, -178.5, 11], from: "Aland" };
  // (Only whether it is passed over is asked here: one worked out has its colour asked for.)
  let asked = 0;
  const colourOf = () => {
    asked += 1;
    return "red";
  };
  try { fillingFeatures([closing], 0, { seen: [170, 0, 175, 20], colourOf }); } catch { /* not a whole closing */ }
  assert.equal(asked, 0, "off the screen: passed over");
  try { fillingFeatures([closing], 0, { seen: [175, 0, 185, 20], colourOf }); } catch { /* not a whole closing */ }
  assert.equal(asked, 1, "the screen past 180 east has it on it: it is worked out");
});

test("an army in the field is a mark with its count from too far off for its counters: by its army, its order, or standing together", () => {
  const [forces, made] = withFormations(emptyForces(), [
    { owner: "Aland", kind: "infantry", lng: 20, lat: 50, strength: 100, army: "a1", state: "fighting" },
    { owner: "Aland", kind: "infantry", lng: 22, lat: 50, strength: 100, army: "a1" },
    { owner: "Aland", kind: "infantry", lng: 30, lat: 50, strength: 100, mode: "station" },
    { owner: "Aland", kind: "infantry", lng: 40, lat: 50, strength: 100 },
    { owner: "Aland", kind: "infantry", lng: 40.5, lat: 50, strength: 100 },
    { owner: "Aland", kind: "infantry", lng: 45, lat: 50, strength: 100 },
    { owner: "Borduria", kind: "armor", lng: 40.2, lat: 50, strength: 100 },
  ]);
  assert.equal(made.length, 7);
  const marks = armyFeatures(forces, { player: "Aland", colorOf: (owner) => (owner === "Aland" ? "red" : "blue") }).features;
  const told = marks.map((mark) => [mark.properties.owner, mark.properties.count, mark.properties.army, mark.properties.mine, mark.properties.fighting]).sort();
  assert.deepEqual(told, [
    ["Aland", 1, "", true, false],
    ["Aland", 2, "", true, false],
    ["Aland", 2, "a1", true, true],
    ["Borduria", 1, "", false, false],
  ], "the stationed one is a base, not an army in the field; those standing together are one; another country's never with them");
  const army = marks.find((mark) => mark.properties.army === "a1");
  assert.deepEqual(army.geometry.coordinates, [21, 50], "where its middle is");
  assert.equal(army.properties.label, "2");
  assert.equal(new Set(marks.map((mark) => mark.properties.key)).size, marks.length, "each known by its own key");
  const order = [...MAP_LAYER_ORDER];
  assert.ok(order.indexOf("forces-bases-count") < order.indexOf("forces-armies") && order.indexOf("forces-armies-count") < order.indexOf("forces-troops-lit"));
});
