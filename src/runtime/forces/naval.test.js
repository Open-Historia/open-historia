// Run: node --test src/runtime/forces/naval.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { armsReader, navyOf } from "./arms.js";
import { SUNK_AT } from "./constants.js";
import { kmBetween } from "./globe.js";
import { jointStaff } from "./jointStaff.js";
import { fleetCourse } from "./naval.js";
import { harboursOf } from "./sealanes.js";
import { seaMoved } from "./supply.js";
import { normalizeWorldState } from "../gameState.js";
import { normalizeUnitTypes } from "../unitTypes.js";
import { beginForces } from "./begin.js";
import { applyForcesOp, atWarWith } from "./ops.js";
import { carryOutStoryOrder } from "./storyOrders.js";
import { forceOrderLine, readForceOrder } from "../forceOrders.js";
import { armsOfEra, war, worldOf } from "./testKit.js";

// What an old save of an age fought with, as unit types (runtime/unitTypeSets.js): the figures these tests fight with.
const typesOf = (era) => armsOfEra(era).types;
const capital = (era) => armsReader(typesOf(era)).seaRole("capital", "");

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

test("a navy is raised of its country's sea types, in their shares; a scenario with none has no navy", () => {
  const roles = (era, count) => navyOf(armsReader(typesOf(era)), "Aland", count).map((type) => type.role);
  assert.deepEqual(roles(2, 4).sort(), ["capital", "escort", "submarine", "transport"]);
  assert.ok(!roles(1, 10).includes("submarine"), "an age of sail's save has no submarine type");
  assert.equal(roles(3, 10).length, 10);
  assert.deepEqual(navyOf(armsReader([]), "Aland", 6), []);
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
  const harbours = harboursOf(world.atlas).nodes.filter((node) => node.region >= 0 && world.map.owners.get(world.atlas.regions[node.region].id) === "Isla");
  assert.ok(harbours.some((node) => kmBetween(node.lng, node.lat, station.lng, station.lat) < capital(2).seesShips), "it lies off Isla's coast");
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

test("supply by sea follows the command of the water day by day: a coast that opens or shuts with no ground changing hands", () => {
  // As above: Aland's region on Isla's shore, Isla's fleets commanding the sea between. Nothing changes hands; only the
  // fleets come and go, and the supply nets kept from day to day (supply.js networkOf) must read the coasts afresh.
  const layout = ["AA~~~~IIII", "AA~~~~IIII", "AA~~~~IIII"];
  const setup = () => {
    const world = worldOf({ layout, legend, step: 1, wars: [war("Aland", "Isla")], control: { [`I1-6`]: "Aland" } });
    const troop = world.stand("Aland", 1, 6, { stock: 2, mode: "defend" });
    world.fleet("Isla", 1, 3, { port: world.place(1, 9) });
    world.fleet("Isla", 0, 4, { port: world.place(0, 9) });
    const run = world.begin();
    return { run, troop: () => run.troops.find((entry) => entry.id === troop.id), isla: () => run.fleets.filter((ship) => ship.owner === "Isla") };
  };
  const steps = (run, days) => {
    for (let day = 0; day < days; day += 1) run.step();
  };
  // Shut, then the fleets gone (sunk, as fightAtSea sinks them): the coast opens the next morning.
  const opened = setup();
  steps(opened.run, 3);
  assert.equal(opened.troop().feed, 0, "while Isla commands the water nothing comes");
  const shutNet = opened.run.networks.get("aland");
  for (const ship of opened.isla()) ship.gone = true;
  steps(opened.run, 2);
  assert.ok(opened.troop().feed > 0, `with Isla's fleets gone the sea is open and it is fed (${opened.troop().feed})`);
  assert.notEqual(opened.run.networks.get("aland"), shutNet, "the net that read the coast shut was made again");
  // Open, then the fleets come: the coast shuts the next morning.
  const shut = setup();
  const kept = shut.isla().map((ship) => [ship, ship.lng, ship.lat]);
  for (const [ship] of kept) ship.gone = true;
  steps(shut.run, 3);
  assert.ok(shut.troop().feed > 0, "with no fleet about it is fed");
  for (const [ship, lng, lat] of kept) Object.assign(ship, { gone: false, lng, lat });
  steps(shut.run, 2);
  assert.equal(shut.troop().feed, 0, "once Isla's fleets command the water again nothing comes");
  // The same days give the same nets, however often run.
  const again = setup();
  steps(again.run, 3);
  for (const ship of again.isla()) ship.gone = true;
  steps(again.run, 2);
  assert.equal(again.troop().feed, opened.troop().feed);
  assert.equal(again.troop().stock, opened.troop().stock);
});

test("a supply net is let go only where a coast it read reads otherwise under the day's command of the sea", () => {
  const net = (owner, asked) => ({ owner, seaAsked: asked === null ? null : new Map(asked) });
  const run = {
    networks: new Map([["aland", net("Aland", [[1, true], [2, false]])], ["borduria", net("Borduria", [[3, true]])], ["cordonia", net("Cordonia", [])], ["isla", net("Isla", null)]]),
    seaOpenAt: (owner, region) => !(owner === "Aland" && region === 1),
  };
  seaMoved(run);
  assert.deepEqual([...run.networks.keys()], ["borduria", "cordonia"], "Aland's shut coast and Isla's net made before any command of the sea are let go; the rest kept");
  const none = { networks: new Map([["aland", net("Aland", [[1, true]])]]) };
  seaMoved(none);
  assert.equal(none.networks.size, 1, "with no command of the sea to ask, nothing is let go");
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

test("a country nobody plays orders its fleets from its joint staff's look: the stronger seeks battle, the weaker keeps its own waters, submarines raid", () => {
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const big = [world.fleet("Aland", 0, 2), world.fleet("Aland", 1, 2), world.fleet("Aland", 2, 2, { kind: "submarines" })];
  const small = world.fleet("Isla", 1, 9, { strength: 50 });
  const run = world.begin();
  // (The joint staffs' orders of the first morning, before anybody sails, from what each side has found.)
  run.step();
  const order = (id) => run.fleets.find((ship) => ship.id === id).order;
  assert.equal(order(big[0].id).kind, "attack");
  assert.equal(order(big[2].id).kind, "blockade");
  assert.equal(order(big[2].id).against, "Isla");
  assert.ok(["patrol", "port"].includes(order(small.id).kind), "the weaker keeps its own waters");
  // A player's own fleets are his: none is ordered.
  const played = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const mine = played.fleet("Aland", 1, 2);
  const playedRun = played.begin({ players: ["Aland"] });
  jointStaff(playedRun, { played: { sea: new Set(["aland"]), air: new Set(["aland"]) } });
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
  assert.ok(kmBetween(...world.place(1, 2), kept.lng, kept.lat) <= capital(1).pace * 1.01, "no further than a day's sailing");
  assert.ok(first.forces.tracks.t[fleet.id], "its way is kept for the replay");
  world.forces = first.forces;
  const second = world.run(4);
  const there = second.fleet(fleet.id);
  assert.ok(kmBetween(there.lng, there.lat, ...world.place(1, 8)) < 10, "the next turn it got there");
});

test("the story's naval lines are read whole, the type of ship by the scenario's own name for it, and written back the same", () => {
  assert.deepEqual(readForceOrder("fleet~Germany~4~sea: North Sea~blockade"), { op: "fleet", country: "Germany", count: 4, aim: "blockade", place: "sea: North Sea" });
  assert.deepEqual(readForceOrder("fleet~Germany~all~sea: North Sea~blockade~Type VII U-boat"), { op: "fleet", country: "Germany", count: 0, aim: "blockade", place: "sea: North Sea", kind: "Type VII U-boat" });
  assert.deepEqual(readForceOrder("fleet~Germany~2~sea: North Sea"), { op: "fleet", country: "Germany", count: 2, aim: "patrol", place: "sea: North Sea" });
  assert.deepEqual(readForceOrder("fleet~Germany~3~city: Kiel~build~U-boats"), { op: "fleet", country: "Germany", count: 3, aim: "build", place: "city: Kiel", kind: "U-boats" });
  assert.deepEqual(readForceOrder("fleet~Germany~2~~build~Submarines"), { op: "fleet", country: "Germany", count: 2, aim: "build", kind: "Submarines" });
  assert.deepEqual(readForceOrder("fleet~Germany~all~port"), { op: "fleet", country: "Germany", count: 0, aim: "port" });
  assert.deepEqual(readForceOrder("land~Germany~10~region: Normandy"), { op: "land", country: "Germany", count: 10, place: "region: Normandy" });
  assert.equal(readForceOrder("land~Germany~10"), null, "a landing says where");
  assert.equal(forceOrderLine(readForceOrder("fleet~Germany~all~sea: North Sea~blockade~Submarines")), "fleet~Germany~all~sea: North Sea~blockade~Submarines");
});

test("the story's fleet lines are carried out: fleets sent to blockade, to patrol a sea it names, ships laid down; a landing taken", () => {
  const seas = [{ name: "Narrow Sea", aliases: ["the Narrows"], point: [25.5, 50.5] }];
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")], seas });
  const fleets = [world.fleet("Aland", 0, 2), world.fleet("Aland", 2, 2, { kind: "submarines" }), world.fleet("Aland", 1, 3, { kind: "transports" })];
  const troops = [world.stand("Aland", 0, 0), world.stand("Aland", 1, 0)];
  const run = world.begin();
  const played = new Set();
  const order = (line) => carryOutStoryOrder(run, line, { played });
  assert.deepEqual(order("fleet~Aland~1~country: Isla~blockade~Submarines"), { done: true, sent: 1 });
  const sub = run.fleets.find((ship) => ship.id === fleets[1].id);
  assert.equal(sub.order.kind, "blockade");
  assert.equal(sub.order.against, "Isla");
  assert.equal(sub.order.by, "story");
  assert.deepEqual(order("fleet~Aland~1~sea: the Narrows"), { done: true, sent: 1 });
  const line = run.fleets.find((ship) => ship.id === fleets[0].id);
  assert.equal(line.order.kind, "patrol");
  assert.deepEqual(line.order.to, [25.5, 50.5]);
  assert.equal(line.order.sea, "Narrow Sea");
  assert.equal(order("fleet~Aland~2~city: Atlantis~patrol").done, false, "a place the map has not");
  assert.deepEqual(order("fleet~Aland~2~region: Aland 1-1~build~Cruisers and destroyers"), { done: true, laid: 2 });
  assert.equal(run.yards.length, 2);
  const landing = order(`land~Aland~2~region: Isla 1-10`);
  assert.equal(landing.done, true);
  assert.equal(landing.carried, 2, "both carried by the transport");
  assert.equal(run.fleets.find((ship) => ship.id === fleets[2].id).order.kind, "transport");
  // A country a person plays is his: the story sends none of its fleets.
  assert.equal(carryOutStoryOrder(run, "fleet~Aland~1~sea: Narrow Sea~attack", { played: new Set(["aland"]) }).done, false);
  // The landing goes ashore conquering and takes ground there, and the ships are launched when their days are done.
  const target = world.region(1, 10);
  let ashore = false;
  for (let day = 0; day < 20; day += 1) {
    run.step();
    if (troops.every((troop) => run.troops.find((entry) => entry.id === troop.id)?.region === target)) ashore = true;
  }
  assert.ok(ashore, "both landed in the region");
  assert.ok(run.log.filter((entry) => entry.k === "landed").length >= 2);
  assert.ok(run.ground.has(target) || run.holders.holder(target) === "Aland", "and took ground there");
  const result = run.result();
  assert.deepEqual(result.forces.yards.map((entry) => entry.kind), ["escort", "escort"], "the ships laid down are building");
});

test("the war room commands the player's own fleets: an order, a blockade only of an enemy, a landing the engine carries out, ships laid down", () => {
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const mine = world.fleet("Aland", 1, 2);
  const transport = world.fleet("Aland", 0, 2, { kind: "transports" });
  // (Too weak to come out: it keeps its own waters.)
  const theirs = world.fleet("Isla", 1, 11, { strength: 30 });
  const troops = [world.stand("Aland", 0, 1), world.stand("Aland", 1, 1)];
  const ask = (op) => applyForcesOp(world.forces, op, { player: "Aland", date: "d0", unitTypes: typesOf(2), atWar: atWarWith(world.wars, "Aland") });
  assert.equal(ask({ op: "fleet", fleets: [theirs.id], order: { kind: "port" } }).error, "None of your fleets was picked out.");
  assert.equal(ask({ op: "fleet", fleets: [mine.id], order: { kind: "blockade", against: "Borduria" } }).error, "You are at war with no such country.");
  const blockade = ask({ op: "fleet", fleets: [mine.id], order: { kind: "blockade", against: "Isla" } });
  assert.deepEqual(blockade.forces.fleets.find((fleet) => fleet.id === mine.id).order, { kind: "blockade", by: "player", issued: "d0", against: "Isla", state: "standing" });
  const landing = ask({ op: "landing", units: troops.map((troop) => troop.id), region: world.id(1, 10), fleets: [mine.id] });
  assert.equal(landing.carried, 2);
  world.forces = landing.forces;
  assert.equal(world.forces.fleets.find((fleet) => fleet.id === mine.id).order.kind, "escort");
  assert.deepEqual(world.forces.fleets.find((fleet) => fleet.id === transport.id).order.carry, troops.map((troop) => troop.id));
  const built = ask({ op: "build", kind: "Submarines", count: 2 });
  assert.deepEqual(built.forces.yards.map((entry) => [entry.kind, entry.unitType, entry.days]), [["submarine", "submarines", 240], ["submarine", "submarines", 240]], "by the scenario's name for the type, in its type's days");
  assert.equal(ask({ op: "build", kind: "Dreadnought", count: 1 }).error, "Your country builds no such ship.");
  // The landing is carried out when time next passes: the shore found, the troops aboard, put ashore in Isla.
  const result = world.run(12);
  assert.ok(result.run.log.filter((entry) => entry.k === "landed").length >= 2, "they were landed");
  assert.ok(troops.every((troop) => result.at(troop.id) && world.atlas.regionAt(result.at(troop.id).lng, result.at(troop.id).lat) === world.region(1, 10) || world.map.owners.get(world.id(1, 10)) !== result.holder(1, 10)));
});

test("an old save's land units and fleets are carried over once: the units as formations, the fleets as fleets, its air wings kept", () => {
  const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
  const saved = normalizeWorldState({
    units: [
      { id: "u1", name: "1st Army", type: "infantry", ownerCode: "Aland", strength: 80, lng: world.place(1, 0)[0], lat: world.place(1, 0)[1] },
      { id: "u2", name: "Home Fleet", type: "naval", ownerCode: "Aland", strength: 70, lng: world.place(1, 4)[0], lat: world.place(1, 4)[1], posture: "patrol", composition: "destroyers" },
      { id: "u3", name: "1st Air Wing", type: "air", ownerCode: "Aland", strength: 90, lng: world.place(1, 1)[0], lat: world.place(1, 1)[1] },
    ],
  });
  // As the world is read: the air wing stays a unit, the army and the fleet wait to be carried over.
  assert.deepEqual(saved.units.map((unit) => unit.id), ["u3"]);
  assert.deepEqual(saved.formerUnits.map((unit) => [unit.id, unit.type]), [["u1", "infantry"], ["u2", "naval"]]);
  // Read again, it is the same: nothing is lost or carried twice.
  assert.deepEqual(normalizeWorldState(saved).formerUnits, saved.formerUnits);
  const holderOf = (region) => world.map.owners.get(world.atlas.regions[region].id) ?? "";
  const began = beginForces({ world: saved, atlas: world.atlas, holderOf, weightOf: () => 4, era: 2, navies: true, unitTypes: typesOf(2) });
  const army = began.forces.formations.find((formation) => formation.name === "1st Army");
  assert.ok(army && army.owner === "Aland" && army.strength === 80, "the army is a formation");
  const fleet = began.forces.fleets.find((entry) => entry.name === "Home Fleet");
  // (What its ships were was a line of free text, "destroyers": no word of it is matched. It is of its country's capital ships.)
  assert.deepEqual([fleet.owner, fleet.kind, fleet.unitType, fleet.strength, fleet.order.kind], ["Aland", "capital", "battleships", 70, "patrol"]);
  assert.ok(began.forces.fleets.every((entry) => entry.unitType), "every fleet is of a type of the scenario's");
  assert.ok(fleet.port, "with a port of its country's");
  // Isla, which had no fleet, is given the navy it keeps in peace; Aland, which had one, is given none more.
  assert.ok(began.forces.fleets.some((entry) => entry.owner === "Isla"));
  assert.equal(began.forces.fleets.filter((entry) => entry.owner === "Aland").length, 1);
  assert.deepEqual([...began.forces.navies].sort(), ["Aland", "Isla"]);
  // Begun again from what it made, nothing more is made.
  const again = beginForces({ world: { ...saved, forces: began.forces, formerUnits: [] }, atlas: world.atlas, holderOf, weightOf: () => 4, era: 2, navies: true, unitTypes: typesOf(2) });
  assert.equal(again.forces.fleets.length, began.forces.fleets.length);
  // Without navies none is made.
  assert.equal(beginForces({ world: saved, atlas: world.atlas, holderOf, weightOf: () => 4, era: 2 }).forces.fleets.length, 0);
});

test("a transport lands on the beach the sea leads to from where it is, and one laden with nowhere to go turns back and lands them in port", () => {
  // Borduria's south-eastern region has a shore on the lake and one on the ocean; Aland's transport is on the ocean.
  const lake = ["~~~~~~~~~~~~", "~AAAAABBBBB~", "~AA~~~~~~BB~", "~AA~~~~~~BB~", "~AAAAABBBBB~", "~~~~~~~~~~~~"];
  const world = worldOf({ layout: lake, legend, step: 1, wars: [war("Aland", "Borduria")] });
  const ship = world.fleet("Aland", 0, 1, { kind: "transport" });
  const troop = world.stand("Aland", 1, 1);
  const run = world.begin();
  run.landTroops("Aland", { troops: [run.troops.find((entry) => entry.id === troop.id)], region: world.region(4, 6), by: "player", escorts: 0 });
  let landed = -1;
  for (let day = 0; day < 12 && landed < 0; day += 1) {
    run.step();
    const formation = run.troops.find((entry) => entry.id === troop.id);
    if (!formation.aboard && formation.region >= 0 && run.fleets.find((entry) => entry.id === ship.id).order?.kind === "port") landed = day;
  }
  assert.ok(landed >= 0, "landed from the ocean, not left aboard off the lake shore");
  // A save's transport stopped at sea with troops aboard: it makes for its port and puts them ashore there.
  const stuck = worldOf({ layout: lake, legend, step: 1 });
  const port = stuck.place(0, 2);
  const laden = stuck.fleet("Aland", 0, 6, { kind: "transport", port });
  const aboard = stuck.stand("Aland", 1, 1);
  const kept = stuck.forces.fleets.find((entry) => entry.id === laden.id);
  kept.cargo = [aboard.id];
  kept.order = { kind: "transport", by: "player", landing: stuck.id(4, 6), carry: [aboard.id], sailed: true, to: stuck.place(3, 4), state: "stopped", reason: "no sea leads there from where it is" };
  const after = stuck.begin();
  for (let day = 0; day < 12; day += 1) after.step();
  const formation = after.troops.find((entry) => entry.id === aboard.id);
  assert.ok(!formation.aboard && formation.region >= 0, `ashore again in its port (${formation.region}, aboard ${formation.aboard})`);
  assert.equal(after.fleets.find((entry) => entry.id === laden.id).cargo.length, 0);
});

test("a ship of a type with a range keeps within it of a harbour its side holds: a galley does not cross an ocean", () => {
  const galleys = normalizeUnitTypes([{ name: "Galley", base: "naval", role: "capital", pace: 200, range: 200, share: 1, weapons: [{ hits: "ships", power: 1, reach: 1 }], sees: { ships: 30 } }]);
  const sail = (col) => {
    const world = worldOf({ layout: strait(), legend, step: 1, wars: [war("Aland", "Isla")] });
    const fleet = world.fleet("Aland", 1, 2, { unitType: galleys[0].id, kind: "capital", port: world.place(1, 2) });
    world.forces.fleets.find((entry) => entry.id === fleet.id).order = { kind: "sail", to: world.place(1, col), by: "player", state: "standing" };
    const run = world.begin({ arms: false, unitTypes: galleys, players: ["Aland", "Isla"] });
    for (let day = 0; day < 4; day += 1) run.step();
    return run.fleets.find((entry) => entry.id === fleet.id);
  };
  const across = sail(8);
  assert.equal(across.order.state, "stopped", "400 km out from its own coast is beyond its range");
  assert.match(across.order.reason, /friendly harbour/);
  assert.ok(across.lng < 23.5, `it stayed by its coast: ${across.lng}`);
  const along = sail(3);
  assert.notEqual(along.order.state, "stopped", along.order.reason ?? "");
});
