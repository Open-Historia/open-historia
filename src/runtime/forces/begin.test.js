// Run: node --test src/runtime/forces/begin.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { encodeTroops } from "../fronts/codec.js";
import { projectorOf } from "../fronts/frame.js";
import { beginForces, forcesFromBattlefields, raiseStandingArmies } from "./begin.js";
import { standingSizeOf } from "./muster.js";
import { emptyForces, normalizeForces, renameInForces } from "./state.js";
import { worldOf } from "./testKit.js";

const legend = { A: "Aland", B: "Borduria", C: "Cisland" };

// A battlefield record of the old engine laid over the test map, with troops stood at places of the map.
const battlefieldOf = (kit, sides, troops) => {
  const frame = { lng0: 19.5, lat0: 50.5, cell: 0.05, cols: 80, rows: 60, km: 4 };
  const place = projectorOf(frame);
  return {
    v: 1,
    name: "Aland - Borduria front",
    status: "active",
    sides,
    frame,
    troops: [0, 1].map((side) => encodeTroops(troops.filter((troop) => troop.side === side).map((troop) => {
      const [x, y] = place.toCell(troop.at[0], troop.at[1]);
      return { x, y, strength: troop.strength ?? 100, kind: troop.kind ?? "infantry", owner: troop.owner ?? 0, named: troop.named === true, dig: troop.dig ?? 0, state: "holding" };
    }))),
  };
};

test("a new game's countries are each given the army they keep in peace, at home", () => {
  const kit = worldOf({ layout: ["AAB", "AAB"], legend });
  const holderOf = (region) => kit.map.owners.get(kit.atlas.regions[region].id);
  const forces = raiseStandingArmies(emptyForces(), { atlas: kit.atlas, holderOf, weightOf: (name) => (name === "Aland" ? 8 : 2), era: 2 });
  const of = (name) => forces.formations.filter((formation) => formation.owner === name);
  assert.equal(of("Aland").length, standingSizeOf(8));
  assert.equal(of("Borduria").length, standingSizeOf(2));
  assert.ok(forces.formations.every((formation) => holderOf(kit.atlas.regionAt(formation.lng, formation.lat)) === formation.owner));
  assert.ok(forces.formations.every((formation) => formation.strength === 100 && formation.stock === 10));
  // Asked again, nobody who has an army is given another.
  assert.equal(raiseStandingArmies(forces, { atlas: kit.atlas, holderOf, weightOf: () => 8, era: 2 }).formations.length, forces.formations.length);
});

test("an old save's battlefield troops become formations where they stood, with the world's own land units", () => {
  const kit = worldOf({ layout: ["AAB", "AAB"], legend });
  const record = battlefieldOf(kit, [["Aland", "Cisland"], ["Borduria"]], [
    { side: 0, owner: 0, at: kit.place(0, 1, 0.2), strength: 80, kind: "armor", dig: 1 },
    { side: 0, owner: 1, at: kit.place(1, 1, 0.2), strength: 55 },
    { side: 1, owner: 0, at: kit.place(0, 2, -0.2), strength: 100 },
    // A named troop is one of the world's own units standing there: it comes once, from the units.
    { side: 1, owner: 0, at: kit.place(1, 2), strength: 100, named: true },
    // One that stood in the sea of this map, far from any land, is left out.
    { side: 1, owner: 0, at: [23.2, 50.6], strength: 100 },
  ]);
  const units = [
    { id: "unit-1", name: "Borduria Field Army", type: "infantry", ownerCode: "Borduria", strength: 90, lng: kit.place(1, 2)[0], lat: kit.place(1, 2)[1], committedTo: record.name },
    { id: "fleet-1", name: "Borduria Home Fleet", type: "naval", ownerCode: "Borduria", strength: 50, lng: 22, lat: 50 },
  ];
  const [forces, carried] = forcesFromBattlefields(emptyForces(), { atlas: kit.atlas, battlefields: [record], units, era: 2 });
  assert.deepEqual(carried, { taken: 4, left: 1 });
  const by = (owner) => forces.formations.filter((formation) => formation.owner === owner);
  assert.equal(by("Aland").length, 1);
  assert.equal(by("Aland")[0].kind, "armor");
  assert.ok(Math.abs(by("Aland")[0].strength - 80) < 1.6, "to the old record's own fineness");
  assert.equal(by("Aland")[0].works, 2, "dug in then, dug in now");
  assert.ok(Math.abs(by("Aland")[0].lng - kit.place(0, 1, 0.2)[0]) < 0.01);
  assert.equal(by("Cisland").length, 1, "each member of a side keeps its own troops");
  assert.equal(by("Borduria").length, 2);
  assert.ok(by("Borduria").some((formation) => formation.name === "Borduria Field Army" && formation.strength === 90));
  assert.ok(forces.formations.every((formation) => kit.atlas.regionAt(formation.lng, formation.lat) >= 0));
});

