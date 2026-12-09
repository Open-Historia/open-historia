// Run: node --test src/runtime/forces/invasion.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { LINE_GAP, TAKE_KM } from "./constants.js";
import { kmBetween } from "./globe.js";
import { worldOf } from "./testKit.js";

// "why is only one troop taking territory" (the owner, 2026-11-27): a hundred formations of the United States sent
// conquering across the Rio Grande into Mexico, at peace with it, and one thin strip of Mexico taken. Three things
// did it. Every way from the river bank into Nuevo León went up the river to the one short border Texas and Nuevo
// León share, or up to the middle of Texas and back (atlas.js findRoute, wayAcross); a way drawn on the map was gone
// along in single file; and the spiral that holds formations' places apart could put one sent over the border back
// on its own side of it.

// A map of three regions like Texas, Tamaulipas and Nuevo León: Aland's one large region to the north; Neutralia's
// eastern region along the whole of its southern border, a strip a degree deep there and broad to the south-east;
// and Neutralia's western region, which touches Aland only at its far west, a degree's width of border, and lies
// south of the eastern one's strip. Every border is drawn with the same points on both sides of it.
const ring = (corners, step = 0.25) => {
  const points = [];
  for (let at = 0; at + 1 < corners.length; at += 1) {
    const [x1, y1] = corners[at];
    const [x2, y2] = corners[at + 1];
    const count = Math.max(1, Math.round(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)) / step));
    for (let piece = 0; piece < count; piece += 1) points.push([x1 + ((x2 - x1) * piece) / count, y1 + ((y2 - y1) * piece) / count]);
  }
  points.push(corners[corners.length - 1]);
  return points;
};
const region = (id, name, corners) => ({ id, name, geometry: { type: "Polygon", coordinates: [ring(corners)] } });
const riverMap = () => ({
  regions: [
    region("north", "the north", [[14, 55], [30, 55], [30, 52], [15, 52], [14, 52], [14, 55]]),
    region("east", "the east", [[15, 52], [30, 52], [30, 42], [20, 42], [20, 51], [15, 51], [15, 52]]),
    region("west", "the west", [[14, 52], [15, 52], [15, 51], [20, 51], [20, 42], [14, 42], [14, 52]]),
  ],
  owners: new Map([["north", "Aland"], ["east", "Neutralia"], ["west", "Neutralia"]]),
});

test("a way across a border goes over it where it is near, not round by a short border far off", async () => {
  const { buildAtlas, findRoute } = await import("./atlas.js");
  const atlas = buildAtlas(riverMap().regions);
  const from = [19.5, 52.15];
  const to = [19, 50.5];
  const route = findRoute(atlas, { lng: from[0], lat: from[1] }, { lng: to[0], lat: to[1] });
  const straight = kmBetween(from[0], from[1], to[0], to[1], atlas.measure);
  assert.deepEqual([...new Set(route.regions)].map((at) => atlas.regions[at].id), ["north", "east", "west"], "over the strip of the east, straight into the west");
  assert.ok(route.km < 1.6 * straight, `a way of ${Math.round(route.km)} km for ${Math.round(straight)} km as the crow flies`);
});

test("a way that a neighbour's corner bars from going straight goes round the corner, not by the region's far middle", async () => {
  const { buildAtlas, findRoute } = await import("./atlas.js");
  // A broad region whose southern edge a neighbour pokes up into: its middle is four degrees north of that edge.
  const atlas = buildAtlas([
    region("broad", "the broad", [[20, 50], [24.5, 50], [24.5, 50.6], [25.5, 50.6], [25.5, 50], [30, 50], [30, 58], [20, 58], [20, 50]]),
    region("notch", "the notch", [[24.5, 50], [24.5, 50.6], [25.5, 50.6], [25.5, 50], [24.5, 50]]),
  ]);
  const from = [24, 50.3];
  const to = [26, 50.3];
  const broad = atlas.indexOf.get("broad");
  const route = findRoute(atlas, { lng: from[0], lat: from[1] }, { lng: to[0], lat: to[1] }, { enter: () => false });
  const straight = kmBetween(from[0], from[1], to[0], to[1], atlas.measure);
  assert.deepEqual([...new Set(route.regions)], [broad]);
  assert.ok(route.points.every(([lng, lat]) => atlas.regionAt(lng, lat) === broad), "every place on it in the broad region");
  assert.ok(route.km > straight && route.km < 2 * straight, `round the corner: ${Math.round(route.km)} km for ${Math.round(straight)} km straight`);
});

// Aland's formations, conquering, stood along its border with Neutralia, at peace with it.
const invaders = (kit, count) => Array.from({ length: count }, (_, at) => kit.stand("Aland", 0, 0, { lng: 16 + (7 * at) / (count - 1), lat: 52.12 + 0.12 * (at % 3), mode: "conquer" }));

