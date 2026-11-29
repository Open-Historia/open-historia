// Run: node --test src/runtime/forces/naval.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { COMMAND_KM, FLEET_KM, SUNK_AT } from "./constants.js";
import { kmBetween } from "./globe.js";
import { admiralty } from "./admiralty.js";
import { fleetCourse, navyKinds } from "./naval.js";
import { harboursOf } from "./sealanes.js";
import { war, worldOf } from "./testKit.js";

const legend = { A: "Aland", I: "Isla", B: "Borduria" };
// Aland in the west, Isla across a sea of eight squares (a degree each: some 550 km at 52 degrees north).
const strait = () => ["AA~~~~~~~~II", "AA~~~~~~~~II", "AA~~~~~~~~II"];

test("a fleet's course goes over open water, and round the land where the land is in the way", () => {
  const world = worldOf({ layout: ["AAAAA", "~~A~~", "~~A~~", "~~~~~"], legend, step: 1 });
  const west = world.place(1, 0);
  const east = world.place(1, 4);
  const course = fleetCourse(world.atlas, west, east);
  assert.ok(course, "there is a way round the south of the neck");
  assert.ok(course.length > 2, "and it is not straight through the land");
  const open = fleetCourse(world.atlas, world.place(3, 0), world.place(3, 4));
  assert.deepEqual(open, [world.place(3, 0), world.place(3, 4)]);
});

test("a navy is raised in its era's shares", () => {
  assert.deepEqual(navyKinds(4, 2).sort(), ["battleline", "escorts", "submarines", "transports"].sort());
  assert.ok(!navyKinds(10, 1).includes("submarines"), "no submarines before steam");
  assert.equal(navyKinds(10, 3).length, 10);
});

test("hostile fleets in contact are brought to battle: the weaker side loses more, breaks off for port or goes down", () => {
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const strong = [world.fleet("Aland", 1, 5), world.fleet("Aland", 0, 5)];
  const weak = world.fleet("Isla", 1, 6, { strength: 60, port: world.place(1, 9) });
  for (const fleet of strong) world.forces.fleets.find((entry) => entry.id === fleet.id).order = { kind: "attack", by: "player", state: "standing" };
  const result = world.run(20);
  assert.ok(result.seas.battles.length >= 1, "they fought");
  const battle = result.seas.battles[0];
  assert.equal(battle.winner, battle.sides[0].includes("Aland") ? 0 : 1, "Aland had the better of it");
  const isla = result.fleet(weak.id);
  assert.ok(!isla || isla.strength < 60, "Isla's fleet was mauled or sunk");
  if (isla) assert.ok(isla.strength > SUNK_AT);
  const told = battle.fleets.flat().find((entry) => entry.owner === "Isla");
  assert.ok(told.sunk || told.broke, "the beaten fleet went down or broke off");
  // The same world, orders and seed fight the same battles.
  assert.deepEqual(world.run(20).seas.battles, result.seas.battles);
});

test("fleets of countries at peace pass each other by", () => {
  const world = worldOf({ layout: strait(), legend, step: 1 });
  world.fleet("Aland", 1, 5);
  world.fleet("Isla", 1, 6);
  const result = world.run(10);
  assert.equal(result.seas?.battles.length ?? 0, 0);
});

test("a fleet blockading an island presses on it, a share of its coast closed each day, for the turn to charge its economy", () => {
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const fleets = [world.fleet("Aland", 1, 3), world.fleet("Aland", 0, 3), world.fleet("Aland", 2, 3, { kind: "escorts" })];
  for (const fleet of fleets) world.forces.fleets.find((entry) => entry.id === fleet.id).order = { kind: "blockade", against: "Isla", by: "player", state: "standing" };
  const result = world.run(15);
  const blockade = result.seas.blockades.find((entry) => entry.country === "Isla");
  assert.ok(blockade, "Isla is blockaded");
  assert.ok(blockade.pressure > 0.2, `pressure ${blockade.pressure}`);
  assert.deepEqual(blockade.by, ["Aland"]);
  // Its station is off Isla's coast.
  const station = result.fleet(fleets[0].id);
  const harbours = harboursOf(world.atlas).nodes.filter((node) => world.map.owners.get(world.atlas.regions[node.region].id) === "Isla");
  assert.ok(harbours.some((node) => kmBetween(node.lng, node.lat, station.lng, station.lat) < COMMAND_KM[2]), "it lies off Isla's coast");
});

