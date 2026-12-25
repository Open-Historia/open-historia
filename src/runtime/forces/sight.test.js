// Run: node --test src/runtime/forces/sight.test.js
// The war at sea by the ONE RULE: a ship hurts another only with a weapon for its kind, within that weapon's reach, and
// only what its side has found; the longer reach fires first; the water is held where a side's warships outweigh the
// enemy's; and a harbour taken is no home.
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeUnitTypes } from "../unitTypes.js";
import { laneHeld, seaHeld } from "./naval.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", I: "Isla" };
const strait = () => ["AA~~~~~~~~II", "AA~~~~~~~~II", "AA~~~~~~~~II"];
const hit = (hits, power, reach) => ({ hits, power, reach });
const types = normalizeUnitTypes([
  { name: "Line", base: "naval", role: "capital", pace: 300, share: 1, weapons: [hit("ships", 1.6, 100), hit("submarines", 1.6, 100)], sees: { ships: 300 } },
  { name: "Hunter", base: "naval", role: "escort", pace: 300, weapons: [hit("ships", 0.8, 100), hit("submarines", 2, 100)], sees: { ships: 300, submarines: 120 } },
  { name: "Boat", base: "naval", role: "submarine", pace: 300, weapons: [hit("ships", 1, 80)], sees: { ships: 200 }, seen: "hidden" },
  { name: "Missile cruiser", base: "naval", role: "capital", pace: 300, weapons: [hit("ships", 1.6, 400)], sees: { ships: 500 } },
]);
const idOf = (name) => types.find((type) => type.name === name).id;
const fleetOf = (world, owner, row, col, name, more = {}) => world.fleet(owner, row, col, { unitType: idOf(name), kind: types.find((type) => type.name === name).role, ...more });
const attack = (world, ...fleets) => {
  for (const fleet of fleets) world.forces.fleets.find((entry) => entry.id === fleet.id).order = { kind: "attack", by: "player", state: "standing" };
};

test("a submarine no ship of the other side can find is never brought to battle; one a hunter finds is", () => {
  const unseen = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const line = fleetOf(unseen, "Aland", 1, 5, "Line");
  fleetOf(unseen, "Isla", 1, 6, "Boat", { port: unseen.place(1, 9) });
  const boat = unseen.forces.fleets.at(-1);
  attack(unseen, line);
  const quiet = unseen.run(6, { arms: false, unitTypes: types });
  assert.equal(quiet.fleet(boat.id)?.strength, 100, "the battle line never found the boat: it could not fire on it, whatever the boat did to it");

  const hunted = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const hunter = fleetOf(hunted, "Aland", 1, 5, "Hunter");
  const hunted2 = fleetOf(hunted, "Isla", 1, 6, "Boat", { port: hunted.place(1, 9) });
  attack(hunted, hunter);
  const found = hunted.run(6, { arms: false, unitTypes: types });
  assert.ok(found.seas.battles.length >= 1, "the hunter found it and fought it");
  assert.ok((found.fleet(hunted2.id)?.strength ?? 0) < 100, "and hurt it");
});

test("the longer reach fires first: missile cruisers beat ships of the line of the same weight, and the battle says who fired first", () => {
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const missiles = fleetOf(world, "Aland", 1, 4, "Missile cruiser");
  const line = fleetOf(world, "Isla", 1, 7, "Line", { port: world.place(1, 9) });
  attack(world, missiles, line);
  const result = world.run(8, { arms: false, unitTypes: types });
  assert.ok(result.seas.battles.length >= 1);
  const battle = result.seas.battles[0];
  const alandSide = battle.sides[0].includes("Aland") ? 0 : 1;
  assert.equal(battle.first, alandSide, "the side with the longer reach fired first");
  assert.equal(battle.winner, alandSide);
  // (Determinism: the same world fights the same battles.)
  assert.deepEqual(world.run(8, { arms: false, unitTypes: types }).seas.battles, result.seas.battles);
});

test("the water is held where a side's warships outweigh the enemy's within what they find ships from, and a lane only where all of it is", () => {
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  fleetOf(world, "Isla", 1, 8, "Line", { port: world.place(1, 9) });
  const run = world.begin({ arms: false, unitTypes: types });
  run.step();
  const near = [run.fleets[0].lng, run.fleets[0].lat];
  const far = [near[0] + (near[0] > 25 ? -5 : 5), near[1]];
  assert.equal(seaHeld(run, "Aland", near[0], near[1]), false, "Isla's line holds its own water against Aland");
  assert.equal(seaHeld(run, "Isla", near[0], near[1]), true);
  assert.equal(seaHeld(run, "Aland", far[0], far[1]), true, "beyond what Isla's line finds, the water is nobody's to deny");
  assert.equal(laneHeld(run, "Aland", [far, near]), false, "a lane is held only where every place of it is");
  assert.equal(laneHeld(run, "Aland", [far, [far[0] + (far[0] < near[0] ? -0.5 : 0.5), far[1]]]), true);
});

