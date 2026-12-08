// Run: node --test src/runtime/forces/mines.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeUnitTypes } from "../unitTypes.js";
import { carryOutStoryOrder } from "./storyOrders.js";
import { forcesForViewer } from "./state.js";
import { mineFeatures } from "../../Game/Map/seaAirFeatures.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", I: "Isla" };
const strait = () => ["AA~~~~~~~~II", "AA~~~~~~~~II", "AA~~~~~~~~II"];
const hit = (hits, power, reach = 0) => ({ hits, power, reach });
const types = normalizeUnitTypes([
  { name: "Minelayer", base: "naval", role: "minelayer", pace: 300, weapons: [hit("ships", 0.2, 10)], sees: { ships: 50 } },
  { name: "Cruiser", base: "naval", role: "capital", pace: 300, weapons: [hit("ships", 1, 20)], sees: { ships: 30 } },
  { name: "Sweeper", base: "naval", role: "escort", pace: 300, weapons: [hit("ships", 0.4, 20)], sees: { ships: 30 } },
]);
const id = (name) => types.find((type) => type.name === name).id;
const input = { arms: false, unitTypes: types, players: ["Aland", "Isla"] };

// Aland's minelayer lays a field mid-strait; then a ship of Isla's crosses it.
const laid = (crosser) => {
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const layer = world.fleet("Aland", 1, 3, { unitType: id("Minelayer"), kind: "minelayer", port: world.place(1, 1) });
  world.forces.fleets.find((entry) => entry.id === layer.id).order = { kind: "mine", to: world.place(1, 5), by: "player", state: "standing" };
  const run = world.begin(input);
  for (let day = 0; day < 3; day += 1) run.step();
  const fields = run.mines.length;
  const ship = run.raiseFleet({ owner: "Isla", kind: crosser === "Sweeper" ? "escort" : "capital", unitType: id(crosser), lng: world.place(1, 7)[0], lat: world.place(1, 7)[1], port: world.place(1, 9) });
  ship.order = { kind: "sail", to: world.place(1, 3), by: "player", state: "standing" };
  for (let day = 0; day < 4; day += 1) run.step();
  return { run, fields, ship, world };
};

test("a minelayer lays a field on the water it is sent to, and an enemy's ship that crosses it strikes it; an escort sweeps it", () => {
  const cruiser = laid("Cruiser");
  assert.equal(cruiser.fields, 1, "the field was laid");
  assert.ok(cruiser.ship.strength < 100, `the cruiser crossing it was hurt: ${cruiser.ship.strength}`);
  assert.ok(cruiser.run.log.some((entry) => entry.k === "mined" && entry.owner === "Isla"));
  const swept = laid("Sweeper");
  assert.equal(swept.ship.strength, 100, "the escort swept it and was not hurt");
  assert.ok((swept.run.mines[0]?.strength ?? 0) < (cruiser.run.mines[0]?.strength ?? 100) || swept.run.mines.length === 0, "and the field is the thinner");
  // Kept, seen by its layer alone, and drawn in dashes.
  const forces = cruiser.run.result().forces;
  assert.equal(forces.mines.length, 1);
  assert.equal(forcesForViewer(forces, "Isla").mines.length, 0);
  assert.equal(mineFeatures(forcesForViewer(forces, "Aland")).features[0].geometry.type, "LineString");
});

test("the story lays mines with a country's minelayers", () => {
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  world.fleet("Aland", 1, 3, { unitType: id("Minelayer"), kind: "minelayer", port: world.place(1, 1) });
  world.fleet("Aland", 0, 3, { unitType: id("Cruiser"), kind: "capital", port: world.place(1, 1) });
  const run = world.begin(input);
  const told = carryOutStoryOrder(run, `fleet~Aland~all~${world.id(1, 1)}~mine`);
  assert.equal(told.done, true, "off the coast named");
  assert.deepEqual(run.fleets.filter((ship) => ship.order?.kind === "mine").map((ship) => ship.fig.role), ["minelayer"], "its minelayers only");
  assert.equal(carryOutStoryOrder(run, `fleet~Isla~all~${world.id(1, 10)}~mine`).done, false, "Isla has no minelayer");
});