test("supply by sea comes only through a coast its side keeps open: an army overseas starves when the enemy commands the water", () => {
  // Aland holds a region on Isla's shore (taken earlier), fed from home across the sea.
  const layout = ["AA~~~~IIII", "AA~~~~IIII", "AA~~~~IIII"];
  const setup = (withFleet) => {
    const world = worldOf({ layout, legend, step: 1, wars: [war("Aland", "Isla")], control: { [`I1-6`]: "Aland" } });
    const troop = world.stand("Aland", 1, 6, { stock: 2, mode: "defend" });
    if (withFleet) {
      // Isla's fleet lies in the sea between, its whole command over both coasts.
      world.fleet("Isla", 1, 3, { port: world.place(1, 9) });
      world.fleet("Isla", 0, 4, { port: world.place(0, 9) });
    }
    const run = world.begin();
    for (let day = 0; day < 4; day += 1) run.step();
    return run.troops.find((entry) => entry.id === troop.id);
  };
  const fed = setup(false);
  const starved = setup(true);
  assert.ok(fed.feed > 0, `with the sea open it is fed (${fed.feed})`);
  assert.equal(starved.feed, 0, "with Isla's fleet commanding the water nothing comes");
  assert.ok(starved.stock < fed.stock, "and it lives on what it carried");
});

test("transports carry troops across the sea, aboard and out of reach of the land war, and put them ashore conquering: the region is taken", () => {
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const troops = [world.stand("Aland", 0, 1), world.stand("Aland", 1, 1), world.stand("Aland", 2, 1)];
  const transport = world.fleet("Aland", 1, 2, { kind: "transports" });
  world.fleet("Aland", 0, 2, { kind: "escorts" });
  const run = world.begin();
  // The story's landing (naval.js landTroops), on the first morning.
  run.step();
  const landing = world.atlas.indexOf.get(world.id(1, 10));
  const sent = run.landTroops("Aland", { troops: run.troops.filter((troop) => troops.some((entry) => entry.id === troop.id)), region: landing, by: "story" });
  assert.equal(sent.carried, 3, "all three go by transport");
  let aboard = -1;
  let ashore = -1;
  let taken = -1;
  for (let day = 1; day < 40 && taken < 0; day += 1) {
    run.step();
    const ship = run.fleets.find((entry) => entry.id === transport.id);
    if (aboard < 0 && ship.cargo.length === 3) {
      aboard = day;
      // Aboard they stand where the ship is, at sea.
      for (const id of ship.cargo) {
        const troop = run.troops.find((entry) => entry.id === id);
        assert.equal(troop.region, -1);
        assert.deepEqual([troop.lng, troop.lat], [ship.lng, ship.lat]);
      }
    }
    if (ashore < 0 && run.log.some((entry) => entry.k === "landed")) ashore = day;
    if (run.holders.holder(landing) === "Aland") taken = day;
  }
  assert.ok(aboard >= 0, "they went aboard");
  assert.ok(ashore > aboard, "and were put ashore");
  assert.ok(taken >= ashore, `and took the region they landed in (day ${taken})`);
  const landed = run.troops.filter((troop) => troops.some((entry) => entry.id === troop.id) && !troop.gone);
  assert.ok(landed.every((troop) => troop.mode === "conquer" || troop.region >= 0), "they landed conquering");
});