test("a harbour the enemy takes is no home: a fleet lying in it goes to its side's nearest, and with none left it is lost", () => {
  const layout = ["AA~~~~~~~~II", "AA~~~~~~~~II"];
  // Aland holds Isla's north square, harbour and all; Isla keeps the south.
  const probe = worldOf({ layout, legend, step: 1 });
  const north = { [probe.id(0, 10)]: "Aland", [probe.id(0, 11)]: "Aland" };
  const kept = worldOf({ layout, legend, step: 1, wars: [war("Aland", "Isla")], control: north });
  const moved = fleetOf(kept, "Isla", 0, 9, "Line", { port: kept.place(0, 9, 0.4) });
  const one = kept.run(1, { arms: false, unitTypes: types });
  const after = one.fleet(moved.id);
  assert.ok(after, "it is not lost while its side has a harbour");
  assert.ok(after.port[1] < kept.place(0, 9)[1], "its home is now Isla's harbour in the south");
  assert.ok(one.run.log.some((entry) => entry.k === "rehomed" && entry.id === moved.id), "and the news says so");

  const all = { ...north, [probe.id(1, 10)]: "Aland", [probe.id(1, 11)]: "Aland" };
  const lost = worldOf({ layout, legend, step: 1, wars: [war("Aland", "Isla")], control: all });
  const lying = fleetOf(lost, "Isla", 0, 9, "Line", { port: lost.place(0, 9, 0.4) });
  const two = lost.run(1, { arms: false, unitTypes: types });
  assert.equal(two.fleet(lying.id), undefined, "with no harbour of its side's left, the fleet lying in the taken one is lost");
});

test("the run says which submarines each side found, and who found what fired each path, for a shared game's views", () => {
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const hunter = fleetOf(world, "Aland", 1, 5, "Hunter");
  const boat = fleetOf(world, "Isla", 1, 6, "Boat", { port: world.place(1, 9) });
  const far = fleetOf(world, "Isla", 0, 9, "Boat", { port: world.place(0, 9) });
  assert.ok(hunter);
  const result = world.run(2, { arms: false, unitTypes: types, players: ["Aland", "Isla"] });
  assert.equal(result.fleet(boat.id)?.hidden, true);
  assert.ok((result.forces.sightings.Aland ?? []).includes(boat.id), "Aland's hunter found the boat beside it");
  assert.ok(!(result.forces.sightings.Aland ?? []).includes(far.id), "and not the one far off");
  assert.equal(result.forces.sightings.Isla, undefined, "Isla's boats found no submarine of Aland's: it has none");
});

test("a path of fire is seen by the side that found what fired it: a battleship shelling a coast, found by a third country's ships", () => {
  const layout = ["AA~~~~~~~~II", "AA~~~~~~~~II", "AA~~~~~~~~II"];
  const shore = normalizeUnitTypes([...types, { name: "Shore line", base: "naval", role: "capital", pace: 300, weapons: [hit("ships", 1, 100), hit("troops", 1, 200)], sees: { ships: 300 } }]);
  const world = worldOf({ layout, legend: { A: "Aland", I: "Isla" }, step: 1, wars: [war("Aland", ["Isla", "Carpania"])] });
  world.stand("Isla", 1, 10, { east: -0.4 });
  const line = world.fleet("Aland", 1, 9, { unitType: shore.find((type) => type.name === "Shore line").id, kind: "capital", port: world.place(1, 1) });
  world.forces.fleets.find((entry) => entry.id === line.id).order = { kind: "bombard", to: world.place(1, 10), by: "player", state: "standing" };
  world.fleet("Carpania", 2, 7, { unitType: shore.find((type) => type.name === "Line").id, kind: "capital", port: world.place(2, 10), state: "at-sea" });
  const result = world.run(2, { arms: false, unitTypes: shore, players: ["Aland", "Isla", "Carpania"] });
  const shelling = result.forces.paths.filter((path) => path.k === "bombard");
  assert.ok(shelling.length > 0, "the battleship shelled the coast");
  assert.ok(shelling.every((path) => path.o === "Aland" && path.v === "Isla"));
  assert.ok(shelling.some((path) => (path.w ?? []).includes("Carpania")), "Carpania's ships, which found it, see its fire");
});