test("a world comes to the engine once: an old save is carried over, and whoever had no troops is given an army", () => {
  const kit = worldOf({ layout: ["AAB", "AAB"], legend });
  const record = battlefieldOf(kit, [["Aland"], ["Borduria"]], [{ side: 0, at: kit.place(0, 1), strength: 70 }]);
  const holderOf = (region) => kit.map.owners.get(kit.atlas.regions[region].id);
  const began = beginForces({ world: { battlefields: [record], units: [] }, atlas: kit.atlas, holderOf, weightOf: () => 2, era: 2 });
  assert.equal(began.carried.taken, 1);
  assert.equal(began.raised, standingSizeOf(2), "Borduria, which had nobody on the battlefield, has its peacetime army");
  assert.equal(began.forces.formations.filter((formation) => formation.owner === "Aland").length, 1, "Aland keeps what it had there, and is not given a second army");
  // A world that already has forces is left as it is.
  const again = beginForces({ world: { forces: began.forces, battlefields: [record] }, atlas: kit.atlas, holderOf, weightOf: () => 2, era: 2 });
  assert.deepEqual(again.forces, began.forces);
  assert.equal(again.carried.taken, 0);
  assert.equal(again.raised, 0);
});

test("nobody is given a peacetime army twice: one that is destroyed, or stood down, is not there again the next turn", () => {
  const kit = worldOf({ layout: ["AAB", "AAB"], legend });
  const holderOf = (region) => kit.map.owners.get(kit.atlas.regions[region].id);
  const began = beginForces({ world: {}, atlas: kit.atlas, holderOf, weightOf: () => 2, era: 2 });
  assert.deepEqual([...began.forces.mustered].sort(), ["Aland", "Borduria"]);
  assert.equal(began.raised, 2 * standingSizeOf(2));
  // Borduria's army is destroyed to the last formation.
  const beaten = normalizeForces({ ...began.forces, formations: began.forces.formations.filter((formation) => formation.owner !== "Borduria") });
  assert.deepEqual([...beaten.mustered].sort(), ["Aland", "Borduria"], "who was given an army is kept with the forces");
  const next = beginForces({ world: { forces: beaten }, atlas: kit.atlas, holderOf, weightOf: () => 2, era: 2 });
  assert.equal(next.raised, 0);
  assert.equal(next.forces.formations.some((formation) => formation.owner === "Borduria"), false, "it has no army, and is given none for nothing");
  // A country that comes to hold ground for the first time is given its own.
  const risen = beginForces({ world: { forces: beaten }, atlas: kit.atlas, holderOf: (region) => (region === kit.region(0, 2) ? "Cisland" : holderOf(region)), weightOf: () => 2, era: 2 });
  assert.equal(risen.raised, standingSizeOf(2));
  assert.ok(risen.forces.formations.some((formation) => formation.owner === "Cisland"));
  assert.ok(risen.forces.mustered.includes("Cisland"));
  // A save from before this was kept: whoever has formations has its army, and is written down as having it.
  const old = normalizeForces({ ...began.forces, mustered: undefined });
  assert.deepEqual(old.mustered, []);
  const read = beginForces({ world: { forces: old }, atlas: kit.atlas, holderOf, weightOf: () => 2, era: 2 });
  assert.equal(read.raised, 0);
  assert.deepEqual([...read.forces.mustered].sort(), ["Aland", "Borduria"]);
  // And a country renamed keeps its place in the list.
  assert.deepEqual([...renameInForces(began.forces, "Borduria", "Syldavia").mustered].sort(), ["Aland", "Syldavia"]);
});