test("a hundred formations sent conquering over a border, each to its own place, all cross, and each takes the ground it goes over", () => {
  for (const drawn of ["formation", "advance"]) {
    const kit = worldOf({ map: riverMap(), wars: [] });
    const troops = invaders(kit, 100);
    // Each its own place 120 km in: in the west where it stood north of the west, in the east beyond.
    const slots = Object.fromEntries(troops.map((troop) => [troop.id, [troop.lng, 51.0 - 0.1 * (troop.lat - 52.12) * 10]]));
    const arrows = drawn === "advance" ? Object.fromEntries(troops.map((troop) => [troop.id, [[troop.lng, troop.lat], slots[troop.id]]])) : null;
    kit.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), slots, ...(arrows ? { arrows } : {}) });
    const run = kit.begin();
    // How far each went, day by day.
    const went = new Map();
    for (let day = 0; day < 30; day += 1) {
      run.step();
      for (const troop of run.troops) went.set(troop.id, (went.get(troop.id) ?? 0) + (troop.moved ?? 0));
    }
    const result = run.result();
    const ended = troops.map((troop) => run.troops.find((other) => other.id === troop.id));
    const ratios = troops.map((troop) => went.get(troop.id) / kmBetween(troop.lng, troop.lat, slots[troop.id][0], slots[troop.id][1], run.atlas.measure)).sort((one, other) => one - other);
    assert.ok(ratios[ratios.length - 1] < 3 && ratios[50] < 1.35, `${drawn}: each went over the border to its place, none the long way round (the most went ${ratios[ratios.length - 1].toFixed(2)} times as far as its place was, half ${ratios[50].toFixed(2)})`);
    const across = ended.filter((troop) => troop.region >= 0 && run.holders.land(troop.region) === "Neutralia");
    assert.equal(across.length, 100, `${drawn}: every one crossed (${across.length})`);
    const onTaken = across.filter((troop) => run.ground.holderAt(troop.lng, troop.lat, troop.region) === "Aland");
    assert.equal(onTaken.length, 100, `${drawn}: every one stands on ground it took (${onTaken.length})`);
    assert.deepEqual(result.incursions.map((entry) => [entry.by, entry.on]), [["Aland", "Neutralia"]], "an incursion, and no war");
  }
});

// How broad the ground a country holds is along a parallel, in kilometres: from the westernmost place it holds to the
// easternmost.
const breadthHeld = (run, owner, lat, west, east) => {
  let first = null;
  let last = null;
  for (let lng = west; lng <= east; lng += 0.02) {
    if (run.ground.holderAt(lng, lat) !== owner) continue;
    if (first === null) first = lng;
    last = lng;
  }
  return first === null ? 0 : kmBetween(first, lat, last, lat, run.atlas.measure);
};

test("formations conquering sent along a way drawn go along it as the line they end in, and take ground the breadth of it", () => {
  const legend = { A: "Aland", N: "Neutralia" };
  const layout = ["AAAAAAAAAAAAAAAA", "AAAAAAAAAAAAAAAA", ...Array.from({ length: 6 }, () => "NNNNNNNNNNNNNNNN")];
  const kit = worldOf({ layout, legend, step: 0.3, wars: [] });
  // Twelve abreast across six squares of Aland, one way drawn down the middle.
  const troops = Array.from({ length: 12 }, (_, at) => kit.stand("Aland", 0, 5 + Math.floor(at / 2), { east: at % 2 ? 0.25 : -0.25, mode: "conquer" }));
  const order = kit.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), via: [kit.place(3, 8)], to: kit.place(6, 8) });
  const result = kit.run(30);
  const { run } = result;
  const front = (12 - 1) * LINE_GAP * TAKE_KM[2];
  // Across the way, between the place on it and its end, and at its end.
  for (const row of [4, 6]) {
    const [, lat] = kit.place(row, 8);
    const broad = breadthHeld(run, "Aland", lat, 20, 20 + 16 * 0.3);
    assert.ok(broad >= 0.75 * front, `at row ${row} the ground taken is ${Math.round(broad)} km broad, of a line ${Math.round(front)} km long`);
  }
  const lanes = result.order(order.id).lanes;
  assert.ok(lanes && Object.keys(lanes).length === 12, "each has its lane, kept with the order");
});

test("a formation sent over a border whose place is taken is given one on that side of it, never back on its own", () => {
  const legend = { A: "Aland", N: "Neutralia" };
  const kit = worldOf({ layout: ["AAAAAA", "AAAAAA", "NNNNNN", "NNNNNN"], legend, step: 0.5, wars: [] });
  // Twenty sent to stand at one place 6 km over the border: the spiral round it reaches back over the border.
  const [lng, border] = [kit.place(1, 3)[0], kit.place(1, 3)[1] - 0.25];
  const spot = [lng, border - 6 / 111];
  const troops = Array.from({ length: 20 }, (_, at) => kit.stand("Aland", 0, 1 + (at % 4), { north: 0.1 * Math.floor(at / 4) - 0.2, mode: "conquer" }));
  kit.order({ owner: "Aland", kind: "move", units: troops.map((troop) => troop.id), slots: Object.fromEntries(troops.map((troop) => [troop.id, spot])) });
  const run = kit.begin();
  // (Whose side of the border a place is on as the order was given: they conquer as they go, and the land they take
  // is theirs on the map after.)
  const lands = run.atlas.regions.map((_, region) => run.holders.land(region));
  const sideOf = (place) => lands[run.atlas.regionAt(place[0], place[1])];
  for (let day = 0; day < 20; day += 1) {
    run.step();
    for (const troop of run.troops) {
      if (!troop.apart) continue;
      assert.equal(sideOf(troop.apart.place), "Neutralia", `day ${day}: ${troop.id} was given a place on Aland's side (${troop.apart.place.map((value) => value.toFixed(3))})`);
    }
  }
  const ended = run.troops.filter((troop) => !troop.gone);
  assert.ok(ended.every((troop) => sideOf([troop.lng, troop.lat]) === "Neutralia"), "and there they all stand");
});