test("a transport sunk at sea takes those aboard down with it", () => {
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  // (Two days from the beach, with Isla's battleline lying across its way.)
  const troop = world.stand("Aland", 1, 2);
  const transport = world.fleet("Aland", 1, 2, { kind: "transports", strength: 15, cargo: [] });
  world.forces.fleets.find((entry) => entry.id === transport.id).cargo = [troop.id];
  world.forces.fleets.find((entry) => entry.id === transport.id).order = { kind: "transport", landing: world.id(1, 10), sailed: true, to: world.place(1, 9, -0.6), by: "player", state: "under-way" };
  const hunter = world.fleet("Isla", 1, 4, { kind: "battleline" });
  world.forces.fleets.find((entry) => entry.id === hunter.id).order = { kind: "attack", by: "player", state: "standing" };
  const result = world.run(10);
  assert.equal(result.fleet(transport.id), undefined, "the transport went down");
  assert.equal(result.at(troop.id), undefined, "and the formation aboard with it");
});

test("troops crossing the sea unescorted are cut up by an enemy fleet; escorted, the escort fights it instead", () => {
  const voyage = (escorted) => {
    const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
    const troop = world.stand("Aland", 1, 1);
    world.order({ owner: "Aland", kind: "take", units: [troop.id], regions: [world.id(1, 10)] });
    const hunter = world.fleet("Isla", 1, 5, { kind: "escorts", port: world.place(1, 9) });
    world.forces.fleets.find((entry) => entry.id === hunter.id).order = { kind: "patrol", to: world.place(1, 5), by: "player", state: "standing" };
    if (escorted) {
      const escort = world.fleet("Aland", 1, 2, { kind: "battleline" });
      world.forces.fleets.find((entry) => entry.id === escort.id).order = { kind: "escort", cover: [troop.id], by: "player", state: "standing" };
    }
    const result = world.run(12);
    return { troop: result.at(troop.id), result };
  };
  const alone = voyage(false);
  const covered = voyage(true);
  const lost = (outcome) => (outcome.troop ? 100 - outcome.troop.strength : 100);
  assert.ok(lost(alone) > lost(covered), `alone it lost ${lost(alone)}, escorted ${lost(covered)}`);
  assert.ok(alone.result.seas.log.some((entry) => entry.k === "convoy"));
});

test("a country nobody plays orders its fleets: the stronger seeks battle, the weaker keeps its own waters, submarines raid", () => {
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const big = [world.fleet("Aland", 0, 2), world.fleet("Aland", 1, 2), world.fleet("Aland", 2, 2, { kind: "submarines" })];
  const small = world.fleet("Isla", 1, 9, { strength: 50 });
  const run = world.begin();
  // (The admiralties' orders of the first morning, before anybody sails.)
  admiralty(run);
  const order = (id) => run.fleets.find((ship) => ship.id === id).order;
  assert.equal(order(big[0].id).kind, "attack");
  assert.equal(order(big[2].id).kind, "blockade");
  assert.equal(order(big[2].id).against, "Isla");
  assert.equal(order(small.id).kind, "patrol");
  // A player's own fleets are his: none is ordered.
  const played = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const mine = played.fleet("Aland", 1, 2);
  const playedRun = played.begin({ players: ["Aland"] });
  admiralty(playedRun, { played: new Set(["aland"]) });
  assert.equal(playedRun.fleets.find((ship) => ship.id === mine.id).order, null);
});

test("fleets, their orders and those aboard are kept between turns, with their ways for the replay", () => {
  // (Under sail: some 200 km a day, a few days' crossing.)
  const world = worldOf({ layout: strait(), legend, step: 1, era: 1, wars: [war("Aland", "Isla")] });
  const fleet = world.fleet("Aland", 1, 2);
  world.forces.fleets.find((entry) => entry.id === fleet.id).order = { kind: "sail", to: world.place(1, 8), by: "player", state: "standing" };
  const first = world.run(1, { recordTracks: true });
  const kept = first.fleet(fleet.id);
  assert.equal(kept.order.kind, "sail");
  assert.ok(kept.lng > world.place(1, 2)[0], "it sailed east");
  assert.ok(kmBetween(...world.place(1, 2), kept.lng, kept.lat) <= FLEET_KM[1] * 1.01, "no further than a day's sailing");
  assert.ok(first.forces.tracks.t[fleet.id], "its way is kept for the replay");
  world.forces = first.forces;
  const second = world.run(4);
  const there = second.fleet(fleet.id);
  assert.ok(kmBetween(there.lng, there.lat, ...world.place(1, 8)) < 10, "the next turn it got there");
});
