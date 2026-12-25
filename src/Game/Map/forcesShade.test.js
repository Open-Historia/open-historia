/*! Open Historia — the war room's shading of the ground on the forces engine: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/Map/forcesShade.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { createGround } from "../../runtime/forces/ground.js";
import { holdersOf, relationsOf } from "../../runtime/forces/parties.js";
import { worldOf, armsOfEra } from "../../runtime/forces/testKit.js";
import { rehearsalShade, supplyShade } from "./forcesShade.js";
import { MAP_LAYER_ORDER } from "./mapLayerOrder.js";

const legend = { A: "Aland", B: "Borduria" };
const inside = (polygon, x, y) => {
  let odd = false;
  for (const ring of polygon) {
    for (let at = 0, before = ring.length - 1; at < ring.length; before = at, at += 1) {
      const [x1, y1] = ring[before];
      const [x2, y2] = ring[at];
      if ((y1 > y) === (y2 > y)) continue;
      if (x < x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)) odd = !odd;
    }
  }
  return odd;
};
const kindAt = (shade, x, y) => shade.features.filter((feature) => inside(feature.geometry.coordinates, x, y)).map((feature) => feature.properties.kind);

test("supply is shaded by area as the engine works it out: the player's ground cut off or stretched, and the enemy's cut off, with km²", () => {
  // Aland's easternmost region lies beyond Borduria's, and Borduria's beyond Aland's: each has one cut off.
  const kit = worldOf({ layout: ["AABAB"], legend, step: 2 });
  const landOf = (id) => kit.map.owners.get(id) ?? "";
  const holders = holdersOf(kit.atlas, { controllerOf: landOf, sovereignOf: landOf });
  const ground = createGround(kit.atlas, holders, {});
  const relations = relationsOf({ wars: [{ status: "active", sideA: ["Aland"], sideB: ["Borduria"] }] });
  const { shade, km2 } = supplyShade({ atlas: kit.atlas, holders, ground, relations, lines: { [kit.id(0, 1)]: 0.4 }, player: "Aland", seaOpen: () => false });
  const kinds = Object.fromEntries(shade.features.map((feature) => [feature.properties.region, feature.properties.kind]));
  assert.deepEqual(kinds, { [kit.id(0, 1)]: "stretched", [kit.id(0, 3)]: "cut", [kit.id(0, 4)]: "theirs-cut" });
  assert.equal(km2.cut, Math.round(kit.atlas.regions[kit.region(0, 3)].areaKm2));
  assert.ok(km2.stretched > 0 && km2["theirs-cut"] > 0);
  // At peace, nobody's ground is the enemy's.
  const calm = supplyShade({ atlas: kit.atlas, holders, ground, relations: relationsOf({ wars: [] }), player: "Aland" });
  assert.equal(calm.shade.features.some((feature) => feature.properties.kind === "theirs-cut"), false);
  assert.ok(MAP_LAYER_ORDER.includes("warroom-shade-fill"));
});

test("supply's shading reads the command of the sea as the engine does: ground overseas is cut off where the enemy's fleets command the water", () => {
  // Aland holds a region on Isla's shore, fed from home across the sea; Isla's fleets lie in the sea between.
  const kit = worldOf({ layout: ["AA~~~~IIII", "AA~~~~IIII", "AA~~~~IIII"], legend: { A: "Aland", I: "Isla" }, step: 1 });
  const overseas = kit.id(1, 6);
  const landOf = (id) => (id === overseas ? "Aland" : kit.map.owners.get(id) ?? "");
  const holders = holdersOf(kit.atlas, { controllerOf: landOf, sovereignOf: (id) => kit.map.owners.get(id) ?? "" });
  const ground = createGround(kit.atlas, holders, {});
  const relations = relationsOf({ wars: [{ status: "active", sideA: ["Aland"], sideB: ["Isla"] }] });
  const shadeOf = (fleets) => {
    const { shade } = supplyShade({ atlas: kit.atlas, holders, ground, relations, player: "Aland", fleets, unitTypes: armsOfEra(2).types });
    return Object.fromEntries(shade.features.map((feature) => [feature.properties.region, feature.properties.kind]))[overseas] ?? "";
  };
  const [lngA, latA] = kit.place(1, 3);
  const [lngB, latB] = kit.place(0, 4);
  const isla = [{ id: "f1", owner: "Isla", kind: "battleline", strength: 100, lng: lngA, lat: latA }, { id: "f2", owner: "Isla", kind: "battleline", strength: 100, lng: lngB, lat: latB }];
  assert.notEqual(shadeOf([]), "cut", "with the sea open it is fed from home");
  assert.equal(shadeOf(isla), "cut", "with Isla's fleets commanding the water it is cut off");
  assert.notEqual(shadeOf(isla.map((fleet) => ({ ...fleet, owner: "Aland" }))), "cut", "its own fleets keep the sea open");
});

test("a rehearsal shades the ground the player would gain green and lose red, by the engine's own ground, with its km²", () => {
  const kit = worldOf({ layout: ["AB"], legend, step: 2 });
  const landOf = (id) => kit.map.owners.get(id) ?? "";
  const holders = holdersOf(kit.atlas, { controllerOf: landOf, sovereignOf: landOf });
  const id = kit.id(0, 1);
  const [lng, lat] = kit.place(0, 1);
  const after = { clock: 3, claims: { [id]: [["Aland", lng - 0.5, lat, lng + 0.5, lat, 20, 3]] } };
  const { shade, km2 } = rehearsalShade({ atlas: kit.atlas, holders, before: {}, after, player: "Aland" });
  assert.deepEqual(kindAt(shade, lng, lat), ["gained"], "where Aland's troops would have taken it");
  assert.deepEqual(kindAt(shade, lng, lat + 0.8), [], "and not past it");
  assert.ok(km2.gained > 0 && !km2.lost);
  // The other side of the same: what Borduria would lose.
  const theirs = rehearsalShade({ atlas: kit.atlas, holders, before: {}, after, player: "Borduria" });
  assert.deepEqual(kindAt(theirs.shade, lng, lat), ["lost"]);
  assert.equal(theirs.km2.lost, km2.gained);
  // A region handed over whole is shaded whole, by its own outline.
  const whole = rehearsalShade({ atlas: kit.atlas, holders, flips: [{ regionId: id, to: "Aland" }], player: "Aland" });
  assert.equal(whole.shade.features.length, 1);
  assert.deepEqual(kindAt(whole.shade, lng + 0.9, lat + 0.9), ["gained"]);
  assert.ok(Math.abs(whole.km2.gained - kit.atlas.regions[kit.region(0, 1)].areaKm2) <= 1);
  // Nothing changes: nothing is shaded.
  assert.equal(rehearsalShade({ atlas: kit.atlas, holders, player: "Aland" }).shade.features.length, 0);
  // On the map, with the room's other shading, under the borders.
  assert.ok(MAP_LAYER_ORDER.indexOf("warroom-shade-fill") < MAP_LAYER_ORDER.indexOf("polity-boundaries"));
});
