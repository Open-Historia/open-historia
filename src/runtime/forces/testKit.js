/*! Open Historia — forces: a small world for the engine's own tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A world made of a few rows of letters (testMap.js), with formations stood on
// it and orders given them, for tests of the forces engine.
//
//   const world = worldOf({ layout: ["AAB"], legend: { A: "Aland", B: "Borduria" }, wars: [war("Aland", "Borduria")] });
//   const troop = world.stand("Aland", 0, 0);
//   world.order({ owner: "Aland", kind: "take", units: [troop.id], regions: [world.id(0, 2)] });
//   const result = world.run(30);
//
// Every country holds, and lawfully owns, the squares of its letter, until a
// test says otherwise (`control`, `sovereign`, `groups`).
//
// A test that needs regions of other shapes gives them as `map` in place of a
// layout: { regions: [{ id, name, geometry }], owners: Map of id => country },
// and stands its formations at places it names (`lng`, `lat`).

import { buildAtlas } from "./atlas.js";
import { createForcesRun } from "./run.js";
import { emptyForces, withArmy, withFleets, withFormation, withOrder, withWings } from "./state.js";
import { squareMap } from "./testMap.js";
import { carriedOverSet, withTypes } from "../unitTypeSets.js";
import { readCells } from "./tree/painted.js";

const withArms = (input, era) => {
  if (input.arms === false) return input;
  const year = Number(/^-?\d+/.exec(String(input.date ?? ""))?.[0]);
  const set = carriedOverSet(era, Number.isFinite(year) && String(input.date ?? "") ? year : null);
  return { ...input, unitTypes: withTypes(input.unitTypes, set.types), shipping: input.shipping ?? set.shipping };
};
export const armsOfEra = (era, year = null) => carriedOverSet(era, year);

// What a ring closed round, as a box of the map ([west, south, east, north] in degrees) given as two triangles: a fill's
// `within`, as the ground is told it (data, ground.js fill), and the same as a test of a place.
export const withinBox = (west, south, east, north) => {
  const tris = [
    [west, south, east, south, east, north],
    [west, south, east, north, west, north],
  ];
  const inside = (lng, lat) => lng >= west && lng <= east && lat >= south && lat <= north;
  inside.tris = tris;
  return inside;
};
export const war = (sideA, sideB, extra = {}) => ({ id: `war-${[sideA, sideB].flat().join("-")}`, status: "active", sideA: [sideA].flat(), sideB: [sideB].flat(), ...extra });

export const worldOf = ({ layout, legend, map: given = null, step = 0.5, west = 20, north = 52, gap = 0, wars = [], era = 2, seed = "test", cities = [], control = {}, sovereign = {}, groups = {}, groupOwners = {}, access = null, fortifications = [], terrainAreas = [], stock = 10, ...extra } = {}) => {
  const map = given ?? squareMap({ layout, legend, step, west, north, gap });
  const atlas = buildAtlas(map.regions);
  const world = { map, atlas, forces: emptyForces(), wars, fortifications };
  world.id = (row, col) => map.idAt(row, col);
  world.place = (row, col, east = 0, northward = 0) => {
    const [lng, lat] = map.centreOf(row, col);
    return [lng + east * step, lat + northward * step];
  };
  world.region = (row, col) => atlas.indexOf.get(map.idAt(row, col));
  // A formation of a country stood in a square (off its middle by shares of a square where said).
  world.stand = (owner, row, col, given = {}) => {
    const [lng, lat] = Number.isFinite(given.lng) && Number.isFinite(given.lat) ? [given.lng, given.lat] : world.place(row, col, given.east ?? 0, given.north ?? 0);
    const [forces, formation] = withFormation(world.forces, { owner, kind: "infantry", strength: 100, stock, lng, lat, ...given });
    world.forces = forces;
    return formation;
  };
  // A fleet of a country put at a square of sea (or a place it names), in port there unless it says otherwise.
  world.fleet = (owner, row, col, given = {}) => {
    const [lng, lat] = Number.isFinite(given.lng) && Number.isFinite(given.lat) ? [given.lng, given.lat] : world.place(row, col, given.east ?? 0, given.north ?? 0);
    const [forces, [fleet]] = withFleets(world.forces, [{ owner, kind: "battleline", strength: 100, lng, lat, port: [lng, lat], ...given }]);
    world.forces = forces;
    return fleet;
  };
  // A wing of a country at an airfield in a square (or a place it names): of its fighters unless it says its role or type.
  world.wing = (owner, row, col, given = {}) => {
    const base = Array.isArray(given.base) ? given.base : world.place(row, col, given.east ?? 0, given.north ?? 0);
    const [forces, [wing]] = withWings(world.forces, [{ owner, kind: "fighter", strength: 100, base, ...given }]);
    world.forces = forces;
    return wing;
  };
  world.order = (given) => {
    const [forces, order] = withOrder(world.forces, given, { date: "d0" });
    world.forces = forces;
    return order;
  };
  world.army = (given) => {
    const [forces, army] = withArmy(world.forces, given);
    world.forces = forces;
    return army;
  };
  // (The ships and aircraft of a test's world are those an old save of its era fought with, written into it as unit
  // types: runtime/unitTypeSets.js carriedOverSet. A test that says `arms: false` has none but its own.)
  world.input = (more = {}) => withArms({
    atlas,
    forces: world.forces,
    wars: world.wars,
    seed,
    era,
    cities,
    dateOf: (day) => `d${day}`,
    controllerOf: (id) => control[id] ?? map.owners.get(id) ?? "",
    sovereignOf: (id) => sovereign[id] ?? map.owners.get(id) ?? "",
    groupOf: (id) => groups[id] ?? "",
    isGroup: (name) => Object.values(groups).includes(name) || name in groupOwners,
    kinOf: (name) => groupOwners[name] ?? "",
    access,
    fortifications: world.fortifications,
    terrainAreas,
    ...extra,
    ...more,
  }, era);
  // The run, for a test that steps it itself.
  world.begin = (more = {}) => createForcesRun(world.input(more));
  // So many days fought: the result, with `at(id)` the formation of that id as it now stands (undefined when gone).
  world.run = (days, more = {}) => {
    const run = world.begin(more);
    for (let day = 0; day < days; day += 1) run.step();
    const result = run.result();
    const byId = new Map(result.forces.formations.map((formation) => [formation.id, formation]));
    const fleets = new Map(result.forces.fleets.map((fleet) => [fleet.id, fleet]));
    return { ...result, run, at: (id) => byId.get(id), fleet: (id) => fleets.get(id), order: (id) => result.forces.orders.find((order) => order.id === id), holder: (row, col) => run.holders.holder(world.region(row, col)) };
  };
  return world;
};

// Of a world's forces as a run left them, how many of the ground tree's painted leaves each holder holds: Map name ->
// count, over every region (tree/painted.js).
export const paintedLeaves = (forces) => {
  const out = new Map();
  for (const row of Object.values(forces?.tree?.regions ?? {})) {
    for (const cells of [readCells(row, forces.tree.names), readCells(row.s, forces.tree.names)]) {
      for (const name of cells.names) out.set(name, (out.get(name) ?? 0) + 1);
    }
  }
  return out;
};
